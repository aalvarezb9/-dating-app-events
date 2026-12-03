import { ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { PublicPlanCapabilityView } from './subscription-billing.contract';

/**
 * What the plan of a business allows, and the one way every service enforces it.
 *
 * `admin-saas` is the owner of the plans and answers `GET /internal/v1/entitlements/:tenantId` with a `TenantEntitlementsView`; the service that is about to let something happen
 * (a branch, a team member, an appointment…) asks `EntitlementsGate` and it either returns or throws a 409 `plan.error.limit_reached`. The gate keeps the answer for a minute and, if
 * `admin-saas` does not respond, goes on with the last one it knew (a failure of that service does not stop a business that is already working).
 *
 * A quantity with an `extraUnitPrice` is a SOFT limit: going over is allowed and the extra units are billed with the next monthly charge. Without a price it is HARD: the 409.
 */
export type EntitlementKey =
  | 'branches'
  | 'resources'
  | 'appointments_per_month'
  | 'unbranded_page'
  | 'branch_managers'
  | 'online_payments'
  | 'reports'
  | 'group_sessions';

/** The states of a subscription in which the business may use the platform: it is paying, or in its days of grace */
export const SUBSCRIPTION_USABLE_STATUSES: readonly string[] = ['active', 'past_due'];

export interface TenantEntitlementsView {
  tenantId: string;
  planCode: string;
  planName: string;
  /** `active`, `past_due`, `suspended`, `cancelled`… (see `SUBSCRIPTION_USABLE_STATUSES`) */
  status: string;
  /** Where the current billing period starts (ISO): what a quota "per month" counts from */
  periodStart: string;
  capabilities: PublicPlanCapabilityView[];
  /** The extra units the owner already confirmed (and paid), by capability: a quantity with `confirmExtra` allows its limit PLUS these */
  confirmedExtras?: Partial<Record<EntitlementKey, number>>;
}

/** The usage of a business that `admin-saas` bills beyond the plan, by capability key (the quantities each owner service counts) */
export type TenantUsage = Partial<Record<EntitlementKey, number>>;

export const ENTITLEMENT_ERRORS = {
  LIMIT_REACHED: 'plan.error.limit_reached',
  /** The limit is soft but each extra unit has to be confirmed first (its price and what is charged today): 409 with `capability`, `limit` and `extraUnitPrice` */
  EXTRA_CONFIRMATION_REQUIRED: 'plan.error.extra_confirmation_required',
  NOT_INCLUDED: 'plan.error.not_included',
  NO_SUBSCRIPTION: 'plan.error.no_subscription',
  INACTIVE: 'plan.error.subscription_inactive',
  UNAVAILABLE: 'plan.error.unavailable',
} as const;

export type QuantityVerdict = { allowed: true; extra: boolean } | { allowed: false; limit: number; confirmExtra?: { unitPrice: number } };

const hasExtraPrice = (capability: PublicPlanCapabilityView): boolean => capability.extraUnitPrice != null && Number(capability.extraUnitPrice) > 0;

/**
 * Whether one more unit fits: `current` is how many there are now. A soft limit allows going over (`extra: true`); an unlimited one never says no. A soft limit that needs the owner's
 * confirmation (`confirmExtra`) allows the limit plus the extra units already confirmed, and says no (with the price) beyond that: the screen asks, the owner confirms and pays, and the
 * request is made again.
 */
export function quantityVerdict(view: TenantEntitlementsView, key: EntitlementKey, current: number): QuantityVerdict {
  const capability = view.capabilities.find((candidate) => candidate.key === key);
  if (!capability || capability.kind !== 'quantity') {
    return { allowed: false, limit: 0 };
  }
  if (capability.unlimited) {
    return { allowed: true, extra: false };
  }
  const limit = Number(capability.value ?? 0);
  if (current + 1 <= limit) {
    return { allowed: true, extra: false };
  }
  if (!hasExtraPrice(capability)) {
    return { allowed: false, limit };
  }
  if (!capability.confirmExtra) {
    return { allowed: true, extra: true };
  }
  const confirmed = Math.max(0, Number(view.confirmedExtras?.[key] ?? 0));
  return current + 1 <= limit + confirmed ? { allowed: true, extra: true } : { allowed: false, limit: limit + confirmed, confirmExtra: { unitPrice: Number(capability.extraUnitPrice) } };
}

/**
 * The answer when counting is not needed, or null when it is. Counting is a query, so it is only done when the answer depends on it: an UNLIMITED quantity and a SOFT one (the extra unit has a
 * price: it is allowed and billed, whatever the count) always say yes, and a quantity the plan does not have, or has with zero units and no extras, always says no. Only a firm limit with
 * room to count needs `current`.
 */
export function quantityVerdictWithoutCount(view: TenantEntitlementsView, key: EntitlementKey): QuantityVerdict | null {
  const capability = view.capabilities.find((candidate) => candidate.key === key);
  if (!capability || capability.kind !== 'quantity') {
    return { allowed: false, limit: 0 };
  }
  if (capability.unlimited) {
    return { allowed: true, extra: false };
  }
  if (hasExtraPrice(capability) && !capability.confirmExtra) {
    return { allowed: true, extra: false };
  }
  // A priced extra that has to be confirmed depends on how many there are (and how many were confirmed), so it is counted
  if (hasExtraPrice(capability)) {
    return null;
  }
  return Number(capability.value ?? 0) <= 0 ? { allowed: false, limit: 0 } : null;
}

export function isToggleEnabled(view: TenantEntitlementsView, key: EntitlementKey): boolean {
  const capability = view.capabilities.find((candidate) => candidate.key === key);
  return capability?.kind === 'toggle' && capability.enabled === true;
}

/** How a service asks `admin-saas`: the client of that service (it extends `BaseServiceClient`) implements it */
export type EntitlementsFetcher = (tenantId: string) => Promise<TenantEntitlementsView | null>;

const FRESH_MS = 60_000;

export class EntitlementsGate {
  private readonly cache = new Map<string, { view: TenantEntitlementsView; freshUntil: number }>();

  constructor(
    private readonly fetch: EntitlementsFetcher,
    private readonly now: () => number = Date.now,
  ) {}

  /** The entitlements of a business. @throws 403 when it has no subscription or it is not usable; 503 when they cannot be known at all */
  async get(tenantId: string): Promise<TenantEntitlementsView> {
    return (await this.resolve(tenantId, false)).view;
  }

  /** `cached` says the answer came from the memory of the gate and not from `admin-saas` just now */
  private async resolve(tenantId: string, fresh: boolean): Promise<{ view: TenantEntitlementsView; cached: boolean }> {
    const known = this.cache.get(tenantId);
    if (!fresh && known && known.freshUntil > this.now()) {
      return { view: this.usable(known.view), cached: true };
    }
    let view: TenantEntitlementsView | null;
    try {
      view = await this.fetch(tenantId);
    } catch {
      if (known) {
        // admin-saas does not answer: the last answer holds, and it is asked again in 10 seconds
        known.freshUntil = this.now() + 10_000;
        return { view: this.usable(known.view), cached: true };
      }
      throw new ServiceUnavailableException(ENTITLEMENT_ERRORS.UNAVAILABLE);
    }
    if (!view) {
      this.cache.delete(tenantId);
      throw new ForbiddenException(ENTITLEMENT_ERRORS.NO_SUBSCRIPTION);
    }
    this.cache.set(tenantId, { view, freshUntil: this.now() + FRESH_MS });
    return { view: this.usable(view), cached: false };
  }

  /**
   * Lets one more unit happen or throws. `current` is how many there are now, or a function that counts them: it is called ONLY when the answer depends on the count (a firm limit with
   * room), so a plan with unlimited or priced-extra units never pays for the query. Returns whether it goes over the plan (and will be billed as extra: not known without counting, so
   * `false` there; the renewal counts what was used).
   */
  async assertCanAdd(tenantId: string, key: EntitlementKey, current: number | ((view: TenantEntitlementsView) => Promise<number>)): Promise<{ extra: boolean }> {
    const judge = async (view: TenantEntitlementsView): Promise<QuantityVerdict> =>
      quantityVerdictWithoutCount(view, key) ?? quantityVerdict(view, key, typeof current === 'number' ? current : await current(view));

    const first = await this.resolve(tenantId, false);
    let verdict = await judge(first.view);
    if (!verdict.allowed && first.cached) {
      // A "no" from the memory of the gate may be old (the owner just upgraded the plan or confirmed an extra unit): it is asked again to admin-saas before refusing. Only the refusals
      // pay for this, and a cached "yes" is never doubted.
      verdict = await judge((await this.resolve(tenantId, true)).view);
    }
    if (!verdict.allowed) {
      if (verdict.confirmExtra) {
        throw new ConflictException({ message: ENTITLEMENT_ERRORS.EXTRA_CONFIRMATION_REQUIRED, capability: key, limit: verdict.limit, extraUnitPrice: verdict.confirmExtra.unitPrice });
      }
      throw new ConflictException({ message: ENTITLEMENT_ERRORS.LIMIT_REACHED, capability: key, limit: verdict.limit });
    }
    return { extra: verdict.extra };
  }

  /** Lets a feature of the plan be used or throws a 403 */
  async assertIncluded(tenantId: string, key: EntitlementKey): Promise<void> {
    const first = await this.resolve(tenantId, false);
    if (isToggleEnabled(first.view, key)) {
      return;
    }
    // Same as the quantities: a refusal from the memory of the gate is checked again before it stands (the owner may have upgraded a moment ago)
    if (first.cached && isToggleEnabled((await this.resolve(tenantId, true)).view, key)) {
      return;
    }
    throw new ForbiddenException({ message: ENTITLEMENT_ERRORS.NOT_INCLUDED, capability: key });
  }

  async isIncluded(tenantId: string, key: EntitlementKey): Promise<boolean> {
    return isToggleEnabled(await this.get(tenantId), key);
  }

  private usable(view: TenantEntitlementsView): TenantEntitlementsView {
    if (!SUBSCRIPTION_USABLE_STATUSES.includes(view.status)) {
      throw new ForbiddenException(ENTITLEMENT_ERRORS.INACTIVE);
    }
    return view;
  }
}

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
}

/** The usage of a business that `admin-saas` bills beyond the plan, by capability key (the quantities each owner service counts) */
export type TenantUsage = Partial<Record<EntitlementKey, number>>;

export const ENTITLEMENT_ERRORS = {
  LIMIT_REACHED: 'plan.error.limit_reached',
  NOT_INCLUDED: 'plan.error.not_included',
  NO_SUBSCRIPTION: 'plan.error.no_subscription',
  INACTIVE: 'plan.error.subscription_inactive',
  UNAVAILABLE: 'plan.error.unavailable',
} as const;

export type QuantityVerdict = { allowed: true; extra: boolean } | { allowed: false; limit: number };

/** Whether one more unit fits: `current` is how many there are now. A soft limit allows going over (`extra: true`); an unlimited one never says no. */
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
  return capability.extraUnitPrice != null && Number(capability.extraUnitPrice) > 0 ? { allowed: true, extra: true } : { allowed: false, limit };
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
  if (capability.extraUnitPrice != null && Number(capability.extraUnitPrice) > 0) {
    return { allowed: true, extra: false };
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
    const known = this.cache.get(tenantId);
    if (known && known.freshUntil > this.now()) {
      return this.usable(known.view);
    }
    let view: TenantEntitlementsView | null;
    try {
      view = await this.fetch(tenantId);
    } catch {
      if (known) {
        // admin-saas does not answer: the last answer holds, and it is asked again in 10 seconds
        known.freshUntil = this.now() + 10_000;
        return this.usable(known.view);
      }
      throw new ServiceUnavailableException(ENTITLEMENT_ERRORS.UNAVAILABLE);
    }
    if (!view) {
      this.cache.delete(tenantId);
      throw new ForbiddenException(ENTITLEMENT_ERRORS.NO_SUBSCRIPTION);
    }
    this.cache.set(tenantId, { view, freshUntil: this.now() + FRESH_MS });
    return this.usable(view);
  }

  /**
   * Lets one more unit happen or throws. `current` is how many there are now, or a function that counts them: it is called ONLY when the answer depends on the count (a firm limit with
   * room), so a plan with unlimited or priced-extra units never pays for the query. Returns whether it goes over the plan (and will be billed as extra: not known without counting, so
   * `false` there; the renewal counts what was used).
   */
  async assertCanAdd(tenantId: string, key: EntitlementKey, current: number | ((view: TenantEntitlementsView) => Promise<number>)): Promise<{ extra: boolean }> {
    const view = await this.get(tenantId);
    const verdict = quantityVerdictWithoutCount(view, key) ?? quantityVerdict(view, key, typeof current === 'number' ? current : await current(view));
    if (!verdict.allowed) {
      throw new ConflictException({ message: ENTITLEMENT_ERRORS.LIMIT_REACHED, capability: key, limit: verdict.limit });
    }
    return { extra: verdict.extra };
  }

  /** Lets a feature of the plan be used or throws a 403 */
  async assertIncluded(tenantId: string, key: EntitlementKey): Promise<void> {
    if (!isToggleEnabled(await this.get(tenantId), key)) {
      throw new ForbiddenException({ message: ENTITLEMENT_ERRORS.NOT_INCLUDED, capability: key });
    }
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

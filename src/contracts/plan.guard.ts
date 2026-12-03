import { CanActivate, ExecutionContext, Inject, Injectable, Type, UseGuards } from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import { EntitlementKey, EntitlementsGate, TenantEntitlementsView } from './entitlements.contract';

/** The `EntitlementsGate` of the service: each service provides it with this token (its client to `admin-saas` builds it) */
export const ENTITLEMENTS_GATE = 'ENTITLEMENTS_GATE';

/**
 * Counts what the business has of a limited quantity right now (branches, team members…). A provider of the service; `PlanLimit` names its class. `plan` is what the plan allows now
 * (a quota "per month" counts from `plan.periodStart`).
 */
export interface PlanUsageCounter {
  count(tenantId: string, request: any, plan: TenantEntitlementsView): Promise<number>;
}

export interface PlanRuleOptions {
  /** Where the business is in the request. By default the one of the user of the token; an internal route (API key) says it: `(request) => request.body.tenantId` */
  tenant?: (request: any) => string | undefined;
  /**
   * The rule applies only to some requests (group sessions only when the service has more than one seat): `(request) => request.body.capacity > 1`. It may look at the database through
   * `modules.get(Repository, { strict: false })` (a service that already is a group session may be edited whatever the plan says).
   */
  when?: (request: any, modules: ModuleRef) => boolean | Promise<boolean>;
}

interface PlanRule extends PlanRuleOptions {
  feature?: EntitlementKey;
  quantity?: { key: EntitlementKey; counter: Type<PlanUsageCounter> };
}

const PLAN_RULES = 'planRules';
/** Where Nest keeps the guards of a route (`@UseGuards`) */
const GUARDS_METADATA = '__guards__';

/** Adds a rule to the route (a route may have several: a branch needs room for one more and, with a manager, the feature) and the guard that applies them, once */
function addRule(rule: PlanRule): MethodDecorator {
  return (target, propertyKey, descriptor) => {
    const handler = descriptor.value as object;
    Reflect.defineMetadata(PLAN_RULES, [...(Reflect.getMetadata(PLAN_RULES, handler) ?? []), rule], handler);
    const guards: unknown[] = Reflect.getMetadata(GUARDS_METADATA, handler) ?? [];
    if (!guards.includes(PlanGuard)) {
      UseGuards(PlanGuard)(target, propertyKey, descriptor);
    }
  };
}

/**
 * Enforces the plan of the business on a route. Before the handler runs, `PlanGuard` asks the `EntitlementsGate`:
 * - `@PlanFeature('reports')`: the plan must include the feature (403 `plan.error.not_included`).
 * - `@PlanLimit('branches', BranchCounter)`: the business must be able to have one more (409 `plan.error.limit_reached`, with the capability and the limit). A quantity with a price per extra unit
 *   is a soft limit: it lets the unit happen and the extra is billed with the next charge.
 * The guard comes with the decorator: nothing else to register. It runs after the guards of the app (token, roles), so the tenant is known.
 */
export const PlanFeature = (key: EntitlementKey, options: PlanRuleOptions = {}): MethodDecorator => addRule({ feature: key, ...options });

export const PlanLimit = (key: EntitlementKey, counter: Type<PlanUsageCounter>, options: PlanRuleOptions = {}): MethodDecorator => addRule({ quantity: { key, counter }, ...options });

@Injectable()
export class PlanGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly modules: ModuleRef,
    @Inject(ENTITLEMENTS_GATE) private readonly gate: EntitlementsGate,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rules = this.reflector.get<PlanRule[] | undefined>(PLAN_RULES, context.getHandler());
    if (!rules?.length) {
      return true;
    }
    const request = context.switchToHttp().getRequest();
    for (const rule of rules) {
      if (rule.when && !(await rule.when(request, this.modules))) {
        continue;
      }
      const tenantId = (rule.tenant ? rule.tenant(request) : request.user?.tenantId) as string | undefined;
      if (!tenantId) {
        // No business to ask about: another guard owns that failure (the token, the roles)
        continue;
      }
      if (rule.feature) {
        await this.gate.assertIncluded(tenantId, rule.feature);
      }
      if (rule.quantity) {
        // The counter is a query: the gate only calls it when the answer depends on it (a firm limit with room), never for an unlimited or priced-extra quantity
        const counter = this.modules.get(rule.quantity.counter, { strict: false });
        await this.gate.assertCanAdd(tenantId, rule.quantity.key, (view) => counter.count(tenantId, request, view));
      }
    }
    return true;
  }
}

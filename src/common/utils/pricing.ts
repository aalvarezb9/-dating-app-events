/**
 * What a booking costs: the base price of the service (at its branch), the price rule of the time it starts in (a different price or a surcharge from certain
 * hours: the lights of a court after 6 PM) and the extras the customer chose (a ball for a court). One pure function, used by `user` to quote and to announce the
 * request and by `schedule` (the arbiter) to compute it again from its own copy of the catalog: both must agree to the cent.
 *
 * Cost: bounded by the limits of a service (10 extras, 10 rules, 10 of each extra), not by anything that grows with the data: one pass over the rules until one covers the
 * start, and the extras go through a map built once.
 */

export type PriceRuleDay = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';

/** An extra a service offers, optional for the customer, with its own price */
export interface ServiceExtra {
  id: string;
  name: string;
  /** The price of ONE */
  price: number;
  /** An inactive extra is kept (past appointments carry their own copy) but cannot be chosen */
  isActive?: boolean;
  /** How many of it one booking can take (two balls); absent = 1 */
  maxQuantity?: number;
}

/**
 * A price by time band. It applies when the booking STARTS inside it (`from` inclusive, `to` exclusive, local time of the business; `to` may be '24:00')
 * on one of its days. `price` replaces the base price; `surcharge` is added to it. Exactly one of them is set.
 *
 * Where a branch charges its own price (not the one of the service) a `price` rule keeps its INTENT, not its amount: the branch takes the same difference the rule
 * makes over the price of the service (the lights add L 200 to the service, so they add L 200 to the branch too).
 */
export interface PriceRule {
  id: string;
  /** Free text the owner reads ("Con luz"); shown in the breakdown */
  label?: string | null;
  days: PriceRuleDay[];
  from: string;
  to: string;
  price?: number | null;
  surcharge?: number | null;
}

/** How a total is made up; stored with the appointment so what the customer saw is what it keeps */
export interface PriceBreakdown {
  /** The base price of the service at its branch, before any rule */
  base: number;
  /** The rule that applied (the first one of the list that matches the start), or null */
  rule: { id: string; label: string | null; kind: 'price' | 'surcharge'; amount: number } | null;
  /** The base after the rule */
  adjustedBase: number;
  /** What was added: `price` is the price of one, `quantity` how many (absent in a breakdown saved before quantities existed: 1) */
  extras: Array<{ id: string; name: string; price: number; quantity?: number }>;
  /** What it costs before taxes: the base after the rule, plus the extras. Absent in a breakdown saved before taxes existed (then `total` is it) */
  subtotal?: number;
  /** The taxes of the business, each its percentage of the subtotal (they are added on top, none is taken from another). Absent before taxes existed: none */
  taxes?: Array<{ id: string; name: string; percentage: number; amount: number }>;
  /** What the customer pays: the subtotal plus the taxes */
  total: number;
}

/** A tax of a business: a name and the percentage of the cost it adds ("ISV", 15). The owner keeps the list; every booking applies the active ones to its subtotal */
export interface TaxEntry {
  id: string;
  name: string;
  /** 0 < percentage <= 100, at most two decimals */
  percentage: number;
  /** An inactive tax is kept but not applied (the appointments already made keep the taxes they were made with) */
  isActive?: boolean;
}

/**
 * The extras and the time bands a service has where it is booked. A branch may have its OWN lists for a service it offers: `null` or absent = it inherits the ones of the service,
 * a list (even an empty one: "none here") REPLACES them at that branch. A service's own change reaches the branches that inherit it.
 */
export interface PricingOverride {
  extras?: ServiceExtra[] | null;
  priceRules?: PriceRule[] | null;
}

export interface ResolvedPricing {
  extras: ServiceExtra[];
  rules: PriceRule[];
  /**
   * The rules are the branch's own: their price is the price of the branch itself, not a difference to apply over the one of the service. Pass `serviceBasePrice` to `priceBooking` only when
   * this is false (the inherited rules keep their intent at a branch that has its own base price).
   */
  ownRules: boolean;
}

/** What applies at a branch: its own lists where it has them, the ones of the service where it does not. Constant work */
export function pricingOf(service: PricingOverride, offer?: PricingOverride | null): ResolvedPricing {
  const ownRules = Array.isArray(offer?.priceRules);
  return {
    extras: (Array.isArray(offer?.extras) ? offer?.extras : service.extras) ?? [],
    rules: (ownRules ? offer?.priceRules : service.priceRules) ?? [],
    ownRules,
  };
}

export interface PriceBookingInput {
  /** What the service costs where it is booked: the price of the branch, or the one of the service */
  basePrice: number;
  /** The price of the service itself; given when it can differ from `basePrice` (a branch with its own price), so a `price` rule can keep its intent there */
  serviceBasePrice?: number | null;
  rules?: PriceRule[] | null;
  extras?: ServiceExtra[] | null;
  /** The extras the customer chose; an id repeated is a quantity (`['ball', 'ball']` = two) */
  extraIds?: string[] | null;
  /** The taxes of the business: each active one is its percentage of the subtotal and is added to it */
  taxes?: TaxEntry[] | null;
  /** The start of the booking */
  scheduledAt: Date;
  /** IANA zone of the business: the hours of a rule are read in it */
  timeZone: string;
}

const WEEKDAYS: PriceRuleDay[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const cents = (value: number): number => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

/** 'HH:mm' (or '24:00') as minutes since midnight; NaN when it is not one */
export function minutesOfClock(value: string): number {
  const match = /^([01]\d|2[0-3]|24):([0-5]\d)$/.exec(value ?? '');
  if (!match) {
    return Number.NaN;
  }
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes > 24 * 60 ? Number.NaN : minutes;
}

/** The weekday and the minutes since midnight of an instant in a time zone */
export function localClock(at: Date, timeZone: string): { day: PriceRuleDay; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  const day = part('weekday').toLowerCase() as PriceRuleDay;
  return { day: WEEKDAYS.includes(day) ? day : 'monday', minutes: Number(part('hour')) * 60 + Number(part('minute')) };
}

/** The first rule of the list that covers the start of the booking, or null */
export function ruleAt(rules: PriceRule[] | null | undefined, scheduledAt: Date, timeZone: string): PriceRule | null {
  if (!rules?.length) {
    return null;
  }
  const { day, minutes } = localClock(scheduledAt, timeZone);
  return rules.find((rule) => rule.days.includes(day) && minutes >= minutesOfClock(rule.from) && minutes < minutesOfClock(rule.to)) ?? null;
}

/**
 * The price breakdown of a booking, and the extras that were asked for but cannot be given: the service does not offer them (or no longer does) or more of them than
 * one booking can take (`maxQuantity`). An id is listed once however many times it is over the limit.
 */
export function priceBooking(input: PriceBookingInput): { breakdown: PriceBreakdown; unknownExtraIds: string[] } {
  const base = cents(input.basePrice);
  const rule = ruleAt(input.rules, input.scheduledAt, input.timeZone);

  let adjustedBase = base;
  let applied: PriceBreakdown['rule'] = null;
  if (rule) {
    const kind = rule.price != null ? 'price' : 'surcharge';
    const amount = cents(kind === 'price' ? Number(rule.price) : Number(rule.surcharge ?? 0));
    if (kind === 'surcharge') {
      adjustedBase = cents(base + amount);
    } else {
      // A branch with its own price takes the difference the rule makes over the price of the service, not the absolute price of the rule
      const own = input.serviceBasePrice != null && cents(input.serviceBasePrice) !== base;
      adjustedBase = own ? cents(Math.max(0, base + (amount - cents(input.serviceBasePrice as number)))) : amount;
    }
    applied = { id: rule.id, label: rule.label ?? null, kind, amount };
  }

  // How many of each the customer asked for, and what is on offer, each by id once
  const asked = new Map<string, number>();
  for (const id of input.extraIds ?? []) {
    asked.set(id, (asked.get(id) ?? 0) + 1);
  }
  const offered = new Map<string, ServiceExtra>();
  for (const extra of input.extras ?? []) {
    if (extra.isActive !== false) {
      offered.set(extra.id, extra);
    }
  }

  const unknownExtraIds: string[] = [];
  const extras: PriceBreakdown['extras'] = [];
  for (const [id, quantity] of asked) {
    const extra = offered.get(id);
    if (!extra || quantity > Math.max(1, extra.maxQuantity ?? 1)) {
      unknownExtraIds.push(id);
      continue;
    }
    extras.push({ id, name: extra.name, price: cents(extra.price), quantity });
  }

  const subtotal = cents(adjustedBase + extras.reduce((sum, extra) => sum + extra.price * (extra.quantity ?? 1), 0));

  // Each active tax is its percentage of the whole subtotal (not of another tax), rounded to the cent on its own: the lines the customer reads add up to the total
  const taxes = (input.taxes ?? [])
    .filter((tax) => tax.isActive !== false && Number(tax.percentage) > 0)
    .map((tax) => ({ id: tax.id, name: tax.name, percentage: Number(tax.percentage), amount: cents((subtotal * Number(tax.percentage)) / 100) }));
  const total = cents(subtotal + taxes.reduce((sum, tax) => sum + tax.amount, 0));

  return { breakdown: { base, rule: applied, adjustedBase, extras, subtotal, taxes, total }, unknownExtraIds };
}

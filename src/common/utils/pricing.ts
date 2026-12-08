/**
 * What a booking costs: the base price of the service (at its branch), the price rule of the time it starts in (a different price or a surcharge from certain
 * hours: the lights of a court after 6 PM) and the extras the customer chose (a ball for a court). One pure function, used by `user` to quote and to announce the
 * request and by `schedule` (the arbiter) to compute it again from its own copy of the catalog: both must agree to the cent.
 */

export type PriceRuleDay = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';

/** An extra a service offers, optional for the customer, with its own price */
export interface ServiceExtra {
  id: string;
  name: string;
  price: number;
  /** An inactive extra is kept (past appointments carry their own copy) but cannot be chosen */
  isActive?: boolean;
}

/**
 * A price by time band. It applies when the booking STARTS inside it (`from` inclusive, `to` exclusive, local time of the business; `to` may be '24:00')
 * on one of its days. `price` replaces the base price; `surcharge` is added to it. Exactly one of them is set.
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
  extras: Array<{ id: string; name: string; price: number }>;
  total: number;
}

export interface PriceBookingInput {
  basePrice: number;
  rules?: PriceRule[] | null;
  extras?: ServiceExtra[] | null;
  /** The extras the customer chose */
  extraIds?: string[] | null;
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

/** The price breakdown of a booking, and the extras that were asked for but the service does not offer (or no longer offers) */
export function priceBooking(input: PriceBookingInput): { breakdown: PriceBreakdown; unknownExtraIds: string[] } {
  const base = cents(input.basePrice);
  const rule = ruleAt(input.rules, input.scheduledAt, input.timeZone);

  let adjustedBase = base;
  let applied: PriceBreakdown['rule'] = null;
  if (rule) {
    const kind = rule.price != null ? 'price' : 'surcharge';
    const amount = cents(kind === 'price' ? Number(rule.price) : Number(rule.surcharge ?? 0));
    adjustedBase = cents(kind === 'price' ? amount : base + amount);
    applied = { id: rule.id, label: rule.label ?? null, kind, amount };
  }

  const offered = (input.extras ?? []).filter((extra) => extra.isActive !== false);
  const wanted = [...new Set(input.extraIds ?? [])];
  const unknownExtraIds = wanted.filter((id) => !offered.some((extra) => extra.id === id));
  const extras = offered.filter((extra) => wanted.includes(extra.id)).map((extra) => ({ id: extra.id, name: extra.name, price: cents(extra.price) }));

  const total = cents(adjustedBase + extras.reduce((sum, extra) => sum + extra.price, 0));
  return { breakdown: { base, rule: applied, adjustedBase, extras, total }, unknownExtraIds };
}

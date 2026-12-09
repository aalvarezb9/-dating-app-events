/**
 * The templates the notifications service can render, with the data each one needs.
 *
 * It is the contract between whoever asks for a notification and whoever renders it: asking for
 * `APPOINTMENT_CONFIRMED` without `startsAt` does not compile. Dates travel as ISO strings and the
 * template formats them in the time zone of the business (`timezone`).
 *
 * To add a template: add its key and data here, write `templates/<locale>/<KEY>.hbs` in
 * backend-dating-notifications (a test fails if a key has no file), and emit it.
 */
/**
 * What the price of an appointment says in an email, already written as text in the currency of the service (a template cannot call a function). Every one is optional: an
 * appointment from before the breakdown, or of a business that shows no prices, has none, and the email says nothing about money.
 */
export interface AppointmentPriceText {
  /** The time band that applied, as a line: "Con luz: L 1,000.00" (or "Con luz: + L 200.00" for a surcharge) */
  priceBand?: string;
  /** The extras chosen, as a line: "Balón × 2: L 100.00, Chalecos: L 30.00" */
  priceExtras?: string;
  /** The taxes, as a line: "ISV 15%: L 127.50, Turismo 4%: L 34.00" */
  priceTaxes?: string;
  /** What it costs, taxes included: "L 1,011.50" */
  priceTotal?: string;
}

export interface NotificationTemplateCatalog {
  /** Confirm the email of a new account. `link` carries the token: mark it as sensitive. */
  EMAIL_VERIFICATION: { name?: string; link: string; expiresAt: string };

  /** The second factor of a super administrator's login. `code` is a secret: mark it as sensitive. */
  ADMIN_LOGIN_CODE: { name?: string; code: string; expiresAt: string };

  /** Invites a super administrator to choose their password. `link` carries the token: mark it as sensitive. */
  ADMIN_INVITATION: { name?: string; invitedBy?: string; link: string; expiresAt: string };

  /** Invites a person the owner named as manager of a branch to choose their password. `link` carries the token: mark it as sensitive. */
  MANAGER_INVITATION: { name?: string; businessName: string; link: string; expiresAt: string };

  /** The personal link of an appointment (see it, move it, cancel it, pay it). `link` carries the token. */
  APPOINTMENT_ACCESS_LINK: AppointmentPriceText & {
    attendeeName?: string;
    businessName: string;
    /** The branch where it takes place and its address, written as a line (only for a business that has more than one branch) */
    branchName?: string;
    branchAddress?: string;
    serviceName: string;
    startsAt: string;
    timezone: string;
    link: string;
  };

  APPOINTMENT_CONFIRMED: AppointmentPriceText & {
    attendeeName?: string;
    businessName: string;
    branchName?: string;
    branchAddress?: string;
    serviceName: string;
    startsAt: string;
    timezone: string;
    /** "More details": the personal link of the appointment */
    link?: string;
  };

  APPOINTMENT_CANCELLED: {
    attendeeName?: string;
    businessName: string;
    branchName?: string;
    branchAddress?: string;
    serviceName: string;
    startsAt: string;
    timezone: string;
    /** Who cancelled it, so the text can say "the business cancelled" or "you cancelled" */
    cancelledBy: 'business' | 'customer' | 'system';
    reason?: string;
    /** 0-100; only when something paid is owed back */
    refundPercentage?: number;
  };

  APPOINTMENT_RESCHEDULED: AppointmentPriceText & {
    attendeeName?: string;
    businessName: string;
    branchName?: string;
    branchAddress?: string;
    serviceName: string;
    previousStartsAt: string;
    startsAt: string;
    timezone: string;
    link?: string;
  };

  APPOINTMENT_REMINDER: AppointmentPriceText & {
    attendeeName?: string;
    businessName: string;
    branchName?: string;
    branchAddress?: string;
    serviceName: string;
    startsAt: string;
    timezone: string;
    /** "More details": the personal link of the appointment */
    link?: string;
  };

  /** The owner rejected the proof of a bank transfer; the customer gets a new window to send another one */
  PAYMENT_PROOF_REJECTED: {
    attendeeName?: string;
    businessName: string;
    serviceName: string;
    reason: string;
    /** When the new window to pay ends */
    reservationExpiresAt?: string;
    timezone: string;
    link?: string;
  };

  /**
   * The platform approved the business: its owner can sign in (auth, `BUSINESS_REQUEST_APPROVED`). `loginUrl` is where the button of the email leads: the
   * login of the panel of the owner IN THE ENVIRONMENT that sent it (local, dev or prod: `app.<environment>.usebookly.app/login`), so it is always given.
   */
  BUSINESS_APPROVED: { ownerName?: string; businessName?: string; loginUrl: string };

  /** The platform rejected the business; `reason` is what the owner is told */
  BUSINESS_REJECTED: { ownerName?: string; businessName?: string; reason?: string };

  /** The business was suspended: its sessions were closed */
  BUSINESS_SUSPENDED: { ownerName?: string; businessName?: string; reason?: string };

  /** A suspended business is active again */
  BUSINESS_REACTIVATED: { ownerName?: string; businessName?: string };

  /** The monthly charge of the plan failed: the owner has `graceDays` days to pay, with `link` (the payment page) when there is one */
  SUBSCRIPTION_PAYMENT_FAILED: { ownerName?: string; planName: string; graceDays: number; link?: string };
}

export type NotificationTemplateKey = keyof NotificationTemplateCatalog;

/** `{ key: 'APPOINTMENT_CONFIRMED', data: {...} }` with the data of that very template */
export type TypedTemplate = {
  [K in NotificationTemplateKey]: { key: K; data: NotificationTemplateCatalog[K]; locale?: string };
}[NotificationTemplateKey];

/** The keys of the catalog, for the checks that every key has a file (the catalog is an interface: no runtime list) */
export const NOTIFICATION_TEMPLATE_KEYS: readonly NotificationTemplateKey[] = [
  'EMAIL_VERIFICATION',
  'ADMIN_LOGIN_CODE',
  'ADMIN_INVITATION',
  'MANAGER_INVITATION',
  'APPOINTMENT_ACCESS_LINK',
  'APPOINTMENT_CONFIRMED',
  'APPOINTMENT_CANCELLED',
  'APPOINTMENT_RESCHEDULED',
  'APPOINTMENT_REMINDER',
  'PAYMENT_PROOF_REJECTED',
  'BUSINESS_APPROVED',
  'BUSINESS_REJECTED',
  'BUSINESS_SUSPENDED',
  'BUSINESS_REACTIVATED',
  'SUBSCRIPTION_PAYMENT_FAILED',
];

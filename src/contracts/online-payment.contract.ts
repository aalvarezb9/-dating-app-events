/**
 * Contracts of the online payments (event version 1).
 *
 * Emitted by backend-dating-payments, which talks to the payment provider (n1co) with the credentials of each business: the money goes straight to
 * the account of the business and never through the platform. backend-dating-schedule is still who decides about the appointment: it confirms it
 * when the payment is captured and asks for the money back when the appointment is cancelled.
 */

/** The currencies the platform knows. A provider charges in ONE of them (n1co: always `USD`); what a customer is SHOWN is presentation and does not change what is charged. */
export const PAYMENT_CURRENCIES = ['USD', 'HNL'] as const;
export type PaymentCurrency = (typeof PAYMENT_CURRENCIES)[number];

/** PAYMENT_CAPTURED: the provider confirmed (the amount and the currency were checked against what was asked) */
export interface PaymentCapturedData {
  intentId: string;
  tenantId: string;
  appointmentId: string;
  amount: number;
  currency: PaymentCurrency;
  providerKey: string;
  /** The order at the provider: schedule keeps it as the reference of the payment */
  providerOrderId: string;
  capturedAt: string;
}

/** PAYMENT_REFUND_REQUESTED: give the whole payment back. The provider decides whether it proceeds. */
export interface PaymentRefundRequestedData {
  tenantId: string;
  appointmentId: string;
  /** Why: the provider receives it as the reason of the cancellation */
  reason: 'appointment_cancelled' | 'payment_after_expiry';
}

/** PAYMENT_REFUND_COMPLETED: the provider gave the payment back in full */
export interface PaymentRefundCompletedData {
  intentId: string;
  tenantId: string;
  appointmentId: string;
  amount: number;
  currency: PaymentCurrency;
  providerKey: string;
  refundedAt: string;
}

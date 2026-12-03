import { createHmac, timingSafeEqual } from 'crypto';
import { PaymentCurrency } from './online-payment.contract';

/**
 * Contracts for SaaS plan selection, promotional code validation, and platform subscription billing.
 */

export interface PublicPlanCapabilityView {
  key: string;
  kind: 'quantity' | 'toggle';
  enabled?: boolean;
  unlimited?: boolean;
  value?: number | null;
  extraUnitPrice?: number | null;
  /** The owner has to confirm each extra unit (and its price) before creating it: the unit is paid when confirmed, not found out at the renewal */
  confirmExtra?: boolean;
  /** The texts a visitor reads, set by the catalog of `admin-saas` so no screen has a list of capabilities of its own: a toggle's name, and for a quantity how it reads (`{n}` is the number) */
  publicLabel?: string;
  publicOne?: string;
  publicMany?: string;
  publicUnlimited?: string;
}

/** A plan offered on the landing page and during business sign-up */
export interface PublicPlanView {
  id: string;
  code: string;
  name: string;
  description: string;
  priceMonthly: number;
  currency: string;
  trialDays: number;
  sortOrder: number;
  features: string[];
  capabilities: PublicPlanCapabilityView[];
}

/** Read-only validation of a promotional code before the business has registered (consumes no seat) */
export interface PromoCodePreviewView {
  code: string;
  discountPercent: number;
  durationMonths: number;
  planCodes: string[];
}

/** SUBSCRIPTION_RENEWAL_DUE: emitted by admin-saas onto adm-events-<stage> and consumed by payments (`pay-subscriptionRenewal-<stage>`) */
export interface SubscriptionRenewalDueData {
  subscriptionId: string;
  tenantId: string;
  planCode: string;
  planName: string;
  /** Monotonic 1-based paid cycle index (idempotency key for charging) */
  cycleNumber: number;
  amount: number;
  currency: PaymentCurrency;
  ownerEmail: string;
  ownerName: string;
}

export interface SubscriptionCheckoutClaims {
  subscriptionId: string;
  tenantId: string;
  /** Epoch seconds when the checkout ticket expires */
  exp: number;
}

const TOKEN_PREFIX = 'subchk1';

/**
 * Signs a short-lived, domain-separated token that authorizes paying the initial cycle of a pending business subscription
 * before the owner has a login session. Never carries card or secret data.
 */
export function signSubscriptionCheckoutToken(
  claims: { subscriptionId: string; tenantId: string },
  secret: string,
  ttlSeconds = 30 * 60,
  nowMs: number = Date.now(),
): string {
  if (!secret || secret.length < 16) {
    throw new Error('Subscription checkout token secret must be at least 16 characters');
  }
  const payload: SubscriptionCheckoutClaims = {
    subscriptionId: claims.subscriptionId,
    tenantId: claims.tenantId,
    exp: Math.floor(nowMs / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', `bookly:subscription-checkout:${secret}`).update(`${TOKEN_PREFIX}.${body}`).digest('base64url');
  return `${TOKEN_PREFIX}.${body}.${sig}`;
}

/**
 * Verifies a subscription checkout token in constant time and checks its expiry. Returns null on any tampering or expiration.
 */
export function verifySubscriptionCheckoutToken(
  token: string,
  secret: string,
  nowMs: number = Date.now(),
): SubscriptionCheckoutClaims | null {
  if (!token || typeof token !== 'string' || !secret || secret.length < 16) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX || !parts[1] || !parts[2]) {
    return null;
  }
  const expected = createHmac('sha256', `bookly:subscription-checkout:${secret}`).update(`${TOKEN_PREFIX}.${parts[1]}`).digest();
  let received: Buffer;
  try {
    received = Buffer.from(parts[2], 'base64url');
  } catch {
    return null;
  }
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as SubscriptionCheckoutClaims;
    if (
      !parsed ||
      typeof parsed.subscriptionId !== 'string' ||
      typeof parsed.tenantId !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Math.floor(nowMs / 1000)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { createStripeCheckoutSession, getStripeClient } from './stripe';
import type Stripe from 'stripe';

type CheckoutSession=Pick<Stripe.Checkout.Session,'id'|'livemode'|'amount_total'|'currency'|'metadata'|'expires_at'|'status'|'url'>;
export type CheckoutGateway={
  create(input:Parameters<typeof createStripeCheckoutSession>[0]):Promise<CheckoutSession>;
  retrieve(id:string):Promise<CheckoutSession>;
};
const gateway:CheckoutGateway={create:createStripeCheckoutSession,async retrieve(id){
  const stripe=getStripeClient();
  if (!stripe) throw new Error('stripe_not_configured');
  return stripe.checkout.sessions.retrieve(id);
}};

export async function createD1StripeCheckout(
  db: D1BookingDatabase,
  input: { paymentId: string; parentId: string; appUrl: string; kind?: 'booking' | 'package' },
  provider:CheckoutGateway=gateway,
) {
  const table = input.kind === 'package' ? 'package_payment_records' : 'payments';
  const ownerColumn = input.kind === 'package' ? 'purchase_id' : 'booking_id';
  const key = process.env.STRIPE_SECRET_KEY?.trim() || '';
  if (!/^(sk|rk)_(test|live)_/.test(key)) throw new Error('stripe_not_configured');
  const live = /^(sk|rk)_live_/.test(key);
  if (live && process.env.STRIPE_PAYMENTS_LIVE_ENABLED !== 'true') throw new Error('stripe_live_locked');
  // Mark ownership before calling Stripe, including an indeterminate timeout.
  // /confirm must never turn an in-flight Stripe payment into a mock payment.
  const reserved = await db.prepare(`UPDATE ${table} SET payment_provider='stripe', stripe_livemode=?, updated_at=unixepoch(),
      stripe_checkout_first_attempt_at=coalesce(stripe_checkout_first_attempt_at,unixepoch())
    WHERE id=? AND parent_id=? AND status='pending' AND method='stripe_checkout'
      AND amount_satang>0 AND (stripe_livemode IS NULL OR stripe_livemode=?)
    RETURNING id, ${ownerColumn} AS bookingId, amount_satang AS amountSatang,
      stripe_checkout_session_id AS sessionId,stripe_checkout_first_attempt_at AS startedAt,unixepoch() AS now`)
    .bind(live ? 1 : 0, input.paymentId, input.parentId, live ? 1 : 0).first() as {
      id: string; bookingId: string; amountSatang: number; sessionId: string | null;startedAt:number;now:number;
    } | null;
  if (!reserved) throw new Error('payment_not_payable');
  // An unobserved create may already have succeeded. Stop before idempotency
  // retention can expire; retrieving a known session remains safe at any age.
  if (!reserved.sessionId && reserved.now-reserved.startedAt>=82800) throw new Error('stripe_checkout_reconciliation_required');
  const session = reserved.sessionId
    ? await provider.retrieve(reserved.sessionId)
    : await provider.create({
      amount: reserved.amountSatang / 100, bookingId: reserved.bookingId,
      paymentId: reserved.id, courseTitle: 'TutorFinder', studentName: '',
      appUrl: input.appUrl, idempotencyKey: `tutorfinder-checkout-${reserved.id}`,
      paymentKind: input.kind || 'booking',
      ...(input.kind === 'package' ? { successPath: `/packages/${encodeURIComponent(reserved.bookingId)}?checkout=returned`,
        cancelPath: `/packages/${encodeURIComponent(reserved.bookingId)}?checkout=cancelled` } : {}),
    });
  if (session.livemode !== live || session.amount_total !== reserved.amountSatang || session.currency !== 'thb'
    || session.metadata?.application !== 'tutorfinder' || session.metadata?.payment_id !== reserved.id
    || session.metadata?.payment_kind!==(input.kind||'booking') || session.metadata?.booking_id!==reserved.bookingId) {
    throw new Error('stripe_session_mismatch');
  }
  if (!Number.isSafeInteger(session.expires_at) || session.expires_at <= 0) throw new Error('stripe_session_mismatch');
  const saved = await db.prepare(`UPDATE ${table} SET stripe_checkout_session_id=?, stripe_checkout_expires_at=?, updated_at=unixepoch()
    WHERE id=? AND payment_provider='stripe' AND (stripe_checkout_session_id IS NULL OR stripe_checkout_session_id=?)`)
    .bind(session.id, session.expires_at, reserved.id, session.id).run();
  if (saved.meta.changes !== 1) throw new Error('stripe_session_conflict');
  if (session.status !== 'open' || !session.url) throw new Error('stripe_session_not_open');
  return { checkoutUrl: session.url, expiresAt: new Date(session.expires_at * 1000).toISOString() };
}

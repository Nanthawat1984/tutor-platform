import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { markD1PackagePaymentPaid } from '../d1-package-purchase';
import { markD1PaymentPaid } from '../bookings/d1-booking-payment';
import { reconcileD1StripeRefund } from './d1-stripe-refund-adjustments';
import { queueD1StripeRefundRecoveries } from './d1-stripe-recovery-queue';
import { recordD1StripeDispute } from './d1-stripe-dispute-state';
import { reconcileD1StripePackageRefund } from './d1-stripe-package-refund';
import { recordD1StripeRefundReceipt, type RefundReceipt } from './d1-stripe-refund-executor';
import { resolveD1CompletedCancellationRefund } from './d1-stripe-refund-reconciliation';
import { queueD1UnfulfillableCapture } from './d1-stripe-unfulfillable-capture';
import { recordD1StripeDisputeMovements } from './d1-stripe-dispute-movements';
import { getStripeClient } from './stripe';
import { reconcileD1StripeDisputeLoss } from './d1-stripe-dispute-adjustments';
import { queueD1UnfulfillablePackageCapture, resolveD1UnfulfillablePackageRefund } from './d1-stripe-package-capture';
import {verifyStripeSandboxAccount} from './stripe-sandbox-connection';

type StripeEventLike = {
  id: string;
  type: string;
  livemode?: boolean;
  created?: number;
  data?: { object?: Record<string, unknown> };
};

export async function processD1StripeEvent(db: D1BookingDatabase, event: StripeEventLike,
  dependencies:{verifyConnection?:(accountId:string)=>Promise<string>}={}) {
  const leaseToken = crypto.randomUUID();
  const claimed = await db.prepare(`
    INSERT INTO stripe_events (id, type, status, lease_token, lease_expires_at, attempts)
    VALUES (?, ?, 'processing', ?, unixepoch() + 600, 1)
    ON CONFLICT(id) DO UPDATE SET
      lease_token = excluded.lease_token,
      lease_expires_at = excluded.lease_expires_at,
      attempts = stripe_events.attempts + 1
    WHERE stripe_events.status = 'processing' AND stripe_events.lease_expires_at <= unixepoch()
    RETURNING id
  `).bind(event.id, event.type, leaseToken).first();
  if (!claimed) {
    const existing = await db.prepare('SELECT status FROM stripe_events WHERE id = ?')
      .bind(event.id).first() as { status?: string } | null;
    if (existing?.status === 'processed') return { ok: true, duplicate: true };
    // A concurrent worker owns the event. Non-2xx lets Stripe retry safely.
    throw new Error('stripe_event_in_progress');
  }
  try {
    const result = await applyD1StripeEvent(db, event,dependencies.verifyConnection??verifyStripeSandboxAccount);
    const finished = await db.prepare(`UPDATE stripe_events SET status = 'processed',
      processed_at = unixepoch(), lease_token = NULL, lease_expires_at = 0
      WHERE id = ? AND lease_token = ?`).bind(event.id, leaseToken).run();
    if (finished.meta.changes !== 1) throw new Error('stripe_event_lease_lost');
    return result;
  } catch (error) {
    await db.prepare(`UPDATE stripe_events SET lease_token = NULL, lease_expires_at = 0
      WHERE id = ? AND status = 'processing' AND lease_token = ?`)
      .bind(event.id, leaseToken).run();
    throw error;
  }
}

async function applyD1StripeEvent(db: D1BookingDatabase, event: StripeEventLike,verifyConnection:(accountId:string)=>Promise<string>) {
  const data = event.data?.object || {};
  const metadata = data.metadata && typeof data.metadata === 'object'
    ? data.metadata as Record<string, unknown> : {};
  if(event.type==='customer.created'&&metadata.application==='tutorfinder'&&metadata.purpose==='connection-check') {
    if(event.livemode!==false||data.livemode!==false||typeof data.id!=='string'||!/^cus_[A-Za-z0-9]+$/.test(data.id)
      ||typeof metadata.probe_id!=='string'||!/^[A-Za-z0-9_-]{8,128}$/.test(metadata.probe_id)
      ||typeof metadata.expected_account_id!=='string'||!/^acct_[A-Za-z0-9]+$/.test(metadata.expected_account_id)) {
      throw new Error('invalid_stripe_connection_probe');
    }
    const accountId=await verifyConnection(metadata.expected_account_id);
    if(accountId!==metadata.expected_account_id) throw new Error('stripe_connection_account_mismatch');
    await db.prepare(`INSERT INTO stripe_sandbox_connection_checks(event_id,probe_id,customer_id,expected_account_id,verified_account_id,livemode)
      VALUES(?,?,?,?,?,0) ON CONFLICT(event_id) DO NOTHING`)
      .bind(event.id,metadata.probe_id,data.id,metadata.expected_account_id,accountId).run();
    const saved=await db.prepare(`SELECT event_id FROM stripe_sandbox_connection_checks WHERE event_id=?
      AND probe_id=? AND customer_id=? AND expected_account_id=? AND verified_account_id=? AND livemode=0`)
      .bind(event.id,metadata.probe_id,data.id,metadata.expected_account_id,accountId).first();
    if(!saved) throw new Error('stripe_connection_probe_conflict');
    return {ok:true,paymentId:null,connectionVerified:true};
  }
  if (event.type === 'refund.created' || event.type === 'refund.updated' || event.type === 'refund.failed') {
    if (metadata.application !== 'tutorfinder' || typeof metadata.refund_request_id !== 'string') return { ok: true, paymentId: null };
    if (typeof event.livemode !== 'boolean') throw new Error('stripe_mode_mismatch');
    await recordD1StripeRefundReceipt(db, metadata.refund_request_id, data as unknown as RefundReceipt, event.livemode,
      metadata.payment_kind === 'package' ? 'package' : 'booking');
    return { ok: true, paymentId: typeof metadata.payment_id === 'string' ? metadata.payment_id : null };
  }
  let packagePayment = metadata.payment_kind === 'package';
  const financialEvent = event.type === 'charge.refunded' || event.type.startsWith('charge.dispute.');
  let paymentId: string | null = typeof metadata.payment_id === 'string' && metadata.application === 'tutorfinder'
    ? metadata.payment_id : null;
  if (financialEvent) {
    // Disputes do not inherit PaymentIntent metadata. Only an existing local
    // Stripe reference proves ownership on the shared account.
    const charge = event.type === 'charge.refunded' ? data.id : data.charge;
    const intent = data.payment_intent;
    const match = await db.prepare(`SELECT id,'booking' AS kind FROM payments WHERE payment_provider='stripe'
      AND ((stripe_charge_id=? AND ? IS NOT NULL) OR (stripe_payment_intent_id=? AND ? IS NOT NULL))
      UNION ALL SELECT id,'package' AS kind FROM package_payment_records WHERE payment_provider='stripe'
      AND ((stripe_charge_id=? AND ? IS NOT NULL) OR (stripe_payment_intent_id=? AND ? IS NOT NULL)) LIMIT 1`)
      .bind(typeof charge === 'string' ? charge : null, typeof charge === 'string' ? charge : null,
        typeof intent === 'string' ? intent : null, typeof intent === 'string' ? intent : null,
        typeof charge === 'string' ? charge : null, typeof charge === 'string' ? charge : null,
        typeof intent === 'string' ? intent : null, typeof intent === 'string' ? intent : null)
      .first() as { id?: string; kind?: string } | null;
    if (!match?.id) {
      if (paymentId) throw new Error('stripe_financial_reference_pending');
      return { ok: true, paymentId: null };
    }
    if (paymentId && paymentId !== match.id) throw new Error('stripe_payment_mismatch');
    paymentId = match.id;
    packagePayment = match.kind === 'package';
  } else if (metadata.application !== 'tutorfinder') return { ok: true, paymentId: null };
  if (!paymentId) return { ok: true, paymentId: null };
  const table = packagePayment ? 'package_payment_records' : 'payments';
  const payment = await db.prepare(`SELECT status,paid_at AS paidAt,amount_satang AS amountSatang, stripe_livemode AS livemode,
    stripe_checkout_session_id AS sessionId, stripe_payment_intent_id AS intentId,
    stripe_charge_id AS chargeId FROM ${table} WHERE id=? AND payment_provider='stripe'`)
    .bind(paymentId).first() as { status?: string; paidAt?: number | null; amountSatang: number; livemode: number; sessionId: string | null;
      intentId: string | null; chargeId: string | null } | null;
  if (!payment || typeof event.livemode !== 'boolean' || Number(event.livemode) !== payment.livemode) {
    throw new Error('stripe_payment_mismatch');
  }

  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded' ||
    event.type === 'payment_intent.succeeded'
  ) {
    const checkout = event.type.startsWith('checkout.');
    if (!checkout || data.payment_status === 'paid') {
      const amount = checkout ? data.amount_total : data.amount_received;
      const intentId = checkout ? data.payment_intent : data.id;
      if (data.currency !== 'thb' || amount !== payment.amountSatang || !Number.isSafeInteger(amount)
        || typeof intentId !== 'string' || !/^pi_[A-Za-z0-9]+$/.test(intentId)
        || (payment.intentId && payment.intentId !== intentId)
        || (checkout && payment.sessionId && payment.sessionId !== data.id)) throw new Error('stripe_payment_mismatch');
      const chargeId = typeof data.latest_charge === 'string' ? data.latest_charge : null;
      await db.prepare(`UPDATE ${table} SET stripe_payment_intent_id=?, stripe_charge_id=coalesce(?,stripe_charge_id),
        stripe_checkout_session_id=coalesce(?,stripe_checkout_session_id) WHERE id=? AND payment_provider='stripe'`)
        .bind(intentId, chargeId, checkout && typeof data.id === 'string' ? data.id : null, paymentId).run();
      // A late delivery of a successful payment must never reopen refunded
      // entitlement or run fulfillment side effects again.
      if (payment.status === 'refunded' && payment.paidAt != null) return { ok: true, paymentId };
      if (!packagePayment && await queueD1UnfulfillableCapture(db, paymentId)) return { ok: true, paymentId };
      if (packagePayment && await queueD1UnfulfillablePackageCapture(db, paymentId)) return { ok: true, paymentId };
      const paid = packagePayment ? await markD1PackagePaymentPaid(db, paymentId, intentId)
        : await markD1PaymentPaid(db, paymentId, intentId);
      if (!paid.ok) throw new Error('stripe_fulfillment_pending');
    }
  } else if (event.type === 'payment_intent.payment_failed') {
    // A failed attempt is not a failed order: the customer can retry the same
    // PaymentIntent. Checkout expiration/asynchronous failure is terminal.
    return { ok: true, paymentId };
  } else if (event.type === 'checkout.session.async_payment_failed' || event.type === 'checkout.session.expired') {
    validateTerminalCheckout(data,payment);
    const terminal=event.type === 'checkout.session.expired'?'cancelled':'failed';
    const ownerTable=packagePayment?'package_purchases':'bookings';
    const ownerColumn=packagePayment?'purchase_id':'booking_id';
    await db.batch([
      db.prepare(`UPDATE ${table} SET status=?,updated_at=unixepoch()
        WHERE id=? AND status IN ('pending','awaiting_review') AND paid_at IS NULL`).bind(terminal,paymentId),
      db.prepare(`UPDATE ${ownerTable} SET status='cancelled',updated_at=unixepoch()
        WHERE status='pending' AND id=(SELECT ${ownerColumn} FROM ${table}
          WHERE id=? AND status=? AND paid_at IS NULL)`).bind(paymentId,terminal),
    ]);
  } else if (financialEvent) {
    const refund = event.type === 'charge.refunded';
    const amount = refund ? data.amount_refunded : data.amount;
    if (data.currency !== 'thb' || !Number.isSafeInteger(amount) || typeof amount !== 'number'
      || amount <= 0 || amount > payment.amountSatang || typeof data.id !== 'string') {
      throw new Error('stripe_financial_amount_mismatch');
    }
    const observationsTable = packagePayment ? 'stripe_package_financial_observations' : 'stripe_financial_observations';
    await db.prepare(`INSERT INTO ${observationsTable}
      (event_id,payment_id,kind,provider_object_id,amount_satang) VALUES(?,?,?,?,?)
      ON CONFLICT(event_id) DO NOTHING`)
      .bind(event.id, paymentId, refund ? 'refund' : 'dispute', data.id, amount).run();
    if (packagePayment) {
      if (refund) {
        await reconcileD1StripePackageRefund(db, paymentId);
        await reconcileD1StripeDisputeLoss(db,paymentId,'package');
        await queueD1StripeRefundRecoveries(db, paymentId, event.id, 'package');
        await resolveD1UnfulfillablePackageRefund(db,paymentId);
      }
      else {
        const balance = await recordDisputeMovements(db, data, paymentId, 'package', event.id);
        if (typeof data.status !== 'string' || typeof event.created !== 'number') throw new Error('invalid_dispute_snapshot');
        await recordD1StripeDispute(db, { disputeId: data.id, paymentId, status: data.status,
          amountSatang: amount, eventCreated: event.created, eventId: event.id, kind: 'package',
          fundsReinstated: event.type === 'charge.dispute.funds_reinstated' && balance.principalLossSatang === 0 });
      }
      return { ok: true, paymentId };
    }
    if (refund) {
      await reconcileD1StripeRefund(db, paymentId);
      await reconcileD1StripeDisputeLoss(db,paymentId,'booking');
      await queueD1StripeRefundRecoveries(db, paymentId, event.id);
      await resolveD1CompletedCancellationRefund(db, paymentId);
    } else {
      const balance = await recordDisputeMovements(db, data, paymentId, 'booking', event.id);
      if (typeof data.status !== 'string' || typeof event.created !== 'number') throw new Error('invalid_dispute_snapshot');
      await recordD1StripeDispute(db, { disputeId: data.id, paymentId, status: data.status,
        amountSatang: amount, eventCreated: event.created, eventId: event.id,
        fundsReinstated: event.type === 'charge.dispute.funds_reinstated' && balance.principalLossSatang === 0 });
    }
  }

  return { ok: true, paymentId };
}

function validateTerminalCheckout(data: Record<string,unknown>, payment: {
  sessionId:string|null;intentId:string|null;amountSatang:number;
}) {
  const intent=typeof data.payment_intent==='string'?data.payment_intent:null;
  if (typeof data.id!=='string' || !/^cs_[A-Za-z0-9_]+$/.test(data.id)
    || (payment.sessionId && payment.sessionId!==data.id)
    || (payment.intentId && payment.intentId!==intent)
    || data.currency!=='thb' || data.amount_total!==payment.amountSatang) {
    throw new Error('stripe_checkout_reference_mismatch');
  }
}

async function recordDisputeMovements(db: D1BookingDatabase, data: Record<string, unknown>, paymentId: string,
  kind: 'booking' | 'package', eventId: string) {
  let movements = data.balance_transactions;
  if (!Array.isArray(movements) || (['lost','won'].includes(String(data.status)) && movements.length === 0)) {
    const stripe = getStripeClient();
    if (!stripe || typeof data.id !== 'string') throw new Error('dispute_balance_pending');
    const canonical = await stripe.disputes.retrieve(data.id);
    const originalCharge = typeof data.charge === 'string' ? data.charge : null;
    const charge = typeof canonical.charge === 'string' ? canonical.charge : canonical.charge.id;
    if (!originalCharge || charge !== originalCharge || canonical.currency !== 'thb') throw new Error('dispute_balance_mismatch');
    movements = canonical.balance_transactions;
  }
  if (data.status === 'lost' && Array.isArray(movements) && movements.length === 0) throw new Error('dispute_balance_pending');
  const loss = await recordD1StripeDisputeMovements(db, { disputeId: String(data.id), paymentId, kind, eventId, movements });
  await reconcileD1StripeDisputeLoss(db,paymentId,kind);
  await queueD1StripeRefundRecoveries(db,paymentId,eventId,kind);
  return loss;
}

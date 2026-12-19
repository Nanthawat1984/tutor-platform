import type Stripe from 'stripe';
import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { getStripeClient } from './stripe';
import { reconcileD1StripeWalletRefund } from './d1-stripe-wallet-refund';
import { resolveD1CompletedCancellationRefund } from './d1-stripe-refund-reconciliation';
import { resolveD1UnfulfillablePackageRefund } from './d1-stripe-package-capture';
import { reconcileD1StripePackageRefund } from './d1-stripe-package-refund';

export type RefundReceipt = Pick<Stripe.Refund, 'id' | 'amount' | 'currency' | 'status' | 'payment_intent' | 'metadata'>;
export type RefundGateway = {
  mode: 'disabled' | 'test' | 'live';
  create(params: Stripe.RefundCreateParams, options: Stripe.RequestOptions): Promise<RefundReceipt>;
  retrieve(id: string): Promise<RefundReceipt>;
};

export function getStripeRefundMode(): RefundGateway['mode'] {
  const key = process.env.STRIPE_SECRET_KEY?.trim() || '';
  const live = /^(sk|rk)_live_/.test(key);
  const test = /^(sk|rk)_test_/.test(key);
  const enabled = process.env.PAYMENT_PROVIDER === 'stripe' && (test || (live && process.env.STRIPE_PAYMENTS_LIVE_ENABLED === 'true'));
  return enabled ? live ? 'live' : 'test' : 'disabled';
}

function gateway(): RefundGateway {
  return { mode: getStripeRefundMode(),
    async create(params, options) {
      const stripe = getStripeClient();
      if (!stripe) throw new Error('stripe_not_configured');
      return stripe.refunds.create(params, options);
    },
    async retrieve(id) {
      const stripe = getStripeClient();
      if (!stripe) throw new Error('stripe_not_configured');
      return stripe.refunds.retrieve(id);
    },
  };
}

export async function recordD1StripeRefundReceipt(db: D1BookingDatabase, requestId: string,
  receipt: RefundReceipt, livemode: boolean, kind: 'booking' | 'package' = 'booking') {
  const requests = kind === 'package' ? 'stripe_package_refund_requests' : 'stripe_refund_requests';
  const payments = kind === 'package' ? 'package_payment_records' : 'payments';
  const row = await db.prepare(`SELECT r.id,r.cash_amount_satang AS cashAmountSatang,
    p.stripe_payment_intent_id AS intentId,p.id AS paymentId,p.stripe_livemode AS livemode,r.refund_id AS refundId
    FROM ${requests} r JOIN ${payments} p ON p.id=r.payment_id WHERE r.id=?`)
    .bind(requestId).first() as { id: string; paymentId: string; cashAmountSatang: number; intentId: string; livemode: number; refundId: string | null } | null;
  const intent = typeof receipt.payment_intent === 'string' ? receipt.payment_intent : receipt.payment_intent?.id;
  if (!row || Number(livemode) !== row.livemode || receipt.currency !== 'thb'
    || receipt.amount !== row.cashAmountSatang || intent !== row.intentId
    || !/^re_[A-Za-z0-9]+$/.test(receipt.id) || (row.refundId && row.refundId !== receipt.id)
    || receipt.metadata?.application !== 'tutorfinder' || receipt.metadata?.refund_request_id !== requestId
    || (kind === 'package' && receipt.metadata?.payment_kind !== 'package')) {
    throw new Error('stripe_refund_response_mismatch');
  }
  if (!['pending','requires_action','succeeded','failed','canceled'].includes(receipt.status || '')) throw new Error('invalid_refund_status');
  const status = receipt.status === 'succeeded' ? 'succeeded'
    : receipt.status === 'failed' || receipt.status === 'canceled' ? 'failed' : 'submitted';
  const update = db.prepare(`UPDATE ${requests} SET refund_id=?,status=?,updated_at=unixepoch()
      WHERE id=? AND status<>'succeeded' AND (refund_id IS NULL OR refund_id=?)`)
      .bind(receipt.id, status, requestId, receipt.id);
  if (kind === 'package') {
    await db.batch([
      update,
      db.prepare(`INSERT INTO parent_wallet_transactions
        (id,parent_id,kind,amount_satang,balance_after_satang,package_purchase_id,note,idempotency_key)
        SELECT ?,p.parent_id,'refund',a.wallet_amount_satang,
          coalesce((SELECT sum(t.amount_satang) FROM parent_wallet_transactions t WHERE t.parent_id=p.parent_id),0)+a.wallet_amount_satang,
          p.purchase_id,'คืนส่วนเครดิตแพ็กเกจหลัง Stripe ยืนยันเงินคืน','stripe-package-wallet-refund:'||r.id
        FROM stripe_package_refund_requests r JOIN stripe_package_refund_authorizations a ON a.request_id=r.id
        JOIN package_payment_records p ON p.id=r.payment_id
        WHERE r.id=? AND r.status='succeeded' AND r.refund_id=? AND a.wallet_amount_satang>0
        ON CONFLICT(idempotency_key) DO NOTHING`).bind(crypto.randomUUID(),requestId,receipt.id),
      db.prepare(`UPDATE package_purchases SET status='refunded',updated_at=unixepoch()
        WHERE id=(SELECT p.purchase_id FROM stripe_package_refund_requests r
          JOIN stripe_package_refund_authorizations a ON a.request_id=r.id
          JOIN package_payment_records p ON p.id=r.payment_id
          WHERE r.id=? AND r.status='succeeded' AND r.refund_id=?)`).bind(requestId,receipt.id),
    ]);
    if (status === 'succeeded') {
      const fulfilled=await db.prepare('SELECT paid_at FROM package_payment_records WHERE id=? AND paid_at IS NOT NULL').bind(row.paymentId).first();
      if(fulfilled) await reconcileD1StripePackageRefund(db,row.paymentId);
      await resolveD1UnfulfillablePackageRefund(db,row.paymentId);
    }
    return { status };
  }
  await db.batch([
    update,
    db.prepare(`INSERT INTO parent_wallet_transactions
      (id,parent_id,kind,amount_satang,balance_after_satang,payment_id,booking_id,note,idempotency_key)
      SELECT ?,p.parent_id,'refund',r.wallet_amount_satang,
        coalesce((SELECT sum(t.amount_satang) FROM parent_wallet_transactions t WHERE t.parent_id=p.parent_id),0)+r.wallet_amount_satang,
        p.id,p.booking_id,'คืนส่วนเครดิตหลัง Stripe ยืนยันเงินคืน','stripe-wallet-refund:'||r.id
      FROM stripe_refund_requests r JOIN payments p ON p.id=r.payment_id
      WHERE r.id=? AND r.status='succeeded' AND r.refund_id=? AND r.wallet_amount_satang>0
      ON CONFLICT(idempotency_key) DO NOTHING`).bind(crypto.randomUUID(), requestId, receipt.id),
    db.prepare(`UPDATE bookings SET dispute_refunded_amount_satang=(SELECT cash_amount_satang+wallet_amount_satang
        FROM stripe_refund_requests WHERE id=?),dispute_refunded_kind='original_sources',updated_at=unixepoch()
      WHERE id=(SELECT p.booking_id FROM stripe_refund_requests r JOIN payments p ON p.id=r.payment_id
        WHERE r.id=? AND r.origin='dispute' AND r.status='succeeded' AND r.refund_id=?)`)
      .bind(requestId, requestId, receipt.id),
  ]);
  if (status === 'succeeded') {
    await reconcileD1StripeWalletRefund(db, requestId);
    await resolveD1CompletedCancellationRefund(db, row.paymentId);
  }
  return { status };
}

export async function executeD1StripeRefund(db: D1BookingDatabase, requestId: string, provider: RefundGateway = gateway(),
  kind: 'booking' | 'package' = 'booking') {
  if (provider.mode === 'disabled') throw new Error('stripe_refund_locked');
  const requests = kind === 'package' ? 'stripe_package_refund_requests' : 'stripe_refund_requests';
  const payments = kind === 'package' ? 'package_payment_records' : 'payments';
  const row = await db.prepare(`SELECT r.id,r.status,r.refund_id AS refundId,r.cash_amount_satang AS amountSatang,
    p.stripe_payment_intent_id AS intentId,p.stripe_livemode AS livemode,p.id AS paymentId,a.email
    FROM ${requests} r JOIN ${payments} p ON p.id=r.payment_id JOIN accounts a ON a.id=p.parent_id
    WHERE r.id=? AND p.payment_provider='stripe'`).bind(requestId).first() as {
      id: string; status: string; refundId: string | null; amountSatang: number; intentId: string;
      livemode: number; paymentId: string; email: string;
    } | null;
  if (!row || row.livemode !== Number(provider.mode === 'live')) throw new Error('stripe_refund_not_eligible');
  if (row.status === 'succeeded') {
    if (kind === 'package') {
      const fulfilled=await db.prepare('SELECT paid_at FROM package_payment_records WHERE id=? AND paid_at IS NOT NULL').bind(row.paymentId).first();
      if(fulfilled) await reconcileD1StripePackageRefund(db,row.paymentId);
      await resolveD1UnfulfillablePackageRefund(db,row.paymentId);
    }
    else {
      await reconcileD1StripeWalletRefund(db, requestId);
      await resolveD1CompletedCancellationRefund(db, row.paymentId);
    }
    return { status: 'succeeded' };
  }
  if (row.status === 'failed') throw new Error('stripe_refund_failed');
  let receipt: RefundReceipt;
  if (row.refundId) receipt = await provider.retrieve(row.refundId);
  else {
    if (!Number.isSafeInteger(row.amountSatang) || row.amountSatang <= 0 || !/^pi_[A-Za-z0-9]+$/.test(row.intentId)) {
      throw new Error('invalid_refund_instruction');
    }
    const attempt = await db.prepare(`UPDATE ${requests} SET first_attempt_at=coalesce(first_attempt_at,unixepoch())
      WHERE id=? AND status='queued' RETURNING first_attempt_at AS startedAt,unixepoch() AS now`)
      .bind(row.id).first() as { startedAt: number; now: number } | null;
    if (!attempt || attempt.now-attempt.startedAt>=82800) throw new Error('stripe_refund_reconciliation_required');
    receipt = await provider.create({ payment_intent: row.intentId, amount: row.amountSatang,
      reason: 'requested_by_customer', instructions_email: row.email,
      metadata: { application: 'tutorfinder', refund_request_id: row.id, payment_id: row.paymentId, payment_kind: kind } },
    { idempotencyKey: kind === 'package' ? `tutorfinder-package-refund-${row.id}` : `tutorfinder-refund-${row.id}` });
  }
  return recordD1StripeRefundReceipt(db, row.id, receipt, provider.mode === 'live',kind);
}

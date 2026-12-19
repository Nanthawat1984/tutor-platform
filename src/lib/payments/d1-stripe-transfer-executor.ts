import type Stripe from 'stripe';
import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { getStripeConnectMode, retrieveStripeConnectAccount } from './connect';
import { getStripeClient } from './stripe';
import { stripeTransferRequest, type StripeTransferAllocation } from './stripe-settlement';

type TransferReceipt = Pick<Stripe.Transfer, 'id' | 'amount' | 'currency' | 'livemode' | 'metadata' | 'destination' | 'source_transaction'>;
export type SettlementGateway = {
  mode: 'disabled' | 'locked' | 'test' | 'live';
  accountReady(id: string): Promise<boolean>;
  createTransfer(request: ReturnType<typeof stripeTransferRequest>): Promise<TransferReceipt>;
};

function gateway(): SettlementGateway {
  return {
    mode: getStripeConnectMode(),
    async accountReady(id) { return (await retrieveStripeConnectAccount(id)).transfersStatus === 'active'; },
    async createTransfer(request) {
      const stripe = getStripeClient();
      if (!stripe) throw new Error('stripe_not_configured');
      return stripe.transfers.create(request.params, request.options);
    },
  };
}

export async function executeD1StripeTransfer(db: D1BookingDatabase, allocationId: string,
  provider: SettlementGateway = gateway(), kind: 'booking' | 'package' = 'booking') {
  if (provider.mode !== 'test' && provider.mode !== 'live') throw new Error('stripe_transfer_locked');
  const table = kind === 'package' ? 'stripe_package_transfer_allocations' : 'stripe_transfer_allocations';
  const job = await db.prepare(kind === 'package' ? `SELECT a.id,a.payout_id AS payoutId,a.payment_id AS paymentId,a.account_id AS accountId,
    a.charge_id AS chargeId,a.amount_satang AS amountSatang,a.livemode,a.status,a.transfer_id AS transferId,
    a.first_attempt_at AS firstAttemptAt,
    CASE WHEN po.status='processing' AND po.payment_provider='stripe' AND p.status='paid'
      AND p.stripe_charge_id=a.charge_id AND p.stripe_livemode=a.livemode
      AND t.stripe_connect_account_id=a.account_id AND NOT EXISTS(
        SELECT 1 FROM stripe_teacher_financial_blocks b WHERE b.teacher_id=p.teacher_id)
      THEN 1 ELSE 0 END AS eligible
    FROM stripe_package_transfer_allocations a JOIN payouts po ON po.id=a.payout_id
    JOIN package_payment_records p ON p.id=a.payment_id JOIN teacher_profiles t ON t.account_id=p.teacher_id WHERE a.id=?` : `SELECT a.id,a.payout_id AS payoutId,a.payment_id AS paymentId,
    a.account_id AS accountId,a.charge_id AS chargeId,a.amount_satang AS amountSatang,
    a.livemode,a.status,a.transfer_id AS transferId,a.first_attempt_at AS firstAttemptAt,
    CASE WHEN po.status='processing' AND po.payment_provider='stripe' AND p.status='paid'
      AND p.stripe_charge_id=a.charge_id AND p.stripe_livemode=a.livemode
      AND t.stripe_connect_account_id=a.account_id AND (b.status='completed' OR (b.status='cancelled' AND EXISTS(SELECT 1 FROM stripe_cancellation_settlements s WHERE s.payment_id=p.id AND s.status='released')))
      AND NOT EXISTS(SELECT 1 FROM stripe_teacher_financial_blocks block WHERE block.teacher_id=p.teacher_id)
      AND NOT EXISTS(SELECT 1 FROM stripe_refund_requests r JOIN payments rp ON rp.id=r.payment_id
        WHERE rp.teacher_id=p.teacher_id AND (r.status<>'succeeded' OR rp.refund_amount_satang<r.cash_amount_satang OR (r.wallet_amount_satang>0 AND NOT EXISTS(SELECT 1 FROM stripe_wallet_refund_adjustments w WHERE w.request_id=r.id))))
      AND NOT EXISTS(SELECT 1 FROM stripe_package_financial_holds h JOIN package_payment_records r ON r.id=h.payment_id
        WHERE r.teacher_id=p.teacher_id AND h.resolved_at IS NULL)
      AND NOT EXISTS(SELECT 1 FROM stripe_financial_holds h JOIN payments hp ON hp.id=h.payment_id
        WHERE hp.teacher_id=p.teacher_id AND h.resolved_at IS NULL) THEN 1 ELSE 0 END AS eligible
    FROM stripe_transfer_allocations a JOIN payouts po ON po.id=a.payout_id
    JOIN payments p ON p.id=a.payment_id JOIN bookings b ON b.id=p.booking_id
    JOIN teacher_profiles t ON t.account_id=p.teacher_id WHERE a.id=?`)
    .bind(allocationId).first() as (Omit<StripeTransferAllocation, 'livemode'> & {
      livemode: number; status: string; transferId: string | null; firstAttemptAt: number | null; eligible: number;
    }) | null;
  if (!job) throw new Error('allocation_not_found');
  if (Boolean(job.livemode) !== (provider.mode === 'live')) throw new Error('stripe_mode_mismatch');
  if (job.status === 'sent' && job.transferId) return { transferId: job.transferId, duplicate: true };
  if (!job.eligible) throw new Error('allocation_not_eligible');
  if (!(await provider.accountReady(job.accountId))) throw new Error('connected_account_not_ready');
  // Stripe may prune idempotency records after 24h. Never blindly retry an
  // indeterminate external mutation beyond that window.
  const attempted = await db.prepare(`UPDATE ${table}
    SET first_attempt_at=coalesce(first_attempt_at,unixepoch())
    WHERE id=? AND status='queued' RETURNING first_attempt_at AS startedAt,unixepoch() AS now`)
    .bind(job.id).first() as { startedAt: number; now: number } | null;
  if (!attempted) throw new Error('allocation_retry_required');
  if (attempted.now - attempted.startedAt >= 23 * 60 * 60) throw new Error('transfer_reconciliation_required');
  const request = stripeTransferRequest({ ...job, livemode: Boolean(job.livemode), paymentKind: kind });
  const transfer = await provider.createTransfer(request);
  const destination = typeof transfer.destination === 'string' ? transfer.destination : transfer.destination?.id;
  const source = typeof transfer.source_transaction === 'string' ? transfer.source_transaction : transfer.source_transaction?.id;
  if (!/^tr_[A-Za-z0-9]+$/.test(transfer.id) || transfer.amount !== job.amountSatang
    || transfer.currency !== 'thb' || transfer.livemode !== Boolean(job.livemode)
    || destination !== job.accountId || source !== job.chargeId
    || transfer.metadata?.application !== 'tutorfinder' || transfer.metadata?.allocation_id !== job.id) {
    throw new Error('stripe_transfer_response_mismatch');
  }
  await db.prepare(`UPDATE ${table} SET status='sent',transfer_id=?,updated_at=unixepoch()
    WHERE id=? AND (transfer_id IS NULL OR transfer_id=?)`).bind(transfer.id, job.id, transfer.id).run();
  const saved = await db.prepare(`SELECT transfer_id AS transferId FROM ${table} WHERE id=?`)
    .bind(job.id).first() as { transferId?: string } | null;
  if (saved?.transferId !== transfer.id) throw new Error('transfer_persistence_pending');
  return { transferId: transfer.id, duplicate: false };
}

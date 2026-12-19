import type Stripe from 'stripe';
import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import {resolveD1CompletedPackageRefund} from './d1-stripe-package-refund-reconciliation';
import { getStripeConnectMode } from './connect';
import { getStripeClient } from './stripe';
import { stripeReversalRequest } from './stripe-settlement';

type ReversalReceipt = Pick<Stripe.TransferReversal, 'id' | 'amount' | 'currency' | 'metadata' | 'transfer'>;
export type ReversalGateway = {
  mode: 'disabled' | 'locked' | 'test' | 'live';
  reverse(request: ReturnType<typeof stripeReversalRequest>): Promise<ReversalReceipt>;
};

function gateway(): ReversalGateway {
  return { mode: getStripeConnectMode(), async reverse(request) {
    const stripe = getStripeClient();
    if (!stripe) throw new Error('stripe_not_configured');
    return stripe.transfers.createReversal(request.transferId, request.params, request.options);
  } };
}

export async function executeD1StripeReversal(db: D1BookingDatabase, recoveryId: string,
  provider: ReversalGateway = gateway(), kind: 'booking' | 'package' = 'booking') {
  if (provider.mode !== 'test' && provider.mode !== 'live') throw new Error('stripe_reversal_locked');
  const recoveries = kind === 'package' ? 'stripe_package_transfer_recoveries' : 'stripe_transfer_recoveries';
  const allocations = kind === 'package' ? 'stripe_package_transfer_allocations' : 'stripe_transfer_allocations';
  const job = await db.prepare(`SELECT r.id,r.amount_satang AS amountSatang,r.status,
    r.reversal_id AS reversalId,a.transfer_id AS transferId,a.payment_id AS paymentId,
    a.livemode,a.amount_satang AS transferredSatang,a.status AS transferStatus
    FROM ${recoveries} r JOIN ${allocations} a ON a.id=r.allocation_id
    WHERE r.id=?`).bind(recoveryId).first() as {
      id: string; amountSatang: number; status: string; reversalId: string | null;
      transferId: string | null; paymentId: string; livemode: number;
      transferredSatang: number; transferStatus: string;
    } | null;
  if (!job) throw new Error('recovery_not_found');
  if (Boolean(job.livemode) !== (provider.mode === 'live')) throw new Error('stripe_mode_mismatch');
  if (job.status === 'recovered' && job.reversalId) {
    if(kind==='package') await resolveD1CompletedPackageRefund(db,job.paymentId);
    return { reversalId: job.reversalId, duplicate: true };
  }
  if (job.transferStatus !== 'sent' || !job.transferId || job.amountSatang > job.transferredSatang) {
    throw new Error('recovery_not_eligible');
  }
  const request = stripeReversalRequest({ recoveryId: job.id, transferId: job.transferId,
    paymentId: job.paymentId, amountSatang: job.amountSatang });
  const attempted = await db.prepare(`UPDATE ${recoveries}
    SET first_attempt_at=coalesce(first_attempt_at,unixepoch())
    WHERE id=? AND status='queued' RETURNING first_attempt_at AS startedAt,unixepoch() AS now`)
    .bind(job.id).first() as { startedAt: number; now: number } | null;
  if (!attempted) throw new Error('recovery_retry_required');
  if (attempted.now - attempted.startedAt >= 23 * 60 * 60) throw new Error('reversal_reconciliation_required');
  const receipt = await provider.reverse(request);
  const transferId = typeof receipt.transfer === 'string' ? receipt.transfer : receipt.transfer?.id;
  if (!/^trr_[A-Za-z0-9]+$/.test(receipt.id) || receipt.amount !== job.amountSatang
    || receipt.currency !== 'thb' || transferId !== job.transferId
    || receipt.metadata?.application !== 'tutorfinder' || receipt.metadata?.recovery_id !== job.id) {
    throw new Error('stripe_reversal_response_mismatch');
  }
  await db.prepare(`UPDATE ${recoveries} SET status='recovered',reversal_id=?,updated_at=unixepoch()
    WHERE id=? AND (reversal_id IS NULL OR reversal_id=?)`).bind(receipt.id, job.id, receipt.id).run();
  const saved = await db.prepare(`SELECT reversal_id AS reversalId FROM ${recoveries} WHERE id=?`)
    .bind(job.id).first() as { reversalId?: string } | null;
  if (saved?.reversalId !== receipt.id) throw new Error('reversal_persistence_pending');
  if(kind==='package') await resolveD1CompletedPackageRefund(db,job.paymentId);
  // Recovery is not a new teacher earning. Do not credit wallet_ledger here.
  return { reversalId: receipt.id, duplicate: false };
}

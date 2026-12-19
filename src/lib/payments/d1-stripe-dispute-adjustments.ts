import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { allocateStripePackageRefund } from './stripe-package-refund-allocation';
import { reconcileD1StripeRefund } from './d1-stripe-refund-adjustments';
import { reconcileD1StripePackageRefund } from './d1-stripe-package-refund';
import { reconcileD1RetainedCancellationLoss } from './d1-stripe-cancellation-loss';
import {reconcileD1PackageRetainedLoss} from './d1-stripe-package-retained-loss';

export async function reconcileD1StripeDisputeLoss(db: D1BookingDatabase, paymentId: string, kind: 'booking' | 'package') {
  if (kind==='booking' && await reconcileD1RetainedCancellationLoss(db,paymentId)) return;
  if (kind==='package' && await reconcileD1PackageRetainedLoss(db,paymentId)) return;
  const owner = kind === 'package' ? 'package_payment_id' : 'booking_payment_id';
  const table = kind === 'package' ? 'package_payment_records' : 'payments';
  const refundColumn = kind === 'package' ? 'stripe_refunded_satang' : 'refund_amount_satang';
  const loss = await db.prepare(`SELECT max(0,-coalesce(sum(amount_satang),0)) AS amount
    FROM stripe_dispute_balance_movements WHERE ${owner}=?`).bind(paymentId).first() as { amount: number } | null;
  if (!loss || !Number.isSafeInteger(loss.amount) || loss.amount<0) throw new Error('invalid_dispute_loss');
  const original = await db.prepare(`SELECT ${refundColumn} AS amount FROM ${table} WHERE id=?`)
    .bind(paymentId).first() as { amount: number } | null;
  if (!original) throw new Error('dispute_payment_missing');
  if (original.amount>0) {
    if (kind === 'package') await reconcileD1StripePackageRefund(db,paymentId);
    else await reconcileD1StripeRefund(db,paymentId);
  }
  const row = await db.prepare(kind === 'package' ? `SELECT r.teacher_id AS teacherId,r.amount_satang AS charged,
    r.net_amount_satang AS cashNet,p.net_amount_satang AS totalNet,p.released_net_satang AS releasedGross,
    coalesce((SELECT sum(l.amount_satang) FROM package_escrow_ledger l WHERE l.purchase_id=p.id AND l.bucket='available' AND l.kind='release'),0) AS releasedPayout,
    r.stripe_refunded_satang AS refunded,r.paid_at AS paidAt,
    coalesce(d.pending_debit_satang,0) AS refundPending,coalesce(d.available_debit_satang,0) AS refundAvailable
    FROM package_payment_records r JOIN package_purchases p ON p.id=r.purchase_id
    LEFT JOIN stripe_package_refund_adjustments d ON d.payment_id=r.id WHERE r.id=?` : `
    SELECT p.teacher_id AS teacherId,p.amount_satang AS charged,p.net_amount_satang AS cashNet,
      p.net_amount_satang+p.wallet_payout_satang AS totalNet,
      CASE WHEN EXISTS(SELECT 1 FROM wallet_ledger l WHERE l.payment_id=p.id AND l.kind='escrow_release' AND l.bucket='available')
        THEN p.net_amount_satang+p.wallet_payout_satang ELSE 0 END AS releasedGross,
      coalesce((SELECT sum(l.amount_satang) FROM wallet_ledger l WHERE l.payment_id=p.id AND l.kind='escrow_release' AND l.bucket='available'),0) AS releasedPayout,
      p.refund_amount_satang AS refunded,p.paid_at AS paidAt,
      CASE WHEN d.bucket='pending' THEN d.teacher_debit_satang ELSE 0 END AS refundPending,
      CASE WHEN d.bucket='available' THEN d.teacher_debit_satang ELSE 0 END AS refundAvailable
    FROM payments p LEFT JOIN stripe_refund_teacher_adjustments d ON d.payment_id=p.id WHERE p.id=?`)
    .bind(paymentId).first() as { teacherId: string;charged: number;cashNet: number;totalNet: number;
      releasedGross: number;releasedPayout: number;refunded: number;paidAt: number | null;refundPending: number;refundAvailable: number } | null;
  if (!row || row.paidAt===null) {
    if (loss.amount===0) return;
    throw new Error('dispute_funding_pending');
  }
  const exposure = BigInt(row.refunded)+BigInt(loss.amount);
  const capped = Number(exposure>BigInt(row.charged) ? BigInt(row.charged) : exposure);
  const target = allocateStripePackageRefund({ chargedSatang: row.charged,refundedSatang: capped,
    cashTeacherNetSatang: row.cashNet,totalTeacherNetSatang: row.totalNet,
    releasedGrossSatang: row.releasedGross,releasedPayoutSatang: row.releasedPayout });
  await db.prepare(`INSERT INTO stripe_dispute_teacher_adjustments
    (id,${owner},teacher_id,principal_loss_satang,refund_satang,pending_debit_satang,available_debit_satang)
    SELECT ?,id,teacher_id,?,?,?,? FROM ${table} WHERE id=? AND ${refundColumn}=?
      AND (SELECT max(0,-coalesce(sum(amount_satang),0)) FROM stripe_dispute_balance_movements WHERE ${owner}=?)=?
    ON CONFLICT(id) DO UPDATE SET principal_loss_satang=excluded.principal_loss_satang,
      refund_satang=excluded.refund_satang,pending_debit_satang=excluded.pending_debit_satang,
      available_debit_satang=excluded.available_debit_satang,updated_at=unixepoch()`)
    .bind(`${kind}:${paymentId}`,loss.amount,row.refunded,
      Math.max(0,target.pendingDebitSatang-row.refundPending),Math.max(0,target.availableDebitSatang-row.refundAvailable),
      paymentId,row.refunded,paymentId,loss.amount).run();
  const saved = await db.prepare('SELECT principal_loss_satang AS loss,refund_satang AS refund FROM stripe_dispute_teacher_adjustments WHERE id=?')
    .bind(`${kind}:${paymentId}`).first() as { loss: number;refund: number } | null;
  if (!saved || saved.loss!==loss.amount || saved.refund!==row.refunded) throw new Error('dispute_adjustment_retry_required');
}

import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { allocateStripeRefund } from './stripe-refund-allocation';
import { reconcileD1RetainedCancellationLoss } from './d1-stripe-cancellation-loss';

export async function reconcileD1StripeRefund(db: D1BookingDatabase, paymentId: string) {
  if (await reconcileD1RetainedCancellationLoss(db,paymentId)) return;
  const row = await db.prepare(`SELECT p.teacher_id AS teacherId, p.amount_satang AS chargedSatang,
    p.net_amount_satang AS cashNet, p.wallet_payout_satang AS walletNet,
    p.refund_amount_satang AS refundedSatang,
    (SELECT sum(l.amount_satang) FROM wallet_ledger l WHERE l.payment_id=p.id
      AND l.kind='escrow_release' AND l.bucket='available') AS releasedSatang,
    EXISTS(SELECT 1 FROM wallet_ledger l WHERE l.payment_id=p.id AND l.kind='escrow_hold') AS funded,
    EXISTS(SELECT 1 FROM stripe_unfulfillable_captures c WHERE c.payment_id=p.id) AS unfulfillable
    FROM payments p WHERE p.id=? AND p.payment_provider='stripe'`)
    .bind(paymentId).first() as { teacherId: string; chargedSatang: number; cashNet: number;
      walletNet: number; refundedSatang: number; releasedSatang: number | null; funded: number; unfulfillable?: number } | null;
  if (!row || (!row.funded && !row.unfulfillable)) throw new Error('stripe_refund_funding_pending');
  if (row.refundedSatang <= 0) return;
  for (const amount of [row.cashNet, row.walletNet, row.releasedSatang ?? 0]) {
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('invalid_teacher_refund_basis');
  }
  const released = row.releasedSatang !== null;
  const totalNet = row.cashNet + row.walletNet;
  if (!Number.isSafeInteger(totalNet)) throw new Error('invalid_teacher_refund_basis');
  // Apportion the actual post-withholding release between cash and wallet funds.
  const teacherCashShareSatang = released && totalNet > 0
    ? Number(BigInt(row.releasedSatang!) * BigInt(row.cashNet) / BigInt(totalNet))
    : row.unfulfillable ? 0 : row.cashNet;
  const target = allocateStripeRefund({ chargedSatang: row.chargedSatang,
    refundedSatang: row.refundedSatang, teacherCashShareSatang,
    recordedRefundSatang: 0, recordedTeacherDebitSatang: 0 });
  await db.prepare(`INSERT INTO stripe_refund_teacher_adjustments
    (payment_id,teacher_id,bucket,refunded_satang,teacher_debit_satang)
    SELECT id,teacher_id,?,?,? FROM payments
    WHERE id=? AND payment_provider='stripe' AND refund_amount_satang=?
    ON CONFLICT(payment_id) DO UPDATE SET refunded_satang=excluded.refunded_satang,
      teacher_debit_satang=excluded.teacher_debit_satang, updated_at=unixepoch()
    WHERE stripe_refund_teacher_adjustments.refunded_satang < excluded.refunded_satang
      AND stripe_refund_teacher_adjustments.bucket=excluded.bucket`)
    .bind(released ? 'available' : 'pending', target.totalRefundedSatang, target.targetTeacherDebitSatang,
      paymentId, row.refundedSatang).run();
  const saved = await db.prepare(`SELECT refunded_satang AS refundedSatang FROM stripe_refund_teacher_adjustments
    WHERE payment_id=?`).bind(paymentId).first() as { refundedSatang: number } | null;
  if (!saved || saved.refundedSatang < row.refundedSatang) throw new Error('stripe_refund_retry_required');
  // Keep the financial hold until transfer recovery and refund accounting are reconciled.
}

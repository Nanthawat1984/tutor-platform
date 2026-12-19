import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { allocateStripeRefund } from './stripe-refund-allocation';

export async function reconcileD1StripeWalletRefund(db: D1BookingDatabase, requestId: string) {
  const row = await db.prepare(`SELECT p.teacher_id AS teacherId,p.id AS paymentId,
    p.wallet_applied_satang AS walletPaidSatang,p.wallet_payout_satang AS walletNet,
    p.net_amount_satang AS cashNet,r.wallet_amount_satang AS refundedSatang,
    (SELECT sum(l.amount_satang) FROM wallet_ledger l WHERE l.payment_id=p.id
      AND l.bucket='available' AND l.kind='escrow_release') AS releasedSatang
    FROM stripe_refund_requests r JOIN payments p ON p.id=r.payment_id WHERE r.id=? AND r.status='succeeded'`)
    .bind(requestId).first() as { teacherId: string; paymentId: string; walletPaidSatang: number; walletNet: number;
      cashNet: number; refundedSatang: number; releasedSatang: number | null } | null;
  if (!row) throw new Error('wallet_refund_confirmation_pending');
  if (row.refundedSatang === 0) return;
  for (const amount of [row.cashNet,row.walletNet,row.releasedSatang ?? 0]) {
    if (!Number.isSafeInteger(amount) || amount<0) throw new Error('invalid_wallet_refund_basis');
  }
  const total = row.cashNet + row.walletNet;
  if (!Number.isSafeInteger(total) || total<=0) throw new Error('invalid_wallet_refund_basis');
  // Complement of cash allocation preserves every satang after withholding.
  const share = row.releasedSatang === null ? row.walletNet : row.releasedSatang
    - Number(BigInt(row.releasedSatang)*BigInt(row.cashNet)/BigInt(total));
  const target = allocateStripeRefund({ chargedSatang: row.walletPaidSatang, refundedSatang: row.refundedSatang,
    teacherCashShareSatang: share, recordedRefundSatang: 0, recordedTeacherDebitSatang: 0 });
  await db.prepare(`INSERT INTO stripe_wallet_refund_adjustments(request_id,payment_id,teacher_id,bucket,teacher_debit_satang)
    SELECT r.id,p.id,p.teacher_id,?,? FROM stripe_refund_requests r JOIN payments p ON p.id=r.payment_id
    WHERE r.id=? AND r.status='succeeded' ON CONFLICT(request_id) DO NOTHING`)
    .bind(row.releasedSatang === null ? 'pending' : 'available',target.targetTeacherDebitSatang,requestId).run();
}

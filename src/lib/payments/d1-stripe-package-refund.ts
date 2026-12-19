import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { allocateStripePackageRefund,allocatePackageWalletRefund } from './stripe-package-refund-allocation';
import {resolveD1CompletedPackageRefund} from './d1-stripe-package-refund-reconciliation';
import {reconcileD1PackageRetainedLoss} from './d1-stripe-package-retained-loss';

export async function reconcileD1StripePackageRefund(db: D1BookingDatabase, paymentId: string) {
  if(await reconcileD1PackageRetainedLoss(db,paymentId)) {
    await resolveD1CompletedPackageRefund(db,paymentId);
    return;
  }
  const unfulfilled = await db.prepare(`SELECT c.payment_id FROM stripe_package_unfulfillable_captures c
    JOIN package_payment_records r ON r.id=c.payment_id WHERE c.payment_id=? AND r.paid_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM package_credit_ledger l WHERE l.purchase_id=r.purchase_id AND l.kind='purchase')`)
    .bind(paymentId).first();
  if (unfulfilled) {
    await db.prepare(`INSERT INTO stripe_package_refund_adjustments
      (payment_id,teacher_id,refunded_satang,pending_debit_satang,available_debit_satang)
      SELECT id,teacher_id,stripe_refunded_satang,0,0 FROM package_payment_records
      WHERE id=? AND stripe_refunded_satang>0 AND paid_at IS NULL
      ON CONFLICT(payment_id) DO UPDATE SET refunded_satang=excluded.refunded_satang,
        updated_at=unixepoch() WHERE stripe_package_refund_adjustments.refunded_satang<excluded.refunded_satang`)
      .bind(paymentId).run();
    return;
  }
  const row = await db.prepare(`SELECT r.amount_satang AS chargedSatang,r.stripe_refunded_satang AS refundedSatang,
    r.net_amount_satang AS cashTeacherNetSatang,p.net_amount_satang AS totalTeacherNetSatang,
    p.released_net_satang AS releasedGrossSatang,
    coalesce((SELECT sum(l.amount_satang) FROM package_escrow_ledger l WHERE l.purchase_id=p.id
      AND l.kind='release' AND l.bucket='available'),0) AS releasedPayoutSatang
    FROM package_payment_records r JOIN package_purchases p ON p.id=r.purchase_id
    WHERE r.id=? AND r.payment_provider='stripe' AND r.paid_at IS NOT NULL`)
    .bind(paymentId).first() as Parameters<typeof allocateStripePackageRefund>[0] | null;
  if (!row) throw new Error('stripe_package_funding_pending');
  const wallet=await db.prepare(`SELECT a.wallet_amount_satang AS refunded,p.wallet_applied_satang AS charged
    FROM stripe_package_refund_authorizations a JOIN stripe_package_refund_requests r ON r.id=a.request_id
    JOIN package_payment_records pay ON pay.id=a.payment_id JOIN package_purchases p ON p.id=pay.purchase_id
    WHERE a.payment_id=? AND r.status='succeeded'`).bind(paymentId).first() as {refunded:number;charged:number}|null;
  // Keep the authorization hold until charge-level cash confirmation exists;
  // the immutable wallet receipt alone must not project an incomplete loss.
  if (row.refundedSatang <= 0) return;
  const target = allocateStripePackageRefund(row);
  const walletTarget=wallet?.refunded?allocatePackageWalletRefund({...row,chargedSatang:wallet.charged,refundedSatang:wallet.refunded}):
    {pendingDebitSatang:0,availableDebitSatang:0};
  await db.prepare(`INSERT INTO stripe_package_refund_adjustments
    (payment_id,teacher_id,refunded_satang,pending_debit_satang,available_debit_satang,
      wallet_refunded_satang,wallet_pending_debit_satang,wallet_available_debit_satang)
    SELECT id,teacher_id,?,?,?,?,?,? FROM package_payment_records WHERE id=? AND stripe_refunded_satang=?
    ON CONFLICT(payment_id) DO UPDATE SET refunded_satang=excluded.refunded_satang,
      pending_debit_satang=excluded.pending_debit_satang,available_debit_satang=excluded.available_debit_satang,
      wallet_refunded_satang=excluded.wallet_refunded_satang,wallet_pending_debit_satang=excluded.wallet_pending_debit_satang,
      wallet_available_debit_satang=excluded.wallet_available_debit_satang,
      updated_at=unixepoch() WHERE stripe_package_refund_adjustments.refunded_satang<excluded.refunded_satang
        OR stripe_package_refund_adjustments.wallet_refunded_satang<excluded.wallet_refunded_satang`)
    .bind(target.refundedSatang, target.pendingDebitSatang, target.availableDebitSatang,wallet?.refunded||0,
      walletTarget.pendingDebitSatang,walletTarget.availableDebitSatang,paymentId, row.refundedSatang).run();
  const saved = await db.prepare('SELECT refunded_satang AS refundedSatang FROM stripe_package_refund_adjustments WHERE payment_id=?')
    .bind(paymentId).first() as { refundedSatang?: number } | null;
  if ((saved?.refundedSatang || 0) < target.refundedSatang) throw new Error('stripe_package_refund_retry_required');
  await resolveD1CompletedPackageRefund(db,paymentId);
}

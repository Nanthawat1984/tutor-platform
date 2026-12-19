import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { prepareD1StripeCancellationSettlement, releaseD1StripeCancellationSettlement } from './d1-stripe-cancellation-settlement';

/** Release only the fully reconciled pre-settlement cancellation case. */
export async function resolveD1CompletedCancellationRefund(db: D1BookingDatabase, paymentId: string) {
  const retained = await prepareD1StripeCancellationSettlement(db,paymentId);
  if (retained.prepared) await releaseD1StripeCancellationSettlement(db,paymentId);
  await db.prepare(`UPDATE stripe_financial_holds SET resolved_at=unixepoch()
    WHERE payment_id=? AND kind='refund' AND resolved_at IS NULL AND EXISTS(
      SELECT 1 FROM stripe_unfulfillable_captures c JOIN payments p ON p.id=c.payment_id
      JOIN stripe_refund_requests r ON r.payment_id=p.id
      WHERE p.id=stripe_financial_holds.payment_id AND r.status='succeeded'
        AND r.cash_amount_satang=c.amount_satang AND r.wallet_amount_satang=0
        AND p.refund_amount_satang=c.amount_satang AND p.status='refunded'
        AND NOT EXISTS(SELECT 1 FROM wallet_ledger l WHERE l.payment_id=p.id)
        AND NOT EXISTS(SELECT 1 FROM stripe_transfer_allocations a WHERE a.payment_id=p.id)
    )`).bind(paymentId).run();
  await db.prepare(`UPDATE stripe_financial_holds SET resolved_at=unixepoch()
    WHERE payment_id=? AND kind='refund' AND resolved_at IS NULL AND EXISTS(
      SELECT 1 FROM payments p JOIN bookings b ON b.id=p.booking_id
      JOIN stripe_refund_requests r ON r.payment_id=p.id
      JOIN stripe_refund_teacher_adjustments c ON c.payment_id=p.id
      WHERE p.id=stripe_financial_holds.payment_id AND p.payment_provider='stripe'
        AND p.status='refunded' AND b.status='cancelled' AND r.status='succeeded'
        AND p.refund_amount_satang=p.amount_satang AND r.cash_amount_satang=p.amount_satang
        AND r.wallet_amount_satang=p.wallet_applied_satang
        AND c.bucket='pending' AND c.refunded_satang=p.amount_satang AND c.teacher_debit_satang=p.net_amount_satang
        AND (p.wallet_applied_satang=0 OR EXISTS(SELECT 1 FROM stripe_wallet_refund_adjustments w
          WHERE w.request_id=r.id AND w.bucket='pending' AND w.teacher_debit_satang=p.wallet_payout_satang))
        AND (r.wallet_amount_satang=0 OR EXISTS(SELECT 1 FROM parent_wallet_transactions t
          WHERE t.idempotency_key='stripe-wallet-refund:'||r.id AND t.amount_satang=r.wallet_amount_satang))
        AND NOT EXISTS(SELECT 1 FROM wallet_ledger l WHERE l.payment_id=p.id AND l.kind='escrow_release')
        AND NOT EXISTS(SELECT 1 FROM stripe_transfer_allocations a WHERE a.payment_id=p.id)
    )`).bind(paymentId).run();
}

import type { D1BookingDatabase } from './d1-booking-payment';
import { createD1WalletRefundStatement } from '@/lib/payments/d1-parent-wallet';

export async function resolveD1BookingDispute(
  db: D1BookingDatabase,
  input: { bookingId: string; adminId: string; outcome: 'no_refund' | 'refund_full' | 'refund_half'; note?: string },
) {
  const row = await db.prepare(`
    SELECT b.id, b.dispute_status AS disputeStatus, b.parent_id AS parentId,
      p.id AS paymentId, p.status AS paymentStatus,p.payment_provider AS paymentProvider,
      coalesce(nullif(p.gross_amount_satang, 0), p.amount_satang) AS amountSatang
    FROM bookings AS b LEFT JOIN payments AS p ON p.booking_id = b.id
    WHERE b.id = ?
  `).bind(input.bookingId).first() as {
    id?: string; disputeStatus?: string; parentId?: string; paymentId?: string | null;
    paymentStatus?: string | null; amountSatang?: number | null; paymentProvider?: string;
  } | null;
  if (!row) return { ok: false, error: 'not_found' as const };
  const admin = await db.prepare(`SELECT id FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL`)
    .bind(input.adminId).first();
  if (!admin) return { ok: false, error: 'forbidden' as const };
  if (row.disputeStatus !== 'open') return { ok: false, error: 'not_open' as const };
  if (row.paymentProvider === 'stripe' && input.outcome !== 'no_refund') {
    const { queueD1StripeDisputeRefund } = await import('@/lib/payments/d1-stripe-dispute-refund');
    return queueD1StripeDisputeRefund(db, { ...input, outcome: input.outcome });
  }
  const full = input.outcome === 'refund_full';
  const half = input.outcome === 'refund_half';
  const refund = full ? Number(row.amountSatang) || 0 : half ? Math.floor((Number(row.amountSatang) || 0) / 2) : 0;
  if (refund > 0 && (!row.paymentId || row.paymentStatus !== 'paid')) {
    return { ok: false, error: 'already_refunded' as const };
  }
  const results = await db.batch([
    ...(refund > 0 ? [
      db.prepare(`INSERT INTO parent_wallet_ledger (id, parent_id, payment_id, kind, amount_satang)
        VALUES (?, ?, ?, 'refund', ?) ON CONFLICT(payment_id, kind) DO NOTHING`)
        .bind(crypto.randomUUID(), row.parentId || '', row.paymentId || '', refund),
      db.prepare(`UPDATE payments SET refund_amount_satang = ?, refund_destination = 'parent_wallet', updated_at = unixepoch()
        WHERE id = ? AND status = 'paid'`).bind(refund, row.paymentId || ''),
      createD1WalletRefundStatement(db, {
        paymentId: row.paymentId || '',
        parentId: row.parentId || '',
        amountSatang: refund,
        note: input.note?.slice(0, 2000) || 'คืนเงินจากข้อพิพาท',
      }),
    ] : []),
    db.prepare(`UPDATE bookings SET dispute_status = 'resolved', dispute_outcome = ?,
      dispute_resolved_by = ?, dispute_resolved_at = unixepoch(), dispute_refunded_amount_satang = ?,
      dispute_refunded_kind = ?, dispute_note = coalesce(?, dispute_note), updated_at = unixepoch()
      WHERE id = ? AND dispute_status = 'open'`).bind(
      input.outcome, input.adminId, refund, refund > 0 ? 'parent_wallet' : null,
      input.note?.slice(0, 2000) || null, input.bookingId,
    ),
  ]);
  return { ok: (results[results.length - 1]?.meta.changes ?? 0) === 1, refundedSatang: refund };
}

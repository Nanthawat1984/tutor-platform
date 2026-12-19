import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';
import { calculateTaxWithholding } from '@/lib/payments/tax-withholding';

export async function releaseD1PackageSessionEscrow(db: D1BookingDatabase, bookingId: string, teacherId: string) {
  const row = await db.prepare(`
    SELECT b.id, b.credit_released AS creditReleased, b.package_purchase_id AS purchaseId,
      p.teacher_id AS teacherId, p.sessions_total AS sessionsTotal, p.released_sessions AS releasedSessions,
      p.released_net_satang AS releasedNetSatang, p.net_amount_satang AS netAmountSatang,
      r.id AS paymentId,r.net_amount_satang AS cashNetSatang,r.payment_provider AS paymentProvider,
      coalesce((SELECT sum(l.amount_satang) FROM package_escrow_ledger l WHERE l.purchase_id=p.id
        AND l.kind='release' AND l.bucket='available'),0) AS releasedPayoutSatang,
      coalesce((SELECT sum(f.amount_satang) FROM stripe_package_funding_ledger f WHERE f.purchase_id=p.id),0) AS allocatedCashSatang
    FROM bookings AS b JOIN package_purchases AS p ON p.id = b.package_purchase_id
    LEFT JOIN package_payment_records r ON r.id=p.payment_id
    WHERE b.id = ? AND b.teacher_id = ? AND b.paid_with_credit = 1 AND b.status='completed'
      AND p.status IN ('active','depleted') AND (coalesce(r.payment_provider,'mock')<>'stripe' OR r.status='paid')
  `).bind(bookingId, teacherId).first() as {
    id?: string; creditReleased?: number; purchaseId?: string; teacherId?: string;
    sessionsTotal?: number; releasedSessions?: number; releasedNetSatang?: number; netAmountSatang?: number;
    paymentId?: string | null; cashNetSatang?: number; paymentProvider?: string;
    releasedPayoutSatang: number; allocatedCashSatang: number;
  } | null;
  if (!row?.id || !row.purchaseId || !row.teacherId) return { ok: false, error: 'not_credit_booking' as const };
  if (row.creditReleased === 1) return { ok: true, duplicate: true };
  const total = row.sessionsTotal || 0;
  const released = row.releasedSessions || 0;
  const netTotal = row.netAmountSatang || 0;
  if (total <= 0 || netTotal <= 0) return { ok: false, error: 'invalid_amount' as const };
  const isLast = released + 1 >= total;
  const sessionNet = isLast ? netTotal - (row.releasedNetSatang || 0) : Math.floor(netTotal / total);
  if (sessionNet <= 0) return { ok: false, error: 'invalid_amount' as const };
  const tax = calculateTaxWithholding(sessionNet);
  let cashAllocation = 0;
  if (row.paymentProvider === 'stripe') {
    for (const amount of [row.cashNetSatang, row.releasedPayoutSatang, row.allocatedCashSatang]) {
      if (!Number.isSafeInteger(amount) || Number(amount)<0) return { ok: false, error: 'invalid_funding_basis' as const };
    }
    if (!row.paymentId || Number(row.cashNetSatang)>netTotal) return { ok: false, error: 'invalid_funding_basis' as const };
    const target = Number(BigInt(row.releasedPayoutSatang+tax.payoutAmountSatang)*BigInt(row.cashNetSatang!)/BigInt(netTotal));
    cashAllocation = target-row.allocatedCashSatang;
    if (!Number.isSafeInteger(cashAllocation) || cashAllocation<0 || cashAllocation>tax.payoutAmountSatang) {
      return { ok: false, error: 'invalid_funding_basis' as const };
    }
  }
  const results = await db.batch([
    db.prepare(`
      UPDATE package_purchases SET released_sessions = released_sessions + ?,
        released_net_satang = released_net_satang + ?, tax_withheld_satang = tax_withheld_satang + ?, updated_at = unixepoch()
      WHERE id = ? AND released_sessions = ?
    `).bind(1, sessionNet, tax.taxWithheldSatang, row.purchaseId, released),
    db.prepare(`
      INSERT INTO package_escrow_ledger (
        id, purchase_id, booking_id, teacher_id, amount_satang, bucket, kind,
        gross_amount_satang, tax_withheld_satang, tax_exempt_reason
      ) SELECT ?, ?, ?, ?, ?, 'available', 'release', ?, ?, ? FROM package_purchases
        WHERE id=? AND released_sessions=? AND changes()=1
      ON CONFLICT(booking_id, kind, bucket) DO NOTHING
    `).bind(crypto.randomUUID(), row.purchaseId, bookingId, row.teacherId, tax.payoutAmountSatang,
      sessionNet, tax.taxWithheldSatang, tax.taxExemptReason, row.purchaseId, released+1),
    ...(row.paymentProvider === 'stripe' ? [db.prepare(`INSERT INTO stripe_package_funding_ledger
      (booking_id,purchase_id,payment_id,teacher_id,amount_satang)
      SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM package_escrow_ledger l WHERE l.booking_id=?
        AND l.kind='release' AND l.bucket='available') ON CONFLICT(booking_id) DO NOTHING`)
      .bind(bookingId,row.purchaseId,row.paymentId!,row.teacherId,cashAllocation,bookingId)] : []),
    db.prepare(`UPDATE bookings SET credit_released = 1, updated_at = unixepoch()
      WHERE id = ? AND credit_released = 0 AND EXISTS(SELECT 1 FROM package_escrow_ledger l
        WHERE l.booking_id=bookings.id AND l.kind='release' AND l.bucket='available')`).bind(bookingId),
  ]);
  return { ok: (results[0]?.meta.changes ?? 0) === 1, duplicate: false,
    releasedNetSatang: sessionNet, taxWithheldSatang: tax.taxWithheldSatang, payoutAmountSatang: tax.payoutAmountSatang };
}

import type { D1BookingDatabase } from '../bookings/d1-booking-payment';

type RecoverySource = { id: string; amountSatang: number; reservedRecoverySatang: number; recoveredSatang?: number };
export function planStripeRecoveries(input: { entitlementSatang: number; teacherDebitSatang: number; sources: RecoverySource[] }) {
  for (const amount of [input.entitlementSatang, input.teacherDebitSatang,
    ...input.sources.flatMap(s => [s.amountSatang, s.reservedRecoverySatang,s.recoveredSatang ?? 0])]) {
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('invalid_recovery_basis');
  }
  if (input.teacherDebitSatang > input.entitlementSatang) throw new Error('invalid_recovery_basis');
  const seen = new Set<string>();
  let sent = 0;
  let reserved = 0;
  let recovered = 0;
  for (const source of input.sources) {
    if (seen.has(source.id) || source.reservedRecoverySatang > source.amountSatang
      || (source.recoveredSatang ?? 0)>source.reservedRecoverySatang) throw new Error('invalid_recovery_basis');
    seen.add(source.id);
    sent += source.amountSatang;
    reserved += source.reservedRecoverySatang;
    recovered += source.recoveredSatang ?? 0;
  }
  if (!Number.isSafeInteger(sent) || !Number.isSafeInteger(reserved) || !Number.isSafeInteger(recovered)
    || sent-recovered > input.entitlementSatang) {
    throw new Error('invalid_recovery_basis');
  }
  const targetRecoverySatang = Math.max(0, sent - (input.entitlementSatang - input.teacherDebitSatang));
  if (reserved > targetRecoverySatang) {
    // All reversals already have provider receipts. Reinstatement restores the
    // teacher's remaining entitlement through balance accounting, never by
    // issuing an automatic transfer from this recovery processor.
    if (recovered !== reserved) throw new Error('recovery_reconciliation_required');
    return { targetRecoverySatang,reservedRecoverySatang: reserved,
      recoveredSurplusSatang: recovered-targetRecoverySatang,jobs: [] };
  }
  let remaining = targetRecoverySatang - reserved;
  const jobs: Array<{ allocationId: string; amountSatang: number }> = [];
  for (const source of input.sources) {
    const amount = Math.min(remaining, source.amountSatang - source.reservedRecoverySatang);
    if (amount > 0) jobs.push({ allocationId: source.id, amountSatang: amount });
    remaining -= amount;
  }
  if (remaining !== 0) throw new Error('invalid_recovery_basis');
  return { targetRecoverySatang, reservedRecoverySatang: reserved, jobs };
}

export async function queueD1StripeRefundRecoveries(db: D1BookingDatabase, paymentId: string, eventId: string, kind: 'booking' | 'package' = 'booking') {
  const allocations = kind === 'package' ? 'stripe_package_transfer_allocations' : 'stripe_transfer_allocations';
  const recoveries = kind === 'package' ? 'stripe_package_transfer_recoveries' : 'stripe_transfer_recoveries';
  const row = await db.prepare(kind === 'package' ? `SELECT s.funded_satang AS entitlementSatang,
    s.teacher_debit_satang AS teacherDebitSatang,'available' AS bucket,
    EXISTS(SELECT 1 FROM stripe_package_transfer_allocations a WHERE a.payment_id=p.id
      AND a.status='queued' AND a.first_attempt_at IS NOT NULL) AS indeterminate
    FROM package_payment_records p JOIN stripe_package_source_balances s ON s.payment_id=p.id
    LEFT JOIN stripe_package_refund_adjustments d ON d.payment_id=p.id
    LEFT JOIN stripe_dispute_teacher_adjustments e ON e.package_payment_id=p.id WHERE p.id=? AND (d.payment_id IS NOT NULL OR e.id IS NOT NULL)` : `SELECT source.funded_satang AS entitlementSatang,
    source.teacher_debit_satang AS teacherDebitSatang,
    CASE WHEN EXISTS(SELECT 1 FROM wallet_ledger l WHERE l.payment_id=p.id AND l.kind='escrow_release' AND l.bucket='available')
      THEN 'available' ELSE 'pending' END AS bucket,
    EXISTS(SELECT 1 FROM ${allocations} a WHERE a.payment_id=p.id
      AND a.status='queued' AND a.first_attempt_at IS NOT NULL) AS indeterminate
    FROM payments p JOIN stripe_booking_source_balances source ON source.payment_id=p.id
    LEFT JOIN stripe_refund_teacher_adjustments d ON d.payment_id=p.id
    LEFT JOIN stripe_dispute_teacher_adjustments e ON e.booking_payment_id=p.id WHERE p.id=? AND (d.payment_id IS NOT NULL OR e.id IS NOT NULL)`)
    .bind(paymentId).first() as { entitlementSatang: number | null; teacherDebitSatang: number; bucket: string; indeterminate: number } | null;
  if (!row) throw new Error('refund_adjustment_pending');
  if (row.indeterminate) throw new Error('transfer_reconciliation_required');
  if (row.bucket === 'pending') return { targetRecoverySatang: 0, reservedRecoverySatang: 0, jobs: [] };
  if (row.entitlementSatang === null) throw new Error('settlement_entitlement_pending');
  const sources = await db.prepare(`SELECT json_group_array(json_object('id',id,'amountSatang',amount_satang,
    'reservedRecoverySatang',reserved,'recoveredSatang',recovered)) AS payload FROM (
    SELECT a.id,a.amount_satang,coalesce((SELECT sum(r.amount_satang) FROM ${recoveries} r
      WHERE r.allocation_id=a.id),0) AS reserved,
      coalesce((SELECT sum(r.amount_satang) FROM ${recoveries} r WHERE r.allocation_id=a.id AND r.status='recovered'),0) AS recovered
    FROM ${allocations} a
    WHERE a.payment_id=? AND a.status='sent' ORDER BY a.created_at DESC,a.id DESC)`)
    .bind(paymentId).first() as { payload?: string } | null;
  const plan = planStripeRecoveries({ entitlementSatang: row.entitlementSatang,
    teacherDebitSatang: row.teacherDebitSatang, sources: JSON.parse(sources?.payload || '[]') as RecoverySource[] });
  if ('recoveredSurplusSatang' in plan) return plan;
  if (plan.jobs.length) await db.batch(plan.jobs.map(job => db.prepare(`INSERT INTO ${recoveries}
    (id,allocation_id,event_id,amount_satang)
    SELECT ?,?,?,? WHERE
      coalesce((SELECT sum(r.amount_satang) FROM ${recoveries} r
        JOIN ${allocations} a ON a.id=r.allocation_id WHERE a.payment_id=?),0) + ? <= ?
    ON CONFLICT(allocation_id,event_id) DO NOTHING`)
    .bind(crypto.randomUUID(), job.allocationId, eventId, job.amountSatang,
      paymentId, job.amountSatang, plan.targetRecoverySatang)));
  const saved = await db.prepare(`SELECT coalesce(sum(r.amount_satang),0) AS reserved
    FROM ${recoveries} r JOIN ${allocations} a ON a.id=r.allocation_id
    WHERE a.payment_id=?`).bind(paymentId).first() as { reserved: number } | null;
  if (saved?.reserved !== plan.targetRecoverySatang) throw new Error('recovery_queue_retry_required');
  return plan;
}

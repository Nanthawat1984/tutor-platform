import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

export async function listD1PackageCredits(db: D1BookingDatabase, parentId: string) {
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', p.id, 'packageId', p.package_id, 'courseId', p.course_id, 'studentId', p.student_id,
      'sessionsTotal', p.sessions_total, 'sessionsUsed', p.sessions_used,
      'sessionsRemaining', p.sessions_remaining, 'amountSatang', p.amount_satang,
      'status', p.status
    )) AS payload
    FROM package_purchases AS p
    WHERE p.parent_id = ? AND p.status IN ('active', 'depleted')
    ORDER BY p.created_at DESC
  `).bind(parentId).first() as { payload?: string } | null;
  return JSON.parse(row?.payload || '[]') as Array<{
    id: string; packageId: string; courseId: string; studentId: string | null; sessionsTotal: number;
    sessionsUsed: number; sessionsRemaining: number; amountSatang: number; status: string;
  }>;
}

export async function consumeD1PackageCredit(
  db: D1BookingDatabase,
  input: { purchaseId: string; parentId: string; bookingId: string },
) {
  const duplicate = await db.prepare(`
    SELECT p.sessions_remaining AS remaining, p.teacher_id AS teacherId
    FROM package_credit_ledger l
    JOIN package_purchases p ON p.id = l.purchase_id
    WHERE l.purchase_id = ? AND l.parent_id = ? AND l.booking_id = ? AND l.kind = 'consume'
  `).bind(input.purchaseId, input.parentId, input.bookingId).first() as { remaining?: number; teacherId?: string } | null;
  if (duplicate) return { ok: true, duplicate: true, remaining: duplicate.remaining, teacherId: duplicate.teacherId, ledgerChanged: false };

  const results = await db.batch([
    db.prepare(`
      UPDATE package_purchases
      SET sessions_used = sessions_used + 1,
        sessions_remaining = sessions_remaining - 1,
        status = CASE WHEN sessions_remaining = 1 THEN 'depleted' ELSE 'active' END,
        updated_at = unixepoch()
      WHERE id = ? AND parent_id = ? AND status = 'active' AND sessions_remaining > 0
        AND NOT EXISTS (
          SELECT 1 FROM package_credit_ledger l
          WHERE l.purchase_id = package_purchases.id AND l.booking_id = ? AND l.kind = 'consume'
        )
        AND EXISTS (
          SELECT 1 FROM bookings b
          WHERE b.id = ? AND b.package_purchase_id = package_purchases.id
            AND b.parent_id = package_purchases.parent_id AND b.student_id = package_purchases.student_id
            AND b.course_id = package_purchases.course_id AND b.teacher_id = package_purchases.teacher_id
            AND b.status = 'confirmed' AND b.paid_with_credit = 1
        )
    `).bind(input.purchaseId, input.parentId, input.bookingId, input.bookingId),
    db.prepare(`
      INSERT INTO package_credit_ledger (id, purchase_id, parent_id, booking_id, kind, sessions_delta, balance_after)
      SELECT ?, p.id, p.parent_id, ?, 'consume', -1, p.sessions_remaining
      FROM package_purchases p WHERE p.id = ? AND p.parent_id = ? AND changes() = 1
      ON CONFLICT(purchase_id, booking_id, kind) DO NOTHING
    `).bind(crypto.randomUUID(), input.bookingId, input.purchaseId, input.parentId),
  ]);
  const updated = await db.prepare(`
    SELECT sessions_remaining AS remaining, teacher_id AS teacherId
    FROM package_purchases WHERE id = ? AND parent_id = ?
  `).bind(input.purchaseId, input.parentId).first() as { remaining?: number; teacherId?: string } | null;
  const ledgerChanged = results[1]?.meta.changes === 1;
  if ((results[0]?.meta.changes ?? 0) !== 1 || !ledgerChanged || !updated) {
    const retryDuplicate = await db.prepare(`
      SELECT p.sessions_remaining AS remaining, p.teacher_id AS teacherId
      FROM package_credit_ledger l JOIN package_purchases p ON p.id = l.purchase_id
      WHERE l.purchase_id = ? AND l.parent_id = ? AND l.booking_id = ? AND l.kind = 'consume'
    `).bind(input.purchaseId, input.parentId, input.bookingId).first() as { remaining?: number; teacherId?: string } | null;
    if (retryDuplicate) return { ok: true, duplicate: true, remaining: retryDuplicate.remaining, teacherId: retryDuplicate.teacherId, ledgerChanged: false };
    const eligible = await db.prepare(`
      SELECT 1 AS eligible FROM bookings
      WHERE id = ? AND package_purchase_id = ? AND parent_id = ? AND status = 'confirmed' AND paid_with_credit = 1
    `).bind(input.bookingId, input.purchaseId, input.parentId).first();
    return { ok: false, error: eligible ? 'insufficient_credit' as const : 'booking_not_eligible' as const };
  }

  if (ledgerChanged && (updated.remaining ?? 0) <= 2) {
    const depleted = (updated.remaining ?? 0) === 0;
    await db.prepare(`
      INSERT INTO notifications (id, user_id, type, entity_id, title, body, data_json)
      VALUES (?, ?, 'package', ?, ?, ?, ?)
      ON CONFLICT(user_id, type, entity_id) DO NOTHING
    `).bind(
      crypto.randomUUID(), input.parentId, input.purchaseId + (depleted ? ':depleted' : ':low'),
      depleted ? 'เครดิตแพ็กเกจหมดแล้ว' : 'เครดิตแพ็กเกจใกล้หมด',
      depleted ? 'เครดิตแพ็กเกจใช้ครบแล้ว ซื้อเพิ่มเพื่อจองเรียนต่อได้เลย' : 'เครดิตแพ็กเกจเหลือ ' + updated.remaining + ' ครั้ง',
      JSON.stringify({ purchaseId: input.purchaseId, remaining: updated.remaining }),
    ).run();
  }
  return { ok: true, duplicate: false, remaining: updated.remaining, teacherId: updated.teacherId, ledgerChanged };
}

export async function refundD1PackageCredit(
  db: D1BookingDatabase,
  input: { purchaseId: string; parentId: string; bookingId: string },
) {
  const purchase = await db.prepare(`
    SELECT sessions_remaining AS remaining, sessions_used AS used
    FROM package_purchases WHERE id = ? AND parent_id = ? AND status IN ('active', 'depleted')
  `).bind(input.purchaseId, input.parentId).first() as { remaining?: number; used?: number } | null;
  if (!purchase || (purchase.used || 0) <= 0) return { ok: false, error: 'purchase_not_found' as const };
  const prior = await db.prepare(`
    SELECT id FROM package_credit_ledger WHERE purchase_id = ? AND booking_id = ? AND kind = 'consume'
  `).bind(input.purchaseId, input.bookingId).first();
  if (!prior) return { ok: false, error: 'credit_not_consumed' as const };
  const ledger = await db.prepare(`
    INSERT INTO package_credit_ledger (id, purchase_id, parent_id, booking_id, kind, sessions_delta, balance_after)
    SELECT ?, ?, ?, ?, 'refund', 1, sessions_remaining + 1
    FROM package_purchases WHERE id = ? AND parent_id = ?
    ON CONFLICT(purchase_id, booking_id, kind) DO NOTHING
  `).bind(crypto.randomUUID(), input.purchaseId, input.parentId, input.bookingId, input.purchaseId, input.parentId).run();
  if (ledger.meta.changes !== 1) return { ok: true, duplicate: true };
  await db.prepare(`
    UPDATE package_purchases SET sessions_used = sessions_used - 1,
      sessions_remaining = sessions_remaining + 1,
      status = 'active', updated_at = unixepoch()
    WHERE id = ? AND parent_id = ? AND sessions_used > 0
  `).bind(input.purchaseId, input.parentId).run();
  return { ok: true, duplicate: false };
}

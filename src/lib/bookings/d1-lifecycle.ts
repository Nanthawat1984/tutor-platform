import { decideCancel, decideReschedule } from '@/lib/booking-policy';
import { validateBookingSlot, type AvailabilityBooking, type AvailabilitySchedule } from '@/lib/booking/availability';
import type { D1BookingDatabase } from './d1-booking-payment';
import { createD1Notification } from '@/lib/notifications/d1';
import { createD1WalletRefundStatement } from '@/lib/payments/d1-parent-wallet';

type LifecycleInput = { bookingId: string; uid: string; actorRole: 'parent' | 'teacher'; reason?: string };
type D1RescheduleSlot = { scheduleId: string; date: string; startTime: string; endTime: string };

export async function rescheduleD1Booking(
  db: D1BookingDatabase,
  input: LifecycleInput & { slot: D1RescheduleSlot },
) {
  const booking = await db.prepare(`
    SELECT id, parent_id AS parentId, teacher_id AS teacherId, course_id AS courseId,
      booking_date AS bookingDate, start_time AS startTime, end_time AS endTime,
      status, reschedule_count AS rescheduleCount, dispute_status AS disputeStatus
    FROM bookings WHERE id = ?
  `).bind(input.bookingId).first() as {
    id?: string; parentId?: string; teacherId?: string; courseId?: string; bookingDate?: string;
    startTime?: string; endTime?: string; status?: string; rescheduleCount?: number; disputeStatus?: string;
  } | null;
  if (!booking?.id || !booking.courseId || !booking.teacherId) return { ok: false, error: 'not_found' as const };
  if (booking[input.actorRole === 'parent' ? 'parentId' : 'teacherId'] !== input.uid) return { ok: false, error: 'forbidden' as const };
  if (booking.disputeStatus === 'open') return { ok: false, error: 'invalid_status' as const };
  if (booking.bookingDate === input.slot.date && booking.startTime === input.slot.startTime && booking.endTime === input.slot.endTime) {
    return { ok: false, error: 'invalid_slot' as const };
  }
  const decision = decideReschedule({
    status: booking.status || '', bookingDate: booking.bookingDate || '', startTime: booking.startTime || '',
    rescheduleCount: Number(booking.rescheduleCount) || 0,
  });
  if (!decision.allowed) return { ok: false, error: decision.reason };

  const [scheduleRow, courseRow, conflictRows] = await Promise.all([
    db.prepare(`SELECT id, course_id AS courseId, teacher_id AS teacherId, day_of_week AS dayOfWeek,
      start_time AS startTime, end_time AS endTime, start_date AS startDate, end_date AS endDate,
      is_recurring AS isRecurring, is_active AS isActive FROM schedules WHERE id = ? AND course_id = ? AND teacher_id = ?`)
      .bind(input.slot.scheduleId, booking.courseId, booking.teacherId).first() as Promise<{
        id?: string; courseId?: string; teacherId?: string; dayOfWeek?: number; startTime?: string; endTime?: string;
        startDate?: string; endDate?: string | null; isRecurring?: number; isActive?: number;
      } | null>,
    db.prepare('SELECT duration_minutes AS durationMinutes, is_active AS isActive FROM courses WHERE id = ? AND teacher_id = ?')
      .bind(booking.courseId, booking.teacherId).first() as Promise<{ durationMinutes?: number; isActive?: number } | null>,
    db.prepare(`SELECT json_group_array(json_object('id', item.id, 'teacherId', item.teacher_id,
      'bookingDate', item.booking_date, 'startTime', item.start_time, 'endTime', item.end_time, 'status', item.status)) AS payload
      FROM (SELECT id, teacher_id, booking_date, start_time, end_time, status FROM bookings
        WHERE teacher_id = ? AND booking_date = ? AND status IN ('pending','confirmed') AND id <> ? LIMIT 200) AS item`)
      .bind(booking.teacherId, input.slot.date, booking.id).first() as Promise<{ payload?: string | null } | null>,
  ]);
  if (!scheduleRow || !courseRow || courseRow.isActive !== 1) return { ok: false, error: 'slot_unavailable' as const };
  const schedule: AvailabilitySchedule = {
    id: scheduleRow.id || '', courseId: scheduleRow.courseId || '', teacherId: scheduleRow.teacherId || '',
    dayOfWeek: Number(scheduleRow.dayOfWeek), startTime: scheduleRow.startTime || '', endTime: scheduleRow.endTime || '',
    startDate: scheduleRow.startDate || null, endDate: scheduleRow.endDate || null,
    isRecurring: scheduleRow.isRecurring === 1, isActive: scheduleRow.isActive === 1,
  };
  let conflicts: AvailabilityBooking[] = [];
  if (conflictRows?.payload) {
    try {
      conflicts = JSON.parse(conflictRows.payload) as AvailabilityBooking[];
    } catch {
      return { ok: false, error: 'slot_unavailable' as const };
    }
  }
  const validation = validateBookingSlot({
    schedule, bookingDate: input.slot.date, startTime: input.slot.startTime, endTime: input.slot.endTime,
    courseDurationMinutes: Number(courseRow.durationMinutes) || 0,
    bookings: conflicts,
  });
  if (!validation.ok) return { ok: false, error: validation.reason === 'booking_conflict' ? 'booking_conflict' as const : 'slot_unavailable' as const };

  const newCount = (Number(booking.rescheduleCount) || 0) + 1;
  const update = await db.prepare(`
    UPDATE bookings SET booking_date = ?, start_time = ?, end_time = ?, reschedule_count = ?,
      late_reschedule = ?, updated_at = unixepoch()
    WHERE id = ? AND reschedule_count = ? AND booking_date = ? AND start_time = ? AND end_time = ?
      AND status IN ('pending','confirmed') AND coalesce(dispute_status, 'none') <> 'open'
      AND ((? = 'parent' AND parent_id = ?) OR (? = 'teacher' AND teacher_id = ?))
      AND NOT EXISTS (SELECT 1 FROM bookings other WHERE other.teacher_id = bookings.teacher_id
        AND other.id <> bookings.id AND other.booking_date = ? AND other.status IN ('pending','confirmed')
        AND other.start_time < ? AND other.end_time > ?)
      AND EXISTS (SELECT 1 FROM schedules s WHERE s.id = ? AND s.course_id = bookings.course_id
        AND s.teacher_id = bookings.teacher_id AND s.is_active = 1)
  `).bind(
    validation.slot.date, validation.slot.startTime, validation.slot.endTime, newCount, decision.late ? 1 : 0,
    booking.id, Number(booking.rescheduleCount) || 0, booking.bookingDate || '', booking.startTime || '', booking.endTime || '',
    input.actorRole, input.uid, input.actorRole, input.uid,
    validation.slot.date, validation.slot.endTime, validation.slot.startTime, input.slot.scheduleId,
  ).run();
  if (update.meta.changes !== 1) return { ok: false, error: 'booking_conflict' as const };

  const slotLabel = `${validation.slot.date} ${validation.slot.startTime}-${validation.slot.endTime} น.`;
  const lateNote = decision.late ? ' (แจ้งล่วงหน้าน้อยกว่า 24 ชม. — ครูจะเห็นธงนี้)' : '';
  const otherId = input.actorRole === 'parent' ? booking.teacherId : booking.parentId || '';
  const actorLabel = input.actorRole === 'parent' ? 'ผู้ปกครอง' : 'ครู';
  const entityId = `rescheduled:${booking.id}:${newCount}`;
  if (otherId) await createD1Notification(db, {
    userId: otherId, type: 'booking', entityId,
    title: 'มีการเลื่อนเวลาเรียน',
    body: `${actorLabel}ขอเลื่อนคลาสเป็น ${slotLabel}${lateNote}`,
    data: { bookingId: booking.id, bookingDate: validation.slot.date, startTime: validation.slot.startTime },
  });
  await createD1Notification(db, {
    userId: input.uid, type: 'booking', entityId: `${entityId}:actor`,
    title: 'เลื่อนเวลาเรียนสำเร็จ', body: `คลาสถูกเลื่อนเป็น ${slotLabel} แล้ว`,
    data: { bookingId: booking.id, bookingDate: validation.slot.date, startTime: validation.slot.startTime },
  });
  return { ok: true as const, late: decision.late, rescheduleCount: newCount };
}

export async function listD1Disputes(db: D1BookingDatabase, status: 'open' | 'resolved') {
  const rows = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', b.id, 'status', b.dispute_status, 'courseTitle', c.title, 'studentName', s.name,
      'parentName', parent.display_name, 'teacherName', teacher.display_name,
      'bookingDate', b.booking_date, 'reason', b.dispute_reason, 'note', b.dispute_note,
      'outcome', b.dispute_outcome, 'refundedSatang', b.dispute_refunded_amount_satang, 'refundKind', b.dispute_refunded_kind
    )) AS payload
    FROM bookings AS b
    JOIN courses AS c ON c.id = b.course_id
    JOIN students AS s ON s.id = b.student_id
    JOIN accounts AS parent ON parent.id = b.parent_id
    JOIN accounts AS teacher ON teacher.id = b.teacher_id
    WHERE b.dispute_status = ?
    ORDER BY b.dispute_created_at DESC LIMIT 100
  `).bind(status).first() as { payload?: string } | null;
  return JSON.parse(rows?.payload || '[]') as Array<{
    id: string; status: string; courseTitle: string; studentName: string; parentName: string;
    teacherName: string; bookingDate: string; reason: string | null; note: string | null;
    outcome: string | null; refundedSatang: number;
  }>;
}

export async function cancelD1Booking(db: D1BookingDatabase, input: LifecycleInput) {
  const row = await db.prepare(`
    SELECT b.id, b.status, b.booking_date AS bookingDate, b.start_time AS startTime,
      b.parent_id AS parentId, b.teacher_id AS teacherId,
      b.package_purchase_id AS packagePurchaseId, b.paid_with_credit AS paidWithCredit,
      b.credit_released AS creditReleased, b.dispute_status AS disputeStatus,
      p.id AS paymentId, p.payment_provider AS paymentProvider, p.wallet_applied_satang AS walletAppliedSatang, p.status AS paymentStatus, p.amount_satang AS amountSatang,
      p.gross_amount_satang AS grossAmountSatang, p.net_amount_satang AS netAmountSatang,
      p.wallet_payout_satang AS walletPayoutSatang
    FROM bookings AS b LEFT JOIN payments AS p ON p.booking_id = b.id
    WHERE b.id = ?
  `).bind(input.bookingId).first() as {
    id?: string; status?: string; bookingDate?: string; startTime?: string;
    parentId?: string; teacherId?: string; paymentId?: string | null; paymentProvider?: string; walletAppliedSatang?: number; paymentStatus?: string | null;
    amountSatang?: number | null; grossAmountSatang?: number | null; netAmountSatang?: number | null;
    walletPayoutSatang?: number | null; packagePurchaseId?: string | null;
    paidWithCredit?: number; creditReleased?: number; disputeStatus?: string;
  } | null;
  if (!row) return { ok: false, error: 'not_found' as const };
  if (row[input.actorRole === 'parent' ? 'parentId' : 'teacherId'] !== input.uid) return { ok: false, error: 'forbidden' as const };
  if (row.disputeStatus === 'open') return { ok: false, error: 'dispute_open' as const };
  const decision = decideCancel({ status: row.status || '', bookingDate: row.bookingDate || '', startTime: row.startTime || '' });
  if (decision.refund === 'none') return { ok: false, error: decision.reason };

  const note = (input.reason || '').trim().slice(0, 500) || null;
  if (row.paidWithCredit === 1) {
    if (!row.packagePurchaseId) return { ok: false, error: 'credit_not_found' as const };
    if (row.creditReleased === 1) return { ok: false, error: 'credit_already_released' as const };
    const refundCredit = decision.refund === 'full';
    const results = await db.batch([
      db.prepare(`UPDATE bookings SET status = 'cancelled', cancel_reason = ?, updated_at = unixepoch()
        WHERE id = ? AND package_purchase_id = ? AND paid_with_credit = 1 AND credit_released = 0
          AND status IN ('pending', 'confirmed') AND coalesce(dispute_status, 'none') <> 'open'
          AND ((? = 'parent' AND parent_id = ?) OR (? = 'teacher' AND teacher_id = ?))
          AND EXISTS (SELECT 1 FROM package_purchases p WHERE p.id = bookings.package_purchase_id
            AND p.parent_id = bookings.parent_id AND p.sessions_used > 0 AND p.status IN ('active', 'depleted'))
          AND (? = 0 OR (EXISTS (SELECT 1 FROM package_credit_ledger l WHERE l.purchase_id = bookings.package_purchase_id
            AND l.parent_id = bookings.parent_id AND l.booking_id = bookings.id AND l.kind = 'consume')
            AND NOT EXISTS (SELECT 1 FROM package_credit_ledger l WHERE l.purchase_id = bookings.package_purchase_id
              AND l.booking_id = bookings.id AND l.kind = 'refund')))`)
        .bind(note, input.bookingId, row.packagePurchaseId, input.actorRole, input.uid, input.actorRole, input.uid, refundCredit ? 1 : 0),
      ...(refundCredit ? [
        db.prepare(`INSERT INTO package_credit_ledger (id, purchase_id, parent_id, booking_id, kind, sessions_delta, balance_after)
          SELECT ?, p.id, p.parent_id, ?, 'refund', 1, p.sessions_remaining + 1
          FROM package_purchases p WHERE p.id = ? AND p.parent_id = ? AND changes() = 1
          ON CONFLICT(purchase_id, booking_id, kind) DO NOTHING`)
          .bind(crypto.randomUUID(), input.bookingId, row.packagePurchaseId, row.parentId || ''),
        db.prepare(`UPDATE package_purchases SET sessions_used = sessions_used - 1,
          sessions_remaining = sessions_remaining + 1, status = 'active', updated_at = unixepoch()
          WHERE id = ? AND parent_id = ? AND sessions_used > 0 AND changes() = 1`)
          .bind(row.packagePurchaseId, row.parentId || ''),
      ] : []),
    ]);
    const changed = (results[0]?.meta.changes ?? 0) === 1;
    if (!changed) return { ok: false, error: 'conflict' as const };
    if (refundCredit && ((results[1]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1)) {
      return { ok: false, error: 'refund_failed' as const };
    }
    if (row.parentId) await createD1Notification(db, {
      userId: row.parentId, type: 'booking', entityId: `cancelled:${input.bookingId}`,
      title: 'ยกเลิกการจองแล้ว',
      body: refundCredit ? 'ยกเลิกคลาสแล้วและคืนเครดิตแพ็กเกจ 1 ครั้ง' : 'ยกเลิกคลาสแล้ว โดยเครดิตแพ็กเกจไม่คืนสำหรับการยกเลิกล่วงหน้าน้อยกว่า 24 ชั่วโมง',
      data: { bookingId: input.bookingId, refundedCredits: refundCredit ? 1 : 0 },
    });
    return { ok: true, refundedSatang: 0, refundedCredits: refundCredit ? 1 : 0 };
  }
  if (row.status === 'pending' || !row.paymentId || row.paymentStatus !== 'paid') {
    const results = await db.batch([
      db.prepare(`UPDATE bookings SET status = 'cancelled', cancel_reason = ?, updated_at = unixepoch()
        WHERE id = ? AND status IN ('pending', 'confirmed')`).bind(note, input.bookingId),
      db.prepare(`UPDATE payments SET status = 'cancelled', updated_at = unixepoch()
        WHERE id = ? AND status IN ('pending', 'awaiting_review')`).bind(row.paymentId || null),
    ]);
    const changed = (results[0]?.meta.changes ?? 0) === 1;
    if (changed && row.parentId) await createD1Notification(db, { userId: row.parentId, type: 'booking', entityId: `cancelled:${input.bookingId}`, title: 'ยกเลิกการจองแล้ว', body: 'รายการจองของคุณถูกยกเลิกแล้ว', data: { bookingId: input.bookingId } });
    return { ok: changed, refundedSatang: 0, refundedCredits: 0 };
  }

  if (row.paymentProvider === 'stripe') {
    const { queueD1StripeCancellationRefund } = await import('@/lib/payments/d1-stripe-refund-request');
    const paid = Number(row.amountSatang || 0) + Number(row.walletAppliedSatang || 0);
    return queueD1StripeCancellationRefund(db, { paymentId: row.paymentId, bookingId: input.bookingId,
      actorId: input.uid, actorRole: input.actorRole,
      totalRefundSatang: decision.refund === 'full' ? paid : Math.round(paid / 2), note });
  }
  const gross = Number(row.grossAmountSatang) || Number(row.amountSatang) || 0;
  const net = (Number(row.netAmountSatang) || 0) + (Number(row.walletPayoutSatang) || 0);
  const full = decision.refund === 'full';
  const refund = full ? gross : Math.round(gross / 2);
  const teacherAvailable = full ? 0 : Math.round(net / 2);
  const results = await db.batch([
    db.prepare(`UPDATE bookings SET status = 'cancelled', cancel_reason = ?, updated_at = unixepoch()
      WHERE id = ? AND status = 'confirmed'`).bind(note, input.bookingId),
    db.prepare(`UPDATE payments SET status = 'refunded', refund_amount_satang = ?, refund_destination = 'parent_wallet', updated_at = unixepoch()
      WHERE id = ? AND status = 'paid'`).bind(refund, row.paymentId),
    db.prepare(`INSERT INTO parent_wallet_ledger (id, parent_id, payment_id, kind, amount_satang)
      VALUES (?, ?, ?, 'refund', ?) ON CONFLICT(payment_id, kind) DO NOTHING`)
      .bind(crypto.randomUUID(), row.parentId || '', row.paymentId, refund),
    createD1WalletRefundStatement(db, {
      paymentId: row.paymentId,
      parentId: row.parentId || '',
      amountSatang: refund,
      note: note || 'คืนเงินจากการยกเลิกการจอง',
    }),
    db.prepare(`INSERT INTO wallet_ledger (id, teacher_id, payment_id, kind, bucket, amount_satang)
      VALUES (?, ?, ?, 'escrow_release', 'pending', ?)
      ON CONFLICT(payment_id, kind, bucket) DO NOTHING`)
      .bind(crypto.randomUUID(), row.teacherId || '', row.paymentId, -net),
    ...(teacherAvailable > 0 ? [db.prepare(`INSERT INTO wallet_ledger (id, teacher_id, payment_id, kind, bucket, amount_satang)
      VALUES (?, ?, ?, 'escrow_release', 'available', ?)
      ON CONFLICT(payment_id, kind, bucket) DO NOTHING`)
      .bind(crypto.randomUUID(), row.teacherId || '', row.paymentId, teacherAvailable)] : []),
  ]);
  const changed = (results[0]?.meta.changes ?? 0) === 1;
  if (changed && row.parentId) await createD1Notification(db, { userId: row.parentId, type: 'booking', entityId: `cancelled:${input.bookingId}`, title: 'ยกเลิกการจองแล้ว', body: `คืนเครดิตวอลเล็ต ${refund / 100} บาทตามนโยบาย`, data: { bookingId: input.bookingId, refundedSatang: refund } });
  return { ok: changed, refundedSatang: refund, refundedCredits: 0 };
}

export async function fileD1BookingDispute(
  db: D1BookingDatabase,
  input: { bookingId: string; uid: string; reason: string; note?: string },
) {
  const reason = input.reason.trim().slice(0, 200);
  if (!reason) return { ok: false, error: 'reason_required' as const };
  const row = await db.prepare(`SELECT status, parent_id AS parentId, teacher_id AS teacherId, dispute_status AS disputeStatus FROM bookings WHERE id = ?`)
    .bind(input.bookingId).first() as { status?: string; parentId?: string; teacherId?: string; disputeStatus?: string } | null;
  if (!row) return { ok: false, error: 'not_found' as const };
  if (row.parentId !== input.uid && row.teacherId !== input.uid) return { ok: false, error: 'forbidden' as const };
  if (row.status !== 'confirmed' && row.status !== 'completed') return { ok: false, error: 'invalid_status' as const };
  if (row.disputeStatus === 'open') return { ok: false, error: 'already_open' as const };
  const result = await db.prepare(`UPDATE bookings SET dispute_status = 'open', dispute_reason = ?,
    dispute_note = ?, dispute_filed_by = ?, dispute_created_at = unixepoch(), updated_at = unixepoch()
    WHERE id = ? AND dispute_status <> 'open'`).bind(reason, (input.note || '').slice(0, 2000) || null, input.uid, input.bookingId).run();
  const changed = result.meta.changes === 1;
  if (changed) {
    const admins = await db.prepare(`SELECT json_group_array(id) AS payload FROM accounts WHERE role = 'admin' AND disabled_at IS NULL LIMIT 20`).bind().first() as { payload?: string } | null;
    const ids = JSON.parse(admins?.payload || '[]') as string[];
    for (const userId of ids) await createD1Notification(db, { userId, type: 'dispute', entityId: `filed:${input.bookingId}`, title: 'มีข้อพิพาทใหม่', body: 'มีรายการจองถูกเปิดข้อพิพาท กรุณาตรวจสอบ', data: { bookingId: input.bookingId } });
  }
  return { ok: changed };
}

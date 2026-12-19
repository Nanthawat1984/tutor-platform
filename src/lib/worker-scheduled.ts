import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import { dispatchD1LineOutbox } from '@/lib/line/d1-outbox';
import { dispatchD1StripeRecoveries } from '@/lib/payments/d1-stripe-recovery-worker';
import { dispatchD1StripeRefunds } from '@/lib/payments/d1-stripe-refund-worker';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

type ScheduledDatabase = D1SessionDatabase;
type JsonRow = Record<string, unknown>;

type BookingReminder = {
  id: string;
  parentId: string;
  studentName: string;
  bookingDate: string;
  startTime: string;
};

type PaymentExpiry = {
  id: string;
  bookingId: string | null;
  parentId: string;
  studentName: string;
};

function parseRows(row: { payload?: string } | null): JsonRow[] {
  if (!row?.payload) return [];
  try {
    const value = JSON.parse(row.payload);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

async function readJsonRows(
  db: ScheduledDatabase,
  sql: string,
  ...values: (string | number | null)[]
): Promise<JsonRow[]> {
  const row = await db.prepare(sql).bind(...values).first() as { payload?: string } | null;
  return parseRows(row);
}

async function notify(
  db: ScheduledDatabase,
  input: {
    userId: string;
    type: string;
    entityId: string;
    title: string;
    body: string;
    data?: Record<string, unknown>;
  },
): Promise<boolean> {
  const result = await db.prepare(`
    INSERT INTO notifications (id, user_id, type, entity_id, title, body, data_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, type, entity_id) DO NOTHING
  `).bind(
    crypto.randomUUID(),
    input.userId,
    input.type,
    input.entityId,
    input.title,
    input.body,
    JSON.stringify(input.data || {}),
  ).run();
  return result.meta.changes === 1;
}

function bangkokNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  return { date, hour, minute, weekday: get('weekday'), totalMinutes: hour * 60 + minute };
}

export async function runPaymentExpiry(db: ScheduledDatabase, nowSeconds: number): Promise<number> {
  const expiryBefore = nowSeconds - 24 * 60 * 60;
  const rows = await readJsonRows(db, `
    SELECT json_group_array(json_object(
      'id', p.id, 'bookingId', p.booking_id, 'parentId', p.parent_id,
      'studentName', COALESCE(s.name, 'นักเรียน')
    )) AS payload
    FROM (
      SELECT p.id, p.booking_id, p.parent_id, b.student_id
      FROM payments AS p
      JOIN bookings AS b ON b.id = p.booking_id
      WHERE p.status = 'pending' AND ((p.payment_provider<>'stripe' AND p.created_at < ?)
        OR (p.payment_provider='stripe' AND p.stripe_checkout_expires_at<=?))
      ORDER BY p.created_at ASC
      LIMIT 200
    ) AS p
    LEFT JOIN students AS s ON s.id = p.student_id
  `, expiryBefore,nowSeconds);
  let expired = 0;
  for (const row of rows as PaymentExpiry[]) {
    const result = await db.prepare(`
      UPDATE payments SET status = 'cancelled', updated_at = ?
      WHERE id = ? AND status = 'pending' AND ((payment_provider<>'stripe' AND created_at < ?)
        OR (payment_provider='stripe' AND stripe_checkout_expires_at<=?))
    `).bind(nowSeconds, row.id, expiryBefore,nowSeconds).run();
    if (result.meta.changes !== 1) continue;
    expired += 1;
    if (row.bookingId) {
      await db.prepare(`
        UPDATE bookings SET status = 'cancelled', cancel_reason = 'payment_expired', updated_at = ?
        WHERE id = ? AND status = 'pending'
      `).bind(nowSeconds, row.bookingId).run();
    }
    await notify(db, {
      userId: row.parentId,
      type: 'payment',
      entityId: `expired:${row.id}`,
      title: 'รายการชำระเงินหมดอายุ',
      body: `รายการชำระเงินของ ${row.studentName || 'นักเรียน'} หมดเวลาชำระแล้ว จึงถูกยกเลิกอัตโนมัติ กรุณาจองใหม่อีกครั้ง`,
      data: { paymentId: row.id, bookingId: row.bookingId },
    });
  }

  const packageRows = await readJsonRows(db, `
    SELECT json_group_array(json_object(
      'id', r.id, 'purchaseId', p.id, 'parentId', r.parent_id,
      'packageTitle', pkg.title, 'studentName', coalesce(s.name, 'นักเรียน')
    )) AS payload
    FROM (
      SELECT id, purchase_id, parent_id FROM package_payment_records
      WHERE status = 'pending' AND ((payment_provider<>'stripe' AND created_at < ?)
        OR (payment_provider='stripe' AND stripe_checkout_expires_at<=?)) ORDER BY created_at ASC LIMIT 200
    ) r
    JOIN package_purchases p ON p.id = r.purchase_id
    JOIN packages pkg ON pkg.id = p.package_id
    LEFT JOIN students s ON s.id = p.student_id
  `, expiryBefore,nowSeconds);
  for (const row of packageRows as Array<{ id: string; purchaseId: string; parentId: string; packageTitle?: string; studentName?: string }>) {
    const result = await db.prepare(`UPDATE package_payment_records SET status = 'cancelled', updated_at = ?
      WHERE id = ? AND status = 'pending' AND ((payment_provider<>'stripe' AND created_at < ?)
        OR (payment_provider='stripe' AND stripe_checkout_expires_at<=?))`)
      .bind(nowSeconds, row.id, expiryBefore,nowSeconds).run();
    if (result.meta.changes !== 1) continue;
    expired += 1;
    await db.prepare(`UPDATE package_purchases SET status = 'cancelled', updated_at = ?
      WHERE id = ? AND status = 'pending'`).bind(nowSeconds, row.purchaseId).run();
    await notify(db, {
      userId: row.parentId,
      type: 'payment',
      entityId: `expired:package:${row.id}`,
      title: 'รายการชำระเงินแพ็กเกจหมดอายุ',
      body: `รายการซื้อแพ็กเกจ ${row.packageTitle || ''} หมดเวลาชำระแล้ว จึงถูกยกเลิก กรุณาทำรายการใหม่อีกครั้ง`,
      data: { paymentId: row.id, purchaseId: row.purchaseId },
    });
  }

  const cleanupBefore = nowSeconds - 3 * 24 * 60 * 60;
  const cleanedPayments = await db.prepare(`DELETE FROM payments WHERE id IN (
    SELECT id FROM payments WHERE status = 'cancelled' AND payment_provider<>'stripe' AND updated_at < ? ORDER BY updated_at ASC LIMIT 200
  )`).bind(cleanupBefore).run();
  const cleanedPackagePayments = await db.prepare(`DELETE FROM package_payment_records WHERE id IN (
    SELECT id FROM package_payment_records WHERE status = 'cancelled' AND payment_provider<>'stripe' AND updated_at < ? ORDER BY updated_at ASC LIMIT 200
  )`).bind(cleanupBefore).run();
  return expired + (cleanedPayments.meta.changes ?? 0) + (cleanedPackagePayments.meta.changes ?? 0);
}

async function readTodayConfirmedBookings(db: ScheduledDatabase, date: string): Promise<BookingReminder[]> {
  const rows = await readJsonRows(db, `
    SELECT json_group_array(json_object(
      'id', b.id, 'parentId', b.parent_id, 'studentName', s.name,
      'bookingDate', b.booking_date, 'startTime', b.start_time
    )) AS payload
    FROM (
      SELECT id, parent_id, student_id, booking_date, start_time
      FROM bookings WHERE booking_date = ? AND status = 'confirmed'
      ORDER BY start_time ASC LIMIT 200
    ) AS b
    JOIN students AS s ON s.id = b.student_id
  `, date);
  return rows as BookingReminder[];
}

async function runDailyBookingReminders(db: ScheduledDatabase, date: string): Promise<number> {
  const bookings = await readTodayConfirmedBookings(db, date);
  let sent = 0;
  for (const booking of bookings) {
    if (await notify(db, {
      userId: booking.parentId,
      type: 'reminder',
      entityId: `daily:${date}:${booking.id}`,
      title: 'เตรียมเรียนวันนี้!',
      body: `${booking.studentName} มีเซสชันเรียนวันนี้ เวลา ${booking.startTime} น.`,
      data: { bookingId: booking.id, bookingDate: date },
    })) sent += 1;
  }
  return sent;
}

async function runUpcomingReminders(db: ScheduledDatabase, now: ReturnType<typeof bangkokNow>): Promise<number> {
  const bookings = await readTodayConfirmedBookings(db, now.date);
  let sent = 0;
  for (const booking of bookings) {
    const [hour, minute] = booking.startTime.split(':').map(Number);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) continue;
    const minutesRemaining = hour * 60 + minute - now.totalMinutes;
    if (minutesRemaining < 15 || minutesRemaining > 45) continue;
    if (await notify(db, {
      userId: booking.parentId,
      type: 'reminder',
      entityId: `upcoming:${now.date}:${booking.id}`,
      title: 'ใกล้ถึงเวลาเรียนแล้ว',
      body: `${booking.studentName} จะเริ่มเรียนในอีกประมาณ ${minutesRemaining} นาที เวลา ${booking.startTime} น.`,
      data: { bookingId: booking.id, bookingDate: now.date, minutesRemaining },
    })) sent += 1;
  }
  return sent;
}

async function adminIds(db: ScheduledDatabase): Promise<string[]> {
  const rows = await readJsonRows(db, `
    SELECT json_group_array(json_object('id', id)) AS payload
    FROM (SELECT id FROM accounts WHERE role = 'admin' AND disabled_at IS NULL LIMIT 20)
  `);
  return rows.map((row) => String(row.id || '')).filter(Boolean);
}

async function runPayoutSummary(db: ScheduledDatabase, date: string): Promise<number> {
  const row = await db.prepare(`
    SELECT COUNT(*) AS count, COALESCE(SUM(amount_satang), 0) AS total
    FROM payouts WHERE status = 'requested'
  `).bind().first() as { count?: number; total?: number } | null;
  const count = Number(row?.count || 0);
  if (count === 0) return 0;
  const totalBaht = Math.floor(Number(row?.total || 0) / 100).toLocaleString('th-TH');
  let sent = 0;
  for (const userId of await adminIds(db)) {
    if (await notify(db, {
      userId,
      type: 'payout',
      entityId: `weekly-summary:${date}`,
      title: 'สรุปยอดโอนเงินประจำสัปดาห์',
      body: `มีคำขอเบิกเงินรอดำเนินการ ${count} รายการ ยอดรวม ${totalBaht} บาท`,
      data: { count, totalSatang: Number(row?.total || 0) },
    })) sent += 1;
  }
  return sent;
}

async function runPayoutReminder(db: ScheduledDatabase, date: string): Promise<number> {
  const row = await db.prepare(`
    SELECT COUNT(*) AS count, COALESCE(SUM(amount_satang), 0) AS total
    FROM payouts WHERE status IN ('requested', 'processing')
  `).bind().first() as { count?: number; total?: number } | null;
  const count = Number(row?.count || 0);
  if (count === 0) return 0;
  let sent = 0;
  for (const userId of await adminIds(db)) {
    if (await notify(db, {
      userId,
      type: 'payout',
      entityId: `weekly-reminder:${date}`,
      title: 'ถึงเวลาโอนเงินครู',
      body: `มีรายการเบิกเงินค้าง ${count} รายการ กรุณาตรวจสอบและแนบหลักฐานการโอน`,
      data: { count, totalSatang: Number(row?.total || 0) },
    })) sent += 1;
  }
  return sent;
}

async function runOpsAlert(db: ScheduledDatabase, nowSeconds: number): Promise<number> {
  const [lineFailed, stripe, awaiting, packageAwaiting] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS count FROM line_outbox WHERE status = 'failed'`).bind().first() as Promise<{ count?: number } | null>,
    db.prepare(`SELECT COUNT(*) AS count FROM stripe_events WHERE status = 'processing'`).bind().first() as Promise<{ count?: number } | null>,
    db.prepare(`SELECT COUNT(*) AS count FROM payments WHERE status = 'awaiting_review'`).bind().first() as Promise<{ count?: number } | null>,
    db.prepare(`SELECT COUNT(*) AS count FROM package_payment_records WHERE status = 'awaiting_review'`).bind().first() as Promise<{ count?: number } | null>,
  ]);
  const lineFailedCount = Number(lineFailed?.count || 0);
  const stripeCount = Number(stripe?.count || 0);
  const awaitingCount = Number(awaiting?.count || 0) + Number(packageAwaiting?.count || 0);
  if (lineFailedCount < 10 && stripeCount < 5 && awaitingCount < 20) return 0;
  const hour = Math.floor(nowSeconds / 3600);
  let sent = 0;
  for (const userId of await adminIds(db)) {
    if (await notify(db, {
      userId,
      type: 'system',
      entityId: `ops:${hour}`,
      title: 'สัญญาณเตือนระบบ',
      body: `LINE ล้มเหลว ${lineFailedCount} • webhook ค้าง ${stripeCount} • สลิปรอตรวจ ${awaitingCount}`,
      data: { lineOutboxFailed: lineFailedCount, stripeProcessing: stripeCount, awaitingReview: awaitingCount },
    })) sent += 1;
  }
  return sent;
}

async function refreshD1TeacherStats(db: ScheduledDatabase): Promise<number> {
  const result = await db.prepare(`
    UPDATE teacher_profiles SET
      total_students = (
        SELECT count(DISTINCT b.student_id) FROM bookings AS b
        WHERE b.teacher_id = teacher_profiles.account_id AND b.status IN ('confirmed', 'completed')
      ),
      rating = coalesce((SELECT avg(r.rating) FROM reviews AS r WHERE r.teacher_id = teacher_profiles.account_id AND r.is_visible = 1), 0),
      total_reviews = (SELECT count(*) FROM reviews AS r WHERE r.teacher_id = teacher_profiles.account_id AND r.is_visible = 1),
      updated_at = unixepoch()
    WHERE is_active = 1
  `).bind().run();
  return result.meta.changes;
}

export async function runD1ScheduledWork(
  cron: string,
  db: ScheduledDatabase,
  now = new Date(),
  line: { accessToken?: string; notificationsEnabled?: string; stripeRecoveryEnabled?: string; stripeRefundEnabled?: string } = {},
): Promise<void> {
  const bangkok = bangkokNow(now);
  const nowSeconds = Math.floor(now.getTime() / 1000);
  let result = 0;
  if (cron === '* * * * *') {
    const refunds = await dispatchD1StripeRefunds(db as unknown as D1BookingDatabase, line.stripeRefundEnabled);
    if (refunds.succeeded || refunds.submitted || refunds.retrying) console.log('[stripe-refund]', refunds);
    const recoveries = await dispatchD1StripeRecoveries(db as unknown as D1BookingDatabase, line.stripeRecoveryEnabled);
    if (recoveries.completed || recoveries.pending) console.log('[stripe-recovery]', recoveries);
    result += await dispatchD1LineOutbox(db, line, nowSeconds);
    if (bangkok.minute % 15 === 0) result += await runUpcomingReminders(db, bangkok);
    if (bangkok.minute === 0) result += await runPaymentExpiry(db, nowSeconds);
    if (bangkok.minute === 0) result += await refreshD1TeacherStats(db);
    if (bangkok.minute % 30 === 0) result += await runOpsAlert(db, nowSeconds);
    if (bangkok.hour === 9 && bangkok.minute === 0) {
      result += await runDailyBookingReminders(db, bangkok.date);
      if (bangkok.weekday === 'Tue') result += await runPayoutSummary(db, bangkok.date);
    }
    if (bangkok.weekday === 'Thu' && bangkok.hour === 16 && bangkok.minute === 0) {
      result += await runPayoutReminder(db, bangkok.date);
    }
  } else if (cron === '*/15 * * * *') result = await runUpcomingReminders(db, bangkok);
  else if (cron === '0 * * * *') result = await runPaymentExpiry(db, nowSeconds);
  else if (cron === '0 2 * * *') {
    result = await runDailyBookingReminders(db, bangkok.date);
    if (bangkok.weekday === 'Tue') result += await runPayoutSummary(db, bangkok.date);
  } else if (cron === '0 9 * * 4') result = await runPayoutReminder(db, bangkok.date);
  else if (cron === '*/30 * * * *') result = await runOpsAlert(db, nowSeconds);
  console.log('[d1-scheduled]', { cron, date: bangkok.date, notificationsCreated: result });
}

import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

const parentSchema = z.object({
  id: z.string(), displayName: z.string(), email: z.string(),
  disabledAt: z.number().nullable(), createdAt: z.number(),
});
const statsSchema = z.object({
  studentCount: z.number().int().nonnegative(),
  bookingCount: z.number().int().nonnegative(),
  paymentCount: z.number().int().nonnegative(),
  paidAmountSatang: z.number().int().nonnegative(),
  refundedSatang: z.number().int().nonnegative(),
});
const rowsSchema = z.object({ payload: z.string().nullable() });
const studentsSchema = z.array(z.object({
  id: z.string(), name: z.string(), level: z.string().nullable(),
  school: z.string().nullable(), notes: z.string().nullable(),
}));
const bookingsSchema = z.array(z.object({
  id: z.string(), bookingDate: z.string(), startTime: z.string(), endTime: z.string(),
  status: z.string(), totalPriceSatang: z.number().int().nonnegative(),
  courseTitle: z.string().nullable(), teacherName: z.string().nullable(), studentName: z.string().nullable(),
}));
const paymentsSchema = z.array(z.object({
  id: z.string(), createdAt: z.number(), status: z.string(), method: z.string(),
  amountSatang: z.number().int().nonnegative(), refundAmountSatang: z.number().int().nonnegative(),
  courseTitle: z.string().nullable(),
}));
const refundsSchema = z.array(z.object({
  id: z.string(), paymentId: z.string(), createdAt: z.number(), kind: z.string(),
  amountSatang: z.number().int().positive(), bookingId: z.string().nullable(),
}));

function parseRows<T extends z.ZodType>(payload: string | null, schema: T): z.infer<T> {
  if (!payload) return schema.parse([]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return schema.parse([]);
  }
  return schema.parse(parsed);
}

export async function getD1AdminParentDetail(db: D1SessionDatabase, parentId: string) {
  const [parentValue, statsValue, studentsValue, bookingsValue, paymentsValue, refundsValue] = await Promise.all([
    db.prepare(`SELECT id, display_name AS displayName, email, disabled_at AS disabledAt, created_at * 1000 AS createdAt
      FROM accounts WHERE id = ? AND role = 'parent'`).bind(parentId).first(),
    db.prepare(`
      SELECT
        (SELECT count(*) FROM students WHERE parent_id = ?) AS studentCount,
        (SELECT count(*) FROM bookings WHERE parent_id = ?) AS bookingCount,
        (SELECT count(*) FROM payments WHERE parent_id = ?) AS paymentCount,
        (SELECT coalesce(sum(amount_satang), 0) FROM payments WHERE parent_id = ? AND status = 'paid') AS paidAmountSatang,
        (SELECT coalesce(sum(amount_satang), 0) FROM parent_wallet_ledger WHERE parent_id = ?) AS refundedSatang
    `).bind(parentId, parentId, parentId, parentId, parentId).first(),
    db.prepare(`
      SELECT json_group_array(json_object('id', id, 'name', name, 'level', level, 'school', school, 'notes', notes)) AS payload
      FROM (SELECT id, name, level, school, notes FROM students WHERE parent_id = ? ORDER BY created_at DESC, id DESC LIMIT 100)
    `).bind(parentId).first(),
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', filtered.id, 'bookingDate', filtered.booking_date, 'startTime', filtered.start_time,
        'endTime', filtered.end_time, 'status', filtered.status, 'totalPriceSatang', filtered.total_price_satang,
        'courseTitle', filtered.course_title, 'teacherName', filtered.teacher_name, 'studentName', filtered.student_name
      )) AS payload
      FROM (
        SELECT b.id, b.booking_date, b.start_time, b.end_time, b.status, b.total_price_satang,
          c.title AS course_title, t.display_name AS teacher_name, s.name AS student_name
        FROM bookings b
        LEFT JOIN courses c ON c.id = b.course_id
        LEFT JOIN accounts t ON t.id = b.teacher_id
        LEFT JOIN students s ON s.id = b.student_id
        WHERE b.parent_id = ? ORDER BY b.booking_date DESC, b.start_time DESC, b.id DESC LIMIT 50
      ) AS filtered
    `).bind(parentId).first(),
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', filtered.id, 'createdAt', filtered.created_at * 1000, 'status', filtered.status,
        'method', filtered.method, 'amountSatang', filtered.amount_satang,
        'refundAmountSatang', filtered.refund_amount_satang, 'courseTitle', filtered.course_title
      )) AS payload
      FROM (
        SELECT p.id, p.created_at, p.status, p.method, p.amount_satang, p.refund_amount_satang, c.title AS course_title
        FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN courses c ON c.id = b.course_id
        WHERE p.parent_id = ? ORDER BY p.created_at DESC, p.id DESC LIMIT 50
      ) AS filtered
    `).bind(parentId).first(),
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', filtered.id, 'paymentId', filtered.payment_id, 'createdAt', filtered.created_at * 1000,
        'kind', filtered.kind, 'amountSatang', filtered.amount_satang, 'bookingId', filtered.booking_id
      )) AS payload
      FROM (
        SELECT l.id, l.payment_id, l.created_at, l.kind, l.amount_satang, p.booking_id
        FROM parent_wallet_ledger l JOIN payments p ON p.id = l.payment_id
        WHERE l.parent_id = ? ORDER BY l.created_at DESC, l.id DESC LIMIT 50
      ) AS filtered
    `).bind(parentId).first(),
  ]);

  const parent = parentSchema.nullable().parse(parentValue);
  if (!parent) return null;
  return {
    parent,
    ...statsSchema.parse(statsValue),
    students: parseRows(rowsSchema.parse(studentsValue).payload, studentsSchema),
    bookings: parseRows(rowsSchema.parse(bookingsValue).payload, bookingsSchema),
    payments: parseRows(rowsSchema.parse(paymentsValue).payload, paymentsSchema),
    refunds: parseRows(rowsSchema.parse(refundsValue).payload, refundsSchema),
  };
}

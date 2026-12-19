import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import type {
  ReconciliationAttendance,
  ReconciliationBooking,
  ReconciliationPayment,
  ReconciliationPayout,
} from '@/lib/admin/reconciliation';

const rowsSchema = z.object({ payload: z.string().nullable() });
const bookingSchema = z.object({
  id: z.string(), teacherId: z.string(), teacherName: z.string(), studentName: z.string(), courseTitle: z.string(),
  bookingDate: z.string(), startTime: z.string(), endTime: z.string(), status: z.string(), totalPriceSatang: z.number().int().nonnegative(),
  paidWithCredit: z.number().int().min(0).max(1), creditReleased: z.number().int().min(0).max(1),
  creditRefunded: z.number().int().min(0).max(1), packageAmountSatang: z.number().int().nonnegative().nullable(),
  packageNetSatang: z.number().int().nonnegative().nullable(), packageSessionsTotal: z.number().int().positive().nullable(),
});
const paymentSchema = z.object({
  id: z.string(), bookingId: z.string(), teacherId: z.string(), status: z.string(), method: z.string(),
  amountSatang: z.number().int().nonnegative(), paidAtMillis: z.number().int().nullable(), createdAtMillis: z.number().int(),
  payoutAmountSatang: z.number().int().nullable(), refundTrail: z.number().int().min(0).max(1), refundNote: z.string().nullable(),
});
const attendanceSchema = z.object({ id: z.string(), bookingId: z.string(), status: z.string(), updatedAtMillis: z.number().int(), createdAtMillis: z.number().int() });
const payoutSchema = z.object({ paymentProvider: z.string().optional(), id: z.string(), teacherId: z.string(), status: z.string(), amountSatang: z.number().int().nonnegative(), createdAtMillis: z.number().int() });
const walletSchema = z.object({ teacherId: z.string(), pendingSatang: z.number().int(), availableSatang: z.number().int() });

function parseRows<T extends z.ZodType>(payload: string | null, schema: T): z.infer<T>[] {
  if (!payload) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return [];
  }
  return z.array(schema).parse(parsed);
}

export async function getD1AdminReconciliationData(db: D1SessionDatabase) {
  const [bookingsValue, paymentsValue, attendanceValue, payoutsValue, walletsValue] = await Promise.all([
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', item.id, 'teacherId', item.teacher_id, 'teacherName', item.teacher_name,
        'studentName', item.student_name, 'courseTitle', item.course_title,
        'bookingDate', item.booking_date, 'startTime', item.start_time, 'endTime', item.end_time,
        'status', item.status, 'totalPriceSatang', item.total_price_satang,
        'paidWithCredit', item.paid_with_credit, 'creditReleased', item.credit_released,
        'creditRefunded', item.credit_refunded, 'packageAmountSatang', item.package_amount_satang,
        'packageNetSatang', item.package_net_satang, 'packageSessionsTotal', item.package_sessions_total
      )) AS payload
      FROM (
        SELECT b.id, b.teacher_id, teacher.display_name AS teacher_name, student.name AS student_name,
          course.title AS course_title, b.booking_date, b.start_time, b.end_time, b.status, b.total_price_satang,
          b.paid_with_credit, b.credit_released,
          EXISTS (SELECT 1 FROM package_credit_ledger l WHERE l.booking_id = b.id AND l.kind = 'refund') AS credit_refunded,
          package.amount_satang AS package_amount_satang, package.net_amount_satang AS package_net_satang,
          package.sessions_total AS package_sessions_total
        FROM bookings b
        JOIN accounts teacher ON teacher.id = b.teacher_id
        JOIN students student ON student.id = b.student_id
        JOIN courses course ON course.id = b.course_id
        LEFT JOIN package_purchases package ON package.id = b.package_purchase_id
        ORDER BY b.created_at DESC, b.id DESC LIMIT 500
      ) AS item
    `).bind().first(),
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', item.id, 'bookingId', item.booking_id, 'teacherId', item.teacher_id,
        'status', item.status, 'method', item.method, 'amountSatang', item.amount_satang,
        'paidAtMillis', item.paid_at * 1000, 'createdAtMillis', item.created_at * 1000,
        'payoutAmountSatang', item.payout_amount_satang, 'refundTrail', item.refund_trail, 'refundNote', item.refund_note
      )) AS payload
      FROM (
        SELECT p.id, p.booking_id, p.teacher_id, p.status, p.method, p.amount_satang, p.paid_at, p.created_at,
          (SELECT sum(l.amount_satang) FROM wallet_ledger l
            WHERE l.payment_id = p.id AND l.kind = 'escrow_release' AND l.bucket = 'available') AS payout_amount_satang,
          CASE WHEN p.status = 'refunded' OR p.refund_amount_satang > 0 OR p.refund_destination IS NOT NULL THEN 1 ELSE 0 END AS refund_trail,
          CASE WHEN p.refund_destination = 'parent_wallet' THEN 'คืนเงินเข้าเครดิตผู้ปกครอง'
            WHEN b.cancel_reason IS NOT NULL THEN b.cancel_reason
            WHEN b.dispute_note IS NOT NULL THEN b.dispute_note
            WHEN b.dispute_reason IS NOT NULL THEN b.dispute_reason ELSE NULL END AS refund_note
        FROM payments p JOIN bookings b ON b.id = p.booking_id
        WHERE b.id IN (SELECT id FROM bookings ORDER BY created_at DESC, id DESC LIMIT 500)
        ORDER BY p.created_at DESC, p.id DESC LIMIT 500
      ) AS item
    `).bind().first(),
    db.prepare(`
      SELECT json_group_array(json_object('id', item.id, 'bookingId', item.booking_id, 'status', item.status,
        'updatedAtMillis', item.updated_at * 1000, 'createdAtMillis', item.created_at * 1000)) AS payload
      FROM (SELECT id, booking_id, status, updated_at, created_at FROM attendance
        ORDER BY updated_at DESC, created_at DESC, id DESC LIMIT 500) AS item
    `).bind().first(),
    db.prepare(`
      SELECT json_group_array(json_object('id', item.id, 'teacherId', item.teacher_id, 'status', item.status,
        'amountSatang', item.amount_satang,'paymentProvider',item.payment_provider, 'createdAtMillis', item.created_at * 1000)) AS payload
      FROM (SELECT id, teacher_id, status, amount_satang, created_at,payment_provider FROM payouts
        ORDER BY created_at DESC, id DESC LIMIT 200) AS item
    `).bind().first(),
    db.prepare(`
      SELECT json_group_array(json_object('teacherId', item.teacher_id, 'pendingSatang', item.pending_satang,
        'availableSatang', item.available_satang)) AS payload
      FROM (
        SELECT teacher.id AS teacher_id,e.pending AS pending_satang,p.available AS available_satang
        FROM (SELECT id,created_at FROM accounts WHERE role='teacher' AND disabled_at IS NULL
          ORDER BY created_at DESC,id DESC LIMIT 200) teacher
        JOIN teacher_adjusted_earnings e ON e.teacher_id=teacher.id
        JOIN teacher_adjusted_payables p ON p.teacher_id=teacher.id
        ORDER BY teacher.created_at DESC,teacher.id DESC
      ) AS item
    `).bind().first(),
  ]);

  const bookings: ReconciliationBooking[] = parseRows(rowsSchema.parse(bookingsValue).payload, bookingSchema).map((row) => ({
    id: row.id, teacherId: row.teacherId, teacherName: row.teacherName, studentName: row.studentName,
    courseTitle: row.courseTitle, bookingDate: row.bookingDate, startTime: row.startTime,
    endTime: row.endTime, status: row.status, totalPrice: row.totalPriceSatang / 100,
    ...(row.paidWithCredit === 1 ? {
      isPackageCredit: true,
      creditReleased: row.creditReleased === 1,
      creditRefunded: row.creditRefunded === 1,
      packageCreditAmount: row.packageSessionsTotal ? (row.packageAmountSatang || 0) / row.packageSessionsTotal / 100 : 0,
      packageCreditNetAmount: row.packageSessionsTotal ? (row.packageNetSatang || 0) / row.packageSessionsTotal / 100 : 0,
    } : {}),
  }));
  const payments: ReconciliationPayment[] = parseRows(rowsSchema.parse(paymentsValue).payload, paymentSchema).map((row) => ({
    id: row.id, bookingId: row.bookingId, teacherId: row.teacherId, status: row.status, method: row.method,
    amount: row.amountSatang / 100, paidAtMillis: row.paidAtMillis || undefined, createdAtMillis: row.createdAtMillis,
    payoutAmount: row.payoutAmountSatang === null ? undefined : row.payoutAmountSatang / 100,
    refundTrail: row.refundTrail === 1, refundNote: row.refundNote || undefined,
  }));
  const attendance: ReconciliationAttendance[] = parseRows(rowsSchema.parse(attendanceValue).payload, attendanceSchema);
  const payouts: ReconciliationPayout[] = parseRows(rowsSchema.parse(payoutsValue).payload, payoutSchema).map((row) => ({
    id: row.id, teacherId: row.teacherId, status: row.status,paymentProvider:row.paymentProvider, amount: row.amountSatang / 100, createdAtMillis: row.createdAtMillis,
  }));
  const wallets = parseRows(rowsSchema.parse(walletsValue).payload, walletSchema).map((row) => ({
    teacherId: row.teacherId, pendingBalance: row.pendingSatang / 100, availableBalance: Math.max(0, row.availableSatang / 100),
  }));
  return { bookings, payments, attendance, payouts, wallets };
}

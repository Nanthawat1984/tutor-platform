import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import { buildAvailableBookingSlots, type AvailabilityBooking, type AvailabilitySchedule } from '@/lib/booking/availability';

const detailSchema = z.object({
  id: z.string(), parentId: z.string(), parentName: z.string(), teacherId: z.string(), teacherName: z.string(),
  courseId: z.string(), courseTitle: z.string(), courseFormat: z.string(), studentId: z.string(), studentName: z.string(),
  studentLevel: z.string().nullable(), bookingDate: z.string(), startTime: z.string(), endTime: z.string(),
  status: z.string(), totalPriceSatang: z.number().int().nonnegative(), notes: z.string().nullable(),
  rescheduleCount: z.number().int().nonnegative(), lateReschedule: z.number().int().min(0).max(1),
  disputeStatus: z.string(), disputeReason: z.string().nullable(), disputeNote: z.string().nullable(),
  disputeFiledBy: z.string().nullable(), paidWithCredit: z.number().int().min(0).max(1),
  paymentId: z.string().nullable(), paymentReceiptNumber: z.string().nullable(), paymentStatus: z.string().nullable(), paymentMethod: z.string().nullable(),
  paymentAmountSatang: z.number().int().nonnegative().nullable(), paymentPaidAtMs: z.number().int().nullable(),
});

export type D1BookingDetails = {
  id: string; parentId: string; parentName: string; teacherId: string; teacherName: string;
  courseId: string; courseTitle: string; courseFormat: string; studentId: string; studentName: string;
  studentLevel: string | null; bookingDate: string; startTime: string; endTime: string; status: string;
  totalPrice: number; notes: string | null; rescheduleCount: number; lateReschedule: boolean;
  disputeStatus: string; dispute: { status: string; reason: string | null; note: string | null; filedBy: string | null } | null;
  paidWithCredit: boolean;
  payment: { id: string; receiptNumber: string | null; status: string; method: string; amount: number; paidAtMs: number | null } | null;
  isOnline: boolean;
};

function bangkokDateString(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function addDays(value: string, days: number) {
  const date = new Date(`${value}T12:00:00+07:00`);
  date.setDate(date.getDate() + days);
  return bangkokDateString(date);
}

export async function getD1BookingDetails(
  db: D1SessionDatabase,
  input: { bookingId: string; uid: string; role: 'parent' | 'teacher' },
): Promise<D1BookingDetails | null> {
  const row = await db.prepare(`
    SELECT b.id, b.parent_id AS parentId, parent.display_name AS parentName,
      b.teacher_id AS teacherId, teacher.display_name AS teacherName,
      b.course_id AS courseId, c.title AS courseTitle, c.format AS courseFormat,
      b.student_id AS studentId, s.name AS studentName, s.level AS studentLevel,
      b.booking_date AS bookingDate, b.start_time AS startTime, b.end_time AS endTime,
      b.status, b.total_price_satang AS totalPriceSatang, b.notes,
      b.reschedule_count AS rescheduleCount, b.late_reschedule AS lateReschedule,
      b.dispute_status AS disputeStatus, b.dispute_reason AS disputeReason,
      b.dispute_note AS disputeNote, b.dispute_filed_by AS disputeFiledBy,
      b.paid_with_credit AS paidWithCredit, p.id AS paymentId, p.receipt_number AS paymentReceiptNumber, p.status AS paymentStatus,
      p.method AS paymentMethod, coalesce(nullif(p.gross_amount_satang, 0), p.amount_satang) AS paymentAmountSatang,
      p.paid_at * 1000 AS paymentPaidAtMs
    FROM bookings b
    JOIN accounts parent ON parent.id = b.parent_id
    JOIN accounts teacher ON teacher.id = b.teacher_id
    JOIN students s ON s.id = b.student_id AND s.parent_id = b.parent_id
    JOIN courses c ON c.id = b.course_id AND c.teacher_id = b.teacher_id
    LEFT JOIN payments p ON p.booking_id = b.id
    WHERE b.id = ? AND ((? = 'parent' AND b.parent_id = ?) OR (? = 'teacher' AND b.teacher_id = ?))
  `).bind(input.bookingId, input.role, input.uid, input.role, input.uid).first();
  const parsed = detailSchema.safeParse(row);
  if (!parsed.success) return null;
  const value = parsed.data;
  return {
    id: value.id, parentId: value.parentId, parentName: value.parentName, teacherId: value.teacherId,
    teacherName: value.teacherName, courseId: value.courseId, courseTitle: value.courseTitle,
    courseFormat: value.courseFormat, studentId: value.studentId, studentName: value.studentName,
    studentLevel: value.studentLevel, bookingDate: value.bookingDate, startTime: value.startTime,
    endTime: value.endTime, status: value.status, totalPrice: value.totalPriceSatang / 100,
    notes: value.notes, rescheduleCount: value.rescheduleCount, lateReschedule: value.lateReschedule === 1,
    disputeStatus: value.disputeStatus,
    dispute: value.disputeStatus !== 'none' ? { status: value.disputeStatus, reason: value.disputeReason, note: value.disputeNote, filedBy: value.disputeFiledBy } : null,
    paidWithCredit: value.paidWithCredit === 1,
    payment: value.paymentId ? {
      id: value.paymentId, receiptNumber: value.paymentReceiptNumber, status: value.paymentStatus || 'pending', method: value.paymentMethod || '',
      amount: (value.paymentAmountSatang || 0) / 100, paidAtMs: value.paymentPaidAtMs,
    } : null,
    isOnline: value.courseFormat === 'online' || value.courseFormat === 'hybrid',
  };
}

export async function listD1BookingRescheduleSlots(db: D1SessionDatabase, booking: D1BookingDetails) {
  const fromDate = bangkokDateString();
  const throughDate = addDays(fromDate, 60);
  const [course, schedulesRow, conflictsRow] = await Promise.all([
    db.prepare('SELECT duration_minutes AS durationMinutes FROM courses WHERE id = ? AND teacher_id = ? AND is_active = 1')
      .bind(booking.courseId, booking.teacherId).first() as Promise<{ durationMinutes?: number } | null>,
    db.prepare(`SELECT json_group_array(json_object('id', item.id, 'courseId', item.course_id,
      'teacherId', item.teacher_id, 'dayOfWeek', item.day_of_week, 'startTime', item.start_time,
      'endTime', item.end_time, 'startDate', item.start_date, 'endDate', item.end_date,
      'isRecurring', item.is_recurring, 'isActive', item.is_active)) AS payload
      FROM (SELECT id,course_id,teacher_id,day_of_week,start_time,end_time,start_date,end_date,is_recurring,is_active
        FROM schedules WHERE course_id = ? AND teacher_id = ? AND is_active = 1 ORDER BY day_of_week,start_time LIMIT 100) item`)
      .bind(booking.courseId, booking.teacherId).first() as Promise<{ payload?: string | null } | null>,
    db.prepare(`SELECT json_group_array(json_object('id', item.id, 'teacherId', item.teacher_id,
      'bookingDate', item.booking_date, 'startTime', item.start_time, 'endTime', item.end_time, 'status', item.status)) AS payload
      FROM (SELECT id,teacher_id,booking_date,start_time,end_time,status FROM bookings
        WHERE teacher_id = ? AND booking_date >= ? AND booking_date <= ? AND status IN ('pending','confirmed')
        ORDER BY booking_date,start_time LIMIT 500) item`)
      .bind(booking.teacherId, fromDate, throughDate).first() as Promise<{ payload?: string | null } | null>,
  ]);
  if (!course?.durationMinutes || !schedulesRow?.payload) return [];
  let scheduleRows: Array<Record<string, unknown>> = [];
  let conflictRows: AvailabilityBooking[] = [];
  try {
    scheduleRows = JSON.parse(schedulesRow.payload) as Array<Record<string, unknown>>;
    conflictRows = conflictsRow?.payload ? JSON.parse(conflictsRow.payload) as AvailabilityBooking[] : [];
  } catch {
    return [];
  }
  const schedules: AvailabilitySchedule[] = scheduleRows.map((schedule) => ({
    id: String(schedule.id), courseId: String(schedule.courseId), teacherId: String(schedule.teacherId),
    dayOfWeek: Number(schedule.dayOfWeek), startTime: String(schedule.startTime), endTime: String(schedule.endTime),
    startDate: String(schedule.startDate), endDate: schedule.endDate === null ? null : String(schedule.endDate),
    isRecurring: Number(schedule.isRecurring) === 1, isActive: Number(schedule.isActive) === 1,
  }));
  return buildAvailableBookingSlots({ schedules, bookings: conflictRows, courseDurationMinutes: course.durationMinutes, fromDate, daysAhead: 60 })
    .filter((slot) => !(slot.date === booking.bookingDate && slot.startTime === booking.startTime));
}

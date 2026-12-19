import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import { createD1Notification } from '@/lib/notifications/d1';
import { isReportEmpty, sanitizeReportInput } from '@/lib/session-report-validate';

type D1Result = { success: boolean; meta: { changes: number } };
type D1Database = Pick<D1SessionDatabase, 'prepare'>;
type D1Statement = { first(): Promise<unknown>; run(): Promise<D1Result> };

const reportInput = z.object({
  bookingId: z.string().min(1).max(128),
  teacherId: z.string().min(1).max(128),
  topicsCovered: z.string().optional().default(''),
  homework: z.string().optional().default(''),
  notes: z.string().optional().default(''),
  score: z.number().nullable().optional(),
});

const reviewInput = z.object({
  bookingId: z.string().min(1).max(128),
  parentId: z.string().min(1).max(128),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).default(''),
});

type BookingContext = {
  id: string;
  teacherId: string;
  parentId: string;
  studentName: string | null;
  teacherName: string | null;
  courseId: string | null;
  courseTitle: string | null;
  bookingDate: string;
  status: string;
};

async function getBooking(db: D1Database, bookingId: string) {
  return db.prepare(`
    SELECT b.id, b.teacher_id AS teacherId, b.parent_id AS parentId, b.student_id AS studentId,
      s.name AS studentName, teacher.display_name AS teacherName, b.course_id AS courseId, c.title AS courseTitle,
      b.booking_date AS bookingDate, b.status
    FROM bookings AS b
    JOIN students AS s ON s.id = b.student_id
    JOIN accounts AS teacher ON teacher.id = b.teacher_id
    JOIN courses AS c ON c.id = b.course_id
    WHERE b.id = ?
  `).bind(bookingId).first() as Promise<BookingContext | null>;
}

export async function getD1TeacherSessionReport(db: D1Database, input: { bookingId: string; teacherId: string }) {
  const booking = await getBooking(db, input.bookingId);
  if (!booking || booking.teacherId !== input.teacherId) return null;
  const attendance = await db.prepare(`SELECT status FROM attendance WHERE booking_id = ? AND session_date = ?`)
    .bind(input.bookingId, booking.bookingDate).first() as { status?: string } | null;
  const report = await db.prepare(`
    SELECT id, topics_covered AS topicsCovered, homework, score, notes,
      ai_explanation AS aiExplanation, ai_practice_steps AS aiPracticeSteps
    FROM session_reports WHERE booking_id = ?
  `).bind(input.bookingId).first() as Record<string, unknown> | null;
  return { booking, attendanceStatus: attendance?.status || null, report };
}

export async function upsertD1SessionReport(db: D1Database, input: unknown) {
  const parsed = reportInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  const value = parsed.data;
  const booking = await getBooking(db, value.bookingId);
  if (!booking) return { ok: false, error: 'not_found' as const };
  if (booking.teacherId !== value.teacherId) return { ok: false, error: 'forbidden' as const };
  const attendance = await db.prepare(`
    SELECT 1 AS present FROM attendance WHERE booking_id = ? AND session_date = ? AND status = 'present' LIMIT 1
  `).bind(value.bookingId, booking.bookingDate).first();
  if (!attendance) return { ok: false, error: 'attendance_missing' as const };
  const clean = sanitizeReportInput(value);
  if (clean.error || isReportEmpty(clean)) return { ok: false, error: 'invalid_input' as const };
  const existing = await db.prepare('SELECT id FROM session_reports WHERE booking_id = ?').bind(value.bookingId).first() as { id?: string } | null;
  const reportId = existing?.id || crypto.randomUUID();
  const result = await db.prepare(`
    INSERT INTO session_reports (
      id, booking_id, course_id, course_title, teacher_id, parent_id, student_name,
      session_date, topics_covered, homework, score, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(booking_id) DO UPDATE SET
      topics_covered = excluded.topics_covered,
      homework = excluded.homework,
      score = excluded.score,
      notes = excluded.notes,
      updated_at = unixepoch()
  `).bind(
    reportId, booking.id, booking.courseId, booking.courseTitle, booking.teacherId, booking.parentId,
    booking.studentName, booking.bookingDate, clean.topicsCovered, clean.homework, clean.score, clean.notes,
  ).run();
  if (!result.success) return { ok: false, error: 'save_failed' as const };
  await createD1Notification(db, {
    userId: booking.parentId,
    type: 'report',
    entityId: `report:${booking.id}`,
    title: existing ? 'รายงานผลการเรียนถูกอัปเดต' : 'รายงานผลการเรียนใหม่',
    body: `ครูบันทึกรายงานของ ${booking.studentName || 'นักเรียน'} วันที่ ${booking.bookingDate}`,
    data: { bookingId: booking.id, reportId },
  });
  return { ok: true as const, reportId, created: !existing };
}

export async function listD1ParentReports(db: D1Database, parentId: string) {
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', r.id, 'bookingId', r.booking_id, 'courseTitle', r.course_title,
      'studentName', r.student_name, 'sessionDate', r.session_date,
      'topicsCovered', r.topics_covered, 'homework', r.homework, 'score', r.score,
      'notes', r.notes, 'aiExplanation', r.ai_explanation,
      'aiPracticeSteps', json(r.ai_practice_steps)
    )) AS payload
    FROM session_reports AS r
    WHERE r.parent_id = ? ORDER BY r.session_date DESC, r.updated_at DESC LIMIT 50
  `).bind(parentId).first() as { payload?: string } | null;
  return JSON.parse(row?.payload || '[]') as Array<Record<string, unknown>>;
}

export async function getD1ParentReviewContext(db: D1Database, input: { bookingId: string; parentId: string }) {
  const booking = await getBooking(db, input.bookingId);
  if (!booking || booking.parentId !== input.parentId || booking.status !== 'completed') return null;
  const review = await db.prepare(`
    SELECT id, rating, comment FROM reviews WHERE booking_id = ? AND parent_id = ? LIMIT 1
  `).bind(input.bookingId, input.parentId).first() as { id?: string; rating?: number; comment?: string | null } | null;
  return { booking, review };
}

export async function createD1Review(db: D1Database, input: unknown) {
  const parsed = reviewInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  const value = parsed.data;
  const booking = await getBooking(db, value.bookingId);
  if (!booking || booking.parentId !== value.parentId || booking.status !== 'completed') return { ok: false, error: 'forbidden' as const };
  const existing = await db.prepare('SELECT id FROM reviews WHERE booking_id = ? AND parent_id = ? LIMIT 1')
    .bind(value.bookingId, value.parentId).first();
  if (existing) return { ok: false, error: 'already_reviewed' as const };
  if (value.comment) {
    const duplicate = await db.prepare('SELECT id FROM reviews WHERE parent_id = ? AND comment = ? LIMIT 1')
      .bind(value.parentId, value.comment).first();
    if (duplicate) return { ok: false, error: 'duplicate_comment' as const };
  }
  const reviewId = crypto.randomUUID();
  const result = await db.prepare(`
    INSERT INTO reviews (id, booking_id, parent_id, teacher_id, rating, comment, is_verified, is_visible, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, nullif(?, ''), 1, 1, unixepoch(), unixepoch())
  `).bind(reviewId, booking.id, booking.parentId, booking.teacherId, value.rating, value.comment).run();
  if (!result.success) return { ok: false, error: 'save_failed' as const };
  await createD1Notification(db, {
    userId: booking.teacherId,
    type: 'review',
    entityId: `review:${reviewId}`,
    title: 'มีรีวิวใหม่จากผู้ปกครอง',
    body: `ผู้ปกครองให้คะแนน ${value.rating}/5 สำหรับ ${booking.courseTitle || 'คอร์สเรียน'}`,
    data: { reviewId, bookingId: booking.id },
  });
  return { ok: true as const, reviewId };
}

export async function listD1TeacherReviews(db: D1Database, teacherId: string) {
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', r.id, 'rating', r.rating, 'comment', r.comment, 'reply', r.reply,
      'isVisible', r.is_visible, 'createdAt', r.created_at * 1000,
      'parentName', a.display_name, 'courseTitle', c.title, 'studentName', s.name
    )) AS payload
    FROM reviews AS r
    LEFT JOIN accounts AS a ON a.id = r.parent_id
    LEFT JOIN bookings AS b ON b.id = r.booking_id
    LEFT JOIN courses AS c ON c.id = b.course_id
    LEFT JOIN students AS s ON s.id = b.student_id
    WHERE r.teacher_id = ? ORDER BY r.created_at DESC LIMIT 200
  `).bind(teacherId).first() as { payload?: string } | null;
  return JSON.parse(row?.payload || '[]') as Array<Record<string, unknown>>;
}

export async function replyD1TeacherReview(db: D1Database, input: { reviewId: string; teacherId: string; reply: string }) {
  const reply = input.reply.trim().slice(0, 500);
  const result = await db.prepare(`
    UPDATE reviews SET reply = nullif(?, ''), replied_at = CASE WHEN ? = '' THEN NULL ELSE unixepoch() END, updated_at = unixepoch()
    WHERE id = ? AND teacher_id = ?
  `).bind(reply, reply, input.reviewId, input.teacherId).run();
  return { ok: result.success && result.meta.changes === 1 };
}

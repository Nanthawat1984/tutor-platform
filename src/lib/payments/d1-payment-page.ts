import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

const booking = z.object({
  id: z.string(),
  courseTitle: z.string(),
  teacherName: z.string(),
  studentName: z.string(),
  bookingDate: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  amount: z.number().nonnegative(),
  status: z.string(),
  parentId: z.string(),
});

export async function getD1PaymentBooking(db: D1SessionDatabase, bookingId: string, parentId: string) {
  const row = booking.safeParse(await db.prepare(`
    SELECT b.id, c.title AS courseTitle, teacher.display_name AS teacherName,
      s.name AS studentName, b.booking_date AS bookingDate, b.start_time AS startTime,
      b.end_time AS endTime, b.total_price_satang / 100.0 AS amount,
      b.status, b.parent_id AS parentId
    FROM bookings AS b
    JOIN courses AS c ON c.id = b.course_id
    JOIN accounts AS teacher ON teacher.id = b.teacher_id
    JOIN students AS s ON s.id = b.student_id
    WHERE b.id = ? AND b.parent_id = ?
  `).bind(bookingId, parentId).first());
  return row.success ? row.data : null;
}

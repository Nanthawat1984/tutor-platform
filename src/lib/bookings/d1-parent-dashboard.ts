import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

export const parentDashboardBooking = z.object({
  id: z.string(),
  status: z.string(),
  bookingDate: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  courseTitle: z.string(),
  teacherName: z.string(),
  studentName: z.string(),
});

export type ParentDashboardBooking = z.infer<typeof parentDashboardBooking>;

/** Read the bounded set of recent bookings needed by the parent dashboard. */
export async function getD1ParentDashboard(
  db: D1SessionDatabase,
  parentId: string,
): Promise<{ bookings: ParentDashboardBooking[] }> {
  const result = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', b.id, 'status', b.status, 'bookingDate', b.booking_date,
      'startTime', b.start_time, 'endTime', b.end_time,
      'courseTitle', c.title, 'teacherName', teacher.display_name,
      'studentName', student.name
    )) AS payload
    FROM (
      SELECT b.id, b.status, b.booking_date, b.start_time, b.end_time,
        b.course_id, b.teacher_id, b.student_id
      FROM bookings AS b
      WHERE b.parent_id = ?
      ORDER BY b.booking_date DESC, b.start_time DESC
      LIMIT 10
    ) AS b
    JOIN courses AS c ON c.id = b.course_id
    JOIN accounts AS teacher ON teacher.id = b.teacher_id
    JOIN students AS student ON student.id = b.student_id
  `).bind(parentId).first() as { payload?: string } | null;

  const rows = result?.payload ? JSON.parse(result.payload) as unknown : [];
  return { bookings: parentDashboardBooking.array().parse(rows) };
}

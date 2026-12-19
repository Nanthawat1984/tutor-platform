import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

const row = z.object({
  id: z.string(),
  status: z.string(),
  courseTitle: z.string(),
  teacherName: z.string(),
  studentName: z.string(),
  bookingDate: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  totalPrice: z.number(),
  paymentStatus: z.string().nullable(),
  disputeStatus: z.string(),
});

export type D1ParentBooking = z.infer<typeof row>;

export async function listD1ParentBookings(db: D1SessionDatabase, parentId: string): Promise<D1ParentBooking[]> {
  const result = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', b.id, 'status', b.status, 'courseTitle', c.title,
      'teacherName', teacher.display_name, 'studentName', student.name,
      'bookingDate', b.booking_date, 'startTime', b.start_time, 'endTime', b.end_time,
      'totalPrice', b.total_price_satang / 100.0,
      'paymentStatus', p.status, 'disputeStatus', b.dispute_status
    )) AS payload
    FROM (
      SELECT id, course_id, teacher_id, student_id, booking_date, start_time, end_time,
        status, total_price_satang, dispute_status
      FROM bookings WHERE parent_id = ?
      ORDER BY booking_date DESC, start_time DESC LIMIT 100
    ) AS b
    JOIN courses AS c ON c.id = b.course_id
    JOIN accounts AS teacher ON teacher.id = b.teacher_id
    JOIN students AS student ON student.id = b.student_id
    LEFT JOIN payments AS p ON p.booking_id = b.id
  `).bind(parentId).first() as { payload?: string } | null;
  const payload = result?.payload ? JSON.parse(result.payload) as unknown : [];
  return row.array().parse(payload);
}

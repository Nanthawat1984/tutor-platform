import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import type { AvailabilityBooking, AvailabilitySchedule } from '@/lib/booking/availability';

const courseRow = z.object({
  id: z.string(),
  title: z.string(),
  teacherId: z.string(),
  teacherName: z.string(),
  subjectName: z.string(),
  level: z.string(),
  pricePerSession: z.number(),
  durationMinutes: z.number().int().positive(),
});
const payload = z.object({ payload: z.string() });
const scheduleRow = z.object({
  id: z.string(), courseId: z.string(), teacherId: z.string(),
  dayOfWeek: z.number().int().min(0).max(6), startTime: z.string(), endTime: z.string(),
  startDate: z.string(), endDate: z.string().nullable(), isRecurring: z.number().int(), isActive: z.number().int(),
});
const bookingRow = z.object({
  teacherId: z.string(), bookingDate: z.string(), startTime: z.string(), endTime: z.string(), status: z.string(),
});
const studentRow = z.object({ id: z.string(), name: z.string(), level: z.string().nullable() });

export async function getD1BookingFormData(
  db: D1SessionDatabase,
  parentId: string,
  courseId: string,
  fromDate: string,
  toDate: string,
) {
  const [courseValue, schedulesValue, bookingsValue, studentsValue] = await Promise.all([
    db.prepare(`
      SELECT c.id, c.title, c.teacher_id AS teacherId, a.display_name AS teacherName,
        s.name AS subjectName, c.level, c.price_satang / 100.0 AS pricePerSession,
        c.duration_minutes AS durationMinutes
      FROM courses AS c
      JOIN accounts AS a ON a.id = c.teacher_id AND a.role = 'teacher' AND a.disabled_at IS NULL
      JOIN teacher_profiles AS t ON t.account_id = c.teacher_id AND t.is_active = 1 AND t.is_approved = 1
      JOIN subjects AS s ON s.id = c.subject_id AND s.is_active = 1
      WHERE c.id = ? AND c.is_active = 1
    `).bind(courseId).first(),
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', id, 'courseId', course_id, 'teacherId', teacher_id, 'dayOfWeek', day_of_week,
        'startTime', start_time, 'endTime', end_time, 'startDate', start_date, 'endDate', end_date,
        'isRecurring', is_recurring, 'isActive', is_active
      )) AS payload
      FROM schedules WHERE course_id = ? AND is_active = 1
    `).bind(courseId).first(),
    db.prepare(`
      SELECT json_group_array(json_object(
        'teacherId', b.teacher_id, 'bookingDate', b.booking_date, 'startTime', b.start_time,
        'endTime', b.end_time, 'status', b.status
      )) AS payload
      FROM bookings AS b WHERE b.course_id = ? AND b.status IN ('pending', 'confirmed')
        AND b.booking_date BETWEEN ? AND ?
    `).bind(courseId, fromDate, toDate).first(),
    db.prepare(`
      SELECT json_group_array(json_object('id', id, 'name', name, 'level', level)) AS payload
      FROM students WHERE parent_id = ?
    `).bind(parentId).first(),
  ]);

  const course = courseRow.safeParse(courseValue);
  if (!course.success) return null;
  const schedules = scheduleRow.array().parse(JSON.parse(payload.parse(schedulesValue).payload))
    .map((row): AvailabilitySchedule => ({
      ...row,
      isRecurring: row.isRecurring === 1,
      isActive: row.isActive === 1,
    }));
  const bookings = bookingRow.array().parse(JSON.parse(payload.parse(bookingsValue).payload))
    .map((row): AvailabilityBooking => row);
  const students = studentRow.array().parse(JSON.parse(payload.parse(studentsValue).payload));
  return { course: course.data, schedules, bookings, students };
}

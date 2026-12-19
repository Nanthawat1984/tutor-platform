import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

const dashboardCounts = z.object({
  teacherCount: z.number().int().nonnegative(),
  parentCount: z.number().int().nonnegative(),
  studentCount: z.number().int().nonnegative(),
  pendingTeacherCount: z.number().int().nonnegative(),
  totalBookings: z.number().int().nonnegative(),
  paidRevenueSatang: z.number().int().nonnegative(),
  awaitingReviewPayments: z.number().int().nonnegative(),
  openDisputes: z.number().int().nonnegative(),
  pendingPayouts: z.number().int().nonnegative(),
  stripeProcessing: z.number().int().nonnegative(),
});

const pendingTeacherRows = z.object({ payload: z.string().nullable() });
const pendingTeacher = z.object({ id: z.string(), displayName: z.string(), email: z.string() });

function parseRows<T>(payload: string | null): T[] {
  if (!payload) return [];
  try {
    const value: unknown = JSON.parse(payload);
    return Array.isArray(value) ? value as T[] : [];
  } catch {
    return [];
  }
}

export async function getD1AdminDashboard(db: D1SessionDatabase) {
  const [countsValue, teachersValue] = await Promise.all([
    db.prepare(`
      SELECT
        (SELECT count(*) FROM accounts WHERE role = 'teacher' AND disabled_at IS NULL) AS teacherCount,
        (SELECT count(*) FROM accounts WHERE role = 'parent' AND disabled_at IS NULL) AS parentCount,
        (SELECT count(*) FROM students) AS studentCount,
        (SELECT count(*) FROM accounts a LEFT JOIN teacher_profiles t ON t.account_id = a.id
          WHERE a.role = 'teacher' AND a.disabled_at IS NULL AND coalesce(t.is_approved, 0) = 0) AS pendingTeacherCount,
        (SELECT count(*) FROM bookings) AS totalBookings,
        (SELECT coalesce(sum(amount_satang), 0) FROM payments WHERE status = 'paid') AS paidRevenueSatang,
        (SELECT count(*) FROM payments WHERE status = 'awaiting_review') AS awaitingReviewPayments,
        (SELECT count(*) FROM bookings WHERE dispute_status = 'open') AS openDisputes,
        (SELECT count(*) FROM payouts WHERE status IN ('requested', 'processing')) AS pendingPayouts,
        (SELECT count(*) FROM stripe_events WHERE status = 'processing') AS stripeProcessing
    `).bind().first(),
    db.prepare(`
      SELECT json_group_array(json_object('id', id, 'displayName', display_name, 'email', email)) AS payload
      FROM (
        SELECT a.id, a.display_name, a.email
        FROM accounts a LEFT JOIN teacher_profiles t ON t.account_id = a.id
        WHERE a.role = 'teacher' AND a.disabled_at IS NULL AND coalesce(t.is_approved, 0) = 0
        ORDER BY a.created_at ASC, a.id ASC LIMIT 5
      )
    `).bind().first(),
  ]);
  const counts = dashboardCounts.parse(countsValue);
  const teachers = pendingTeacher.array().parse(parseRows(pendingTeacherRows.parse(teachersValue).payload));
  return { ...counts, pendingTeachers: teachers };
}

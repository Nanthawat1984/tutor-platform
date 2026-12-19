import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

const purchase = z.object({
  id: z.string(), packageTitle: z.string(), courseTitle: z.string(), sessionsTotal: z.number(),
  sessionsUsed: z.number(), sessionsRemaining: z.number(), amount: z.number(), status: z.string(), createdAt: z.number(),
  studentId: z.string().nullable(), studentName: z.string().nullable(),
});
export type D1ParentPackage = z.infer<typeof purchase>;

export async function listD1ParentPackages(db: D1SessionDatabase, parentId: string): Promise<D1ParentPackage[]> {
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', p.id, 'packageTitle', pkg.title, 'courseTitle', c.title,
      'studentId', p.student_id, 'studentName', s.name,
      'sessionsTotal', p.sessions_total, 'sessionsUsed', p.sessions_used,
      'sessionsRemaining', p.sessions_remaining, 'amount', p.amount_satang / 100.0,
      'status', p.status, 'createdAt', p.created_at * 1000
    )) AS payload
    FROM package_purchases AS p
    JOIN packages AS pkg ON pkg.id = p.package_id
    JOIN courses AS c ON c.id = p.course_id
    LEFT JOIN students AS s ON s.id = p.student_id
    WHERE p.parent_id = ? ORDER BY p.created_at DESC LIMIT 50
  `).bind(parentId).first() as { payload?: string } | null;
  return purchase.array().parse(row?.payload ? JSON.parse(row.payload) : []);
}

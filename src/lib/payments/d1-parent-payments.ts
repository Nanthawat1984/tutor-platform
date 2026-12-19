import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

const payment = z.object({
  id: z.string(), bookingId: z.string(), courseTitle: z.string(), studentName: z.string(),
  amount: z.number(), method: z.string(), status: z.string(), createdAt: z.number(), paidAt: z.number().nullable(),
});
export type D1ParentPayment = z.infer<typeof payment>;

export async function listD1ParentPayments(db: D1SessionDatabase, parentId: string): Promise<D1ParentPayment[]> {
  const result = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', p.id, 'bookingId', p.booking_id, 'courseTitle', c.title, 'studentName', s.name,
      'amount', coalesce(nullif(p.gross_amount_satang, 0), p.amount_satang) / 100.0, 'method', p.method, 'status', p.status,
      'createdAt', p.created_at * 1000, 'paidAt', CASE WHEN p.paid_at IS NULL THEN NULL ELSE p.paid_at * 1000 END
    )) AS payload
    FROM (
      SELECT * FROM payments WHERE parent_id = ? ORDER BY created_at DESC LIMIT 100
    ) AS p
    JOIN bookings AS b ON b.id = p.booking_id
    JOIN courses AS c ON c.id = b.course_id
    JOIN students AS s ON s.id = b.student_id
  `).bind(parentId).first() as { payload?: string } | null;
  return payment.array().parse(result?.payload ? JSON.parse(result.payload) : []);
}

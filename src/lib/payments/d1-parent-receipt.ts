import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

const receiptSchema = z.object({
  id: z.string(),
  receiptNumber: z.string().nullable(),
  status: z.enum(['paid', 'refunded']),
  method: z.string(),
  amountSatang: z.number().int().nonnegative(),
  paidAtMs: z.number().int().nullable(),
  courseTitle: z.string(),
  studentName: z.string(),
  buyerName: z.string(),
  buyerEmail: z.string(),
});

export async function getD1ParentPaymentReceipt(
  db: D1SessionDatabase,
  input: { paymentId: string; parentId: string },
) {
  const row = await db.prepare(`
    SELECT p.id, p.receipt_number AS receiptNumber, p.status, p.method,
      coalesce(nullif(p.gross_amount_satang, 0), p.amount_satang) AS amountSatang, p.paid_at * 1000 AS paidAtMs,
      c.title AS courseTitle, s.name AS studentName, parent.display_name AS buyerName, parent.email AS buyerEmail
    FROM payments p
    JOIN bookings b ON b.id = p.booking_id AND b.parent_id = p.parent_id
    JOIN students s ON s.id = b.student_id AND s.parent_id = b.parent_id
    JOIN courses c ON c.id = b.course_id
    JOIN accounts parent ON parent.id = p.parent_id AND parent.role = 'parent' AND parent.disabled_at IS NULL
    WHERE p.id = ? AND p.parent_id = ? AND p.status IN ('paid', 'refunded')
  `).bind(input.paymentId, input.parentId).first();
  const parsed = receiptSchema.safeParse(row);
  return parsed.success ? {
    ...parsed.data,
    amount: parsed.data.amountSatang / 100,
    paidAt: parsed.data.paidAtMs,
  } : null;
}

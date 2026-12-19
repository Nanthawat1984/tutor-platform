import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import type { PrivateFiles } from '@/lib/catalog/teacher-documents';
import type { SessionUser } from '@/lib/auth/session';
import { markD1PaymentPaid, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';
import { markD1PackagePaymentPaid } from '@/lib/d1-package-purchase';

export const maxPaymentSlipBytes = 5 * 1024 * 1024;
const payment = z.object({
  id: z.string(),
  parentId: z.string(),
  status: z.string(),
  method: z.string(),
  slipObjectKey: z.string().nullable(),
});

const reviewItem = z.object({
  id: z.string(),
  amount: z.number().nonnegative(),
  status: z.string(),
  kind: z.enum(['booking', 'package']),
  courseTitle: z.string(),
  studentName: z.string(),
  parentName: z.string(),
  slipObjectKey: z.string().nullable(),
});

export async function listD1PaymentReviews(db: D1SessionDatabase, status: string) {
  const filter = status === 'all' ? '' : status;
  const row = z.object({ payload: z.string() }).parse(await db.prepare(`
    SELECT json_group_array(json_object(
      'id', q.id, 'amount', q.amount_satang / 100.0, 'status', q.status, 'kind', q.kind,
      'courseTitle', q.course_title, 'studentName', q.student_name, 'parentName', q.parent_name,
      'slipObjectKey', q.slip_object_key
    )) AS payload
    FROM (
      SELECT p.id AS id, p.amount_satang, p.status, 'booking' AS kind, c.title AS course_title,
        s.name AS student_name, parent.display_name AS parent_name, p.slip_object_key, p.created_at AS sort_created_at
      FROM payments AS p
      JOIN bookings AS b ON b.id = p.booking_id
      JOIN courses AS c ON c.id = b.course_id
      JOIN students AS s ON s.id = b.student_id
      JOIN accounts AS parent ON parent.id = p.parent_id
      WHERE p.method = 'bank_transfer' AND (? = '' OR p.status = ?)
      UNION ALL
      SELECT r.id, r.amount_satang, r.status, 'package' AS kind, pkg.title AS course_title,
        s.name AS student_name, parent.display_name AS parent_name, r.slip_object_key, r.created_at
      FROM package_payment_records r
      JOIN package_purchases purchase ON purchase.id = r.purchase_id
      JOIN packages pkg ON pkg.id = purchase.package_id
      JOIN students s ON s.id = purchase.student_id
      JOIN accounts parent ON parent.id = r.parent_id
      WHERE r.method = 'bank_transfer' AND (? = '' OR r.status = ?)
      ORDER BY sort_created_at DESC, id DESC LIMIT 100
    ) q
  `).bind(filter, filter, filter, filter).first());
  return reviewItem.array().parse(JSON.parse(row.payload));
}

function slipExtension(file: File, bytes: Uint8Array) {
  if (file.type === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (file.type === 'image/png' && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value)) return 'png';
  if (file.type === 'image/webp' && new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF') return 'webp';
  return null;
}

export async function uploadD1PaymentSlip(
  db: D1SessionDatabase,
  files: PrivateFiles,
  session: SessionUser | null,
  bookingId: string,
  file: File,
) {
  if (session?.role !== 'parent') return { ok: false, status: 403, error: 'forbidden' as const };
  if (file.size <= 0 || file.size > maxPaymentSlipBytes) return { ok: false, status: 413, error: 'file_too_large' as const };
  const extension = slipExtension(file, new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (!extension) return { ok: false, status: 415, error: 'invalid_file_type' as const };
  const current = payment.safeParse(await db.prepare(`
    SELECT p.id, p.parent_id AS parentId, p.status, p.method, p.slip_object_key AS slipObjectKey
    FROM payments AS p JOIN bookings AS b ON b.id = p.booking_id
    WHERE b.id = ? AND p.parent_id = ? AND p.method = 'bank_transfer'
  `).bind(bookingId, session.uid).first());
  if (!current.success) return { ok: false, status: 404, error: 'payment_not_found' as const };
  if (current.data.status !== 'pending') return { ok: false, status: 409, error: 'payment_not_pending' as const };

  const key = 'payment-slips/' + current.data.id + '/' + crypto.randomUUID() + '.' + extension;
  await files.put(key, await file.arrayBuffer());
  const saved = await db.prepare(`
    UPDATE payments SET slip_object_key = ?, updated_at = unixepoch()
    WHERE id = ? AND parent_id = ? AND status = 'pending'
  `).bind(key, current.data.id, session.uid).run();
  if (saved.meta.changes !== 1) {
    await files.delete(key).catch(() => undefined);
    return { ok: false, status: 409, error: 'payment_not_pending' as const };
  }
  if (current.data.slipObjectKey) await files.delete(current.data.slipObjectKey).catch(() => undefined);
  return { ok: true, status: 201, path: key };
}

export async function reviewD1Payment(
  db: D1BookingDatabase,
  files: PrivateFiles,
  reviewerId: string,
  paymentId: string,
  decision: 'approve' | 'reject',
  note: string,
) {
  const target = payment.safeParse(await db.prepare(`
    SELECT p.id, p.parent_id AS parentId, p.status, p.method, p.slip_object_key AS slipObjectKey
    FROM payments AS p WHERE p.id = ?
  `).bind(paymentId).first());
  const packageTarget = target.success ? null : payment.safeParse(await db.prepare(`
    SELECT id, parent_id AS parentId, status, method, slip_object_key AS slipObjectKey
    FROM package_payment_records WHERE id = ?
  `).bind(paymentId).first());
  const selected = target.success ? target.data : packageTarget?.success ? packageTarget.data : null;
  if (!selected || selected.method !== 'bank_transfer' || selected.status !== 'awaiting_review') {
    return { ok: false, error: 'payment_not_reviewable' as const };
  }
  const admin = await db.prepare(`
    SELECT id FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL
  `).bind(reviewerId).first();
  if (!admin) return { ok: false, error: 'forbidden' as const };
  if (!selected.slipObjectKey || !(await files.head(selected.slipObjectKey))) {
    return { ok: false, error: 'slip_not_found' as const };
  }
  if (!target.success) {
    if (decision === 'reject') {
      const results = await db.batch([
        db.prepare(`UPDATE package_payment_records SET status = 'failed', reviewed_by = ?, reviewed_at = unixepoch(), review_note = ?, updated_at = unixepoch()
          WHERE id = ? AND status = 'awaiting_review'`).bind(reviewerId, note || null, paymentId),
        db.prepare(`INSERT INTO package_payment_review_events (id, payment_id, reviewer_id, decision, note)
          SELECT ?, id, ?, 'rejected', ? FROM package_payment_records WHERE id = ? AND status = 'failed' AND reviewed_by = ?`)
          .bind(crypto.randomUUID(), reviewerId, note || null, paymentId, reviewerId),
        db.prepare(`UPDATE package_purchases SET status = 'cancelled', updated_at = unixepoch()
          WHERE id = (SELECT purchase_id FROM package_payment_records WHERE id = ? AND status = 'failed') AND status = 'pending'`)
          .bind(paymentId),
      ]);
      return { ok: (results[0]?.meta.changes ?? 0) === 1 };
    }
    const paid = await markD1PackagePaymentPaid(db, paymentId, 'bank_transfer_' + paymentId.slice(0, 12));
    if (!paid.ok) return { ok: false, error: paid.error === 'insufficient_credit' ? 'insufficient_credit' as const : 'payment_failed' as const };
    await db.batch([
      db.prepare(`UPDATE package_payment_records SET reviewed_by = ?, reviewed_at = unixepoch(), review_note = ?, updated_at = unixepoch()
        WHERE id = ? AND status = 'paid'`).bind(reviewerId, note || null, paymentId),
      db.prepare(`INSERT INTO package_payment_review_events (id, payment_id, reviewer_id, decision, note)
        SELECT ?, id, ?, 'approved', ? FROM package_payment_records WHERE id = ? AND status = 'paid' AND reviewed_by = ?`)
        .bind(crypto.randomUUID(), reviewerId, note || null, paymentId, reviewerId),
    ]);
    return { ok: true };
  }
  if (decision === 'reject') {
    const results = await db.batch([
      db.prepare(`UPDATE payments SET status = 'failed', reviewed_by = ?, reviewed_at = unixepoch(), review_note = ?, updated_at = unixepoch()
        WHERE id = ? AND status = 'awaiting_review'`).bind(reviewerId, note || null, paymentId),
      db.prepare(`INSERT INTO payment_review_events (id, payment_id, reviewer_id, decision, note) VALUES (?, ?, ?, 'rejected', ?)`)
        .bind(crypto.randomUUID(), paymentId, reviewerId, note || null),
    ]);
    return { ok: (results[0]?.meta.changes ?? 0) === 1 };
  }
  const paid = await markD1PaymentPaid(db, paymentId, 'bank_transfer_' + paymentId.slice(0, 12));
  if (!paid.ok) return { ok: false, error: 'payment_failed' as const };
  await db.batch([
    db.prepare(`UPDATE payments SET reviewed_by = ?, reviewed_at = unixepoch(), review_note = ?, updated_at = unixepoch() WHERE id = ?`)
      .bind(reviewerId, note || null, paymentId),
    db.prepare(`INSERT INTO payment_review_events (id, payment_id, reviewer_id, decision, note) VALUES (?, ?, ?, 'approved', ?)`)
      .bind(crypto.randomUUID(), paymentId, reviewerId, note || null),
  ]);
  return { ok: true };
}

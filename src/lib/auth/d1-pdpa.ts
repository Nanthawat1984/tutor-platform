import type { D1SessionDatabase } from '@/lib/auth/d1-session';

type D1Database = Pick<D1SessionDatabase, 'prepare'>;
type D1Result = { success: boolean; meta: { changes: number } };

async function jsonRows(db: D1Database, sql: string, bindings: Array<string | number | null>) {
  const row = await db.prepare(sql).bind(...bindings).first() as { payload?: string } | null;
  return JSON.parse(row?.payload || '[]') as Array<Record<string, unknown>>;
}

export async function exportD1ParentData(db: D1Database, parentId: string) {
  const account = await db.prepare(`SELECT id, email, display_name AS displayName, role, created_at AS createdAt FROM accounts WHERE id = ? AND role = 'parent' AND disabled_at IS NULL`).bind(parentId).first();
  if (!account) return null;
  const [students, bookings, payments, reviews, reports, notifications] = await Promise.all([
    jsonRows(db, `SELECT json_group_array(json_object('id', id, 'name', name, 'level', level, 'createdAt', created_at)) AS payload FROM students WHERE parent_id = ?`, [parentId]),
    jsonRows(db, `SELECT json_group_array(json_object('id', b.id, 'courseTitle', c.title, 'teacherName', t.display_name, 'studentName', s.name, 'bookingDate', b.booking_date, 'startTime', b.start_time, 'endTime', b.end_time, 'status', b.status, 'totalPriceSatang', b.total_price_satang, 'notes', b.notes, 'createdAt', b.created_at)) AS payload FROM bookings AS b JOIN courses AS c ON c.id = b.course_id JOIN accounts AS t ON t.id = b.teacher_id JOIN students AS s ON s.id = b.student_id WHERE b.parent_id = ? ORDER BY b.created_at DESC LIMIT 200`, [parentId]),
    jsonRows(db, `SELECT json_group_array(json_object('id', id, 'bookingId', booking_id, 'amountSatang', amount_satang, 'method', method, 'status', status, 'paidAt', paid_at, 'createdAt', created_at)) AS payload FROM payments WHERE parent_id = ? ORDER BY created_at DESC LIMIT 200`, [parentId]),
    jsonRows(db, `SELECT json_group_array(json_object('id', id, 'bookingId', booking_id, 'teacherId', teacher_id, 'rating', rating, 'comment', comment, 'createdAt', created_at)) AS payload FROM reviews WHERE parent_id = ? ORDER BY created_at DESC LIMIT 100`, [parentId]),
    jsonRows(db, `SELECT json_group_array(json_object('id', id, 'bookingId', booking_id, 'courseTitle', course_title, 'studentName', student_name, 'sessionDate', session_date, 'topicsCovered', topics_covered, 'homework', homework, 'score', score, 'notes', notes, 'createdAt', created_at)) AS payload FROM session_reports WHERE parent_id = ? ORDER BY session_date DESC LIMIT 100`, [parentId]),
    jsonRows(db, `SELECT json_group_array(json_object('id', id, 'type', type, 'title', title, 'body', body, 'isRead', is_read, 'createdAt', created_at)) AS payload FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`, [parentId]),
  ]);
  return { ok: true, exportedAt: new Date().toISOString(), profile: account, students, bookings, payments, reviews, reports, notifications };
}

export async function getD1DeletionRequest(db: D1Database, parentId: string) {
  return db.prepare(`SELECT id, status, note, created_at AS createdAt, updated_at AS updatedAt FROM deletion_requests WHERE account_id = ? ORDER BY created_at DESC LIMIT 1`).bind(parentId).first() as Promise<Record<string, unknown> | null>;
}

export async function requestD1Deletion(db: D1Database, parentId: string) {
  const account = await db.prepare(`SELECT id, email FROM accounts WHERE id = ? AND role = 'parent' AND disabled_at IS NULL`).bind(parentId).first() as { id?: string; email?: string } | null;
  if (!account?.id || !account.email) return { ok: false, error: 'not_found' as const };
  const existing = await getD1DeletionRequest(db, parentId);
  if (existing && (existing.status === 'requested' || existing.status === 'approved')) return { ok: true as const, created: false, id: String(existing.id) };
  const result = await db.prepare(`INSERT INTO deletion_requests (id, account_id, email_snapshot, status) VALUES (?, ?, ?, 'requested')`)
    .bind(crypto.randomUUID(), parentId, account.email).run();
  return result.success && result.meta.changes === 1 ? { ok: true as const, created: true } : { ok: false as const, error: 'save_failed' as const };
}

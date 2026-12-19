import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

export type D1AdminReview = {
  id: string;
  rating: number | null;
  parentId: string | null;
  parentName: string;
  teacherId: string;
  teacherName: string;
  bookingId: string | null;
  courseTitle: string | null;
  studentName: string | null;
  isVisible: boolean;
  isVerified: boolean;
  comment: string | null;
  createdAt: number;
  moderatedBy: string | null;
  moderatedAt: number | null;
};

const pageSize = 50;
const rowsSchema = z.object({ payload: z.string().nullable() });
const countSchema = z.object({ visibleCount: z.number().int().nonnegative(), hiddenCount: z.number().int().nonnegative() });
const reviewRowSchema = z.object({
  id: z.string(), rating: z.number().nullable(), parentId: z.string().nullable(), parentName: z.string(),
  teacherId: z.string(), teacherName: z.string(), bookingId: z.string().nullable(),
  courseTitle: z.string().nullable(), studentName: z.string().nullable(),
  isVisible: z.number().int().min(0).max(1), isVerified: z.number().int().min(0).max(1),
  comment: z.string().nullable(), createdAt: z.number().int(), moderatedBy: z.string().nullable(),
  moderatedAt: z.number().int().nullable(),
});

function parseRows(payload: string | null) {
  if (!payload) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return [];
  }
  return z.array(reviewRowSchema).parse(parsed);
}

function visibilityFilter(filter: string) {
  if (filter === 'visible') return 'r.is_visible = 1';
  if (filter === 'hidden') return 'r.is_visible = 0';
  return '1 = 1';
}

export async function listD1AdminReviews(
  db: D1SessionDatabase,
  input: { filter?: string; search?: string; page?: number },
) {
  const filter = ['visible', 'hidden'].includes(input.filter || '') ? input.filter || '' : '';
  const search = (input.search || '').trim().slice(0, 120);
  const page = Math.max(1, Math.min(100_000, Math.floor(input.page || 1)));
  const offset = (page - 1) * pageSize;
  const where = `${visibilityFilter(filter)} AND (? = '' OR
    instr(lower(r.id), lower(?)) > 0 OR instr(lower(coalesce(r.comment, '')), lower(?)) > 0 OR
    instr(lower(coalesce(parent.display_name, '')), lower(?)) > 0 OR
    instr(lower(coalesce(parent.email, '')), lower(?)) > 0 OR
    instr(lower(teacher.display_name), lower(?)) > 0 OR instr(lower(teacher.email), lower(?)) > 0)`;
  const searchValues = [search, search, search, search, search, search, search];

  const [countsValue, totalValue, reviewsValue] = await Promise.all([
    db.prepare(`SELECT coalesce(sum(CASE WHEN is_visible = 1 THEN 1 ELSE 0 END), 0) AS visibleCount,
      coalesce(sum(CASE WHEN is_visible = 0 THEN 1 ELSE 0 END), 0) AS hiddenCount FROM reviews`).bind().first(),
    db.prepare(`SELECT count(*) AS total FROM reviews r
      LEFT JOIN accounts parent ON parent.id = r.parent_id
      JOIN accounts teacher ON teacher.id = r.teacher_id WHERE ${where}`)
      .bind(...searchValues).first() as Promise<{ total?: number } | null>,
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', item.id, 'rating', item.rating, 'parentId', item.parent_id, 'parentName', item.parent_name,
        'teacherId', item.teacher_id, 'teacherName', item.teacher_name, 'bookingId', item.booking_id,
        'courseTitle', item.course_title, 'studentName', item.student_name,
        'isVisible', item.is_visible, 'isVerified', item.is_verified, 'comment', item.comment,
        'createdAt', item.created_at * 1000, 'moderatedBy', item.moderated_by, 'moderatedAt', item.moderated_at * 1000
      )) AS payload
      FROM (
        SELECT r.id, r.rating, r.parent_id, coalesce(parent.display_name, 'ผู้ปกครอง') AS parent_name,
          r.teacher_id, teacher.display_name AS teacher_name, r.booking_id,
          c.title AS course_title, s.name AS student_name, r.is_visible, r.is_verified, r.comment,
          r.created_at, r.moderated_by, r.moderated_at
        FROM reviews r
        LEFT JOIN accounts parent ON parent.id = r.parent_id
        JOIN accounts teacher ON teacher.id = r.teacher_id
        LEFT JOIN bookings b ON b.id = r.booking_id
        LEFT JOIN courses c ON c.id = b.course_id
        LEFT JOIN students s ON s.id = b.student_id
        WHERE ${where}
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT ? OFFSET ?
      ) AS item
    `).bind(...searchValues, pageSize, offset).first() as Promise<{ payload?: string | null } | null>,
  ]);

  const counts = countSchema.parse(countsValue);
  const reviews = parseRows(rowsSchema.parse(reviewsValue).payload).map((review) => ({
    ...review,
    isVisible: review.isVisible === 1,
    isVerified: review.isVerified === 1,
    createdAt: review.createdAt,
    moderatedAt: review.moderatedAt,
  }));
  const total = Number(totalValue?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return { ...counts, reviews, total, page: Math.min(page, totalPages), pageSize, totalPages };
}

export async function setD1ReviewVisibility(
  db: D1SessionDatabase,
  input: { adminId: string; reviewId: string; isVisible: boolean },
): Promise<{ ok: true; changed: boolean; teacherId: string } | { ok: false; error: 'forbidden' | 'not_found' | 'conflict' }> {
  const row = await db.prepare(`SELECT teacher_id AS teacherId, is_visible AS isVisible,
    (SELECT count(*) FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL) AS isAdmin
    FROM reviews WHERE id = ?`).bind(input.adminId, input.reviewId).first() as {
    teacherId?: string; isVisible?: number; isAdmin?: number;
  } | null;
  if (!row) return { ok: false, error: 'not_found' };
  if (row.isAdmin !== 1) return { ok: false, error: 'forbidden' };
  if (row.isVisible === Number(input.isVisible)) return { ok: true, changed: false, teacherId: row.teacherId || '' };
  const result = await db.prepare(`UPDATE reviews SET is_visible = ?, moderated_by = ?, moderated_at = unixepoch(), updated_at = unixepoch()
    WHERE id = ? AND is_visible = ? AND EXISTS (SELECT 1 FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL)`)
    .bind(Number(input.isVisible), input.adminId, input.reviewId, Number(!input.isVisible), input.adminId).run();
  if (result.meta.changes !== 1) return { ok: false, error: 'conflict' };
  return { ok: true, changed: true, teacherId: row.teacherId || '' };
}

export async function recordD1ReviewModeration(
  db: D1SessionDatabase,
  input: { adminId: string; reviewId: string; teacherId: string; isVisible: boolean },
) {
  const entityId = `review:${input.reviewId}:${input.isVisible ? 'visible' : 'hidden'}:${crypto.randomUUID()}`;
  await db.prepare(`INSERT INTO notifications (id, user_id, type, entity_id, title, body, data_json)
    SELECT ?, id, 'review', ?, ?, ?, ? FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL`)
    .bind(crypto.randomUUID(), entityId, input.isVisible ? 'แสดงรีวิวแล้ว' : 'ซ่อนรีวิวแล้ว',
      `${input.isVisible ? 'แสดง' : 'ซ่อน'}รีวิว ${input.reviewId} ของครู ${input.teacherId || '-'}`,
      JSON.stringify({ reviewId: input.reviewId, teacherId: input.teacherId, isVisible: input.isVisible }), input.adminId).run();
}

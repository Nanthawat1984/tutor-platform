import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

export type D1AdminParent = {
  id: string;
  displayName: string;
  email: string;
  disabledAt: number | null;
  studentCount: number;
  bookingCount: number;
  createdAt: number;
};

const pageSize = 50;
const sortOrder = {
  newest: 'a.created_at DESC, a.id DESC',
  oldest: 'a.created_at ASC, a.id ASC',
  name_asc: 'a.display_name COLLATE NOCASE ASC, a.id ASC',
  name_desc: 'a.display_name COLLATE NOCASE DESC, a.id DESC',
  students_desc: '(SELECT count(*) FROM students s WHERE s.parent_id = a.id) DESC, a.id ASC',
  students_asc: '(SELECT count(*) FROM students s WHERE s.parent_id = a.id) ASC, a.id ASC',
  bookings_desc: '(SELECT count(*) FROM bookings b WHERE b.parent_id = a.id) DESC, a.id ASC',
  bookings_asc: '(SELECT count(*) FROM bookings b WHERE b.parent_id = a.id) ASC, a.id ASC',
} as const;

const rowsSchema = z.object({ payload: z.string().nullable() });
const statsSchema = z.object({
  totalParents: z.number().int().nonnegative(),
  totalStudents: z.number().int().nonnegative(),
  totalBookings: z.number().int().nonnegative(),
});

function parseRows<T>(payload: string | null): T[] {
  if (!payload) return [];
  try {
    const rows: unknown = JSON.parse(payload);
    return Array.isArray(rows) ? rows as T[] : [];
  } catch {
    return [];
  }
}

function whereClause() {
  return `
    (? = '' OR instr(lower(a.display_name), lower(?)) > 0
      OR instr(lower(a.email), lower(?)) > 0
      OR instr(lower(a.id), lower(?)) > 0)
    AND (? = 'all'
      OR (? = 'has' AND EXISTS (SELECT 1 FROM students s WHERE s.parent_id = a.id))
      OR (? = 'none' AND NOT EXISTS (SELECT 1 FROM students s WHERE s.parent_id = a.id)))
    AND (? = 'all'
      OR (? = 'has' AND EXISTS (SELECT 1 FROM bookings b WHERE b.parent_id = a.id))
      OR (? = 'none' AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.parent_id = a.id)))
  `;
}

function whereValues(search: string, kids: string, bookings: string): string[] {
  return [search, search, search, search, kids, kids, kids, bookings, bookings, bookings];
}

export async function listD1AdminParents(
  db: D1SessionDatabase,
  input: { search?: string; kids?: string; bookings?: string; sort?: string; page?: number },
) {
  const search = (input.search || '').trim().slice(0, 120);
  const kids = ['all', 'has', 'none'].includes(input.kids || '') ? input.kids || 'all' : 'all';
  const bookings = ['all', 'has', 'none'].includes(input.bookings || '') ? input.bookings || 'all' : 'all';
  const sort = input.sort && input.sort in sortOrder ? input.sort as keyof typeof sortOrder : 'newest';
  const page = Math.max(1, Math.min(100_000, Math.floor(input.page || 1)));
  const offset = (page - 1) * pageSize;
  const where = whereClause();
  const values = whereValues(search, kids, bookings);

  const [statsValue, countValue, parentsValue] = await Promise.all([
    db.prepare(`
      SELECT
        (SELECT count(*) FROM accounts WHERE role = 'parent') AS totalParents,
        (SELECT count(*) FROM students) AS totalStudents,
        (SELECT count(*) FROM bookings) AS totalBookings
    `).bind().first(),
    db.prepare(`
      SELECT count(*) AS total
      FROM accounts a
      WHERE a.role = 'parent' AND ${where}
    `).bind(...values).first() as Promise<{ total?: number } | null>,
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', filtered.id, 'displayName', filtered.display_name,
        'email', filtered.email, 'disabledAt', filtered.disabled_at,
        'studentCount', filtered.student_count, 'bookingCount', filtered.booking_count,
        'createdAt', filtered.created_at * 1000
      )) AS payload
      FROM (
        SELECT a.id, a.display_name, a.email, a.disabled_at, a.created_at,
          (SELECT count(*) FROM students s WHERE s.parent_id = a.id) AS student_count,
          (SELECT count(*) FROM bookings b WHERE b.parent_id = a.id) AS booking_count
        FROM accounts a
        WHERE a.role = 'parent' AND ${where}
        ORDER BY ${sortOrder[sort]}
        LIMIT ? OFFSET ?
      ) AS filtered
    `).bind(...values, pageSize, offset).first() as Promise<{ payload?: string | null } | null>,
  ]);

  const stats = statsSchema.parse(statsValue);
  const parents = parseRows<D1AdminParent>(rowsSchema.parse(parentsValue).payload);
  const total = Number(countValue?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return { ...stats, parents, total, page: Math.min(page, totalPages), pageSize, totalPages };
}

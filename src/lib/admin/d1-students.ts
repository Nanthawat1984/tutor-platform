import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import { isValidStudentPhotoPath } from '@/lib/students/student-photo';

export type D1AdminStudent = {
  id: string;
  parentId: string;
  parentName: string;
  parentEmail: string;
  name: string;
  level: string | null;
  school: string | null;
  notes: string | null;
  photoPath: string | null;
  bookingCount: number;
  createdAt: number;
};

const pageSize = 50;
const sortOrder = {
  newest: 's.created_at DESC, s.id DESC',
  oldest: 's.created_at ASC, s.id ASC',
  name_asc: 's.name COLLATE NOCASE ASC, s.id ASC',
  name_desc: 's.name COLLATE NOCASE DESC, s.id DESC',
  level_asc: "coalesce(s.level, 'ไม่ระบุ') COLLATE NOCASE ASC, s.name COLLATE NOCASE ASC",
  level_desc: "coalesce(s.level, 'ไม่ระบุ') COLLATE NOCASE DESC, s.name COLLATE NOCASE ASC",
} as const;

const rowList = z.object({ payload: z.string().nullable() });
const statsSchema = z.object({
  totalStudents: z.number().int().nonnegative(),
  totalParents: z.number().int().nonnegative(),
  distinctLevels: z.number().int().nonnegative(),
});

function parseRows<T>(value: string | null): T[] {
  if (!value) return [];
  try {
    const rows: unknown = JSON.parse(value);
    return Array.isArray(rows) ? rows as T[] : [];
  } catch {
    return [];
  }
}

function filters(input: { search: string; level: string }) {
  return `
    (? = '' OR instr(lower(s.name), lower(?)) > 0
      OR instr(lower(coalesce(s.school, '')), lower(?)) > 0
      OR instr(lower(coalesce(s.notes, '')), lower(?)) > 0
      OR instr(lower(coalesce(p.display_name, '')), lower(?)) > 0
      OR instr(lower(coalesce(p.email, '')), lower(?)) > 0
      OR instr(lower(s.id), lower(?)) > 0)
    AND (? = 'all' OR coalesce(s.level, 'ไม่ระบุ') = ?)
  `;
}

function filterParams(search: string, level: string): string[] {
  return [search, search, search, search, search, search, search, level, level];
}

export async function listD1AdminStudents(
  db: D1SessionDatabase,
  input: { search?: string; level?: string; sort?: string; page?: number },
) {
  const search = (input.search || '').trim().slice(0, 120);
  const level = (input.level || 'all').trim().slice(0, 40) || 'all';
  const sort = input.sort && input.sort in sortOrder ? input.sort as keyof typeof sortOrder : 'newest';
  const page = Math.max(1, Math.min(100_000, Math.floor(input.page || 1)));
  const offset = (page - 1) * pageSize;
  const where = filters({ search, level });
  const whereValues = filterParams(search, level);

  const [statsValue, levelsValue, countValue, studentsValue] = await Promise.all([
    db.prepare(`
      SELECT
        (SELECT count(*) FROM students) AS totalStudents,
        (SELECT count(*) FROM accounts WHERE role = 'parent') AS totalParents,
        (SELECT count(DISTINCT coalesce(level, 'ไม่ระบุ')) FROM students) AS distinctLevels
    `).bind().first(),
    db.prepare(`
      SELECT json_group_array(json_object('value', level)) AS payload
      FROM (SELECT DISTINCT coalesce(level, 'ไม่ระบุ') AS level FROM students ORDER BY level COLLATE NOCASE LIMIT 100)
    `).bind().first(),
    db.prepare(`
      SELECT count(*) AS total
      FROM students s LEFT JOIN accounts p ON p.id = s.parent_id
      WHERE ${where}
    `).bind(...whereValues).first() as Promise<{ total?: number } | null>,
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', filtered.id, 'parentId', filtered.parent_id,
        'parentName', coalesce(filtered.parent_name, filtered.parent_email, 'ไม่ระบุชื่อ'),
        'parentEmail', coalesce(filtered.parent_email, ''),
        'name', filtered.name, 'level', filtered.level, 'school', filtered.school,
        'notes', filtered.notes, 'photoPath', filtered.photo_path,
        'bookingCount', filtered.booking_count, 'createdAt', filtered.created_at * 1000
      )) AS payload
      FROM (
        SELECT s.id, s.parent_id, p.display_name AS parent_name, p.email AS parent_email,
          s.name, s.level, s.school, s.notes, s.photo_path, s.created_at,
          (SELECT count(*) FROM bookings b WHERE b.student_id = s.id) AS booking_count
        FROM students s LEFT JOIN accounts p ON p.id = s.parent_id
        WHERE ${where}
        ORDER BY ${sortOrder[sort]}
        LIMIT ? OFFSET ?
      ) AS filtered
    `).bind(...whereValues, pageSize, offset).first() as Promise<{ payload?: string | null } | null>,
  ]);

  const stats = statsSchema.parse(statsValue);
  const levels = parseRows<{ value: string }>(rowList.parse(levelsValue).payload).map((row) => row.value);
  const students = parseRows<D1AdminStudent>(studentsValue?.payload ?? null);
  const total = Number(countValue?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return { ...stats, levels, students, total, page: Math.min(page, totalPages), pageSize, totalPages };
}

export async function deleteD1AdminStudent(
  db: D1SessionDatabase,
  input: { adminId: string; studentId: string },
): Promise<{ ok: true; photoPath: string | null } | { ok: false; error: 'forbidden' | 'not_found' | 'has_bookings' | 'conflict' }> {
  const row = await db.prepare(`
    SELECT s.parent_id AS parentId, s.photo_path AS photoPath,
      (SELECT count(*) FROM bookings b WHERE b.student_id = s.id) AS bookingCount,
      (SELECT count(*) FROM accounts a WHERE a.id = ? AND a.role = 'admin' AND a.disabled_at IS NULL) AS isAdmin
    FROM students s WHERE s.id = ?
  `).bind(input.adminId, input.studentId).first() as {
    parentId?: string; photoPath?: string | null; bookingCount?: number; isAdmin?: number;
  } | null;
  if (!row) return { ok: false, error: 'not_found' };
  if (row.isAdmin !== 1) return { ok: false, error: 'forbidden' };
  if (Number(row.bookingCount || 0) > 0) return { ok: false, error: 'has_bookings' };
  const result = await db.prepare(`
    DELETE FROM students
    WHERE id = ? AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.student_id = students.id)
      AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = ? AND a.role = 'admin' AND a.disabled_at IS NULL)
  `).bind(input.studentId, input.adminId).run();
  if (result.meta.changes !== 1) return { ok: false, error: 'conflict' };
  const photoPath = typeof row.photoPath === 'string' && isValidStudentPhotoPath(row.photoPath, input.studentId)
    ? row.photoPath
    : null;
  return { ok: true, photoPath };
}

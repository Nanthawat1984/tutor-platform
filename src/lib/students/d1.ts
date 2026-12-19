import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import { isValidStudentPhotoPath } from './student-photo';

export type D1StudentDatabase = D1SessionDatabase;

export type D1ParentStudent = {
  id: string;
  name: string;
  level: string | null;
  school: string | null;
  notes: string | null;
  photoPath: string | null;
  bookingCount: number;
};

export type D1TeacherStudent = Omit<D1ParentStudent, 'bookingCount'> & {
  courseTitle: string;
  lastSession: string;
};

const profileInput = z.object({
  name: z.string().trim().min(1).max(120),
  level: z.string().trim().max(40).nullable(),
  school: z.string().trim().max(160).nullable(),
  notes: z.string().trim().max(1000).nullable(),
  photoPath: z.string().trim().max(320).nullable(),
}).transform((profile) => ({
  ...profile,
  level: profile.level || null,
  school: profile.school || null,
  notes: profile.notes || null,
  photoPath: profile.photoPath || null,
}));

function parseJsonRows<T>(payload: string | undefined): T[] {
  if (!payload) return [];
  try {
    const value: unknown = JSON.parse(payload);
    return Array.isArray(value) ? value as T[] : [];
  } catch {
    return [];
  }
}

function toPhotoPath(value: unknown, studentId: string): string | null {
  return typeof value === 'string' && isValidStudentPhotoPath(value, studentId) ? value : null;
}

export async function listD1ParentStudents(
  db: D1StudentDatabase,
  parentId: string,
): Promise<D1ParentStudent[]> {
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', s.id, 'name', s.name, 'level', s.level, 'school', s.school,
      'notes', s.notes, 'photoPath', s.photo_path,
      'bookingCount', (SELECT count(*) FROM bookings b WHERE b.student_id = s.id)
    )) AS payload
    FROM (
      SELECT * FROM students WHERE parent_id = ? ORDER BY created_at ASC, id ASC LIMIT 100
    ) AS s
  `).bind(parentId).first() as { payload?: string } | null;
  return parseJsonRows<D1ParentStudent>(row?.payload).map((student) => ({
    ...student,
    photoPath: toPhotoPath(student.photoPath, student.id),
  }));
}

export async function addD1ParentStudent(
  db: D1StudentDatabase,
  input: { parentId: string; name: string; level: string; school: string; notes: string },
): Promise<boolean> {
  const parsed = profileInput.safeParse({
    name: input.name, level: input.level || null, school: input.school || null,
    notes: input.notes || null, photoPath: null,
  });
  if (!parsed.success) return false;
  const result = await db.prepare(`
    INSERT INTO students (id, parent_id, name, level, school, notes)
    SELECT ?, a.id, ?, ?, ?, ? FROM accounts a
    WHERE a.id = ? AND a.role = 'parent' AND a.disabled_at IS NULL
  `).bind(
    crypto.randomUUID(), parsed.data.name, parsed.data.level, parsed.data.school,
    parsed.data.notes, input.parentId,
  ).run();
  return result.meta.changes === 1;
}

export async function updateD1ParentStudent(
  db: D1StudentDatabase,
  input: {
    parentId: string; studentId: string; name: string; level: string;
    school: string; notes: string; photoPath: string;
  },
): Promise<{ ok: true; previousPhotoPath: string | null } | { ok: false; error: 'invalid' | 'not_found' }> {
  const parsed = profileInput.safeParse({
    name: input.name, level: input.level || null, school: input.school || null,
    notes: input.notes || null, photoPath: input.photoPath || null,
  });
  if (!parsed.success || (parsed.data.photoPath && !isValidStudentPhotoPath(parsed.data.photoPath, input.studentId))) {
    return { ok: false, error: 'invalid' };
  }

  const row = await db.prepare(`
    SELECT photo_path AS photoPath FROM students
    WHERE id = ? AND parent_id = ?
  `).bind(input.studentId, input.parentId).first() as { photoPath?: string | null } | null;
  if (!row) return { ok: false, error: 'not_found' };
  const previousPhotoPath = toPhotoPath(row.photoPath, input.studentId);
  const result = await db.prepare(`
    UPDATE students SET name = ?, level = ?, school = ?, notes = ?, photo_path = ?, updated_at = unixepoch()
    WHERE id = ? AND parent_id = ?
      AND EXISTS (
        SELECT 1 FROM accounts a WHERE a.id = students.parent_id
          AND a.role = 'parent' AND a.disabled_at IS NULL
      )
  `).bind(
    parsed.data.name, parsed.data.level, parsed.data.school, parsed.data.notes,
    parsed.data.photoPath, input.studentId, input.parentId,
  ).run();
  if (result.meta.changes !== 1) return { ok: false, error: 'not_found' };
  return { ok: true, previousPhotoPath };
}

export async function deleteD1ParentStudent(
  db: D1StudentDatabase,
  input: { parentId: string; studentId: string },
): Promise<
  | { ok: true; photoPath: string | null }
  | { ok: false; error: 'not_found' | 'has_bookings' | 'conflict' }
> {
  const row = await db.prepare(`
    SELECT s.photo_path AS photoPath,
      (SELECT count(*) FROM bookings b WHERE b.student_id = s.id) AS bookingCount
    FROM students s WHERE s.id = ? AND s.parent_id = ?
  `).bind(input.studentId, input.parentId).first() as { photoPath?: string | null; bookingCount?: number } | null;
  if (!row) return { ok: false, error: 'not_found' };
  if (Number(row.bookingCount || 0) > 0) return { ok: false, error: 'has_bookings' };
  const result = await db.prepare(`
    DELETE FROM students
    WHERE id = ? AND parent_id = ?
      AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.student_id = students.id)
      AND EXISTS (
        SELECT 1 FROM accounts a WHERE a.id = students.parent_id
          AND a.role = 'parent' AND a.disabled_at IS NULL
      )
  `).bind(input.studentId, input.parentId).run();
  if (result.meta.changes !== 1) return { ok: false, error: 'conflict' };
  return { ok: true, photoPath: toPhotoPath(row.photoPath, input.studentId) };
}

export async function listD1TeacherStudents(
  db: D1StudentDatabase,
  teacherId: string,
): Promise<D1TeacherStudent[]> {
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', roster.id, 'name', roster.name, 'level', roster.level,
      'school', roster.school, 'notes', roster.notes, 'photoPath', roster.photo_path,
      'courseTitle', roster.courseTitle, 'lastSession', roster.lastSession,
      'bookingCount', roster.bookingCount
    )) AS payload
    FROM (
      WITH ranked_bookings AS (
        SELECT b.student_id, b.course_id, b.booking_date,
          row_number() OVER (
            PARTITION BY b.student_id
            ORDER BY b.booking_date DESC, b.created_at DESC, b.id DESC
          ) AS student_rank,
          count(*) OVER (PARTITION BY b.student_id) AS booking_count
        FROM bookings b
        JOIN accounts a ON a.id = b.teacher_id AND a.role = 'teacher' AND a.disabled_at IS NULL
        WHERE b.teacher_id = ? AND b.status IN ('confirmed', 'completed')
      )
      SELECT s.id, s.name, s.level, s.school, s.notes, s.photo_path,
        c.title AS courseTitle, rb.booking_date AS lastSession, rb.booking_count AS bookingCount
      FROM ranked_bookings rb
      JOIN students s ON s.id = rb.student_id
      JOIN courses c ON c.id = rb.course_id
      WHERE rb.student_rank = 1
      ORDER BY rb.booking_date DESC, s.name COLLATE NOCASE ASC
      LIMIT 200
    ) AS roster
  `).bind(teacherId).first() as { payload?: string } | null;
  return parseJsonRows<D1TeacherStudent>(row?.payload).map((student) => ({
    ...student,
    photoPath: toPhotoPath(student.photoPath, student.id),
  }));
}

export async function canD1TeacherViewStudentPhoto(
  db: D1StudentDatabase,
  input: { teacherId: string; studentId: string },
): Promise<boolean> {
  const row = await db.prepare(`
    SELECT 1 AS allowed
    FROM bookings b
    JOIN accounts a ON a.id = b.teacher_id AND a.role = 'teacher' AND a.disabled_at IS NULL
    WHERE b.teacher_id = ? AND b.student_id = ? AND b.status IN ('confirmed', 'completed')
    LIMIT 1
  `).bind(input.teacherId, input.studentId).first() as { allowed?: number } | null;
  return row?.allowed === 1;
}

import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

type D1Result = { success: boolean; meta: { changes: number } };
type D1Statement = {
  first(): Promise<unknown>;
  run(): Promise<D1Result>;
};
type TeacherEditorDatabase = Pick<D1SessionDatabase, 'prepare'>;

const courseFormat = z.enum(['one_on_one', 'small_group', 'online', 'hybrid']);
const teacherId = z.string().min(1).max(128);
const courseId = z.string().min(1).max(128);
const subjectId = z.string().min(1).max(128);

const courseInput = z.object({
  teacherId,
  subjectId,
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000).nullable().default(null),
  level: z.string().trim().min(1).max(60),
  format: courseFormat,
  priceSatang: z.number().int().min(0).max(100_000_000),
  durationMinutes: z.number().int().min(15).max(480),
  maxStudents: z.number().int().min(1).max(50).default(1),
  district: z.string().trim().max(80).nullable().default(null),
  province: z.string().trim().max(80).nullable().default(null),
});

const scheduleInput = z.object({
  teacherId,
  courseId,
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  isRecurring: z.boolean().default(true),
});

const profileInput = z.object({
  teacherId,
  displayName: z.string().trim().min(1).max(120),
  bio: z.string().trim().max(4000).nullable().default(null),
  education: z.string().trim().max(500).nullable().default(null),
  experienceYears: z.number().int().min(0).max(60),
  teachingStyle: z.array(z.enum(['fun', 'exam_focused', 'concept_based'])).max(3),
});

function normalizeTime(value: string) {
  return value.length === 5 ? `${value}:00` : value;
}

async function ensureTeacherProfile(db: TeacherEditorDatabase, accountId: string) {
  return db.prepare(`
    INSERT INTO teacher_profiles (account_id, is_active, is_approved)
    SELECT id, 1, 0 FROM accounts WHERE id = ? AND role = 'teacher' AND disabled_at IS NULL
    ON CONFLICT(account_id) DO UPDATE SET is_active = 1, updated_at = unixepoch()
  `).bind(accountId).run();
}

export async function listD1TeacherSubjects(db: TeacherEditorDatabase) {
  const row = await db.prepare(`
    SELECT json_group_array(json_object('id', id, 'name', name)) AS payload
    FROM subjects WHERE is_active = 1 ORDER BY name
  `).bind().first() as { payload?: string } | null;
  return JSON.parse(row?.payload || '[]') as Array<{ id: string; name: string }>;
}

export async function getD1TeacherProfile(db: TeacherEditorDatabase, accountId: string) {
  return db.prepare(`
    SELECT a.id, a.email, a.display_name AS displayName,
      p.bio, p.education, p.experience_years AS experienceYears,
      p.teaching_style AS teachingStyle, p.is_active AS isActive,
      p.is_approved AS isApproved
    FROM accounts AS a
    LEFT JOIN teacher_profiles AS p ON p.account_id = a.id
    WHERE a.id = ? AND a.role = 'teacher' AND a.disabled_at IS NULL
  `).bind(accountId).first() as Promise<{
    id?: string; email?: string; displayName?: string; bio?: string | null;
    education?: string | null; experienceYears?: number; teachingStyle?: string;
    isActive?: number; isApproved?: number;
  } | null>;
}

export async function createD1TeacherCourse(db: TeacherEditorDatabase, input: unknown) {
  const parsed = courseInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  const value = parsed.data;
  const profile = await ensureTeacherProfile(db, value.teacherId);
  if (!profile.success || profile.meta.changes < 1) return { ok: false, error: 'teacher_not_found' as const };
  const result = await db.prepare(`
    INSERT INTO courses (
      id, teacher_id, subject_id, title, description, level, format,
      price_satang, duration_minutes, district, province, max_students, is_active
    )
    SELECT ?, ?, s.id, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1
    FROM subjects AS s
    WHERE s.id = ? AND s.is_active = 1
  `).bind(
    crypto.randomUUID(), value.teacherId, value.title, value.description || null,
    value.level, value.format, value.priceSatang, value.durationMinutes,
    value.district || null, value.province || null, value.maxStudents, value.subjectId,
  ).run();
  return result.meta.changes === 1 ? { ok: true as const } : { ok: false as const, error: 'subject_not_found' as const };
}

export async function getD1TeacherCourse(db: TeacherEditorDatabase, input: { teacherId: string; courseId: string }) {
  return db.prepare(`
    SELECT c.id, c.teacher_id AS teacherId, c.subject_id AS subjectId,
      s.name AS subjectName, c.title, c.description, c.level, c.format,
      c.price_satang / 100.0 AS pricePerSession, c.duration_minutes AS durationMinutes,
      c.max_students AS maxStudents, c.district, c.province, c.is_active AS isActive,
      a.display_name AS teacherName
    FROM courses AS c
    JOIN subjects AS s ON s.id = c.subject_id
    JOIN accounts AS a ON a.id = c.teacher_id
    WHERE c.id = ? AND c.teacher_id = ?
  `).bind(input.courseId, input.teacherId).first() as Promise<Record<string, unknown> | null>;
}

export async function updateD1TeacherCourse(db: TeacherEditorDatabase, input: unknown) {
  const parsed = courseInput.extend({ courseId }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  const value = parsed.data;
  const result = await db.prepare(`
    UPDATE courses SET subject_id = ?, title = ?, description = ?, level = ?, format = ?,
      price_satang = ?, duration_minutes = ?, district = ?, province = ?, max_students = ?, is_active = ?,
      updated_at = unixepoch()
    WHERE id = ? AND teacher_id = ?
      AND EXISTS (SELECT 1 FROM subjects WHERE id = ? AND is_active = 1)
  `).bind(
    value.subjectId, value.title, value.description || null, value.level, value.format,
    value.priceSatang, value.durationMinutes, value.district || null, value.province || null,
    value.maxStudents, input && typeof input === 'object' && 'isActive' in input && (input as { isActive?: boolean }).isActive === false ? 0 : 1,
    value.courseId, value.teacherId, value.subjectId,
  ).run();
  return result.meta.changes === 1 ? { ok: true as const } : { ok: false as const, error: 'course_not_found' as const };
}

export async function listD1TeacherSchedules(db: TeacherEditorDatabase, accountId: string) {
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', sch.id, 'courseId', sch.course_id, 'courseTitle', c.title,
      'dayOfWeek', sch.day_of_week, 'startTime', sch.start_time, 'endTime', sch.end_time,
      'startDate', sch.start_date, 'endDate', sch.end_date, 'isRecurring', sch.is_recurring
    )) AS payload
    FROM schedules AS sch JOIN courses AS c ON c.id = sch.course_id
    WHERE sch.teacher_id = ? AND sch.is_active = 1
    ORDER BY sch.day_of_week, sch.start_time
  `).bind(accountId).first() as { payload?: string } | null;
  return JSON.parse(row?.payload || '[]') as Array<Record<string, unknown>>;
}

export async function createD1TeacherSchedule(db: TeacherEditorDatabase, input: unknown) {
  const parsed = scheduleInput.transform((value) => ({ ...value, startTime: normalizeTime(value.startTime), endTime: normalizeTime(value.endTime) })).safeParse(input);
  if (!parsed.success || parsed.data.endTime <= parsed.data.startTime || (parsed.data.endDate && parsed.data.endDate < parsed.data.startDate)) return { ok: false, error: 'invalid_input' as const };
  const value = parsed.data;
  const duplicate = await db.prepare(`
    SELECT id FROM schedules
    WHERE teacher_id = ? AND course_id = ? AND day_of_week = ? AND start_time = ? AND end_time = ?
      AND is_active = 1 AND (end_date IS NULL OR end_date >= ?) AND (? IS NULL OR start_date <= ?)
    LIMIT 1
  `).bind(value.teacherId, value.courseId, value.dayOfWeek, value.startTime, value.endTime, value.startDate, value.endDate || null, value.startDate).first();
  if (duplicate) return { ok: false, error: 'duplicate_schedule' as const };
  const result = await db.prepare(`
    INSERT INTO schedules (id, course_id, teacher_id, day_of_week, start_time, end_time, start_date, end_date, is_recurring, is_active)
    SELECT ?, c.id, c.teacher_id, ?, ?, ?, ?, ?, ?, 1
    FROM courses AS c WHERE c.id = ? AND c.teacher_id = ? AND c.is_active = 1
  `).bind(
    crypto.randomUUID(), value.dayOfWeek, value.startTime, value.endTime, value.startDate,
    value.endDate || null, value.isRecurring ? 1 : 0, value.courseId, value.teacherId,
  ).run();
  return result.meta.changes === 1 ? { ok: true as const } : { ok: false as const, error: 'course_not_found' as const };
}

export async function deleteD1TeacherSchedule(db: TeacherEditorDatabase, input: { teacherId: string; scheduleId: string }) {
  const result = await db.prepare('UPDATE schedules SET is_active = 0 WHERE id = ? AND teacher_id = ? AND is_active = 1')
    .bind(input.scheduleId, input.teacherId).run();
  return { ok: result.meta.changes === 1 };
}

export async function updateD1TeacherProfile(db: TeacherEditorDatabase, input: unknown) {
  const parsed = profileInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  const value = parsed.data;
  const profile = await ensureTeacherProfile(db, value.teacherId);
  if (!profile.success || profile.meta.changes < 1) return { ok: false, error: 'teacher_not_found' as const };
  const result = await db.prepare(`
    UPDATE accounts SET display_name = ? WHERE id = ? AND role = 'teacher' AND disabled_at IS NULL
  `).bind(value.displayName, value.teacherId).run();
  const profileResult = await db.prepare(`
    UPDATE teacher_profiles SET bio = ?, education = ?, experience_years = ?, teaching_style = ?, updated_at = unixepoch()
    WHERE account_id = ?
  `).bind(value.bio || null, value.education || null, value.experienceYears, JSON.stringify(value.teachingStyle), value.teacherId).run();
  return { ok: result.meta.changes === 1 && profileResult.meta.changes === 1 };
}

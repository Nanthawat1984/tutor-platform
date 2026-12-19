import { z } from 'zod';
import type { D1SessionDatabase } from '../auth/d1-session';
import type { PublicTutor } from '../seo/public-teachers';

const updatedAt = z.number().int().nullable().transform((value) => value === null ? null : new Date(value * 1000));
const tutorId = z.object({ id: z.string(), updatedAt });
const course = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  subjectName: z.string(),
  level: z.string(),
  format: z.string(),
  pricePerSession: z.number(),
  durationMinutes: z.number(),
  locations: z.array(z.string().nullable()).transform((items) => items.filter((item): item is string => Boolean(item))),
});
const tutor = tutorId.extend({
  name: z.string(),
  bio: z.string().nullable(),
  education: z.string().nullable(),
  experienceYears: z.number(),
  teachingStyle: z.array(z.string()),
  photoURL: z.string().nullable(),
  rating: z.number(),
  totalReviews: z.number(),
  courses: z.array(course),
});
const jsonRow = z.object({ payload: z.string() });

export async function listD1PublicTutors(db: D1SessionDatabase, id?: string): Promise<PublicTutor[]> {
  if (id !== undefined && !id.trim()) return [];
  const result = await db.prepare(`
    SELECT json_group_array(json(item)) AS payload FROM (
      SELECT json_object(
        'id', t.account_id, 'name', t.display_name, 'bio', t.bio, 'education', t.education,
        'experienceYears', t.experience_years, 'teachingStyle', json(t.teaching_style),
        'photoURL', t.photo_url, 'updatedAt', t.updated_at,
        'rating', (SELECT coalesce(avg(r.rating), 0) FROM reviews AS r WHERE r.teacher_id = t.account_id AND r.is_visible = 1),
        'totalReviews', (SELECT count(*) FROM reviews AS r WHERE r.teacher_id = t.account_id AND r.is_visible = 1),
        'courses', json((SELECT json_group_array(json(course)) FROM (
          SELECT json_object(
            'id', c.id, 'title', c.title, 'description', c.description, 'subjectName', s.name,
            'level', c.level, 'format', c.format, 'pricePerSession', c.price_satang / 100.0,
            'durationMinutes', c.duration_minutes, 'locations', json_array(c.district, c.province)
          ) AS course
          FROM courses AS c JOIN subjects AS s ON s.id = c.subject_id
          WHERE c.teacher_id = t.account_id AND c.is_active = 1
          ORDER BY c.id LIMIT 20
        )))
      ) AS item
      FROM public_tutor_accounts AS t
      ${id === undefined ? '' : 'WHERE t.account_id = ?'}
      ORDER BY t.account_id LIMIT 50
    )
  `).bind(...(id === undefined ? [] : [id])).first();

  return z.array(tutor).parse(JSON.parse(jsonRow.parse(result).payload)).map((profile) => ({
    ...profile,
    isVerified: true,
    locations: [...new Set(profile.courses.flatMap((entry) => entry.locations))],
  }));
}

export async function listD1PublicTutorIds(db: D1SessionDatabase) {
  const result = await db.prepare(`
    SELECT json_group_array(json_object('id', account_id, 'updatedAt', updated_at)) AS payload
    FROM (SELECT account_id, updated_at FROM public_tutor_accounts ORDER BY account_id LIMIT 200)
  `).bind().first();
  return z.array(tutorId).parse(JSON.parse(jsonRow.parse(result).payload));
}

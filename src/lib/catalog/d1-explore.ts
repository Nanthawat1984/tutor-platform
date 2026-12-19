import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import type { ExploreCourse } from '@/components/parent/explore-results';

export async function listD1ExploreCourses(
  db: D1SessionDatabase,
  input: { search?: string; level?: string; province?: string; district?: string; page?: number },
): Promise<{ courses: ExploreCourse[]; hasMore: boolean; provinces: string[]; districts: string[] }> {
  const page = Math.max(1, input.page || 1);
  const limit = Math.min(48, page * 24 + 1);
  const search = input.search?.trim() || '';
  const pattern = `%${search.toLowerCase()}%`;
  const result = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', c.id, 'title', c.title, 'teacherId', c.teacher_id,
      'teacherName', teacher.display_name, 'subjectName', subject.name,
      'level', c.level, 'format', c.format, 'pricePerSession', c.price_satang / 100.0,
      'centerId', NULL, 'centerName', NULL, 'photoURL', profile.photo_url,
      'rating', (SELECT coalesce(avg(r.rating), 0) FROM reviews AS r WHERE r.teacher_id = c.teacher_id AND r.is_visible = 1),
      'totalReviews', (SELECT count(*) FROM reviews AS r WHERE r.teacher_id = c.teacher_id AND r.is_visible = 1),
      'experienceYears', profile.experience_years, 'education', profile.education,
      'lat', NULL, 'lng', NULL, 'province', c.province, 'district', c.district
    )) AS payload
    FROM (
      SELECT c.* FROM courses AS c
      JOIN accounts AS teacher ON teacher.id = c.teacher_id AND teacher.role = 'teacher' AND teacher.disabled_at IS NULL
      JOIN teacher_profiles AS profile ON profile.account_id = c.teacher_id AND profile.is_active = 1 AND profile.is_approved = 1
      JOIN subjects AS subject ON subject.id = c.subject_id AND subject.is_active = 1
      WHERE c.is_active = 1
        AND (? = '' OR c.level = ?)
        AND (? = '' OR c.province = ?)
        AND (? = '' OR c.district = ?)
        AND (? = '' OR lower(c.title) LIKE ? OR lower(teacher.display_name) LIKE ? OR lower(subject.name) LIKE ?)
      ORDER BY c.id DESC LIMIT ?
    ) AS c
    JOIN accounts AS teacher ON teacher.id = c.teacher_id
    JOIN teacher_profiles AS profile ON profile.account_id = c.teacher_id
    JOIN subjects AS subject ON subject.id = c.subject_id
  `).bind(
    input.level || '', input.level || '', input.province || '', input.province || '',
    input.district || '', input.district || '', search, pattern, pattern, pattern, limit,
  ).first() as { payload?: string } | null;
  const raw = result?.payload ? JSON.parse(result.payload) as Array<Record<string, unknown>> : [];
  const hasMore = raw.length > page * 24;
  const courses = raw.slice((page - 1) * 24, page * 24).map((course) => ({
    ...course,
    id: String(course.id),
    title: String(course.title),
    teacherId: String(course.teacherId),
    teacherName: String(course.teacherName),
    subjectName: String(course.subjectName),
    level: String(course.level),
    format: String(course.format),
    pricePerSession: Number(course.pricePerSession) || 0,
    rating: Number(course.rating) || 0,
    totalReviews: Number(course.totalReviews) || 0,
    experienceYears: Number(course.experienceYears) || 0,
    photoURL: typeof course.photoURL === 'string' ? course.photoURL : null,
    education: typeof course.education === 'string' ? course.education : null,
    lat: null,
    lng: null,
  })) as ExploreCourse[];
  const provinces = [...new Set(raw.map((course) => typeof course.province === 'string' ? course.province : '').filter(Boolean))].sort();
  const districts = [...new Set(raw.map((course) => typeof course.district === 'string' ? course.district : '').filter(Boolean))].sort();
  return { courses, hasMore, provinces, districts };
}

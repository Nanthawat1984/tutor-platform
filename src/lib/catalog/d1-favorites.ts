import type { D1SessionDatabase } from '@/lib/auth/d1-session';

export type D1FavoriteTeacher = {
  favoriteId: string;
  teacherId: string;
  teacherName: string;
  photoURL: string | null;
  rating: number;
  totalReviews: number;
  courses: Array<{ id: string; title: string; pricePerSession: number }>;
  courseCount: number;
  cheapest: number | null;
  savedAt: number;
};

type FavoriteRow = { payload?: string } | null;

export async function listD1ParentFavorites(
  db: D1SessionDatabase,
  parentId: string,
): Promise<D1FavoriteTeacher[]> {
  const row = await db.prepare(`
    SELECT json_group_array(json(item)) AS payload FROM (
      SELECT json_object(
        'favoriteId', f.parent_id || '_' || f.teacher_id,
        'teacherId', a.id,
        'teacherName', a.display_name,
        'photoURL', t.photo_url,
        'rating', (SELECT coalesce(avg(r.rating), 0) FROM reviews r WHERE r.teacher_id = a.id AND r.is_visible = 1),
        'totalReviews', (SELECT count(*) FROM reviews r WHERE r.teacher_id = a.id AND r.is_visible = 1),
        'courseCount', (
          SELECT count(*) FROM courses c WHERE c.teacher_id = a.id AND c.is_active = 1
        ),
        'cheapest', (
          SELECT min(c.price_satang) / 100.0 FROM courses c
          WHERE c.teacher_id = a.id AND c.is_active = 1
        ),
        'savedAt', f.created_at * 1000,
        'courses', json(coalesce((
          SELECT json_group_array(json(course)) FROM (
            SELECT json_object(
              'id', c.id, 'title', c.title, 'pricePerSession', c.price_satang / 100.0
            ) AS course
            FROM courses c WHERE c.teacher_id = a.id AND c.is_active = 1
            ORDER BY c.id LIMIT 3
          )
        ), '[]'))
      ) AS item
      FROM parent_favorites f
      JOIN accounts a ON a.id = f.teacher_id AND a.role = 'teacher' AND a.disabled_at IS NULL
      LEFT JOIN teacher_profiles t ON t.account_id = a.id
      WHERE f.parent_id = ?
      ORDER BY f.created_at DESC, f.teacher_id
      LIMIT 100
    )
  `).bind(parentId).first() as FavoriteRow;
  if (!row?.payload) return [];
  try {
    const result: unknown = JSON.parse(row.payload);
    return Array.isArray(result) ? result as D1FavoriteTeacher[] : [];
  } catch {
    return [];
  }
}

export async function isD1ParentFavorite(
  db: D1SessionDatabase,
  parentId: string,
  teacherId: string,
): Promise<boolean> {
  const row = await db.prepare(`
    SELECT 1 AS saved FROM parent_favorites
    WHERE parent_id = ? AND teacher_id = ?
  `).bind(parentId, teacherId).first() as { saved?: number } | null;
  return row?.saved === 1;
}

export async function setD1ParentFavorite(
  db: D1SessionDatabase,
  input: { parentId: string; teacherId: string; favorite: boolean },
): Promise<{ ok: true; favorite: boolean } | { ok: false; error: 'teacher_not_found' | 'parent_not_available' }> {
  if (!input.favorite) {
    await db.prepare('DELETE FROM parent_favorites WHERE parent_id = ? AND teacher_id = ?')
      .bind(input.parentId, input.teacherId).run();
    return { ok: true, favorite: false };
  }

  const teacher = await db.prepare(`
    SELECT id FROM accounts WHERE id = ? AND role = 'teacher' AND disabled_at IS NULL
  `).bind(input.teacherId).first();
  if (!teacher) return { ok: false, error: 'teacher_not_found' };
  const result = await db.prepare(`
    INSERT INTO parent_favorites (parent_id, teacher_id)
    SELECT p.id, t.id
    FROM accounts p JOIN accounts t ON t.id = ? AND t.role = 'teacher' AND t.disabled_at IS NULL
    WHERE p.id = ? AND p.role = 'parent' AND p.disabled_at IS NULL
    ON CONFLICT(parent_id, teacher_id) DO NOTHING
  `).bind(input.teacherId, input.parentId).run();
  if (result.meta.changes === 1 || await isD1ParentFavorite(db, input.parentId, input.teacherId)) {
    return { ok: true, favorite: true };
  }
  return { ok: false, error: 'parent_not_available' };
}

import { z } from 'zod';

type StatsDatabase = {
  prepare(sql: string): {
    bind(): { first(): Promise<unknown> };
  };
};

const counts = z.object({
  teachers: z.number().int().nonnegative(),
  subjects: z.number().int().nonnegative(),
  reviews: z.number().int().nonnegative(),
});

export async function getD1PublicStats(db: StatsDatabase) {
  const stats = counts.parse(await db.prepare(`
    SELECT
      (SELECT count(*) FROM teacher_profiles AS t
        JOIN accounts AS a ON a.id = t.account_id
        WHERE t.is_active = 1 AND a.role = 'teacher' AND a.disabled_at IS NULL) AS teachers,
      (SELECT count(*) FROM subjects WHERE is_active = 1) AS subjects,
      (SELECT count(*) FROM reviews WHERE is_visible = 1) AS reviews
  `).bind().first());

  return stats.teachers === 0 && stats.subjects === 0 ? null : stats;
}

import { z } from 'zod';
import type { D1SessionDatabase } from '../auth/d1-session';

const review = z.object({
  teacherId: z.string().min(1).max(128),
  decision: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(2000),
});

const reviewTarget = z.object({
  name: z.string(),
  approved: z.literal(1).or(z.literal(0)),
  idCard: z.string().nullable(),
  bankBook: z.string().nullable(),
});

export async function listD1ReviewTargets(db: D1SessionDatabase) {
  const row = z.object({ payload: z.string() }).parse(await db.prepare(`
    SELECT json_group_array(json_object('id', id, 'name', display_name, 'approved', is_approved)) AS payload
    FROM (
      SELECT a.id, a.display_name, p.is_approved
      FROM accounts AS a JOIN teacher_profiles AS p ON p.account_id = a.id
      WHERE a.role = 'teacher' AND a.disabled_at IS NULL
      ORDER BY p.is_approved, a.display_name, a.id LIMIT 50
    )
  `).bind().first());
  return z.array(reviewTarget.pick({ name: true, approved: true }).extend({ id: z.string() }))
    .parse(JSON.parse(row.payload));
}

export async function getD1ReviewTarget(db: D1SessionDatabase, teacherId: string) {
  const row = reviewTarget.safeParse(await db.prepare(`
    SELECT a.display_name AS name, p.is_approved AS approved,
      (SELECT object_key FROM teacher_review_documents WHERE teacher_id = a.id AND kind = 'id_card') AS idCard,
      (SELECT object_key FROM teacher_review_documents WHERE teacher_id = a.id AND kind = 'bank_book') AS bankBook
    FROM accounts AS a JOIN teacher_profiles AS p ON p.account_id = a.id
    WHERE a.id = ? AND a.role = 'teacher' AND a.disabled_at IS NULL
  `).bind(teacherId).first());
  return row.success ? row.data : null;
}

export async function reviewDocumentVersion(target: { idCard: string; bankBook: string }) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([target.idCard, target.bankBook])));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function reviewD1Teacher(
  db: D1SessionDatabase,
  reviewerId: string,
  input: unknown,
  reviewed?: { idCard: string; bankBook: string },
) {
  const parsed = review.safeParse(input);
  if (!parsed.success) return false;
  const { teacherId, decision, note } = parsed.data;
  const result = await db.prepare(`
    INSERT INTO teacher_review_events (id, teacher_id, reviewer_id, decision, note)
    SELECT ?, teacher.id, reviewer.id, ?, nullif(?, '')
    FROM accounts AS reviewer, accounts AS teacher
    JOIN teacher_profiles AS profile ON profile.account_id = teacher.id
    WHERE reviewer.id = ? AND reviewer.role = 'admin' AND reviewer.disabled_at IS NULL
      AND teacher.id = ? AND teacher.role = 'teacher' AND teacher.disabled_at IS NULL
      AND (? = 'rejected' OR (
        EXISTS (SELECT 1 FROM teacher_review_documents WHERE teacher_id = teacher.id AND kind = 'id_card' AND object_key = ?)
        AND EXISTS (SELECT 1 FROM teacher_review_documents WHERE teacher_id = teacher.id AND kind = 'bank_book' AND object_key = ?)
      ))
    RETURNING id
  `).bind(crypto.randomUUID(), decision, note, reviewerId, teacherId, decision, reviewed?.idCard ?? null, reviewed?.bankBook ?? null).first();
  return result !== null;
}

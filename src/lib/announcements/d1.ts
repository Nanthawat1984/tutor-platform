import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import type { PrivateFiles } from '@/lib/catalog/teacher-documents';
import { ANNOUNCEMENT_MAX_IMAGES } from '@/lib/announcements';

type D1Database = Pick<D1SessionDatabase, 'prepare'>;
type D1Result = { success: boolean; meta: { changes: number } };

const audience = z.enum(['all', 'parent', 'teacher']);
const category = z.enum(['promotion', 'news', 'general']);
const inputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(2000),
  audience,
  category,
  linkUrl: z.string().trim().max(300).nullable().default(null),
  isPinned: z.boolean().default(false),
  published: z.boolean().default(true),
});

function announcement(row: Record<string, unknown>) {
  let imageIds: Array<{ id?: unknown; position?: unknown }> = [];
  if (Array.isArray(row.images)) {
    imageIds = row.images as Array<{ id?: unknown; position?: unknown }>;
  } else if (typeof row.images === 'string') {
    try {
      imageIds = JSON.parse(row.images) as Array<{ id?: unknown; position?: unknown }>;
    } catch {
      imageIds = [];
    }
  }
  imageIds.sort((a, b) => Number(a.position || 0) - Number(b.position || 0));
  return {
    id: String(row.id), title: String(row.title), body: String(row.body), audience: String(row.audience), category: String(row.category),
    linkUrl: typeof row.linkUrl === 'string' ? row.linkUrl : null, isPinned: Number(row.isPinned) === 1, published: Number(row.published) === 1,
    publishedAt: typeof row.publishedAt === 'number' ? row.publishedAt * 1000 : null, createdAt: typeof row.createdAt === 'number' ? row.createdAt * 1000 : null,
    images: imageIds.filter((image) => typeof image.id === 'string').map((image) => ({
      url: `/api/announcements/${encodeURIComponent(String(row.id))}/images/${encodeURIComponent(String(image.id))}`,
    })),
  };
}

const imageBytesMax = 5 * 1024 * 1024;
const imageTotalMax = 6 * 1024 * 1024;

function imageExtension(file: File, bytes: Uint8Array) {
  if (file.type === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (file.type === 'image/png' && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value)) return 'png';
  if (file.type === 'image/webp' && new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF') return 'webp';
  return null;
}

export async function replaceD1AnnouncementImages(
  db: D1Database,
  files: PrivateFiles | null,
  adminId: string,
  announcementId: string,
  inputFiles: unknown,
) {
  const selected = (Array.isArray(inputFiles) ? inputFiles : inputFiles ? [inputFiles] : [])
    .filter((file): file is File => file instanceof File && file.size > 0);
  if (selected.length === 0) return { ok: true as const, unchanged: true };
  if (!files) return { ok: false as const, error: 'storage_unavailable' as const };
  if (selected.length > ANNOUNCEMENT_MAX_IMAGES) return { ok: false as const, error: 'too_many_images' as const };

  const admin = await db.prepare("SELECT id FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL").bind(adminId).first();
  const target = await db.prepare('SELECT id FROM announcements WHERE id = ?').bind(announcementId).first();
  if (!admin || !target) return { ok: false as const, error: 'not_found' as const };

  let totalBytes = 0;
  const uploads: Array<{ id: string; key: string; type: string; position: number; body: ArrayBuffer }> = [];
  for (const [position, file] of selected.entries()) {
    if (file.size > imageBytesMax || totalBytes + file.size > imageTotalMax) return { ok: false as const, error: 'file_too_large' as const };
    totalBytes += file.size;
    const body = await file.arrayBuffer();
    const extension = imageExtension(file, new Uint8Array(body.slice(0, 12)));
    if (!extension) return { ok: false as const, error: 'invalid_file_type' as const };
    uploads.push({
      id: crypto.randomUUID(),
      key: `announcement-images/${announcementId}/${crypto.randomUUID()}.${extension}`,
      type: file.type,
      position,
      body,
    });
  }

  const oldRow = await db.prepare(`SELECT coalesce(json_group_array(json_object('id', id, 'key', object_key)), '[]') AS payload
    FROM announcement_images WHERE announcement_id = ?`).bind(announcementId).first() as { payload?: string } | null;
  let oldImages: Array<{ id: string; key: string }> = [];
  try {
    oldImages = JSON.parse(oldRow?.payload || '[]') as Array<{ id: string; key: string }>;
  } catch {
    oldImages = [];
  }

  const inserted: string[] = [];
  try {
    for (const image of uploads) await files.put(image.key, image.body);
    for (const image of uploads) {
      const saved = await db.prepare(`INSERT INTO announcement_images (id, announcement_id, object_key, content_type, position)
        SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM announcements WHERE id = ?)
          AND EXISTS (SELECT 1 FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL)`)
        .bind(image.id, announcementId, image.key, image.type, image.position, announcementId, adminId).run();
      if (saved.meta.changes !== 1) throw new Error('announcement_image_not_saved');
      inserted.push(image.id);
    }
    if (oldImages.length > 0) {
      const placeholders = oldImages.map(() => '?').join(', ');
      const removed = await db.prepare(`DELETE FROM announcement_images WHERE announcement_id = ? AND id IN (${placeholders})`)
        .bind(announcementId, ...oldImages.map((image) => image.id)).run();
      if (removed.meta.changes !== oldImages.length) throw new Error('announcement_image_replace_failed');
    }
  } catch {
    if (inserted.length > 0) {
      const placeholders = inserted.map(() => '?').join(', ');
      await db.prepare(`DELETE FROM announcement_images WHERE announcement_id = ? AND id IN (${placeholders})`)
        .bind(announcementId, ...inserted).run().catch(() => undefined);
    }
    await Promise.all(uploads.map((image) => files.delete(image.key).catch(() => undefined)));
    return { ok: false as const, error: 'save_failed' as const };
  }
  await Promise.all(oldImages.map((image) => files.delete(image.key).catch(() => undefined)));
  return { ok: true as const, count: uploads.length };
}

export async function listD1ActiveAnnouncements(db: D1Database, role: 'parent' | 'teacher' | 'admin', limit = 5) {
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', a.id, 'title', a.title, 'body', a.body, 'audience', a.audience, 'category', a.category,
      'linkUrl', a.link_url, 'isPinned', a.is_pinned, 'published', a.published,
      'publishedAt', a.published_at, 'createdAt', a.created_at,
      'images', json(coalesce((SELECT json_group_array(json_object('id', ai.id, 'position', ai.position)) FROM announcement_images ai WHERE ai.announcement_id = a.id), '[]'))
    )) AS payload
    FROM (SELECT * FROM announcements
      WHERE published = 1 AND (audience = 'all' OR audience = ?)
        AND (expires_at IS NULL OR expires_at >= unixepoch())
      ORDER BY is_pinned DESC, coalesce(published_at, created_at) DESC LIMIT ?) a
  `).bind(role, Math.min(Math.max(limit, 1), 20)).first() as { payload?: string } | null;
  return (JSON.parse(row?.payload || '[]') as Array<Record<string, unknown>>).map(announcement);
}

export async function listD1AdminAnnouncements(db: D1Database, limit = 50) {
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', a.id, 'title', a.title, 'body', a.body, 'audience', a.audience, 'category', a.category,
      'linkUrl', a.link_url, 'isPinned', a.is_pinned, 'published', a.published,
      'publishedAt', a.published_at, 'createdAt', a.created_at,
      'images', json(coalesce((SELECT json_group_array(json_object('id', ai.id, 'position', ai.position)) FROM announcement_images ai WHERE ai.announcement_id = a.id), '[]'))
    )) AS payload FROM (SELECT * FROM announcements ORDER BY created_at DESC LIMIT ?) a
  `).bind(Math.min(Math.max(limit, 1), 100)).first() as { payload?: string } | null;
  return (JSON.parse(row?.payload || '[]') as Array<Record<string, unknown>>).map(announcement);
}

export async function getD1Announcement(db: D1Database, id: string) {
  const row = await db.prepare(`SELECT id, title, body, audience, category, link_url AS linkUrl, is_pinned AS isPinned, published, published_at AS publishedAt, created_at AS createdAt,
    json(coalesce((SELECT json_group_array(json_object('id', ai.id, 'position', ai.position)) FROM announcement_images ai WHERE ai.announcement_id = announcements.id), '[]')) AS images
    FROM announcements WHERE id = ?`).bind(id).first() as Record<string, unknown> | null;
  return row ? announcement(row) : null;
}

export async function createD1Announcement(db: D1Database, adminId: string, input: unknown) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  const admin = await db.prepare("SELECT id FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL").bind(adminId).first();
  if (!admin) return { ok: false, error: 'forbidden' as const };
  const value = parsed.data;
  const id = crypto.randomUUID();
  const result = await db.prepare(`INSERT INTO announcements (id, title, body, audience, category, link_url, is_pinned, published, published_at, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN unixepoch() ELSE NULL END, ?)`)
    .bind(id, value.title, value.body, value.audience, value.category, value.linkUrl || null, value.isPinned ? 1 : 0, value.published ? 1 : 0, value.published ? 1 : 0, adminId).run();
  return result.success && result.meta.changes === 1 ? { ok: true as const, id } : { ok: false as const, error: 'save_failed' as const };
}

export async function updateD1Announcement(db: D1Database, adminId: string, id: string, input: unknown) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  const admin = await db.prepare("SELECT id FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL").bind(adminId).first();
  if (!admin) return { ok: false, error: 'forbidden' as const };
  const value = parsed.data;
  const result = await db.prepare(`UPDATE announcements SET title = ?, body = ?, audience = ?, category = ?, link_url = ?, is_pinned = ?, published = ?, published_at = CASE WHEN ? = 1 THEN coalesce(published_at, unixepoch()) ELSE NULL END, updated_at = unixepoch() WHERE id = ?`)
    .bind(value.title, value.body, value.audience, value.category, value.linkUrl || null, value.isPinned ? 1 : 0, value.published ? 1 : 0, value.published ? 1 : 0, id).run();
  return result.success && result.meta.changes === 1 ? { ok: true as const } : { ok: false as const, error: 'not_found' as const };
}

export async function setD1AnnouncementState(db: D1Database, adminId: string, id: string, field: 'published' | 'is_pinned', value: boolean) {
  const admin = await db.prepare("SELECT id FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL").bind(adminId).first();
  if (!admin) return { ok: false, error: 'forbidden' as const };
  const sql = field === 'published' ? 'UPDATE announcements SET published = ?, published_at = CASE WHEN ? = 1 THEN unixepoch() ELSE NULL END, updated_at = unixepoch() WHERE id = ?' : 'UPDATE announcements SET is_pinned = ?, updated_at = unixepoch() WHERE id = ?';
  const result = field === 'published' ? await db.prepare(sql).bind(value ? 1 : 0, value ? 1 : 0, id).run() : await db.prepare(sql).bind(value ? 1 : 0, id).run();
  return { ok: result.success && result.meta.changes === 1 };
}

export async function deleteD1Announcement(db: D1Database, adminId: string, id: string, files: PrivateFiles | null) {
  const admin = await db.prepare("SELECT id FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL").bind(adminId).first();
  if (!admin) return { ok: false, error: 'forbidden' as const };
  const imageRow = await db.prepare(`SELECT coalesce(json_group_array(object_key), '[]') AS payload FROM announcement_images WHERE announcement_id = ?`)
    .bind(id).first() as { payload?: string } | null;
  let imageKeys: string[] = [];
  try {
    imageKeys = JSON.parse(imageRow?.payload || '[]') as string[];
  } catch {
    imageKeys = [];
  }
  const result = await db.prepare('DELETE FROM announcements WHERE id = ?').bind(id).run();
  if (result.meta.changes === 1 && files) await Promise.all(imageKeys.map((key) => files.delete(key).catch(() => undefined)));
  return { ok: result.success && result.meta.changes === 1 };
}

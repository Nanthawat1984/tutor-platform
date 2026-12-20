'use server';

// Server actions สำหรับจัดการข่าวสารจากศูนย์ (admin) — ใช้ Cloudflare D1 + R2 เท่านั้น
// ต้องแยกไฟล์ — Next.js page.tsx export ได้เฉพาะ default/metadata/dynamic
import { revalidatePath } from 'next/cache';
import { requireSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import {
  createD1Announcement,
  deleteD1Announcement,
  getD1Announcement,
  replaceD1AnnouncementImages,
  setD1AnnouncementState,
  updateD1Announcement,
} from '@/lib/announcements/d1';
import type { AnnouncementAudience, AnnouncementCategory } from '@/lib/announcements';

function revalidateAll() {
  revalidatePath('/admin/announcements');
  revalidatePath('/my-bookings');
  revalidatePath('/dashboard');
}

// ── input validators (union type เป็น source of truth — ค่าผิด fallback เป็นค่าปลอดภัย) ──
const AUDIENCES: AnnouncementAudience[] = ['all', 'parent', 'teacher'];
const CATEGORIES: AnnouncementCategory[] = ['promotion', 'news', 'general'];

function parseAudience(value: FormDataEntryValue | null): AnnouncementAudience {
  return AUDIENCES.includes(value as AnnouncementAudience) ? (value as AnnouncementAudience) : 'all';
}

function parseCategory(value: FormDataEntryValue | null): AnnouncementCategory {
  return CATEGORIES.includes(value as AnnouncementCategory) ? (value as AnnouncementCategory) : 'general';
}

/** ลิงก์ภายในเท่านั้น (path เริ่มด้วย / ไม่มี scheme อื่น) — กัน javascript:/data: URL จาก XSS */
function parseInternalLink(value: FormDataEntryValue | null): string | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  return /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@/%?#]*$/.test(raw) && !raw.includes('..') ? raw : null;
}

export async function createAnnouncement(formData: FormData) {
  const session = await requireSessionUser();
  const db = getSessionDatabase();
  if (!db || session.role !== 'admin') throw new Error('forbidden');
  const title = String(formData.get('title') || '').trim().slice(0, 120);
  const body = String(formData.get('body') || '').trim().slice(0, 2000);
  if (!title || !body) return;
  const created = await createD1Announcement(db, session.uid, {
    title,
    body,
    audience: parseAudience(formData.get('audience')),
    category: parseCategory(formData.get('category')),
    isPinned: formData.get('isPinned') === 'on',
    linkUrl: parseInternalLink(formData.get('linkUrl')),
    published: true,
  });
  if (!created.ok || !created.id) {
    throw new Error(created.error || 'save_failed');
  }
  const images = await replaceD1AnnouncementImages(
    db,
    getPrivateFiles(),
    session.uid,
    created.id,
    formData.getAll('image'),
  );
  if (!images.ok) {
    throw new Error(images.error || 'image_upload_failed');
  }
  revalidateAll();
}

export async function togglePinAnnouncement(formData: FormData) {
  const session = await requireSessionUser();
  const db = getSessionDatabase();
  if (!db || session.role !== 'admin') return;
  const id = String(formData.get('id') || '');
  const next = formData.get('next') === 'true';
  if (!id) return;
  await setD1AnnouncementState(db, session.uid, id, 'is_pinned', next);
  revalidateAll();
}

export async function togglePublishAnnouncement(formData: FormData) {
  const session = await requireSessionUser();
  const db = getSessionDatabase();
  if (!db || session.role !== 'admin') return;
  const id = String(formData.get('id') || '');
  const next = formData.get('next') === 'true';
  if (!id) return;
  await setD1AnnouncementState(db, session.uid, id, 'published', next);
  revalidateAll();
}

export async function deleteAnnouncement(formData: FormData) {
  const session = await requireSessionUser();
  const db = getSessionDatabase();
  if (!db || session.role !== 'admin') return;
  const id = String(formData.get('id') || '');
  if (!id) return;
  await deleteD1Announcement(db, session.uid, id, getPrivateFiles());
  revalidateAll();
}

export async function updateAnnouncement(formData: FormData) {
  const session = await requireSessionUser();
  const db = getSessionDatabase();
  if (!db || session.role !== 'admin') throw new Error('forbidden');
  const id = String(formData.get('id') || '');
  const title = String(formData.get('title') || '').trim().slice(0, 120);
  const body = String(formData.get('body') || '').trim().slice(0, 2000);
  if (!id || !title || !body) return;
  const existing = await getD1Announcement(db, id);
  if (!existing) throw new Error('not_found');
  const publishedEntry = formData.get('published');
  const published = publishedEntry === null ? existing.published : publishedEntry === 'on';
  const updated = await updateD1Announcement(db, session.uid, id, {
    title,
    body,
    audience: parseAudience(formData.get('audience')),
    category: parseCategory(formData.get('category')),
    isPinned: formData.get('isPinned') === 'on',
    linkUrl: parseInternalLink(formData.get('linkUrl')),
    published,
  });
  if (!updated.ok) {
    throw new Error(updated.error || 'save_failed');
  }
  const images = await replaceD1AnnouncementImages(
    db,
    getPrivateFiles(),
    session.uid,
    id,
    formData.getAll('image'),
  );
  if (!images.ok) {
    throw new Error(images.error || 'image_upload_failed');
  }
  revalidateAll();
  revalidatePath(`/admin/announcements/${id}`);
}

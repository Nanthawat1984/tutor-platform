import { redirect, notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { DashboardLayout, SectionCard } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import { Button } from '@/components/ui/button';
import { announcementImages } from '@/lib/announcements';
import { AnnouncementForm } from '@/components/admin/announcement-form';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import { requireSessionUser } from '@/lib/auth/session';
import { getD1Announcement, replaceD1AnnouncementImages, updateD1Announcement } from '@/lib/announcements/d1';

export default async function EditAnnouncementPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ image_error?: string }>;
}) {
  const d1 = getSessionDatabase();
  const { id } = await params;
  if (d1) {
    const session = await requireSessionUser();
    if (session.role !== 'admin') redirect('/dashboard');
    const search = await searchParams;
    const announcement = await getD1Announcement(d1, id);
    if (!announcement) notFound();
    async function updateD1Action(formData: FormData) {
      'use server';
      const current = await requireSessionUser();
      const currentDb = getSessionDatabase();
      if (!currentDb || current.role !== 'admin') return;
      const updated = await updateD1Announcement(currentDb, current.uid, id, { title: String(formData.get('title') || ''), body: String(formData.get('body') || ''), audience: String(formData.get('audience') || 'all'), category: String(formData.get('category') || 'general'), linkUrl: String(formData.get('linkUrl') || '').trim() || null, isPinned: formData.get('isPinned') === 'on', published: formData.get('published') === 'on' });
      if (!updated.ok) redirect('/admin/announcements');
      const images = await replaceD1AnnouncementImages(currentDb, getPrivateFiles(), current.uid, id, formData.getAll('image'));
      if (!images.ok) redirect(`/admin/announcements/${id}?image_error=1`);
      redirect('/admin/announcements');
    }
    return <DashboardLayout title="แก้ไขประกาศ" navItems={ADMIN_NAV_ITEMS} role="admin" userName={session.displayName || 'แอดมิน'}><Link href="/admin/announcements" className="mb-4 inline-flex items-center gap-1.5 text-sm font-bold text-pink-600 hover:underline"><ArrowLeft className="h-4 w-4" />กลับรายการประกาศ</Link><SectionCard title="แก้ไขข้อความประกาศ">{search.image_error === '1' && <p role="alert" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">บันทึกข้อความแล้ว แต่เปลี่ยนรูปภาพไม่สำเร็จ กรุณาลองอีกครั้ง</p>}{announcementImages(announcement).length > 0 && <div className="mb-3 flex flex-wrap gap-2">{announcementImages(announcement).map((image, index) => <img key={index} src={image.url} alt="" className="h-16 w-16 rounded-lg object-cover" />)}</div>}<form action={updateD1Action} className="space-y-3"><input name="title" required maxLength={120} defaultValue={announcement.title} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /><textarea name="body" required maxLength={2000} rows={6} defaultValue={announcement.body} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /><div className="grid gap-3 sm:grid-cols-3"><select name="audience" defaultValue={announcement.audience} className="rounded-xl border border-slate-200 px-3 py-2 text-sm"><option value="all">ทุกคน</option><option value="parent">ผู้ปกครอง</option><option value="teacher">ครู</option></select><select name="category" defaultValue={announcement.category} className="rounded-xl border border-slate-200 px-3 py-2 text-sm"><option value="general">ประกาศจากศูนย์</option><option value="news">ข่าวสารทั่วไป</option><option value="promotion">ประชาสัมพันธ์โครงการ</option></select><input name="linkUrl" defaultValue={announcement.linkUrl || ''} className="rounded-xl border border-slate-200 px-3 py-2 text-sm" /><input name="image" type="file" accept="image/jpeg,image/png,image/webp" multiple className="block w-full text-sm" /></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isPinned" defaultChecked={announcement.isPinned} />ปักหมุด</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="published" defaultChecked={announcement.published} />เผยแพร่</label><Button type="submit">บันทึกการแก้ไข</Button></form><p className="mt-3 text-xs text-slate-400">การเลือกรูปใหม่จะแทนชุดรูปเดิม รูปแต่ละไฟล์ไม่เกิน 5 MB และรวมไม่เกิน 6 MB</p></SectionCard></DashboardLayout>;
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { requireRole } = await import('@/lib/auth/guards');
  const db = getServerDb();
  if (!db) return redirect('/login');
  await requireRole(['admin']);

  const snap = await db.collection(COLLECTIONS.ANNOUNCEMENTS).doc(id).get();
  if (!snap.exists) notFound();
  const a = { id: snap.id, ...snap.data() } as any;

  return (
    <DashboardLayout
      title="แก้ไขประกาศ"
      navItems={ADMIN_NAV_ITEMS}
      role="admin"
      userName="แอดมิน"
    >
      <Link
        href="/admin/announcements"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-bold text-pink-600 hover:underline"
      >
        <ArrowLeft className="h-4 w-4" /> กลับรายการประกาศ
      </Link>

      <SectionCard title="แก้ไขข้อความประกาศ">
        <AnnouncementForm
          mode="edit"
          announcementId={a.id}
          submitLabel="บันทึกการแก้ไข"
          defaults={{
            title: a.title || '',
            body: a.body || '',
            audience: a.audience || 'all',
            category: a.category || 'general',
            linkUrl: a.linkUrl || '',
            isPinned: a.isPinned === true,
          }}
          existingImages={announcementImages(a)}
        />
        <p className="mt-3 text-xs text-slate-400">
          {a.published ? 'ประกาศนี้กำลังเผยแพร่อยู่ — การแก้ไขจะมีผลทันที' : 'ประกาศนี้เป็นฉบับร่าง'}
        </p>
      </SectionCard>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

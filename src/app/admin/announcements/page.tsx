import { redirect } from 'next/navigation';
import { Megaphone, Pin, Eye, EyeOff, Trash2, Pencil } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DashboardLayout, SectionCard, EmptyState } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import { announcementImages } from '@/lib/announcements';
import { formatDate } from '@/lib/utils';
import { AnnouncementForm } from '@/components/admin/announcement-form';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import { requireSessionUser } from '@/lib/auth/session';
import { createD1Announcement, deleteD1Announcement, listD1AdminAnnouncements, replaceD1AnnouncementImages, setD1AnnouncementState } from '@/lib/announcements/d1';

import Link from 'next/link';

// ── Page ────────────────────────────────────────────────────
export default async function AdminAnnouncementsPage({ searchParams }: { searchParams: Promise<{ image_error?: string }> }) {
  const d1 = getSessionDatabase();
  if (d1) {
    const params = await searchParams;
    const session = await requireSessionUser();
    if (session.role !== 'admin') redirect('/dashboard');
    const announcements = await listD1AdminAnnouncements(d1);
    async function createD1Action(formData: FormData) {
      'use server';
      const current = await requireSessionUser();
      const currentDb = getSessionDatabase();
      if (!currentDb || current.role !== 'admin') return;
      const created = await createD1Announcement(currentDb, current.uid, { title: String(formData.get('title') || ''), body: String(formData.get('body') || ''), audience: String(formData.get('audience') || 'all'), category: String(formData.get('category') || 'general'), linkUrl: String(formData.get('linkUrl') || '').trim() || null, isPinned: formData.get('isPinned') === 'on', published: true });
      if (!created.ok || !created.id) redirect('/admin/announcements');
      const images = await replaceD1AnnouncementImages(currentDb, getPrivateFiles(), current.uid, created.id, formData.getAll('image'));
      if (!images.ok) redirect('/admin/announcements?image_error=1');
      redirect('/admin/announcements');
    }
    async function toggleD1Action(formData: FormData) {
      'use server';
      const current = await requireSessionUser();
      const currentDb = getSessionDatabase();
      if (!currentDb || current.role !== 'admin') return;
      await setD1AnnouncementState(currentDb, current.uid, String(formData.get('id') || ''), formData.get('field') === 'published' ? 'published' : 'is_pinned', formData.get('next') === 'true');
      redirect('/admin/announcements');
    }
    async function deleteD1Action(formData: FormData) {
      'use server';
      const current = await requireSessionUser();
      const currentDb = getSessionDatabase();
      if (!currentDb || current.role !== 'admin') return;
      await deleteD1Announcement(currentDb, current.uid, String(formData.get('id') || ''), getPrivateFiles());
      redirect('/admin/announcements');
    }
    return <DashboardLayout title="ข่าวสารจากศูนย์" navItems={ADMIN_NAV_ITEMS} role="admin" userName={session.displayName || 'แอดมิน'}><p className="mb-6 text-sm text-slate-500">ประกาศและรูปภาพจัดเก็บใน D1 และ R2 ส่วนตัว รูปแต่ละไฟล์ไม่เกิน 5 MB และรวมไม่เกิน 6 MB</p>{params.image_error === '1' && <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">บันทึกประกาศแล้ว แต่บันทึกรูปภาพไม่สำเร็จ กรุณาลองอัปโหลดใหม่จากหน้าแก้ไข</p>}<SectionCard title="สร้างประกาศใหม่"><form action={createD1Action} className="space-y-3"><input name="title" required maxLength={120} placeholder="หัวข้อประกาศ" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /><textarea name="body" required maxLength={2000} rows={4} placeholder="เนื้อหาประกาศ" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /><div className="grid gap-3 sm:grid-cols-3"><select name="audience" className="rounded-xl border border-slate-200 px-3 py-2 text-sm"><option value="all">ทุกคน</option><option value="parent">ผู้ปกครอง</option><option value="teacher">ครู</option></select><select name="category" className="rounded-xl border border-slate-200 px-3 py-2 text-sm"><option value="general">ประกาศจากศูนย์</option><option value="news">ข่าวสารทั่วไป</option><option value="promotion">ประชาสัมพันธ์โครงการ</option></select><input name="linkUrl" placeholder="ลิงก์ภายใน เช่น /packages" className="rounded-xl border border-slate-200 px-3 py-2 text-sm" /></div><input name="image" type="file" accept="image/jpeg,image/png,image/webp" multiple className="block w-full text-sm" /><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="isPinned" />ปักหมุด</label><Button type="submit">เผยแพร่ประกาศ</Button></form></SectionCard><div className="mt-6"><SectionCard title={`ประกาศทั้งหมด (${announcements.length})`}>{announcements.length === 0 ? <EmptyState icon={<Megaphone className="h-7 w-7" />} title="ยังไม่มีประกาศ" description="สร้างประกาศแรกของคุณด้านบนได้เลย" /> : <div className="space-y-3">{announcements.map((a) => <Card key={String(a.id)} className="p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${a.published ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{a.published ? 'เผยแพร่' : 'ฉบับร่าง'}</span><span className="text-xs text-slate-500">{a.audience === 'all' ? 'ทุกคน' : a.audience === 'parent' ? 'ผู้ปกครอง' : 'ครู'}</span>{a.isPinned && <span className="text-xs font-bold text-pink-700">📌 ปักหมุด</span>}</div><p className="mt-1.5 font-bold text-slate-900">{a.title}</p><p className="mt-1 whitespace-pre-line text-sm text-slate-600">{a.body}</p>{a.createdAt && <p className="mt-1 text-xs text-slate-400">{formatDate(new Date(a.createdAt), 'd MMM yyyy')}</p>}</div><div className="flex shrink-0 flex-wrap gap-2"><Link href={`/admin/announcements/${a.id}`}><Button variant="outline" size="sm"><Pencil className="h-3.5 w-3.5" />แก้ไข</Button></Link><form action={toggleD1Action}><input type="hidden" name="id" value={String(a.id)} /><input type="hidden" name="field" value="published" /><input type="hidden" name="next" value={String(!a.published)} /><Button type="submit" variant="outline" size="sm">{a.published ? <><EyeOff className="h-3.5 w-3.5" />ซ่อน</> : <><Eye className="h-3.5 w-3.5" />เผยแพร่</>}</Button></form><form action={toggleD1Action}><input type="hidden" name="id" value={String(a.id)} /><input type="hidden" name="field" value="pinned" /><input type="hidden" name="next" value={String(!a.isPinned)} /><Button type="submit" variant="outline" size="sm"><Pin className="h-3.5 w-3.5" />{a.isPinned ? 'เลิกปักหมุด' : 'ปักหมุด'}</Button></form><form action={deleteD1Action}><input type="hidden" name="id" value={String(a.id)} /><Button type="submit" variant="outline" size="sm" className="text-red-600"><Trash2 className="h-3.5 w-3.5" />ลบ</Button></form></div></div></Card>)}</div>}</SectionCard></div></DashboardLayout>;
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { requireRole } = await import('@/lib/auth/guards');
  const { togglePinAnnouncement, togglePublishAnnouncement, deleteAnnouncement } = await import('./actions');
  const db = getServerDb();
  if (!db) return redirect('/login');
  await requireRole(['admin']);

  const snap = await db.collection(COLLECTIONS.ANNOUNCEMENTS)
    .orderBy('createdAt', 'desc')
    .limit(50)
    .get();
  const announcements = snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));

  return (
    <DashboardLayout
      title="ข่าวสารจากศูนย์"
      navItems={ADMIN_NAV_ITEMS}
      role="admin"
      userName="แอดมิน"
    >
      <p className="mb-6 text-sm text-slate-500">
        ประกาศ/ประชาสัมพันธ์โครงการ จะแสดงบนแดชบอร์ดผู้ปกครองและครูตามกลุ่มเป้าหมาย
      </p>

      {/* ── ฟอร์มสร้างข่าว ── */}
      <SectionCard title="สร้างประกาศใหม่">
        <AnnouncementForm mode="create" submitLabel="เผยแพร่ประกาศ" />
      </SectionCard>

      {/* ── รายการประกาศ ── */}
      <div className="mt-6">
        <SectionCard title={`ประกาศทั้งหมด (${announcements.length})`}>
          {announcements.length === 0 ? (
            <EmptyState
              icon={<Megaphone className="h-7 w-7" />}
              title="ยังไม่มีประกาศ"
              description="สร้างประกาศแรกของคุณด้านบนได้เลย"
            />
          ) : (
            <div className="space-y-3">
              {announcements.map((a: any) => {
                const date = a.publishedAt?.toDate?.() || a.createdAt?.toDate?.() || null;
                return (
                  <Card key={a.id} className="p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {a.isPinned && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-pink-100 px-2 py-0.5 text-[11px] font-bold text-pink-700">
                              <Pin className="h-3 w-3" /> ปักหมุด
                            </span>
                          )}
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${a.published ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                            {a.published ? 'เผยแพร่' : 'ฉบับร่าง'}
                          </span>
                          <span className="text-xs text-slate-500">
                            {a.audience === 'all' ? 'ทุกคน' : a.audience === 'parent' ? 'ผู้ปกครอง' : 'ครู'}
                          </span>
                          {date && <span className="text-xs text-slate-400">{formatDate(date, 'd MMM yyyy')}</span>}
                        </div>
                        <p className="mt-1.5 font-bold text-slate-900">{a.title}</p>
                        <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{a.body}</p>
                        {announcementImages(a).length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {announcementImages(a).map((img, i) => (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img key={img.path || img.url || i} src={img.url} alt={`${a.title} (${i + 1})`} className="h-20 rounded-lg border border-slate-200 object-cover" loading="lazy" />
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <Link href={`/admin/announcements/${a.id}`}>
                          <Button variant="outline" size="sm" className="inline-flex items-center gap-1.5">
                            <Pencil className="h-3.5 w-3.5" /> แก้ไข
                          </Button>
                        </Link>
                        <form action={togglePinAnnouncement}>
                          <input type="hidden" name="id" value={a.id} />
                          <input type="hidden" name="next" value={String(!a.isPinned)} />
                          <Button type="submit" variant="outline" size="sm" className="inline-flex items-center gap-1.5">
                            <Pin className="h-3.5 w-3.5" /> {a.isPinned ? 'เลิกปักหมุด' : 'ปักหมุด'}
                          </Button>
                        </form>
                        <form action={togglePublishAnnouncement}>
                          <input type="hidden" name="id" value={a.id} />
                          <input type="hidden" name="next" value={String(!a.published)} />
                          <Button type="submit" variant="outline" size="sm" className="inline-flex items-center gap-1.5">
                            {a.published ? <><EyeOff className="h-3.5 w-3.5" /> ซ่อน</> : <><Eye className="h-3.5 w-3.5" /> เผยแพร่</>}
                          </Button>
                        </form>
                        <form action={deleteAnnouncement}>
                          <input type="hidden" name="id" value={a.id} />
                          <Button type="submit" variant="outline" size="sm" className="inline-flex items-center gap-1.5 text-red-600 hover:bg-red-50">
                            <Trash2 className="h-3.5 w-3.5" /> ลบ
                          </Button>
                        </form>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </SectionCard>
      </div>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

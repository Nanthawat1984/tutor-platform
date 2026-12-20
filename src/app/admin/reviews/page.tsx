import { redirect } from 'next/navigation';
import Link from 'next/link';
import { formatDate } from '@/lib/utils';
import { DashboardLayout, EmptyState } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { RatingStars } from '@/components/ui/rating';
import { requireSessionUser } from '@/lib/auth/session';
import { Eye, EyeOff, Search, Star, MessageSquareQuote } from 'lucide-react';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1AdminReviews, recordD1ReviewModeration, setD1ReviewVisibility } from '@/lib/admin/d1-reviews';

// /admin/reviews — moderation รีวิวครูจาก Cloudflare D1
const FILTERS = [
  { value: '', label: 'ทั้งหมด' },
  { value: 'visible', label: 'แสดงอยู่' },
  { value: 'hidden', label: 'ถูกซ่อน' },
] as const;

function reviewsHref(filter: string, search = '', page = 1) {
  const params = new URLSearchParams();
  if (filter) params.set('filter', filter);
  if (search.trim()) params.set('q', search.trim());
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return '/admin/reviews' + (query ? '?' + query : '');
}

async function toggleD1ReviewVisibilityAction(formData: FormData) {
  'use server';
  const admin = await requireSessionUser();
  const db = getSessionDatabase();
  const reviewId = String(formData.get('reviewId') || '').trim();
  const nextVisible = String(formData.get('nextVisible') || '') === 'true';
  const filterValue = String(formData.get('filter') || '');
  const filter = FILTERS.some((item) => item.value === filterValue) ? filterValue : '';
  const search = String(formData.get('q') || '').slice(0, 120);
  const page = Math.max(1, Number(formData.get('page')) || 1);
  const target = reviewsHref(filter, search, page);
  if (!db || admin.role !== 'admin') redirect('/admin/reviews?error=forbidden');
  if (!reviewId) redirect(target + (target.includes('?') ? '&' : '?') + 'error=not-found');

  const result = await setD1ReviewVisibility(db, { adminId: admin.uid, reviewId, isVisible: nextVisible });
  if (!result.ok) redirect(target + (target.includes('?') ? '&' : '?') + `error=${result.error}`);
  if (result.changed) {
    await recordD1ReviewModeration(db, {
      adminId: admin.uid, reviewId, teacherId: result.teacherId, isVisible: nextVisible,
    }).catch(() => console.error('[admin-review] moderation notification write failed'));
  }
  redirect(target + (target.includes('?') ? '&' : '?') + `done=${result.changed ? '1' : '0'}`);
}

export default async function AdminReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; q?: string; page?: string; done?: string; error?: string }>;
}) {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const params = await searchParams;
  const filter = FILTERS.some((item) => item.value === params.filter) ? params.filter! : '';
  const session = await requireSessionUser();
  if (session.role !== 'admin') redirect(session.role === 'parent' ? '/my-bookings' : '/dashboard');
  const search = params.q || '';
  const data = await listD1AdminReviews(d1, { filter, search, page: Number(params.page) || 1 });
  const reviewError = params.error === 'forbidden' ? 'ไม่มีสิทธิ์ทำรายการนี้' : params.error === 'not_found' || params.error === 'not-found' ? 'ไม่พบรีวิวหรือรายการถูกเปลี่ยนไปแล้ว' : params.error === 'conflict' ? 'รีวิวถูกเปลี่ยนจากอีกคำขอแล้ว กรุณาโหลดหน้าใหม่' : '';
  const tabHref = (value: string) => reviewsHref(value, search);
  const pageHref = (nextPage: number) => reviewsHref(filter, search, nextPage);

  return (
    <DashboardLayout title="Moderation รีวิว" navItems={ADMIN_NAV_ITEMS} role="admin" userName={session.displayName || 'แอดมิน'}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 shadow-sm"><MessageSquareQuote className="h-5 w-5 text-white" /></div>
          <div><h2 className="text-lg font-extrabold text-slate-900">รีวิวจากผู้ปกครอง</h2><p className="text-xs text-slate-500">รีวิวที่ซ่อนจะหายจากโปรไฟล์ครูและไม่ถูกนับในคะแนนเฉลี่ย</p></div>
        </div>
        <div className="flex gap-2">{FILTERS.map((item) => <Link key={item.value || 'all'} href={tabHref(item.value)}><Button size="sm" variant={filter === item.value ? 'primary' : 'outline'}>{item.label}</Button></Link>)}</div>
      </div>
      <form method="GET" action="/admin/reviews" className="mb-5 flex flex-wrap gap-3 rounded-2xl border border-amber-100 bg-white/70 p-4">
        {filter && <input type="hidden" name="filter" value={filter} />}
        <Input name="q" defaultValue={search} placeholder="ค้นหาเนื้อหารีวิว ผู้ปกครอง หรือครู" leftIcon={<Search className="h-4 w-4" />} />
        <Button type="submit" size="md"><Search className="h-4 w-4" />ค้นหา</Button>
      </form>
      {params.done === '1' && <p className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">บันทึกการเปลี่ยนแปลงแล้ว คะแนนโปรไฟล์คำนวณจากรีวิวที่แสดงทันที</p>}
      {params.done === '0' && <p className="mb-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-600">ไม่มีการเปลี่ยนแปลง รีวิวอยู่ในสถานะที่เลือกแล้ว</p>}
      {reviewError && <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{reviewError}</p>}
      {data.reviews.length === 0 ? <EmptyState icon={<Star className="h-7 w-7" />} title="ยังไม่มีรีวิว" description={filter === 'hidden' ? 'ไม่มีรีวิวที่ถูกซ่อน' : 'รีวิวจะแสดงที่นี่เมื่อผู้ปกครองเริ่มรีวิวครู'} /> : (
        <>
          <div className="mb-4 flex flex-wrap gap-3 text-xs font-semibold text-slate-600"><Badge variant="success" dot>แสดงอยู่ {data.visibleCount}</Badge>{data.hiddenCount > 0 && <Badge variant="danger" dot>ถูกซ่อน {data.hiddenCount}</Badge>}<span className="self-center text-slate-500">ผลลัพธ์ {data.total}</span></div>
          <div className="space-y-3">
            {data.reviews.map((review) => {
              const hidden = !review.isVisible;
              return <Card key={review.id} className={hidden ? 'opacity-70' : ''}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><RatingStars rating={review.rating || 0} size="sm" /><span className="text-sm font-bold text-slate-900">{review.parentName}</span>{hidden ? <Badge variant="danger" dot>ถูกซ่อน</Badge> : <Badge variant="success" dot>แสดงอยู่</Badge>}{!review.isVerified && <Badge variant="warning" size="sm">ไม่ยืนยัน</Badge>}</div>
                    <p className="mt-1 text-xs text-slate-500">ครู {review.teacherName}{review.courseTitle ? ` • ${review.courseTitle}` : ''}{review.studentName ? ` • นักเรียน ${review.studentName}` : ''} • {formatDate(new Date(review.createdAt).toISOString().slice(0, 10), 'd MMM yyyy')}</p>
                    {review.comment && <p className={`mt-2 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700 ${hidden ? 'italic' : ''}`}>“{review.comment}”</p>}
                    {review.moderatedAt && <p className="mt-1.5 text-[11px] text-slate-400">แก้ไขล่าสุดโดยแอดมิน • {formatDate(new Date(review.moderatedAt).toISOString().slice(0, 10), 'd MMM yyyy')}</p>}
                  </div>
                  <form action={toggleD1ReviewVisibilityAction} className="shrink-0">
                    <input type="hidden" name="reviewId" value={review.id} /><input type="hidden" name="nextVisible" value={hidden ? 'true' : 'false'} />
                    <input type="hidden" name="filter" value={filter} /><input type="hidden" name="q" value={search} /><input type="hidden" name="page" value={data.page} />
                    <Button type="submit" size="sm" variant={hidden ? 'success' : 'outline'} className={hidden ? '' : 'border-rose-200 text-rose-600 hover:bg-rose-50'}>{hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}{hidden ? 'แสดงอีกครั้ง' : 'ซ่อนรีวิว'}</Button>
                  </form>
                </div>
              </Card>;
            })}
          </div>
          {data.totalPages > 1 && <div className="mt-5 flex items-center justify-between"><Link aria-disabled={data.page <= 1} className={`rounded-lg border px-3 py-2 text-sm ${data.page <= 1 ? 'pointer-events-none opacity-40' : 'hover:bg-amber-50'}`} href={pageHref(Math.max(1, data.page - 1))}>← ก่อนหน้า</Link><span className="text-sm text-slate-500">หน้า {data.page} / {data.totalPages}</span><Link aria-disabled={data.page >= data.totalPages} className={`rounded-lg border px-3 py-2 text-sm ${data.page >= data.totalPages ? 'pointer-events-none opacity-40' : 'hover:bg-amber-50'}`} href={pageHref(Math.min(data.totalPages, data.page + 1))}>ถัดไป →</Link></div>}
        </>
      )}
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

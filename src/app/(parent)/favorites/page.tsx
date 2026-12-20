import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Heart, Star } from 'lucide-react';
import { formatCurrency, formatDate, getInitials } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { RatingStars } from '@/components/ui/rating';
import { DashboardLayout, EmptyState } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1ParentFavorites } from '@/lib/catalog/d1-favorites';
import FavoriteTeacherButton from '@/components/parent/favorite-teacher-button';

// /favorites — ครูที่ผู้ปกครองกดหัวใจเก็บไว้ (ข้อมูลส่วนตัว ดูได้คนเดียว)
export default async function FavoritesPage() {
  const session = await requireSessionUser();
  const parentId = session.uid;
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  if (session.role !== 'parent') redirect('/dashboard');
  const teachers = await listD1ParentFavorites(d1, parentId);
  return (
    <DashboardLayout title="ครูที่สนใจ" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
      <p className="mb-6 text-sm text-slate-500">ครูที่คุณกดหัวใจไว้ — ดูได้คนเดียว ใช้เปรียบเทียบก่อนตัดสินใจจอง</p>
      {teachers.length === 0 ? (
        <EmptyState icon={<Heart className="h-7 w-7" />} title="ยังไม่มีครูในรายการโปรด" description="กดหัวใจที่การ์ดคอร์สในหน้าค้นหาครู เพื่อเก็บไว้ดูภายหลัง" action={{ label: 'ค้นหาครู', href: '/explore' }} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {teachers.map((teacher) => (
            <Card key={teacher.favoriteId} className="flex flex-col">
              <div className="flex items-start justify-between gap-3">
                <Link href={`/teachers/${teacher.teacherId}`} className="flex min-w-0 flex-1 items-start gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-pink-100 to-rose-100">
                    {teacher.photoURL ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={teacher.photoURL} alt={teacher.teacherName} className="h-full w-full object-cover" />
                    ) : <span className="text-sm font-bold text-pink-700">{getInitials(teacher.teacherName)}</span>}
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate font-bold text-slate-900">ครู{teacher.teacherName}</h3>
                    <RatingStars rating={teacher.rating} showValue reviewCount={teacher.totalReviews} size="sm" className="mt-0.5" />
                    <p className="mt-0.5 text-xs text-slate-400">{teacher.courseCount > 0 ? `${teacher.courseCount} คอร์ส${teacher.cheapest != null ? ` • เริ่ม ${formatCurrency(teacher.cheapest)}` : ''}` : 'ยังไม่มีคอร์สที่เปิดอยู่'}</p>
                  </div>
                </Link>
                <FavoriteTeacherButton teacherId={teacher.teacherId} initialFavorite />
              </div>
              {teacher.courses.length > 0 && <div className="mt-3 space-y-1.5">{teacher.courses.map((course) => <Link key={course.id} href={`/teachers/${teacher.teacherId}`} className="flex items-center justify-between gap-2 rounded-xl border border-pink-100/70 bg-pink-50/40 px-3 py-2 text-sm hover:bg-pink-50"><span className="truncate font-semibold text-slate-800">{course.title}</span><Badge variant="info">{formatCurrency(course.pricePerSession)}</Badge></Link>)}</div>}
              <div className="mt-auto flex items-center justify-between gap-3 border-t border-pink-100/70 pt-3 text-xs text-slate-400">
                <span className="inline-flex items-center gap-1"><Star className="h-3 w-3 text-amber-400" />บันทึกเมื่อ {teacher.savedAt ? formatDate(new Date(teacher.savedAt).toISOString().slice(0, 10), 'd MMM yyyy') : '-'}</span>
                <Link href={`/teachers/${teacher.teacherId}`} className="font-bold text-pink-600 hover:underline">ดูโปรไฟล์ →</Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

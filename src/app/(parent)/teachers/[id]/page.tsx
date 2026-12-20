import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { requireSessionUser } from '@/lib/auth/session';
import {
  BadgeCheck,
  BookOpen,
  Clock,
  GraduationCap,
  MapPin,
  MessageSquare,
  Sparkles,
  Star,
  Ticket,
  Users,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, VerificationBadge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { DashboardLayout } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { RatingStars } from '@/components/ui/rating';
import StartChatButton from '@/components/chat/start-chat-button';
import FavoriteTeacherButton from '@/components/parent/favorite-teacher-button';
import { formatCurrency, formatDate, getInitials } from '@/lib/utils';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getPublicTutorById } from '@/lib/seo/public-teachers';
import { listD1TeacherReviews } from '@/lib/catalog/d1-learning';
import { isD1ParentFavorite } from '@/lib/catalog/d1-favorites';
import { listD1PublicPackages } from '@/lib/d1-package-catalog';

export default async function TeacherProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSessionUser();
  const { id } = await params;
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  if (session.role !== 'parent' && session.role !== 'admin') {
    redirect(session.role === 'teacher' ? '/dashboard' : '/login');
  }
  const tutor = await getPublicTutorById(id);
  if (!tutor) notFound();
  const [aggregate, teacherStats, reviews, isFavorite, packages] = await Promise.all([
    d1.prepare(`
      SELECT count(*) AS total, coalesce(avg(rating), 0) AS rating,
        sum(CASE WHEN rating = 5 THEN 1 ELSE 0 END) AS five,
        sum(CASE WHEN rating = 4 THEN 1 ELSE 0 END) AS four,
        sum(CASE WHEN rating = 3 THEN 1 ELSE 0 END) AS three,
        sum(CASE WHEN rating = 2 THEN 1 ELSE 0 END) AS two,
        sum(CASE WHEN rating = 1 THEN 1 ELSE 0 END) AS one
      FROM reviews WHERE teacher_id = ? AND is_visible = 1
    `).bind(id).first() as Promise<{ total?: number; rating?: number; five?: number; four?: number; three?: number; two?: number; one?: number } | null>,
    d1.prepare('SELECT total_students AS totalStudents FROM teacher_profiles WHERE account_id = ? AND is_active = 1 AND is_approved = 1')
      .bind(id).first() as Promise<{ totalStudents?: number } | null>,
    listD1TeacherReviews(d1, id),
    session.role === 'parent' ? isD1ParentFavorite(d1, session.uid, id) : Promise.resolve(false),
    listD1PublicPackages(d1, { teacherId: id }),
  ]);
  const visibleReviews = reviews.filter((review) => Number(review.isVisible) === 1);
  const rating = Math.max(0, Math.min(5, Number(aggregate?.rating || 0)));
  const totalReviews = Number(aggregate?.total || 0);
  const ratingBreakdown = [5, 4, 3, 2, 1].map((star) => ({
    star,
    count: Number(aggregate?.[['', 'one', 'two', 'three', 'four', 'five'][star] as keyof typeof aggregate] || 0),
  }));
  const isAdmin = session.role === 'admin';
  const teachingStyles: Record<string, string> = {
    fun: 'เน้นสนุก', exam_focused: 'เน้นข้อสอบ', concept_based: 'เน้นความเข้าใจ',
  };
  return (
    <DashboardLayout title="โปรไฟล์ครู" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
      <Card className="mb-6 overflow-hidden p-0">
        <div className="h-24 bg-gradient-to-r from-pink-600 via-rose-600 to-indigo-600 sm:h-28" />
        <div className="px-5 pb-5 sm:px-7 sm:pb-7">
          <div className="-mt-10 flex flex-col gap-4 sm:-mt-12 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex items-end gap-4">
              <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-4 border-white bg-gradient-to-br from-pink-100 to-rose-100 text-2xl font-extrabold text-pink-700 shadow-elevated sm:h-24 sm:w-24">
                {tutor.photoURL ? <img src={tutor.photoURL} alt={tutor.name} className="h-full w-full object-cover" /> : getInitials(tutor.name)}
              </div>
              <div className="min-w-0 pb-1">
                <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">{tutor.name}</h1>{tutor.isVerified && <BadgeCheck className="h-5 w-5 text-sky-500" />}</div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1"><RatingStars rating={rating} showValue size="md" /><span className="text-xs font-semibold text-slate-500">{totalReviews > 0 ? `${totalReviews} รีวิว` : 'ยังไม่มีรีวิว'}</span><VerificationBadge level={tutor.isVerified ? 'full' : 'none'} /></div>
              </div>
            </div>
            {tutor.courses.length > 0 && <Link href={`/bookings/new?course_id=${encodeURIComponent(tutor.courses[0].id)}`}><Button><Sparkles className="h-4 w-4" />จองเรียน</Button></Link>}
            {session.role === 'parent' && <div className="flex items-center gap-2"><FavoriteTeacherButton teacherId={id} initialFavorite={isFavorite} /><StartChatButton teacherId={id} /></div>}
          </div>
          <div className="mt-6 grid grid-cols-3 gap-3 sm:max-w-lg">
            {[
              { icon: GraduationCap, label: 'ประสบการณ์', value: `${tutor.experienceYears} ปี` },
              { icon: Users, label: 'นักเรียน', value: Number(teacherStats?.totalStudents || 0) },
              { icon: Star, label: 'คะแนนเฉลี่ย', value: rating > 0 ? rating.toFixed(1) : '—' },
            ].map((stat) => { const Icon = stat.icon; return <div key={stat.label} className="rounded-xl border border-pink-100/70 bg-pink-50/40 p-3 text-center"><Icon className="mx-auto h-4 w-4 text-pink-500" /><p className="mt-1.5 text-lg font-extrabold text-slate-900">{stat.value}</p><p className="text-[11px] font-semibold text-slate-500">{stat.label}</p></div>; })}
          </div>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><BookOpen className="h-4 w-4 text-pink-600" />เกี่ยวกับครู</h2>
          <p className="mt-4 whitespace-pre-wrap leading-relaxed text-slate-600">{tutor.bio || 'ครูคนนี้ยังไม่ได้เขียนแนะนำตัวเอง'}</p>
          {tutor.education && <div className="mt-5"><p className="text-xs font-bold uppercase tracking-wide text-pink-400">การศึกษา</p><p className="mt-1 text-sm font-medium text-slate-700">{tutor.education}</p></div>}
          {tutor.teachingStyle.length > 0 && <div className="mt-5"><p className="text-xs font-bold uppercase tracking-wide text-pink-400">รูปแบบการสอน</p><div className="mt-2 flex flex-wrap gap-1.5">{tutor.teachingStyle.map((style) => <Badge key={style} variant="primary">{teachingStyles[style] || style}</Badge>)}</div></div>}
          {tutor.locations.length > 0 && <div className="mt-5"><p className="text-xs font-bold uppercase tracking-wide text-pink-400">พื้นที่สอน</p><div className="mt-2 flex flex-wrap gap-1.5">{tutor.locations.map((location) => <Badge key={location} variant="outline"><MapPin className="h-3 w-3" />{location}</Badge>)}</div></div>}
        </Card>
        <Card>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><Clock className="h-4 w-4 text-pink-600" />คอร์สเรียน ({tutor.courses.length})</h2>
          {tutor.courses.length === 0 ? <p className="mt-4 text-sm text-slate-500">ครูคนนี้ยังไม่มีคอร์สเปิดสอน</p> : <div className="mt-4 space-y-3">{tutor.courses.map((course) => <div key={course.id} className="rounded-xl border border-pink-100/70 bg-white/60 p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-bold text-slate-900">{course.title}</p><div className="mt-1 flex flex-wrap gap-1.5"><Badge variant="info">{course.subjectName}</Badge><Badge variant="outline">ระดับ {course.level}</Badge></div></div><div className="shrink-0 text-right"><p className="font-extrabold text-pink-700">{formatCurrency(course.pricePerSession)}</p><p className="text-[11px] text-slate-400">/เซสชัน • {course.durationMinutes} นาที</p></div></div><Link href={`/bookings/new?course_id=${encodeURIComponent(course.id)}`} className="mt-3 inline-flex items-center gap-2 text-sm font-bold text-pink-600 hover:underline">จองคอร์สนี้ →</Link></div>)}</div>}
        </Card>
      </div>

      {packages.length > 0 && <Card className="mt-6"><h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><Ticket className="h-4 w-4 text-pink-600" />แพ็กเกจประหยัดค่าเรียน ({packages.length})</h2><p className="mt-1 text-sm text-slate-500">แพ็กเกจซื้อด้วยโหมดทดสอบในขณะนี้ ไม่มีการหักเงินจริง</p><div className="mt-4 grid gap-3 sm:grid-cols-2">{packages.map((pkg) => <div key={pkg.id} className="rounded-xl border border-pink-100/70 bg-white/60 p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-bold text-slate-900">{pkg.title}</p><p className="mt-1 text-xs text-slate-500">{pkg.courseTitle}</p><span className="mt-1.5 inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700">ประหยัด {pkg.discountPercent}%</span></div><div className="shrink-0 text-right"><p className="font-extrabold text-pink-700">{formatCurrency(pkg.priceTotal)}</p><p className="text-[11px] text-slate-400">{pkg.sessionsTotal} ครั้ง</p></div></div><Link href={`/packages/${pkg.id}/purchase`} className="mt-3 inline-flex text-sm font-bold text-pink-600 hover:underline">ดูและซื้อแพ็กเกจ →</Link></div>)}</div></Card>}

      <Card className="mt-6">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><MessageSquare className="h-4 w-4 text-pink-600" />รีวิวจากผู้ปกครอง ({totalReviews})</h2>
        {visibleReviews.length === 0 ? <div className="mt-6 rounded-xl border-2 border-dashed border-pink-200/60 bg-pink-50/30 px-6 py-10 text-center"><p className="text-sm font-semibold text-slate-600">ยังไม่มีรีวิว</p><p className="mt-1 text-xs text-slate-400">รีวิวจะแสดงหลังผู้ปกครองเรียนจบและให้คะแนน</p></div> : <div className="mt-6 grid gap-8 lg:grid-cols-[220px_minmax(0,1fr)]"><div className="text-center lg:border-r lg:border-pink-100/60 lg:pr-6"><p className="text-5xl font-extrabold text-slate-900">{rating.toFixed(1)}</p><RatingStars rating={rating} size="lg" className="mt-2 justify-center" /><p className="mt-1 text-xs text-slate-500">{totalReviews} รีวิว</p>{isAdmin && <a href="/admin/reviews" className="mt-2 inline-block text-[11px] font-bold text-slate-400 underline decoration-dotted hover:text-pink-600">จัดการรีวิว (แอดมิน)</a>}<div className="mt-5 space-y-1.5">{ratingBreakdown.map((item) => <div key={item.star} className="flex items-center gap-2 text-xs text-slate-500"><span className="w-6 shrink-0 text-right font-semibold">{item.star} ดาว</span><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-amber-400" style={{width:`${totalReviews ? item.count / totalReviews * 100 : 0}%`}} /></div><span className="w-4 shrink-0">{item.count}</span></div>)}</div></div><div className="space-y-4">{visibleReviews.slice(0,20).map((review) => <div key={String(review.id)} className="rounded-xl border border-pink-100/60 bg-white/60 p-4"><div className="flex items-center justify-between gap-3"><div><p className="text-sm font-bold text-slate-800">{String(review.parentName || 'ผู้ปกครอง')}</p><p className="text-[11px] text-slate-400">{Number(review.createdAt) ? formatDate(new Date(Number(review.createdAt)).toISOString().slice(0,10)) : ''}</p></div><RatingStars rating={Number(review.rating || 0)} size="sm" /></div>{Boolean(review.comment) && <p className="mt-2.5 text-sm leading-relaxed text-slate-600">{String(review.comment)}</p>}{Boolean(review.reply) && <div className="mt-2.5 rounded-xl border border-pink-100 bg-pink-50/50 p-3"><p className="text-[11px] font-bold text-pink-700">ตอบกลับโดยคุณ {tutor.name}</p><p className="mt-1 text-sm leading-relaxed text-slate-700">{String(review.reply)}</p></div>}</div>)}</div></div>}
      </Card>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

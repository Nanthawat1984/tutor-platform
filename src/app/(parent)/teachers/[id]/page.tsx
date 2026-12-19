import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { requireSessionUser } from '@/lib/auth/session';
import {
  AlertTriangle,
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
  Video,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, VerificationBadge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { DashboardLayout } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { RatingStars } from '@/components/ui/rating';
import StartChatButton from '@/components/chat/start-chat-button';
import FavoriteTeacherButton from '@/components/parent/favorite-teacher-button';
import { COLLECTIONS } from '@/types/firestore';
import { formatCurrency, formatDate, getInitials } from '@/lib/utils';
import { isTeacherAdminApproved } from '@/lib/auth/teacher-verification';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getPublicTutorById } from '@/lib/seo/public-teachers';
import { listD1TeacherReviews } from '@/lib/catalog/d1-learning';
import { isD1ParentFavorite } from '@/lib/catalog/d1-favorites';
import { listD1PublicPackages } from '@/lib/d1-package-catalog';

const TEACHING_STYLE_LABELS: Record<string, string> = {
  fun: 'เน้นสนุก',
  exam_focused: 'เน้นข้อสอบ',
  concept_based: 'เน้นความเข้าใจ',
};

export default async function TeacherProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSessionUser();
  const { id } = await params;
  const d1 = getSessionDatabase();
  if (d1) {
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
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const db = getServerDb();
  if (!db) return redirect('/login');

  // แอดมินเข้าหน้าโปรไฟล์ครูได้ พร้อมลิงก์ไปจัดการรีวิว
  const isAdmin = session.role === 'admin';

  const [userSnap, teacherSnap] = await Promise.all([
    db.collection(COLLECTIONS.USERS).doc(id).get(),
    db.collection(COLLECTIONS.TEACHERS).doc(id).get(),
  ]);

  if (!userSnap.exists && !teacherSnap.exists) {
    return (
      <DashboardLayout title="โปรไฟล์ครู" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
        <div className="py-16 text-center">
          <p className="text-slate-500">ไม่พบโปรไฟล์ครูนี้</p>
          <Link href="/explore" className="mt-2 inline-block text-sm font-semibold text-pink-600 hover:underline">
            กลับไปค้นหาครู
          </Link>
        </div>
      </DashboardLayout>
    );
  }

  const user = userSnap.exists ? { id: userSnap.id, ...userSnap.data() } as any : null;
  const teacher = teacherSnap.exists ? { id: teacherSnap.id, ...teacherSnap.data() } as any : null;

  // Only a missing/non-teacher account is a genuine 404. An account that has not
  // been admin-approved yet must still render: explore already lists its courses,
  // so gating here just strands parents on a dead link. Approval status is shown
  // via the verification badge instead of hiding the whole profile.
  if (!user || user.role !== 'teacher') notFound();

  const isApproved = isTeacherAdminApproved(user);
  const displayName = user?.displayName || teacher?.displayName || 'ครูพิเศษ';
  const photoURL = user?.photoURL || teacher?.photoURL;
  const totalStudents = teacher?.totalStudents ?? 0;
  const experienceYears = teacher?.experienceYears ?? 0;

  const [reviewsSnap, coursesSnap, packagesSnap] = await Promise.all([
    db.collection(COLLECTIONS.REVIEWS)
      .where('teacherId', '==', id)
      .where('isVisible', '==', true)
      .get(),
    db.collection(COLLECTIONS.COURSES)
      .where('teacherId', '==', id)
      .where('isActive', '==', true)
      .orderBy('createdAt', 'desc')
      .limit(20)
      .get(),
    db.collection(COLLECTIONS.PACKAGES)
      .where('teacherId', '==', id)
      .where('isActive', '==', true)
      .limit(20)
      .get(),
  ]);

  // Sort reviews in JS (newest first) — avoids needing a composite Firestore index
  const reviews = reviewsSnap.docs
    .map((doc: any) => ({ id: doc.id, ...doc.data() }))
    .sort((a: any, b: any) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
  const courses = coursesSnap.docs.map((doc: any) => ({ id: doc.id, ...doc.data() }));
  const packages = packagesSnap.docs
    .map((doc: any) => ({ id: doc.id, ...doc.data() }))
    .sort((a: any, b: any) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));

  // Real-time rating computed from ALL visible reviews (not the denormalized value)
  const totalReviews = reviews.length;
  const rating = totalReviews > 0
    ? Math.round((reviews.reduce((sum: number, r: any) => sum + (r.rating || 0), 0) / totalReviews) * 10) / 10
    : 0;

  const ratingBreakdown = Array.from({ length: 5 }, (_, i) => {
    const star = 5 - i;
    const count = reviews.filter((r: any) => r.rating === star).length;
    return { star, count };
  });

  // สถานะรายการโปรดของผู้ปกครองที่กำลังดูอยู่
  let isFavorite = false;
  try {
    const favSnap = await db.collection(COLLECTIONS.PARENT_FAVORITES)
      .where('parentId', '==', session.uid)
      .where('teacherId', '==', id)
      .limit(1)
      .get();
    isFavorite = !favSnap.empty;
  } catch (error) {
    console.error('[teacher-profile] failed to load favorite state:', error instanceof Error ? error.message : error);
  }

  return (
    <DashboardLayout
      title="โปรไฟล์ครู"
      navItems={PARENT_NAV_ITEMS}
      role="parent"
      userName={session.displayName || 'ผู้ปกครอง'}
    >
      {/* ── Header Card ── */}
      <Card className="mb-6 overflow-hidden">
        <div className="h-24 bg-gradient-to-r from-pink-600 via-rose-600 to-indigo-600 sm:h-28" />
        <div className="px-5 pb-5 sm:px-7 sm:pb-7">
          <div className="-mt-10 flex flex-col gap-4 sm:-mt-12 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex items-end gap-4">
              {photoURL ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={photoURL}
                  alt={displayName}
                  className="h-20 w-20 shrink-0 rounded-2xl border-4 border-white bg-white object-cover shadow-elevated sm:h-24 sm:w-24"
                />
              ) : (
                <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl border-4 border-white bg-gradient-to-br from-pink-100 to-rose-100 text-2xl font-extrabold text-pink-700 shadow-elevated sm:h-24 sm:w-24">
                  {getInitials(displayName)}
                </div>
              )}
              <div className="min-w-0 pb-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">{displayName}</h1>
                  {isApproved && <BadgeCheck className="h-5 w-5 text-sky-500" />}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <RatingStars rating={rating} showValue size="md" />
                  <span className="text-xs font-semibold text-slate-500">
                    {totalReviews > 0 ? `${totalReviews} รีวิว` : 'ยังไม่มีรีวิว'}
                  </span>
                  <VerificationBadge level={user?.verificationLevel || 'none'} />
                </div>
              </div>
            </div>

            {courses.length > 0 && (
              <div className="flex shrink-0 items-center gap-2">
                <Link href={`/bookings/new?course_id=${courses[0]?.id}`} className="w-full sm:w-auto">
                  <Button className="w-full sm:w-auto">
                    <Sparkles className="h-4 w-4" />
                    จองเรียน
                  </Button>
                </Link>
              </div>
            )}

            {user?.role === 'parent' && (
              <div className="flex shrink-0 items-center gap-2">
                <FavoriteTeacherButton teacherId={id} initialFavorite={isFavorite} />
                <StartChatButton teacherId={id} className="w-full sm:w-auto" />
              </div>
            )}
          </div>

          {/* Stats */}
          <div className="mt-6 grid grid-cols-3 gap-3 sm:max-w-lg">
            {[
              { icon: GraduationCap, label: 'ประสบการณ์', value: `${experienceYears} ปี` },
              { icon: Users, label: 'นักเรียน', value: totalStudents },
              { icon: Star, label: 'คะแนนเฉลี่ย', value: rating > 0 ? rating.toFixed(1) : '—' },
            ].map((s) => {
              const Icon = s.icon;
              return (
                <div key={s.label} className="rounded-xl border border-pink-100/70 bg-pink-50/40 p-3 text-center">
                  <Icon className="mx-auto h-4 w-4 text-pink-500" />
                  <p className="mt-1.5 text-lg font-extrabold text-slate-900">{s.value}</p>
                  <p className="text-[11px] font-semibold text-slate-500">{s.label}</p>
                </div>
              );
            })}
          </div>
        </div>
      </Card>

      {!isApproved && (
        <div className="mb-6 flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <p className="text-sm leading-relaxed text-amber-900">
            ครูท่านนี้ยังไม่ผ่านการตรวจสอบจากผู้ดูแลระบบ โปรดพิจารณาอย่างระมัดระวังก่อนทำการจอง
          </p>
        </div>
      )}

      {/* ── About + Courses ── */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* About */}
        <Card>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-pink-100 text-pink-600">
              <BookOpen className="h-4 w-4" />
            </span>
            เกี่ยวกับครู
          </h2>

          <p className="mt-4 leading-relaxed text-slate-600">
            {teacher?.bio || 'ครูคนนี้ยังไม่ได้เขียนแนะนำตัวเอง'}
          </p>

          {teacher?.education && (
            <div className="mt-5">
              <p className="text-xs font-bold uppercase tracking-wide text-pink-400">การศึกษา</p>
              <p className="mt-1 text-sm font-medium text-slate-700">{teacher.education}</p>
            </div>
          )}

          {teacher?.videoIntroURL && (
            <a
              href={teacher.videoIntroURL}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-5 inline-flex items-center gap-2 rounded-xl border border-pink-200 bg-pink-50 px-4 py-2.5 text-sm font-bold text-pink-700 transition-colors hover:bg-pink-100"
            >
              <Video className="h-4 w-4" />
              ดูวิดีโอแนะนำตัว
            </a>
          )}

          {teacher?.teachingStyle && teacher.teachingStyle.length > 0 && (
            <div className="mt-5">
              <p className="text-xs font-bold uppercase tracking-wide text-pink-400">รูปแบบการสอน</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {teacher.teachingStyle.map((style: string) => (
                  <Badge key={style} variant="primary">
                    {TEACHING_STYLE_LABELS[style] || style}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </Card>

        {/* Courses */}
        <Card>
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-pink-100 text-pink-600">
                <Clock className="h-4 w-4" />
              </span>
              คอร์สเรียน ({courses.length})
            </h2>
          </div>

          {courses.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">ครูคนนี้ยังไม่มีคอร์สเปิดสอน</p>
          ) : (
            <div className="mt-4 space-y-3">
              {courses.map((course: any) => (
                <div
                  key={course.id}
                  className="rounded-xl border border-pink-100/70 bg-white/60 p-4 transition-all hover:bg-pink-50/50 hover:shadow-card"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900">{course.title}</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <Badge variant="info">{course.subjectName}</Badge>
                        <Badge variant="outline">ระดับ {course.level}</Badge>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-extrabold text-pink-700">{formatCurrency(course.pricePerSession)}</p>
                      <p className="text-[11px] text-slate-400">/เซสชัน • {course.durationMinutes} นาที</p>
                    </div>
                  </div>
                  <Link
                    href={`/bookings/new?course_id=${course.id}`}
                    className="mt-3 inline-flex items-center gap-2 text-sm font-bold text-pink-600 hover:text-pink-800 hover:underline"
                  >
                    จองคอร์สนี้ →
                  </Link>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* ── Packages ── */}
      {packages.length > 0 && (
        <Card className="mt-6">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-pink-100 text-pink-600">
              <Ticket className="h-4 w-4" />
            </span>
            แพ็กเกจประหยัดค่าเรียน ({packages.length})
          </h2>
          <p className="mt-1 text-sm text-slate-500">จ่ายครั้งเดียว ได้เครดิตสอนหลายครั้ง จองเรียนด้วยเครดิตได้เลย</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {packages.map((pkg: any) => (
              <div key={pkg.id} className="rounded-xl border border-pink-100/70 bg-white/60 p-4 transition-all hover:bg-pink-50/50 hover:shadow-card">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900">{pkg.title}</p>
                    <p className="mt-1 text-xs text-slate-500">{pkg.courseTitle}</p>
                    {Number(pkg.discountPercent) > 0 && (
                      <span className="mt-1.5 inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                        ประหยัด {pkg.discountPercent}%
                      </span>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="font-extrabold text-pink-700">{formatCurrency(Number(pkg.priceTotal) || 0)}</p>
                    <p className="text-[11px] text-slate-400">{pkg.sessionsTotal} ครั้ง</p>
                  </div>
                </div>
                <Link
                  href={`/packages/${pkg.id}/purchase`}
                  className="mt-3 inline-flex items-center gap-2 text-sm font-bold text-pink-600 hover:text-pink-800 hover:underline"
                >
                  ซื้อแพ็กเกจนี้ →
                </Link>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* ── Reviews ── */}
      <Card className="mt-6">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-pink-100 text-pink-600">
            <MessageSquare className="h-4 w-4" />
          </span>
          รีวิวจากผู้ปกครอง ({totalReviews})
        </h2>

        {reviews.length === 0 ? (
          <div className="mt-6 rounded-xl border-2 border-dashed border-pink-200/60 bg-pink-50/30 px-6 py-10 text-center">
            <p className="text-sm font-semibold text-slate-600">ยังไม่มีรีวิว</p>
            <p className="mt-1 text-xs text-slate-400">รีวิวจะแสดงหลังผู้ปกครองเรียนจบและให้คะแนน</p>
          </div>
        ) : (
          <div className="mt-6 grid gap-8 lg:grid-cols-[220px_minmax(0,1fr)]">
            {/* Summary */}
            <div className="text-center lg:border-r lg:border-pink-100/60 lg:pr-6">
              <p className="text-5xl font-extrabold text-slate-900">{rating.toFixed(1)}</p>
              <RatingStars rating={rating} size="lg" className="mt-2 justify-center" />
              <p className="mt-1 text-xs text-slate-500">{totalReviews} รีวิว</p>
              {isAdmin && (
                <a href="/admin/reviews" className="mt-2 inline-block text-[11px] font-bold text-slate-400 underline decoration-dotted hover:text-pink-600">
                  จัดการรีวิว (แอดมิน)
                </a>
              )}

              <div className="mt-5 space-y-1.5">
                {ratingBreakdown.map((b) => (
                  <div key={b.star} className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="w-6 shrink-0 text-right font-semibold">{b.star} ดาว</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-amber-400"
                        style={{ width: `${reviews.length ? (b.count / reviews.length) * 100 : 0}%` }}
                      />
                    </div>
                    <span className="w-4 shrink-0 text-left">{b.count}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* List — show 20 most recent, but summary counts all */}
            <div className="space-y-4">
              {reviews.slice(0, 20).map((review: any) => (
                <div key={review.id} className="rounded-xl border border-pink-100/60 bg-white/60 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-pink-100 text-xs font-bold text-pink-700">
                        {getInitials(review.parentName || 'ผู้ปกครอง')}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-800">{review.parentName || 'ผู้ปกครอง'}</p>
                        <p className="text-[11px] text-slate-400">
                          {review.createdAt?.toDate ? formatDate(review.createdAt.toDate()) : ''}
                        </p>
                      </div>
                    </div>
                    <RatingStars rating={review.rating} size="sm" />
                  </div>
                  {review.comment && (
                    <p className="mt-2.5 text-sm leading-relaxed text-slate-600">{review.comment}</p>
                  )}
                  {review.reply && (
                    <div className="mt-2.5 rounded-xl border border-pink-100 bg-pink-50/50 p-3">
                      <p className="text-[11px] font-bold text-pink-700">ตอบกลับโดยคุณ{user?.displayName ? ` ${user.displayName}` : 'ครู'}</p>
                      <p className="mt-1 text-sm leading-relaxed text-slate-700">{review.reply}</p>
                    </div>
                  )}
                </div>
              ))}
              {reviews.length > 20 && (
                <p className="pt-1 text-center text-xs font-semibold text-slate-400">
                  แสดง 20 จาก {reviews.length} รีวิว
                </p>
              )}
            </div>
          </div>
        )}
      </Card>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

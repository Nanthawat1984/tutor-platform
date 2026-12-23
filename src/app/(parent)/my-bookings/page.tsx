import { redirect } from 'next/navigation';
import Link from 'next/link';
import { BarChart3, CalendarCheck, CalendarDays, ClipboardList, Gift, PenLine, Search, Star } from 'lucide-react';
import { DashboardLayout, StatCard, EmptyState, SectionCard, WelcomeBanner } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { BookingStatusBadge } from '@/components/ui/badge';
import { requireSessionUser, type SessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1ParentDashboard, type ParentDashboardBooking } from '@/lib/bookings/d1-parent-dashboard';
import { AnnouncementsCard } from '@/components/layout/announcements-card';
import { listD1ActiveAnnouncements } from '@/lib/announcements/d1';

type DashboardBooking = ParentDashboardBooking & Record<string, unknown>;

function ParentDashboardView({
  session,
  bookings,
  announcements,
}: {
  session: SessionUser;
  bookings: DashboardBooking[];
  announcements: any[];
}) {
  const upcomingCount = bookings.filter((b) => b.status === 'confirmed' || b.status === 'pending').length;
  const completedCount = bookings.filter((b) => b.status === 'completed').length;

  const stats = [
    { label: 'การจองที่กำลังจะมาถึง', value: upcomingCount, icon: <CalendarCheck className="h-6 w-6" />, iconGradient: 'from-blue-600 to-cyan-500' },
    { label: 'การจองทั้งหมด', value: bookings.length, icon: <ClipboardList className="h-6 w-6" />, iconGradient: 'from-indigo-500 to-blue-600' },
    { label: 'เซสชันที่เสร็จสิ้น', value: completedCount, icon: <BarChart3 className="h-6 w-6" />, iconGradient: 'from-emerald-500 to-teal-600' },
    { label: 'ครูที่กำลังเรียน', value: new Set(bookings.map((b) => b.teacherName)).size, icon: <Star className="h-6 w-6" />, iconGradient: 'from-amber-500 to-orange-500' },
  ];

  return (
    <DashboardLayout title="แดชบอร์ด" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
      <WelcomeBanner title={`สวัสดี ${session.displayName || 'คุณพ่อคุณแม่'} 👋`} description="ติดตามการเรียน จัดการนัดหมาย และค้นหาครูที่เหมาะกับเป้าหมายของลูกได้ในที่เดียว">
        <Link href="/explore" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-bold text-blue-700 shadow-sm transition-all hover:-translate-y-0.5 hover:bg-blue-50">
          <Search className="h-4 w-4" />ค้นหาครู
        </Link>
        <Link href="/my-profile" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/35 bg-white/10 px-3.5 py-2 text-sm font-bold text-white backdrop-blur transition-colors hover:bg-white/20">
          <PenLine className="h-3.5 w-3.5" />
          แก้ไขโปรไฟล์
        </Link>
      </WelcomeBanner>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => <StatCard key={stat.label} {...stat} />)}
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <SectionCard title="ดำเนินการด่วน">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { icon: Search, label: 'ค้นหาครู', href: '/explore', gradient: 'from-blue-600 to-indigo-600' },
              { icon: CalendarDays, label: 'การจอง', href: '/bookings', gradient: 'from-violet-600 to-purple-600' },
              { icon: BarChart3, label: 'ผลการเรียน', href: '/progress', gradient: 'from-cyan-600 to-teal-500' },
              { icon: Gift, label: 'ชวนเพื่อน', href: '/referrals', gradient: 'from-orange-500 to-rose-500' },
            ].map((action) => {
              const Icon = action.icon;
              return (
                <Link key={action.href} href={action.href} className="group flex flex-col items-center gap-2.5 rounded-2xl border border-slate-200/80 bg-white/75 p-4 text-center transition-all hover:-translate-y-0.5 hover:border-blue-200 hover:bg-blue-50/50 hover:shadow-card">
                  <div className={`flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br ${action.gradient} shadow-sm`}><Icon className="h-5 w-5 text-white" /></div>
                  <span className="text-xs font-bold leading-tight text-slate-700">{action.label}</span>
                </Link>
              );
            })}
          </div>
        </SectionCard>

        <SectionCard title="การจองล่าสุด" action={<Link href="/bookings" className="text-xs font-bold text-blue-700 hover:underline">ดูทั้งหมด →</Link>}>
          {bookings.length === 0 ? (
            <EmptyState icon={<CalendarDays className="h-7 w-7" />} title="ยังไม่มีการจอง" description="ค้นหาครูพิเศษให้ลูกของคุณได้เลย" action={{ label: 'เริ่มค้นหาครู', href: '/explore' }} />
          ) : (
            <div className="space-y-3">
              {bookings.map((booking) => (
                <div key={booking.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/75 p-3.5 transition-colors hover:bg-blue-50/70">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-100 to-violet-100 text-sm font-bold text-blue-800">{booking.studentName.charAt(0) || 'น'}</div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{booking.studentName}</p>
                      <p className="truncate text-xs text-slate-500">{booking.courseTitle} • ครู{booking.teacherName}</p>
                    </div>
                  </div>
                  <BookingStatusBadge status={booking.status} />
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      <AnnouncementsCard announcements={announcements} />
    </DashboardLayout>
  );
}

export default async function ParentDashboard() {
  const session = await requireSessionUser();
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  if (session.role !== 'parent') redirect('/dashboard');
  const data = await getD1ParentDashboard(d1, session.uid);
  const announcements = await listD1ActiveAnnouncements(d1, 'parent');
  return <ParentDashboardView session={session} bookings={data.bookings} announcements={announcements} />;
}

export const dynamic = 'force-dynamic';

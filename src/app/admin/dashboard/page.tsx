import { redirect } from 'next/navigation';
import { formatCurrency } from '@/lib/utils';
import { Users, Clock, BookOpen, Star } from 'lucide-react';
import Link from 'next/link';
import { DashboardLayout, StatCard, SectionCard, WelcomeBanner } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import { VerificationBadge } from '@/components/ui/badge';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { requireSessionUser } from '@/lib/auth/session';
import { getD1AdminDashboard } from '@/lib/admin/d1-dashboard';

export default async function AdminDashboard() {
  const session = await requireSessionUser();
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  if (session.role !== 'admin') redirect(session.role === 'parent' ? '/my-bookings' : '/dashboard');
  const data = await getD1AdminDashboard(d1);
  const stats = [
    { label: 'ครูทั้งหมด', value: data.teacherCount, icon: <Users className="h-6 w-6" />, iconGradient: 'from-blue-600 to-cyan-500' },
    { label: 'รออนุมัติ', value: data.pendingTeacherCount, icon: <Clock className="h-6 w-6" />, iconGradient: 'from-amber-500 to-orange-500' },
    { label: 'การจองทั้งหมด', value: data.totalBookings, icon: <BookOpen className="h-6 w-6" />, iconGradient: 'from-emerald-500 to-teal-600' },
    { label: 'รายได้จากรายการชำระแล้ว', value: formatCurrency(data.paidRevenueSatang / 100), icon: <Star className="h-6 w-6" />, iconGradient: 'from-indigo-500 to-blue-600' },
  ];
  const queues = [
    { href: '/admin/payments', label: 'สลิปรอตรวจ', count: data.awaitingReviewPayments, color: 'text-amber-700 bg-amber-50' },
    { href: '/admin/disputes', label: 'ข้อพิพาทเปิดอยู่', count: data.openDisputes, color: 'text-rose-700 bg-rose-50' },
    { href: '/admin/payouts', label: 'คำขอเบิกเงินค้าง', count: data.pendingPayouts, color: 'text-indigo-700 bg-indigo-50' },
    { href: '/admin/payments', label: 'Stripe events กำลังประมวลผล', count: data.stripeProcessing, color: 'text-sky-700 bg-sky-50' },
  ];
  return (
    <DashboardLayout title="Admin Dashboard" navItems={ADMIN_NAV_ITEMS} role="admin" userName={session.displayName || 'แอดมิน'}>
      <WelcomeBanner title={`สวัสดี ${session.displayName || 'แอดมิน'} 👋`} description="ติดตามการดำเนินงานสำคัญและจัดการรายการที่ต้องตรวจสอบจากที่เดียว">
        <Link href="/admin/teachers" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-bold text-blue-700 shadow-sm transition-all hover:-translate-y-0.5 hover:bg-blue-50">
          <Users className="h-4 w-4" />จัดการครู
        </Link>
        <Link href="/admin/analytics" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/35 bg-white/10 px-4 py-2 text-sm font-bold text-white backdrop-blur transition-colors hover:bg-white/20">
          <Star className="h-4 w-4" />ดูภาพรวม
        </Link>
      </WelcomeBanner>
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        {[
          { href: '/admin/teachers', label: 'จัดการครู', gradient: 'from-blue-600 to-indigo-600' },
          { href: '/admin/payments', label: 'ตรวจสอบการชำระเงิน', gradient: 'from-sky-500 to-cyan-600' },
          { href: '/admin/reconciliation', label: 'กระทบยอดรายเด็ก', gradient: 'from-indigo-500 to-blue-600' },
          { href: '/admin/payouts', label: 'อนุมัติเบิกเงินครู', gradient: 'from-emerald-500 to-teal-600' },
          { href: '/admin/tax-report', label: 'รายงานภาษี', gradient: 'from-amber-500 to-orange-600' },
          { href: '/admin/parents', label: 'ผู้ปกครอง', gradient: 'from-indigo-500 to-blue-600' },
          { href: '/admin/students', label: 'นักเรียน', gradient: 'from-sky-500 to-cyan-600' },
        ].map((action) => <Link key={action.href} href={action.href} className={`group flex min-w-0 items-center justify-center gap-2 rounded-2xl bg-gradient-to-br ${action.gradient} px-3 py-3 text-center text-sm font-bold leading-snug break-words text-white shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2`}>{action.label}</Link>)}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{stats.map((stat) => <StatCard key={stat.label} {...stat} />)}</div>
      <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{queues.map((queue) => <Link key={queue.href + queue.label} href={queue.href} className={`rounded-2xl border border-slate-100 p-4 transition-all hover:-translate-y-0.5 hover:shadow-card ${queue.color}`}><p className="text-xs font-semibold">{queue.label}</p><p className="mt-1 text-2xl font-extrabold">{queue.count}</p></Link>)}</div>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <SectionCard title={`ครูที่รอการอนุมัติ (${data.pendingTeacherCount})`} action={<Link href="/admin/teachers" className="text-xs font-bold text-blue-700 hover:underline">ดูทั้งหมด →</Link>}>
          {data.pendingTeachers.length === 0 ? <p className="text-sm text-slate-500">ไม่มีครูที่รอการอนุมัติ</p> : <div className="space-y-2">{data.pendingTeachers.map((teacher) => <div key={teacher.id} className="responsive-card-row rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5"><div className="min-w-0"><Link href={`/admin/teachers/${teacher.id}`} className="font-semibold text-slate-900 hover:text-blue-700">{teacher.displayName}</Link><p className="text-sm text-gray-500">{teacher.email}</p></div><VerificationBadge level="none" /></div>)}</div>}
        </SectionCard>
        <SectionCard title="จำนวนบัญชีและข้อมูล">
          <div className="grid grid-cols-2 gap-3 text-sm"><p className="rounded-xl bg-slate-50 p-3 text-slate-600">ผู้ปกครอง <strong className="float-right text-slate-900">{data.parentCount}</strong></p><p className="rounded-xl bg-slate-50 p-3 text-slate-600">นักเรียน <strong className="float-right text-slate-900">{data.studentCount}</strong></p></div>
        </SectionCard>
      </div>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

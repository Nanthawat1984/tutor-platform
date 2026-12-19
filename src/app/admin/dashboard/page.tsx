import { redirect } from 'next/navigation';
import { formatCurrency } from '@/lib/utils';
import { Users, Clock, BookOpen, Star } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { DashboardLayout, StatCard, SectionCard } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import { VerificationBadge } from '@/components/ui/badge';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { requireSessionUser } from '@/lib/auth/session';
import { getD1AdminDashboard } from '@/lib/admin/d1-dashboard';

export default async function AdminDashboard() {
  const session = await requireSessionUser();
  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'admin') redirect(session.role === 'parent' ? '/my-bookings' : '/dashboard');
    const data = await getD1AdminDashboard(d1);
    const stats = [
      { label: 'ครูทั้งหมด', value: data.teacherCount, icon: <Users className="h-6 w-6" />, iconGradient: 'from-pink-500 to-rose-600' },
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
        <p className="mb-6 text-sm text-slate-500">ภาพรวมจาก Cloudflare D1</p>
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { href: '/admin/teachers', label: 'จัดการครู', gradient: 'from-pink-500 to-rose-600' },
            { href: '/admin/payments', label: 'ตรวจสอบการชำระเงิน', gradient: 'from-sky-500 to-cyan-600' },
            { href: '/admin/reconciliation', label: 'กระทบยอดรายเด็ก', gradient: 'from-indigo-500 to-blue-600' },
            { href: '/admin/payouts', label: 'อนุมัติเบิกเงินครู', gradient: 'from-emerald-500 to-teal-600' },
            { href: '/admin/tax-report', label: 'รายงานภาษี', gradient: 'from-amber-500 to-orange-600' },
            { href: '/admin/parents', label: 'ผู้ปกครอง', gradient: 'from-indigo-500 to-blue-600' },
            { href: '/admin/students', label: 'นักเรียน', gradient: 'from-sky-500 to-cyan-600' },
          ].map((action) => <Link key={action.href} href={action.href} className={`group flex min-w-0 items-center justify-center gap-2 rounded-2xl bg-gradient-to-br ${action.gradient} px-3 py-3 text-center text-sm font-bold leading-snug break-words text-white shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-card`}>{action.label}</Link>)}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{stats.map((stat) => <StatCard key={stat.label} {...stat} />)}</div>
        <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{queues.map((queue) => <Link key={queue.href + queue.label} href={queue.href} className={`rounded-2xl border border-slate-100 p-4 ${queue.color}`}><p className="text-xs font-semibold">{queue.label}</p><p className="mt-1 text-2xl font-extrabold">{queue.count}</p></Link>)}</div>
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <SectionCard title={`ครูที่รอการอนุมัติ (${data.pendingTeacherCount})`} action={<Link href="/admin/teachers" className="text-xs font-bold text-pink-600 hover:underline">ดูทั้งหมด →</Link>}>
            {data.pendingTeachers.length === 0 ? <p className="text-sm text-slate-500">ไม่มีครูที่รอการอนุมัติ</p> : <div className="space-y-2">{data.pendingTeachers.map((teacher) => <div key={teacher.id} className="responsive-card-row rounded-xl border border-pink-100/60 bg-pink-50/40 p-3.5"><div className="min-w-0"><Link href={`/admin/teachers/${teacher.id}`} className="font-semibold text-slate-900 hover:text-pink-700">{teacher.displayName}</Link><p className="text-sm text-gray-500">{teacher.email}</p></div><VerificationBadge level="none" /></div>)}</div>}
          </SectionCard>
          <SectionCard title="จำนวนบัญชีและข้อมูล">
            <div className="grid grid-cols-2 gap-3 text-sm"><p className="rounded-xl bg-slate-50 p-3 text-slate-600">ผู้ปกครอง <strong className="float-right text-slate-900">{data.parentCount}</strong></p><p className="rounded-xl bg-slate-50 p-3 text-slate-600">นักเรียน <strong className="float-right text-slate-900">{data.studentCount}</strong></p></div>
          </SectionCard>
        </div>
      </DashboardLayout>
    );
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { deriveAdminReviewStatus } = await import('@/lib/auth/teacher-verification');
  const OpsQueueCards = (await import('@/components/admin/ops-queue-cards')).default;
  const { buildOpsQueueCards, countOpsQueues, summarizeOpsQueues } = await import('@/lib/admin/ops-queues');
  const db = getServerDb();
  if (!db) return redirect('/login');

  const [teachersSnap, bookingsSnap, paymentsSnap, opsCounts] = await Promise.all([
    db.collection(COLLECTIONS.USERS).where('role', '==', 'teacher').get(),
    db.collection(COLLECTIONS.BOOKINGS).get(),
    db.collection(COLLECTIONS.PAYMENTS).where('status', '==', 'paid').get(),
    // คิวงานค้างใช้ count aggregation จึงไม่ดึงเอกสารเพิ่ม
    countOpsQueues(db),
  ]);
  const teachers = teachersSnap.docs.map((doc: any) => ({ uid: doc.id, ...doc.data() }));
  const pendingTeachers = teachers.filter((t: any) => deriveAdminReviewStatus(t) !== 'approved');
  const totalRevenue = paymentsSnap.docs.reduce((sum: number, d: any) => sum + ((d.data() as any).amount || 0), 0);

  const opsCards = buildOpsQueueCards(opsCounts);
  const opsSummary = summarizeOpsQueues(opsCards);

  const STATS = [
    {
      label: 'ครูทั้งหมด',
      value: teachers.length,
      icon: <Users className="h-6 w-6" />,
      iconGradient: 'from-pink-500 to-rose-600',
    },
    {
      label: 'รออนุมัติ',
      value: pendingTeachers.length,
      icon: <Clock className="h-6 w-6" />,
      iconGradient: 'from-amber-500 to-orange-500',
    },
    {
      label: 'การจองทั้งหมด',
      value: bookingsSnap.size,
      icon: <BookOpen className="h-6 w-6" />,
      iconGradient: 'from-emerald-500 to-teal-600',
    },
    {
      label: 'รายได้รวม',
      value: formatCurrency(totalRevenue),
      icon: <Star className="h-6 w-6" />,
      iconGradient: 'from-indigo-500 to-blue-600',
    },
  ];

  return (
    <DashboardLayout
      title="Admin Dashboard"
      navItems={ADMIN_NAV_ITEMS}
      role="admin"
      userName="แอดมิน"
    >
      <p className="mb-6 text-sm text-slate-500">ภาพรวมระบบ</p>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { href: '/admin/teachers', label: 'จัดการครู', gradient: 'from-pink-500 to-rose-600' },
          { href: '/admin/payments', label: 'ตรวจสอบโอนเงิน', gradient: 'from-sky-500 to-cyan-600' },
          { href: '/admin/reconciliation', label: 'กระทบยอดรายเด็ก', gradient: 'from-indigo-500 to-blue-600' },
          { href: '/admin/payouts', label: 'อนุมัติเบิกเงินครู', gradient: 'from-emerald-500 to-teal-600' },
          { href: '/admin/tax-report', label: 'ภาษีหัก ณ ที่จ่าย (ภ.ง.ด.53)', gradient: 'from-amber-500 to-orange-600' },
          { href: '/admin/parents', label: 'ผู้ปกครอง', gradient: 'from-indigo-500 to-blue-600' },
          { href: '/admin/students', label: 'นักเรียน', gradient: 'from-sky-500 to-cyan-600' },
        ].map((action) => (
          <Link
            key={action.href}
            href={action.href}
            className={`group flex min-w-0 items-center justify-center gap-2 rounded-2xl bg-gradient-to-br ${action.gradient} px-3 py-3 text-center text-sm font-bold leading-snug break-words text-white shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-card`}
          >
            {action.label}
          </Link>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {STATS.map((stat) => (
          <StatCard
            key={stat.label}
            label={stat.label}
            value={stat.value}
            icon={stat.icon}
            iconGradient={stat.iconGradient}
          />
        ))}
      </div>

      <div className="mt-6">
        <OpsQueueCards queues={opsCards} summary={opsSummary} />
      </div>

      <div className="mt-6">
        <SectionCard
          title="ครูที่รอการอนุมัติ"
          action={
            <Link href="/admin/teachers" className="text-xs font-bold text-pink-600 hover:underline">
              ดูทั้งหมด →
            </Link>
          }
        >
          {pendingTeachers.length === 0 ? (
            <p className="text-sm text-slate-500">ไม่มีครูที่รอการอนุมัติ</p>
          ) : (
            <div className="space-y-2">
              {pendingTeachers.slice(0, 5).map((t: any) => (
                <div key={t.uid} className="responsive-card-row rounded-xl border border-pink-100/60 bg-pink-50/40 p-3.5">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">{t.displayName}</p>
                    <p className="text-sm text-gray-500">{t.email}</p>
                  </div>
                  <VerificationBadge level={t.verificationLevel} />
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

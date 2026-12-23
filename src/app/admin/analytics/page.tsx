import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, CalendarCheck, UserRound, Users, Wallet, XCircle } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';
import { DashboardLayout, SectionCard, StatCard } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import CsvExportButton from '@/components/admin/csv-export-button';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { requireSessionUser } from '@/lib/auth/session';
import { getD1AdminAnalytics } from '@/lib/admin/d1-analytics';
import { MonthlyAnalyticsChart } from '@/components/admin/monthly-analytics-chart';

// GET /admin/analytics — growth snapshot from real Cloudflare D1 data.
export default async function AdminAnalyticsPage() {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'admin') redirect(session.role === 'parent' ? '/my-bookings' : '/dashboard');
  const analytics = await getD1AdminAnalytics(d1);
  const stats = [
    { label: 'ครูทั้งหมด', value: String(analytics.teacherCount), icon: <Users className="h-5 w-5" />, iconGradient: 'from-blue-600 to-cyan-500' },
    { label: 'ผู้ปกครองทั้งหมด', value: String(analytics.parentCount), icon: <UserRound className="h-5 w-5" />, iconGradient: 'from-violet-600 to-purple-500' },
    { label: 'จองสำเร็จ / เสร็จสิ้น (500 ล่าสุด)', value: `${analytics.confirmed} / ${analytics.completed}`, icon: <CalendarCheck className="h-5 w-5" />, iconGradient: 'from-emerald-500 to-teal-500' },
    { label: 'ยกเลิก (500 ล่าสุด)', value: String(analytics.cancelled), icon: <XCircle className="h-5 w-5" />, iconGradient: 'from-orange-500 to-rose-500' },
    { label: 'รายได้รวม (500 รายการล่าสุด)', value: formatCurrency(analytics.grossRevenue), icon: <Wallet className="h-5 w-5" />, iconGradient: 'from-indigo-600 to-violet-600' },
    { label: 'ค่าบริการแพลตฟอร์ม', value: formatCurrency(analytics.platformFees), icon: <Wallet className="h-5 w-5" />, iconGradient: 'from-cyan-600 to-blue-600' },
  ];

  return (
    <DashboardLayout title="ภาพรวมการเติบโต" navItems={ADMIN_NAV_ITEMS} role="admin" userName={session.displayName || 'Admin'}>
      <div className="mb-6"><Link href="/admin/dashboard" className="inline-flex min-h-10 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700"><ArrowLeft className="h-4 w-4" />กลับไปแดชบอร์ดแอดมิน</Link></div>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{stats.map((stat) => <StatCard key={stat.label} {...stat} />)}</div>
      <SectionCard title="ภาพรวมรายเดือน · 6 เดือนล่าสุด" action={<CsvExportButton filename="growth-monthly.csv" label="ดาวน์โหลด CSV" headers={['เดือน', 'การจอง', 'รายได้ (บาท)']} rows={analytics.months.map(([month, row]) => [month, row.bookings, row.revenue])} />}>
        <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-slate-600" aria-label="คำอธิบายกราฟ">
          <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-gradient-to-r from-blue-600 to-violet-600" />การจอง</span>
          <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-gradient-to-r from-cyan-500 to-teal-500" />รายได้</span>
        </div>
        <MonthlyAnalyticsChart months={analytics.months.map(([month, row]) => ({ month, ...row }))} />
        <p className="mt-4 text-[11px] leading-relaxed text-slate-400">ข้อมูลอ้างอิงจาก D1: booking และ payment ล่าสุดไม่เกิน 500 รายการ</p>
      </SectionCard>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

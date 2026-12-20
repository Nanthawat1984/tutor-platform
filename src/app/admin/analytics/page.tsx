import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';
import { DashboardLayout } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import CsvExportButton from '@/components/admin/csv-export-button';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { requireSessionUser } from '@/lib/auth/session';
import { getD1AdminAnalytics } from '@/lib/admin/d1-analytics';

// GET /admin/analytics — growth snapshot from real Cloudflare D1 data.
export default async function AdminAnalyticsPage() {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'admin') redirect(session.role === 'parent' ? '/my-bookings' : '/dashboard');
  const analytics = await getD1AdminAnalytics(d1);
  const maxBookings = Math.max(1, ...analytics.months.map(([, month]) => month.bookings));
  const maxRevenue = Math.max(1, ...analytics.months.map(([, month]) => month.revenue));
  const stats = [
    { label: 'ครูทั้งหมด', value: String(analytics.teacherCount) },
    { label: 'ผู้ปกครองทั้งหมด', value: String(analytics.parentCount) },
    { label: 'จองสำเร็จ / เสร็จสิ้น (500 ล่าสุด)', value: `${analytics.confirmed} / ${analytics.completed}` },
    { label: 'ยกเลิก (500 ล่าสุด)', value: String(analytics.cancelled) },
    { label: 'รายได้รวม (500 รายการล่าสุด)', value: formatCurrency(analytics.grossRevenue) },
    { label: 'ค่าบริการแพลตฟอร์ม', value: formatCurrency(analytics.platformFees) },
  ];

  return (
    <DashboardLayout title="ภาพรวมการเติบโต" navItems={ADMIN_NAV_ITEMS} role="admin" userName={session.displayName || 'Admin'}>
      <div className="mb-6"><Link href="/admin/dashboard" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-pink-700"><ArrowLeft className="h-4 w-4" />กลับไปแดชบอร์ดแอดมิน</Link></div>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{stats.map((stat) => <div key={stat.label} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">{stat.label}</p><p className="mt-1 text-xl font-bold text-slate-900">{stat.value}</p></div>)}</div>
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-4 flex items-center justify-between"><h2 className="font-bold text-slate-900">รายเดือน (6 เดือนล่าสุด)</h2><CsvExportButton filename="growth-monthly.csv" label="ดาวน์โหลด CSV" headers={['เดือน', 'การจอง', 'รายได้ (บาท)']} rows={analytics.months.map(([month, row]) => [month, row.bookings, row.revenue])} /></div>
        {analytics.months.length === 0 ? <p className="py-8 text-center text-sm text-slate-400">ยังไม่มีข้อมูล</p> : (
          <ul className="space-y-3">{analytics.months.map(([month, row]) => <li key={month}><div className="mb-1 flex items-center justify-between text-xs"><span className="font-bold text-slate-700">{month}</span><span className="text-slate-500">{row.bookings} จอง • {formatCurrency(row.revenue)}</span></div><div className="h-2.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-gradient-to-r from-pink-500 to-rose-500" style={{ width: `${Math.round((row.bookings / maxBookings) * 100)}%` }} /></div><div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-500" style={{ width: `${Math.round((row.revenue / maxRevenue) * 100)}%` }} /></div></li>)}</ul>
        )}
        <p className="mt-4 text-[11px] text-slate-400">แถบชมพู = สัดส่วนการจอง, แถบเขียว = สัดส่วนรายได้ — คำนวณจาก D1 สูงสุด 500 booking และ 500 payment ล่าสุด</p>
      </div>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

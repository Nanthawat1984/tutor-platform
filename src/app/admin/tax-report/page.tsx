import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { formatCurrency, formatDate } from '@/lib/utils';
import { requireSessionUser } from '@/lib/auth/session';
import { DashboardLayout } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import CsvExportButton from '@/components/admin/csv-export-button';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1AdminTaxReport } from '@/lib/tax/d1-records';

const MONTHS_TH = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

interface ReportRow {
  paymentId: string;
  paidDate: Date;
  teacherId: string;
  teacherName: string;
  teacherTaxId: string;
  courseTitle: string;
  gross: number;
  tax: number;
  netPaid: number;
}

export default async function AdminTaxReportPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string }>;
}) {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'admin') redirect(session.role === 'parent' ? '/my-bookings' : '/dashboard');
  const params = await searchParams;
  const now = new Date();
  const selectedYearValue = Number(params.year);
  const selectedYear = Number.isInteger(selectedYearValue) && selectedYearValue >= 2000 && selectedYearValue <= now.getUTCFullYear() + 1
    ? selectedYearValue : now.getUTCFullYear();
  const monthValue = params.month === undefined ? now.getUTCMonth() : Number(params.month);
  const selectedMonth = Number.isInteger(monthValue) && monthValue >= 0 && monthValue <= 11 ? monthValue : now.getUTCMonth();
  const records = await getD1AdminTaxReport(d1, { year: selectedYear, month: selectedMonth });
  const rows: ReportRow[] = records.map((record) => ({
    paymentId: record.id,
    paidDate: new Date(record.paidAtMs || record.withheldAtMs || Date.now()),
    teacherId: record.teacherId,
    teacherName: record.teacherName,
    teacherTaxId: record.teacherTaxId,
    courseTitle: record.source === 'package' ? `${record.courseTitle} (เครดิตแพ็กเกจ)` : record.courseTitle,
    gross: record.netSatang / 100,
    tax: record.taxSatang / 100,
    netPaid: record.payoutSatang / 100,
  }));
  const totalGross = rows.reduce((sum, row) => sum + row.gross, 0);
  const totalTax = rows.reduce((sum, row) => sum + row.tax, 0);
  const yearOptions = [now.getUTCFullYear(), now.getUTCFullYear() - 1, now.getUTCFullYear() - 2];
  const monthOptions = MONTHS_TH.map((month, index) => ({ value: String(index), label: month }));

  return (
    <DashboardLayout title="รายงานภาษีหัก ณ ที่จ่าย (ภ.ง.ด.53)" navItems={ADMIN_NAV_ITEMS} role="admin" userName={session.displayName || 'Admin'}>
      <div className="mb-6 flex flex-col gap-3 print:hidden sm:flex-row sm:items-center sm:justify-between">
        <Link href="/admin/dashboard" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-pink-700"><ArrowLeft className="h-4 w-4" />กลับไปแดชบอร์ดแอดมิน</Link>
        <div className="flex flex-wrap items-center gap-2"><Link href="/admin/company" className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700">ข้อมูลบริษัท</Link><form method="get" className="flex flex-wrap items-center gap-2">
          <select name="month" defaultValue={String(selectedMonth)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">{monthOptions.map((month) => <option key={month.value} value={month.value}>{month.label}</option>)}</select>
          <select name="year" defaultValue={String(selectedYear)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">{yearOptions.map((year) => <option key={year} value={String(year)}>{year + 543}</option>)}</select>
          <button type="submit" className="rounded-lg bg-pink-600 px-4 py-2 text-sm font-semibold text-white hover:bg-pink-700">ดูรายงาน</button>
        </form></div>
      </div>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">รายการที่หักภาษี</p><p className="mt-1 text-xl font-bold">{rows.length} รายการ</p></div>
        <div className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">ฐานเงินได้ที่ปล่อยให้ครู</p><p className="mt-1 text-xl font-bold">{formatCurrency(totalGross)}</p></div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4"><p className="text-xs text-emerald-700">ภาษีที่หักและนำส่งรวม</p><p className="mt-1 text-xl font-bold text-emerald-700">{formatCurrency(totalTax)}</p></div>
      </div>
      <div className="mb-4 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-800">รายการนี้รวมเฉพาะการปล่อย escrow ที่มีภาษีหักจริง รวม package-credit releases; ตรวจเลขภาษีครูและข้อมูลบริษัทก่อนยื่น</div>
      {rows.length === 0 ? <div className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">ไม่พบรายการหักภาษีในเดือนนี้</div> : (
        <>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full min-w-[720px] border-collapse text-xs sm:text-sm"><thead><tr className="bg-slate-100 text-left text-slate-700"><th className="border-b border-slate-200 px-3 py-2.5">#</th><th className="border-b border-slate-200 px-3 py-2.5">วัน/เดือน/ปี ที่หัก (จ่าย)</th><th className="border-b border-slate-200 px-3 py-2.5">ครูผู้ถูกหัก</th><th className="border-b border-slate-200 px-3 py-2.5">เลขผู้เสียภาษี</th><th className="border-b border-slate-200 px-3 py-2.5">คอร์ส / ประเภท</th><th className="border-b border-slate-200 px-3 py-2.5 text-right">ฐานเงินได้</th><th className="border-b border-slate-200 px-3 py-2.5 text-right">ภาษีที่หัก</th></tr></thead><tbody>
            {rows.map((row, index) => <tr key={row.paymentId} className="odd:bg-white even:bg-slate-50/60"><td className="px-3 py-2">{index + 1}</td><td className="whitespace-nowrap px-3 py-2">{formatDate(row.paidDate, 'd/MM/yyyy')}</td><td className="px-3 py-2"><Link href={`/admin/teachers/${row.teacherId}`} className="font-medium text-pink-700 hover:underline">{row.teacherName}</Link>{!row.teacherTaxId && <span className="ml-1 text-[10px] text-red-500">(ไม่มีเลขภาษี)</span>}</td><td className="px-3 py-2 font-mono text-xs">{row.teacherTaxId || '—'}</td><td className="px-3 py-2">{row.courseTitle}</td><td className="whitespace-nowrap px-3 py-2 text-right">{formatCurrency(row.gross)}</td><td className="whitespace-nowrap px-3 py-2 text-right font-semibold">{formatCurrency(row.tax)}</td></tr>)}
          </tbody><tfoot><tr className="bg-pink-50 font-bold"><td colSpan={5} className="px-3 py-2.5 text-right">รวม</td><td className="whitespace-nowrap px-3 py-2.5 text-right">{formatCurrency(totalGross)}</td><td className="whitespace-nowrap px-3 py-2.5 text-right">{formatCurrency(totalTax)}</td></tr></tfoot></table></div>
          <div className="mt-4 flex flex-wrap gap-2"><CsvExportButton filename={`phor-ngor-dor-53-${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}.csv`} label="ดาวน์โหลด CSV (รายละเอียด)" headers={['ลำดับ','วันที่จ่าย','ชื่อครู','เลขผู้เสียภาษี','คอร์ส / ประเภท','ฐานเงินได้ (บาท)','ภาษีที่หัก (บาท)']} rows={rows.map((row,index)=>[index+1,formatDate(row.paidDate,'d/MM/yyyy'),row.teacherName,row.teacherTaxId,row.courseTitle,row.gross,row.tax])} /><CsvExportButton filename={`phor-ngor-dor-53-filing-${selectedYear}-${String(selectedMonth+1).padStart(2,'0')}.csv`} label="ดาวน์โหลด CSV (ยื่นภาษี)" headers={['ลำดับ','เลขประจำตัวผู้เสียภาษีผู้ถูกหัก','ชื่อผู้ถูกหัก','วัน/เดือน/ปี ที่จ่าย','ประเภทเงินได้','จำนวนเงินที่จ่าย','จำนวนภาษีที่หักและนำส่ง']} rows={rows.map((row,index)=>[index+1,row.teacherTaxId,row.teacherName,formatDate(row.paidDate,'d/MM/yyyy'),row.courseTitle,row.gross,row.tax])} /></div>
        </>
      )}
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

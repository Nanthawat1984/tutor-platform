import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { formatCurrency, formatDate } from '@/lib/utils';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import PrintButton from '@/components/teacher/print-button';
import { PAYMENT_METHODS } from '@/lib/payments/config';
import { getD1TeacherTaxRecords } from '@/lib/tax/d1-records';

interface TaxDocPayment {
  id: string;
  paidAtMs: number;
  paidDate: Date;
  withheldDate: Date | null; // วันหักภาษี (ถ้ามี) — ใช้กระทบยอดกับ 50 ทวิ
  studentName: string;
  courseTitle: string;
  methodLabel: string;
  amount: number;
  netAmount: number;
  fee: number;
  tax: number;
  payout: number;
  source?: 'booking' | 'package';
}

export default async function TaxDocumentPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
  const teacherId = session.uid;
  const params = await searchParams;
  const records = await getD1TeacherTaxRecords(d1, teacherId);
  const allPayments: TaxDocPayment[] = records.map((record) => ({
    id: record.id,
    source: record.source,
    paidAtMs: record.paidAtMs || record.withheldAtMs || Date.now(),
    paidDate: new Date(record.paidAtMs || record.withheldAtMs || Date.now()),
    withheldDate: record.withheldAtMs ? new Date(record.withheldAtMs) : null,
    studentName: record.studentName,
    courseTitle: record.source === 'package' ? `${record.courseTitle} (เครดิตแพ็กเกจ)` : record.courseTitle,
    methodLabel: record.method === 'package_credit' ? 'เครดิตแพ็กเกจ' : PAYMENT_METHODS.find((method) => method.id === record.method)?.label || record.method || '-',
    amount: (record.source === 'package' ? record.netSatang : record.amountSatang) / 100,
    netAmount: record.netSatang / 100,
    fee: record.feeSatang / 100,
    tax: record.taxSatang / 100,
    payout: record.payoutSatang / 100,
  }));
  const currentYear = new Date().getUTCFullYear();
  const years = Array.from(new Set(allPayments.map((payment) => payment.paidDate.getUTCFullYear()))).sort((a, b) => b - a);
  if (!years.includes(currentYear)) years.push(currentYear);
  years.sort((a, b) => b - a);
  const requestedYear = Number(params.year);
  const selectedYear = Number.isInteger(requestedYear) && years.includes(requestedYear) ? requestedYear : years[0] || currentYear;
  const yearPayments = allPayments.filter((payment) => payment.paidDate.getUTCFullYear() === selectedYear).sort((a, b) => a.paidAtMs - b.paidAtMs);
  const totalFee = yearPayments.reduce((sum, payment) => sum + payment.fee, 0);
  const totalNet = yearPayments.reduce((sum, payment) => sum + payment.netAmount, 0);
  const totalTax = yearPayments.reduce((sum, payment) => sum + payment.tax, 0);
  const totalPayout = yearPayments.reduce((sum, payment) => sum + payment.payout, 0);
  const withheldCount = yearPayments.filter((payment) => payment.tax > 0).length;
  const pendingCount = yearPayments.length - withheldCount;
  const generatedAt = formatDate(new Date(), 'd MMMM yyyy');
  const teacherName = session.displayName || 'คุณครู';
  return (
    <div className="min-h-screen bg-slate-100 print:bg-white">
      <div className="mx-auto flex max-w-4xl flex-col gap-3 px-4 py-4 print:hidden sm:flex-row sm:items-center sm:justify-between">
        <Link href="/earnings" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-pink-700"><ArrowLeft className="h-4 w-4" />กลับไปหน้ารายได้</Link>
        <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-slate-500">ปีภาษี:</span>{years.map((year) => <Link key={year} href={`/earnings/tax-document?year=${year}`} className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${year === selectedYear ? 'border-pink-300 bg-pink-50 text-pink-700' : 'border-slate-200 bg-white text-slate-600 hover:border-pink-200'}`}>{year + 543}</Link>)}<PrintButton /></div>
      </div>
      <div className="mx-auto mb-4 max-w-4xl print:hidden"><Link href="/earnings/tax-certificate" className="block rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center text-sm font-semibold text-emerald-800 hover:bg-emerald-100">ดู/พิมพ์หนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ)</Link></div>
      <div className="mx-auto max-w-4xl px-4 pb-10 print:max-w-none print:p-0"><div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm print:rounded-none print:border-0 print:p-0 print:shadow-none sm:p-10">
        <div className="flex flex-col gap-1 border-b-2 border-slate-800 pb-4 text-center"><h1 className="text-xl font-bold tracking-wide text-slate-900">TUTORFINDER</h1><p className="text-xs text-slate-500">แพลตฟอร์มเรียนเสริมพิเศษ — tutorfinder.pilotai.space</p><h2 className="mt-3 text-lg font-bold text-slate-900">หนังสือรับรองรายได้ / สรุปรายได้เพื่อประกอบการยื่นภาษี</h2><p className="text-sm text-slate-600">ปีภาษี {selectedYear + 543} (พ.ศ.)</p></div>
        <div className="mt-6 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2"><p><span className="text-slate-500">ชื่อผู้สอน:</span> <span className="font-semibold">{teacherName}</span></p><p><span className="text-slate-500">รหัสผู้ใช้แพลตฟอร์ม:</span> <span className="font-mono text-xs">{teacherId}</span></p><p><span className="text-slate-500">จำนวนรายการ:</span> {yearPayments.length} รายการ</p><p><span className="text-slate-500">ออกเอกสารเมื่อ:</span> {generatedAt}</p></div>
        {yearPayments.length === 0 ? <p className="mt-8 rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">ไม่พบรายการรายได้ในปีภาษี {selectedYear + 543}</p> : <div className="mt-6 overflow-x-auto"><table className="w-full border-collapse text-xs sm:text-sm"><thead><tr className="bg-slate-100 text-left text-slate-700"><th className="border border-slate-300 px-2 py-2">วันที่</th><th className="border border-slate-300 px-2 py-2">รายการ</th><th className="border border-slate-300 px-2 py-2">ช่องทาง</th><th className="border border-slate-300 px-2 py-2 text-right">ฐานก่อนหักภาษี</th><th className="border border-slate-300 px-2 py-2 text-right">ภาษีหัก</th><th className="border border-slate-300 px-2 py-2 text-right">รับสุทธิ</th></tr></thead><tbody>{yearPayments.map((payment) => <tr key={payment.id} className="odd:bg-white even:bg-slate-50/60"><td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{formatDate(payment.paidDate, 'd/MM/yyyy')}</td><td className="border border-slate-300 px-2 py-1.5">{payment.courseTitle} • {payment.studentName}</td><td className="border border-slate-300 px-2 py-1.5">{payment.methodLabel}</td><td className="border border-slate-300 px-2 py-1.5 text-right">{formatCurrency(payment.netAmount)}</td><td className="border border-slate-300 px-2 py-1.5 text-right">{formatCurrency(payment.tax)}</td><td className="border border-slate-300 px-2 py-1.5 text-right font-semibold">{formatCurrency(payment.payout)}</td></tr>)}</tbody></table></div>}
        <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">D1 แสดงยอด release มาตรฐานหลังค่าบริการและ package-credit releases แยกเป็นรายการ เครดิตที่ยังไม่ปล่อยไม่รวมในยอดรับสุทธิ</div>
        <div className="mt-6 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4"><div className="rounded-lg border border-slate-200 p-3"><p className="text-xs text-slate-500">ฐานรายได้ก่อนหักภาษี</p><p className="mt-1 font-bold">{formatCurrency(totalNet)}</p></div><div className="rounded-lg border border-slate-200 p-3"><p className="text-xs text-slate-500">ค่าบริการ (รายการจอง)</p><p className="mt-1 font-bold">{formatCurrency(totalFee)}</p></div><div className="rounded-lg border border-amber-200 bg-amber-50 p-3"><p className="text-xs text-amber-800">ภาษีหัก ณ ที่จ่าย</p><p className="mt-1 font-bold text-amber-800">{formatCurrency(totalTax)}</p></div><div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3"><p className="text-xs text-emerald-800">รับสุทธิหลังหักภาษี</p><p className="mt-1 font-bold text-emerald-800">{formatCurrency(totalPayout)}</p></div></div>
        <p className="mt-3 text-xs text-slate-500">มีภาษีหัก {withheldCount} รายการ; ยอดที่ยังไม่ถึงเกณฑ์/ยังไม่ release {pendingCount} รายการ</p>
      </div></div>
    </div>
  );
}

export const dynamic = 'force-dynamic';

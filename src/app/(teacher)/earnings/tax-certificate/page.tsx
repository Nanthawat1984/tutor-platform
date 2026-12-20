import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { formatCurrency, formatDate } from '@/lib/utils';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import PrintButton from '@/components/teacher/print-button';
import CsvExportButton from '@/components/admin/csv-export-button';
import { getD1CompanyProfile, getD1TeacherTaxProfile } from '@/lib/tax/d1-profiles';
import { getD1TeacherTaxRecords } from '@/lib/tax/d1-records';

// ข้อมูลผู้หักภาษี (บริษัทแพลตฟอร์ม) — ตั้งใน /admin/company หรือ .env

interface CertRow {
  id: string;
  paidDate: Date;
  withheldDate: Date; // วันที่หักภาษี (taxWithheldAt) — คนละวันกับวันจ่ายได้
  gross: number;      // เงินได้สุทธิที่จ่ายให้ครู (netAmount)
  tax: number;        // ภาษีที่หัก 3%
  netPaid: number;    // ยอดจ่ายจริง
}

export default async function TaxCertificatePage({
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
  const [company, teacherTaxProfile, taxRecords] = await Promise.all([
    getD1CompanyProfile(d1), getD1TeacherTaxProfile(d1, teacherId), getD1TeacherTaxRecords(d1, teacherId),
  ]);
  const teacherName = session.displayName || teacherTaxProfile?.displayName || 'คุณครู';
  const teacherTaxId = teacherTaxProfile?.taxId || '';
  const addressParts = [
    teacherTaxProfile?.taxAddrNo || '',
    teacherTaxProfile?.taxSubdistrict ? `แขวง/ตำบล${teacherTaxProfile.taxSubdistrict}` : '',
    teacherTaxProfile?.taxDistrict ? `เขต/อำเภอ${teacherTaxProfile.taxDistrict}` : '',
    teacherTaxProfile?.taxProvince || '', teacherTaxProfile?.taxPostcode || '',
  ].filter(Boolean);
  const teacherAddress = addressParts.length ? addressParts.join(' ') : (teacherTaxProfile?.taxAddress || '');
  const currentYear = new Date().getUTCFullYear();
  const taxedRecords = taxRecords.filter((record) => record.taxSatang > 0 && record.withheldAtMs);
  const years = Array.from(new Set(taxedRecords.map((record) => new Date(record.withheldAtMs!).getUTCFullYear()))).sort((a, b) => b - a);
  if (!years.includes(currentYear)) years.push(currentYear);
  years.sort((a, b) => b - a);
  const requestedYear = Number(params.year);
  const selectedYear = Number.isInteger(requestedYear) && years.includes(requestedYear) ? requestedYear : years[0] || currentYear;
  const rows = taxedRecords.filter((record) => new Date(record.withheldAtMs!).getUTCFullYear() === selectedYear)
    .sort((a, b) => (a.withheldAtMs || 0) - (b.withheldAtMs || 0));
  const certRows: CertRow[] = rows.map((record) => ({
    id: record.id, paidDate: new Date(record.paidAtMs || record.withheldAtMs!),
    withheldDate: new Date(record.withheldAtMs!), gross: record.netSatang / 100,
    tax: record.taxSatang / 100, netPaid: record.payoutSatang / 100,
  }));
  const totalGross = certRows.reduce((sum, row) => sum + row.gross, 0);
  const totalTax = certRows.reduce((sum, row) => sum + row.tax, 0);
  const totalNet = certRows.reduce((sum, row) => sum + row.netPaid, 0);
  const isDraft = !teacherTaxId || !company.taxId;
  const docNo = `TF50-${selectedYear + 543}-${teacherId.slice(0, 6).toUpperCase()}`;
  return (
    <div className="min-h-screen bg-slate-100 print:bg-white">
      <div className="mx-auto flex max-w-4xl flex-col gap-3 px-4 py-4 print:hidden sm:flex-row sm:items-center sm:justify-between"><Link href="/earnings" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-pink-700"><ArrowLeft className="h-4 w-4" />กลับไปหน้ารายได้</Link><div className="flex flex-wrap items-center gap-2"><span className="text-sm text-slate-500">ปีภาษี:</span>{years.map((year) => <Link key={year} href={`/earnings/tax-certificate?year=${year}`} className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${year === selectedYear ? 'border-pink-300 bg-pink-50 text-pink-700' : 'border-slate-200 bg-white text-slate-600 hover:border-pink-200'}`}>{year + 543}</Link>)}<PrintButton label="พิมพ์ 50 ทวิ / บันทึก PDF" />{certRows.length > 0 && <CsvExportButton filename={`50tawi-${selectedYear}.csv`} label="ดาวน์โหลด CSV" headers={['ลำดับ','วันที่หัก','ฐานเงินได้ (บาท)','ภาษีหัก (บาท)','ยอดสุทธิ (บาท)']} rows={certRows.map((row,index)=>[index+1,formatDate(row.withheldDate,'d/MM/yyyy'),row.gross,row.tax,row.netPaid])} />}</div></div>
      <div className="mx-auto max-w-4xl px-4 pb-10 print:max-w-none print:p-0"><div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm print:rounded-none print:border-0 print:p-0 print:shadow-none sm:p-10">
        {isDraft && <p className="mb-4 border-2 border-dashed border-red-400 bg-red-50 p-3 text-center text-sm font-extrabold tracking-widest text-red-600">ฉบับร่าง — ยังใช้ยื่นภาษีไม่ได้ (กรุณาตั้งเลขผู้เสียภาษีครูและบริษัทให้ครบ)</p>}
        <div className="border-b-2 border-slate-800 pb-3"><div className="flex items-start justify-between gap-4"><p className="text-xs text-slate-500">เลขที่/No. {docNo}</p><p className="text-right text-xs text-slate-500">แบบ 50 ทวิ</p></div><h1 className="mt-1 text-center text-lg font-bold text-slate-900">หนังสือรับรองการหักภาษี ณ ที่จ่าย</h1><p className="text-center text-xs text-slate-500">ตามมาตรา 50 ทวิ — ใช้ประกอบการยื่นแบบภาษีเงินได้บุคคลธรรมดา</p></div>
        <div className="mt-5 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2"><p><span className="text-slate-500">ผู้มีหน้าที่หักภาษี ณ ที่จ่าย:</span> <span className="font-semibold">{company.name}</span></p><p><span className="text-slate-500">เลขประจำตัวผู้เสียภาษีอากร:</span> <span className="font-mono">{company.taxId || '___________'}</span></p><p className="sm:col-span-2"><span className="text-slate-500">ที่อยู่:</span> {company.address || '___________'} • {company.branch}</p></div>
        <div className="mt-4 grid gap-x-8 gap-y-1 border-t border-dashed border-slate-300 pt-4 text-sm sm:grid-cols-2"><p><span className="text-slate-500">ผู้ถูกหักภาษี ณ ที่จ่าย:</span> <span className="font-semibold">{teacherName}</span></p><p><span className="text-slate-500">เลขประจำตัวผู้เสียภาษีอากร:</span> <span className={`font-mono ${teacherTaxId ? '' : 'text-red-500'}`}>{teacherTaxId || 'ยังไม่ได้กรอก'}</span></p><p className="sm:col-span-2"><span className="text-slate-500">ที่อยู่:</span> {teacherAddress || '—'}</p></div>
        {certRows.length === 0 ? <p className="mt-8 rounded-lg border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">ไม่พบรายการภาษีหัก ณ ที่จ่ายในปีภาษี {selectedYear + 543}</p> : <div className="mt-6 overflow-x-auto"><table className="w-full border-collapse text-xs sm:text-sm"><thead><tr className="bg-slate-100 text-left text-slate-700"><th className="border border-slate-300 px-2 py-2 text-center">#</th><th className="border border-slate-300 px-2 py-2">วันที่หัก</th><th className="border border-slate-300 px-2 py-2">รายการ</th><th className="border border-slate-300 px-2 py-2 text-right">ฐานเงินได้</th><th className="border border-slate-300 px-2 py-2 text-right">ภาษีที่หัก</th><th className="border border-slate-300 px-2 py-2 text-right">ยอดสุทธิ</th></tr></thead><tbody>{certRows.map((row,index) => <tr key={row.id} className="odd:bg-white even:bg-slate-50/60"><td className="border border-slate-300 px-2 py-1.5 text-center">{index+1}</td><td className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">{formatDate(row.withheldDate,'d/MM/yyyy')}</td><td className="border border-slate-300 px-2 py-1.5">{taxedRecords.find((record)=>record.id===row.id)?.courseTitle || 'รายได้จากการสอน'}</td><td className="border border-slate-300 px-2 py-1.5 text-right">{formatCurrency(row.gross)}</td><td className="border border-slate-300 px-2 py-1.5 text-right">{formatCurrency(row.tax)}</td><td className="border border-slate-300 px-2 py-1.5 text-right font-semibold">{formatCurrency(row.netPaid)}</td></tr>)}</tbody></table></div>}
        <div className="mt-6 grid gap-3 text-sm sm:grid-cols-3"><div className="rounded-lg border border-slate-200 p-3"><p className="text-xs text-slate-500">เงินได้ที่จ่าย</p><p className="mt-1 font-bold">{formatCurrency(totalGross)}</p></div><div className="rounded-lg border border-amber-200 bg-amber-50 p-3"><p className="text-xs text-amber-800">ภาษีที่หัก</p><p className="mt-1 font-bold text-amber-800">{formatCurrency(totalTax)}</p></div><div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3"><p className="text-xs text-emerald-800">ยอดจ่ายสุทธิ</p><p className="mt-1 font-bold text-emerald-800">{formatCurrency(totalNet)}</p></div></div>
      </div></div>
    </div>
  );
}

export const dynamic = 'force-dynamic';

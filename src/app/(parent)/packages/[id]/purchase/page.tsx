import { notFound, redirect } from 'next/navigation';
import { CalendarClock, Clock, Ticket } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { DashboardLayout } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { formatCurrency } from '@/lib/utils';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { PurchasePanel } from '@/components/parent/package-purchase-panel';
import { packagePriceBreakdown } from '@/lib/package-pricing';
import { getD1PublicPackagePurchaseForm } from '@/lib/d1-package-catalog';

export const dynamic = 'force-dynamic';

export default async function PackagePurchasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ paymentId?: string; cancelled?: string }>;
}) {
  const session = await requireSessionUser();
  const { id } = await params;
  const sp = await searchParams;
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  if (session.role !== 'parent') redirect(session.role === 'teacher' ? '/dashboard' : '/admin/dashboard');
  const data = await getD1PublicPackagePurchaseForm(d1, id, session.uid);
  if (!data) notFound();
  const pkg = data.package;
  const breakdown = packagePriceBreakdown(pkg.singlePricePerSession, pkg.sessionsTotal);
  return (
    <DashboardLayout title="ซื้อแพ็กเกจ" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><Ticket className="h-4 w-4 text-pink-600" />{pkg.title}</h2>
          <p className="mt-1 text-sm text-slate-500">{pkg.courseTitle} • ครู{pkg.teacherName}</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">จำนวนเรียน</p><p className="text-lg font-extrabold text-slate-900">{pkg.sessionsTotal} ครั้ง</p></div>
            <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">ราคารวม</p><p className="text-lg font-extrabold text-pink-700">{formatCurrency(pkg.priceTotal)}</p></div>
            <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">ราคาเฉลี่ย/ครั้ง</p><p className="text-lg font-extrabold text-slate-900">{formatCurrency(Math.round(pkg.priceTotal / pkg.sessionsTotal))}</p></div>
          </div>
          <div className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800"><p className="font-bold">ส่วนลด {pkg.discountPercent}% เมื่อเทียบกับราคาเดี่ยว {formatCurrency(pkg.singlePricePerSession)}/ครั้ง</p>{breakdown.list > 0 && <p className="mt-1 text-xs">ราคาปกติรวม {formatCurrency(breakdown.list)}</p>}</div>
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800">โหมดทดสอบ — ไม่มีการหักเงินจริง</p>
          <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-400"><Clock className="h-3.5 w-3.5" />ครั้งละ {pkg.durationMinutes} นาที <CalendarClock className="ml-3 h-3.5 w-3.5" />จองล่วงหน้าได้ถึง 60 วัน</p>
          {data.owned.length > 0 && <div className="mt-5 border-t border-slate-100 pt-4"><h3 className="text-sm font-bold text-slate-900">แพ็กเกจนี้ที่คุณซื้อไว้</h3><div className="mt-2 space-y-2">{data.owned.map((purchase) => <div key={purchase.id} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-2.5 text-sm"><span className="text-slate-600">นักเรียน: {purchase.studentName || '-'}</span><span className="font-bold text-slate-900">เหลือ {purchase.sessionsRemaining}/{purchase.sessionsTotal}</span></div>)}</div></div>}
        </Card>
        <PurchasePanel testMode packageId={pkg.id} packageTitle={pkg.title} courseTitle={pkg.courseTitle} priceTotal={pkg.priceTotal} sessionsTotal={pkg.sessionsTotal} students={data.students} paymentId={sp.paymentId || ''} cancelled={sp.cancelled === '1'} />
      </div>
    </DashboardLayout>
  );
}

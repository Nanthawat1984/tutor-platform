import { redirect } from 'next/navigation';
import Link from 'next/link';
import { formatCurrency } from '@/lib/utils';
import { Wallet, Lock, Banknote, ReceiptText } from 'lucide-react';
import { DashboardLayout, StatCard, SectionCard, EmptyState } from '@/components/layout/dashboard';
import { TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1TeacherEarningsSummary } from '@/lib/payments/d1-teacher-earnings';
import { payoutStatusLabel } from '@/lib/payments/payout-status';
import { getD1PayoutSummary } from '@/lib/payments/d1-payouts';
import { getD1TeacherFunding } from '@/lib/payments/d1-teacher-funding';
import { getStripeConnectMode } from '@/lib/payments/connect';

export default async function EarningsPage() {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
  const teacherId = session.uid;
  const [earnings, payoutSummary] = await Promise.all([
    getD1TeacherEarningsSummary(d1, teacherId),
    getD1PayoutSummary(d1 as any, teacherId),
  ]);
  const stripeMode = getStripeConnectMode();
  const funding = stripeMode === 'test' || stripeMode === 'live'
    ? await getD1TeacherFunding(d1, teacherId, stripeMode === 'live') : null;
  const stats = [
    { label: 'รายได้สุทธิที่บันทึก', value: formatCurrency(earnings.totalRecordedSatang / 100), subtext: 'หลังค่าบริการและปรับยอดคืนเงิน/ข้อพิพาท', icon: <Wallet className="h-6 w-6" />, iconGradient: 'from-pink-500 to-rose-600' },
    { label: 'ยอดรอปล่อย (escrow)', value: formatCurrency(earnings.pendingSatang / 100), subtext: 'ปล่อยเมื่อเรียนเสร็จ', icon: <Lock className="h-6 w-6" />, iconGradient: 'from-amber-500 to-orange-500' },
    { label: 'ยอดมีสิทธิ์เบิก', value: formatCurrency(Number(payoutSummary.availableSatang ?? 0) / 100), subtext: 'การจ่ายขึ้นกับ KYC และแหล่งเงินที่รองรับ', icon: <Banknote className="h-6 w-6" />, iconGradient: 'from-emerald-500 to-teal-600' },
  ];
  return <DashboardLayout title="รายได้" navItems={TEACHER_NAV_ITEMS} role="teacher" userName={session.displayName || 'คุณครู'}><p className="mb-6 text-sm text-slate-500">สรุปรายได้และสถานะการเบิกเงินของคุณ</p><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{stats.map((stat) => <StatCard key={stat.label} {...stat} />)}</div><div className="mt-6">{funding && funding.fundingGapSatang > 0 && <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">ยอดมีสิทธิ์เบิกนี้มีเงินจากรายการรับชำระรองรับ {formatCurrency(funding.cashBackedPayableSatang / 100)} ส่วนที่เหลือ {formatCurrency(funding.fundingGapSatang / 100)} ต้องรอแพลตฟอร์มจัดหาแหล่งเงินเพิ่มเติม สิทธิ์รายได้ของคุณยังคงเดิม</p>}<SectionCard title="ประวัติการเบิกเงิน">{payoutSummary.payouts.length === 0 ? <EmptyState icon={<ReceiptText className="h-7 w-7" />} title="ยังไม่มีรายการเบิกเงิน" description="เมื่อมีเงินพร้อมโอนและผ่าน KYC คุณจะขอเบิกได้ที่หน้ารับเงิน" /> : <div className="space-y-2">{payoutSummary.payouts.map((p: any) => <div key={p.id} className="rounded-xl border border-pink-100 bg-pink-50/40 p-3 text-sm"><span className="font-semibold">{formatCurrency(Number(p.amountSatang || 0) / 100)}</span> • {payoutStatusLabel(p.status, p.paymentProvider)}</div>)}</div>}</SectionCard></div><Link href="/profile/payout" className="mt-6 inline-flex font-semibold text-pink-700 hover:underline">ไปตั้งค่า KYC/บัญชีรับเงิน →</Link></DashboardLayout>;
}

export const dynamic = 'force-dynamic';

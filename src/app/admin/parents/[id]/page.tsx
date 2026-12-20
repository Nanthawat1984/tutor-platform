import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Badge, BookingStatusBadge, PaymentStatusBadge } from '@/components/ui/badge';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { DashboardLayout, EmptyState, SectionCard, StatCard } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import { ArrowLeft, CalendarDays, CreditCard, GraduationCap, History, MailCheck, Users, Wallet } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { requireSessionUser } from '@/lib/auth/session';
import { getD1AdminParentDetail } from '@/lib/admin/d1-parent-detail';

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  stripe_checkout: 'Stripe Checkout',
  promptpay: 'พร้อมเพย์',
  credit_card: 'บัตรเครดิต',
  truemoney: 'TrueMoney',
  bank_transfer: 'โอนเงิน',
};

interface ParentDetailProps {
  params: Promise<{ id: string }>;
}

export default async function AdminParentDetailPage({ params }: ParentDetailProps) {
  const { id } = await params;
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const admin = await requireSessionUser();
  if (admin.role !== 'admin') redirect(admin.role === 'parent' ? '/my-bookings' : '/dashboard');
  const detail = await getD1AdminParentDetail(d1, id);
  if (!detail) notFound();
  const d1Stats = [
    { label: 'นักเรียน', value: detail.studentCount, icon: <GraduationCap className="h-6 w-6" />, color: 'from-pink-500 to-rose-600' },
    { label: 'การจอง', value: detail.bookingCount, icon: <CalendarDays className="h-6 w-6" />, color: 'from-indigo-500 to-blue-600' },
    { label: 'รายการชำระเงิน', value: detail.paymentCount, icon: <CreditCard className="h-6 w-6" />, color: 'from-amber-500 to-orange-500' },
    { label: 'ยอดชำระแล้ว', value: formatCurrency(detail.paidAmountSatang / 100), icon: <History className="h-6 w-6" />, color: 'from-emerald-500 to-teal-600' },
  ];
  const formatDate = (value: number) => value ? new Date(value).toLocaleString('th-TH') : '—';

  return (
    <DashboardLayout title="รายละเอียดผู้ปกครอง" navItems={ADMIN_NAV_ITEMS} role="admin" userName={admin.displayName || 'แอดมิน'}>
      <Link href="/admin/parents" className="mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-pink-600 hover:underline"><ArrowLeft className="h-4 w-4" />กลับไปจัดการผู้ปกครอง</Link>
      <div className="mb-6 flex flex-wrap items-center gap-4 rounded-2xl border border-pink-100 bg-white/80 p-5 shadow-sm backdrop-blur">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-edu-gradient text-xl font-extrabold text-white shadow-button">{detail.parent.displayName.charAt(0) || 'ผ'}</div>
        <div className="min-w-0 flex-1"><h2 className="text-xl font-extrabold text-slate-900">{detail.parent.displayName}</h2><p className="mt-1 inline-flex items-center gap-1.5 text-sm text-slate-500"><MailCheck className="h-4 w-4" />{detail.parent.email}</p><p className="mt-1 break-all font-mono text-xs text-slate-400">UID: {detail.parent.id}</p></div>
        {detail.parent.disabledAt ? <Badge variant="danger">ปิดใช้งาน</Badge> : <Badge variant="success">ใช้งาน</Badge>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{d1Stats.map((stat) => <StatCard key={stat.label} label={stat.label} value={stat.value} icon={stat.icon} iconGradient={stat.color} />)}</div>

      <div className="mt-6"><SectionCard title="เครดิตคืนเงินที่บันทึกใน D1">
        <p className="mb-4 rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">แสดงเฉพาะรายการคืนเงินจากการยกเลิกหรือข้อพิพาท ระบบ D1 ยังไม่รองรับการใช้เครดิตหรือการปรับยอดโดยแอดมิน จึงไม่มีการแสดงยอดนี้เป็นเครดิตคงเหลือ</p>
        {detail.refunds.length === 0 ? <EmptyState icon={<Wallet className="h-7 w-7" />} title="ยังไม่มีรายการคืนเงิน" description="รายการคืนเงินที่ทำผ่าน D1 จะแสดงที่นี่" /> : (
          <Table headers={['วันที่', 'ประเภท', 'จำนวนเงิน', 'Booking ID']}>
            {detail.refunds.map((refund) => <TableRow key={refund.id}><TableCell className="whitespace-nowrap text-xs text-slate-500">{formatDate(refund.createdAt)}</TableCell><TableCell className="text-slate-700">{refund.kind === 'refund' ? 'คืนเงินจากการจอง' : refund.kind}</TableCell><TableCell className="font-semibold text-emerald-700">{formatCurrency(refund.amountSatang / 100)}</TableCell><TableCell className="break-all font-mono text-xs text-slate-500">{refund.bookingId || '—'}</TableCell></TableRow>)}
          </Table>
        )}
      </SectionCard></div>

      <div className="mt-6"><SectionCard title={`นักเรียนในความดูแล (${detail.studentCount})`}>
        {detail.students.length === 0 ? <EmptyState icon={<Users className="h-7 w-7" />} title="ยังไม่มีนักเรียน" description="นักเรียนที่ผู้ปกครองเพิ่มจะแสดงที่นี่" /> : (
          <Table headers={['ชื่อ', 'ระดับชั้น', 'โรงเรียน', 'หมายเหตุ']}>
            {detail.students.map((student) => <TableRow key={student.id}><TableCell className="font-semibold text-slate-800">{student.name}</TableCell><TableCell className="text-slate-500">{student.level || '—'}</TableCell><TableCell className="text-slate-500">{student.school || '—'}</TableCell><TableCell className="max-w-xs text-slate-500"><span className="line-clamp-2">{student.notes || '—'}</span></TableCell></TableRow>)}
          </Table>
        )}
      </SectionCard></div>

      <div className="mt-6"><SectionCard title={`ประวัติการจอง (${detail.bookingCount}${detail.bookingCount > detail.bookings.length ? ' แสดงล่าสุด 50 รายการ' : ''})`}>
        {detail.bookings.length === 0 ? <EmptyState icon={<CalendarDays className="h-7 w-7" />} title="ยังไม่มีการจอง" description="การจองของผู้ปกครองจะแสดงที่นี่" /> : (
          <Table headers={['วันที่ / เวลา', 'คอร์ส', 'ครู', 'นักเรียน', 'ยอดรวม', 'สถานะ']}>
            {detail.bookings.map((booking) => <TableRow key={booking.id}><TableCell><p className="font-semibold text-slate-800">{booking.bookingDate}</p><p className="text-xs text-slate-500">{booking.startTime}–{booking.endTime}</p></TableCell><TableCell className="text-slate-700">{booking.courseTitle || '—'}</TableCell><TableCell className="text-slate-500">{booking.teacherName || '—'}</TableCell><TableCell className="text-slate-500">{booking.studentName || '—'}</TableCell><TableCell className="font-semibold text-slate-700">{formatCurrency(booking.totalPriceSatang / 100)}</TableCell><TableCell><BookingStatusBadge status={booking.status || 'pending'} /></TableCell></TableRow>)}
          </Table>
        )}
      </SectionCard></div>

      <div className="mt-6"><SectionCard title={`ประวัติการชำระเงิน (${detail.paymentCount}${detail.paymentCount > detail.payments.length ? ' แสดงล่าสุด 50 รายการ' : ''})`}>
        {detail.payments.length === 0 ? <EmptyState icon={<CreditCard className="h-7 w-7" />} title="ยังไม่มีการชำระเงิน" description="รายการชำระเงินของผู้ปกครองจะแสดงที่นี่" /> : (
          <Table headers={['วันที่', 'คอร์ส', 'วิธีชำระ', 'จำนวนเงิน', 'คืนแล้ว', 'สถานะ']}>
            {detail.payments.map((payment) => <TableRow key={payment.id}><TableCell className="whitespace-nowrap text-xs text-slate-500">{formatDate(payment.createdAt)}</TableCell><TableCell className="text-slate-700">{payment.courseTitle || '—'}</TableCell><TableCell className="text-slate-500">{PAYMENT_METHOD_LABELS[payment.method] || payment.method}</TableCell><TableCell className="font-semibold text-slate-700">{formatCurrency(payment.amountSatang / 100)}</TableCell><TableCell className="text-slate-500">{payment.refundAmountSatang > 0 ? formatCurrency(payment.refundAmountSatang / 100) : '—'}</TableCell><TableCell><PaymentStatusBadge status={payment.status || 'pending'} /></TableCell></TableRow>)}
          </Table>
        )}
      </SectionCard></div>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

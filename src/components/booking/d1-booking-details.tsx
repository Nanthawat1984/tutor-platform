import Link from 'next/link';
import { AlertTriangle, ArrowLeft, CalendarDays, Clock, CreditCard, Flag, MapPin } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS, TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { AttendanceStatusBadge, Badge, BookingStatusBadge, PaymentStatusBadge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { formatCurrency, formatDate, formatTime } from '@/lib/utils';
import { hoursUntilSession } from '@/lib/booking-policy';
import { PAYMENT_METHODS } from '@/lib/payments/config';
import type { D1BookingDetails } from '@/lib/bookings/d1-booking-detail';
import type { RescheduleSlot } from '@/components/booking/reschedule-form';
import RescheduleForm from '@/components/booking/reschedule-form';
import DisputeForm from '@/components/booking/dispute-form';
import CancelBookingButton from '@/components/booking/cancel-booking-button';
import StartChatButton from '@/components/chat/start-chat-button';

export function D1BookingDetailsPage({
  booking,
  role,
  userName,
  rescheduleSlots,
}: {
  booking: D1BookingDetails;
  role: 'parent' | 'teacher';
  userName: string;
  rescheduleSlots: RescheduleSlot[];
}) {
  const disputeOpen = booking.dispute?.status === 'open';
  const canSelfServe = (booking.status === 'confirmed' || booking.status === 'pending') && !disputeOpen;
  const hoursToSession = hoursUntilSession(booking.bookingDate, booking.startTime);
  const canReschedule = canSelfServe && hoursToSession !== null && hoursToSession > 0;
  const backHref = role === 'parent' ? '/my-bookings' : '/attendance';
  const otherPersonName = role === 'parent' ? booking.teacherName : booking.parentName;
  const otherPersonId = role === 'parent' ? booking.teacherId : booking.parentId;
  const paymentStatus = booking.paidWithCredit ? 'paid' : booking.payment?.status;
  const disputeFiledByLabel = booking.dispute?.filedBy === booking.parentId
    ? 'ผู้ปกครอง'
    : booking.dispute?.filedBy === booking.teacherId
      ? 'ครู'
      : 'ผู้ใช้';
  const methodLabel = booking.paidWithCredit
    ? 'เครดิตแพ็กเกจ'
    : booking.payment
      ? PAYMENT_METHODS.find((method) => method.id === booking.payment?.method)?.label
        || (booking.payment.method === 'bank_transfer' ? 'โอนเงิน / สลิป' : booking.payment.method || 'ชำระเงิน')
      : '-';

  return (
    <DashboardLayout title="รายละเอียดการจอง" navItems={role === 'parent' ? PARENT_NAV_ITEMS : TEACHER_NAV_ITEMS} role={role} userName={userName}>
      <div className="mx-auto max-w-3xl space-y-5">
        <Link href={backHref} className="inline-flex items-center gap-1 text-sm font-semibold text-slate-600 hover:text-pink-700"><ArrowLeft className="h-4 w-4" />{role === 'parent' ? 'กลับไปการจองของฉัน' : 'กลับไปหน้าเช็คชื่อ'}</Link>
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-pink-100 pb-4">
            <div className="min-w-0"><p className="text-xs text-slate-500">หมายเลขการจอง</p><h2 className="mt-1 break-all font-mono text-sm font-bold text-slate-900">{booking.id}</h2><p className="mt-2 text-lg font-extrabold text-slate-900">{booking.courseTitle || 'คอร์สเรียน'}</p><p className="text-sm text-slate-500">นักเรียน: {booking.studentName || '-'}{booking.studentLevel ? ` (${booking.studentLevel})` : ''}</p></div>
            <BookingStatusBadge status={booking.status} />
          </div>
          <div className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
            <div className="flex items-start gap-2"><CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-pink-600" /><div><p className="text-xs text-slate-500">วันที่สอน</p><p className="font-semibold text-slate-800">{formatDate(booking.bookingDate, 'd MMMM yyyy')}</p></div></div>
            <div className="flex items-start gap-2"><Clock className="mt-0.5 h-4 w-4 shrink-0 text-pink-600" /><div><p className="text-xs text-slate-500">เวลา</p><p className="font-semibold text-slate-800">{formatTime(booking.startTime)} - {formatTime(booking.endTime)}</p></div></div>
            <div className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-pink-600" /><div><p className="text-xs text-slate-500">รูปแบบการเรียน</p><p className="font-semibold text-slate-800">{booking.courseFormat === 'online' ? 'เรียนออนไลน์' : booking.courseFormat === 'hybrid' ? 'ออนไลน์/สถานที่' : booking.courseFormat || 'ยังไม่ได้ระบุ'}</p></div></div>
            <div className="flex items-start gap-2"><CreditCard className="mt-0.5 h-4 w-4 shrink-0 text-pink-600" /><div><p className="text-xs text-slate-500">ค่าเรียน</p><p className="font-semibold text-slate-800">{booking.paidWithCredit ? 'ใช้เครดิตแพ็กเกจ' : formatCurrency(booking.totalPrice)}</p></div></div>
          </div>
          {(booking.lateReschedule || booking.rescheduleCount > 0) && <div className="mt-4 flex flex-wrap items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-800"><Flag className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" /><span>เลื่อนคาบแล้ว {booking.rescheduleCount} ครั้ง{booking.lateReschedule ? ' (ครั้งล่าสุดแจ้งล่วงหน้าน้อยกว่า 24 ชม.)' : ''}</span></div>}
          {booking.notes && <p className="mt-4 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600">หมายเหตุ: {booking.notes}</p>}
        </Card>

        {disputeOpen && <Card className="border-rose-200 bg-rose-50/50"><div className="flex items-start gap-3"><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" /><div className="min-w-0 text-sm"><h3 className="font-bold text-rose-700">ข้อพิพาทของการจองนี้กำลังถูกตรวจสอบ</h3><p className="mt-1 text-slate-600">สาเหตุ: {booking.dispute?.reason || '-'}</p>{booking.dispute?.note && <p className="mt-1 text-slate-500">รายละเอียด: {booking.dispute.note}</p>}<p className="mt-2 text-xs text-slate-500">เปิดโดย{disputeFiledByLabel} — ระหว่างรอผลตัดสิน การเลื่อนคาบ/ยกเลิกถูกระงับชั่วคราว</p></div></div></Card>}

        <Card><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold text-slate-900">สถานะการชำระเงิน &amp; การเข้าเรียน</h3><p className="mt-1 text-xs text-slate-500">ข้อมูลจากรายการชำระเงินและการเช็คชื่อของคลาสนี้</p></div><div className="flex items-center gap-2">{booking.paidWithCredit ? <Badge variant="info" dot>เครดิตแพ็กเกจ</Badge> : paymentStatus ? <PaymentStatusBadge status={paymentStatus} /> : <span className="text-sm text-slate-500">ยังไม่มีรายการชำระเงิน</span>}</div></div><div className="mt-4 grid gap-2 border-t border-pink-100 pt-4 text-sm sm:grid-cols-2"><p><span className="text-slate-500">คู่สัญญา:</span> <span className="font-semibold text-slate-800">{otherPersonName || '-'}</span></p>{booking.payment && <><p><span className="text-slate-500">วิธีชำระ:</span> <span className="font-semibold text-slate-800">{methodLabel}</span></p><p><span className="text-slate-500">ยอด:</span> <span className="font-semibold text-slate-800">{formatCurrency(booking.payment.amount)}</span></p><p><span className="text-slate-500">เลขที่ใบเสร็จ:</span> <span className="font-mono text-xs">{booking.payment.receiptNumber || booking.payment.id}</span></p></>}{booking.paidWithCredit && <p className="text-xs text-slate-500">รายการนี้ไม่มี payment ซ้ำ เพราะใช้เครดิตที่ชำระผ่านแพ็กเกจแล้ว</p>}{role === 'parent' && booking.payment && (booking.payment.status === 'paid' || booking.payment.status === 'refunded') && <Link className="text-sm font-semibold text-pink-700 hover:underline" href={`/payments/${booking.payment.id}/receipt`}>ดู/พิมพ์ใบเสร็จ</Link>}</div></Card>

        {canReschedule && <RescheduleForm bookingId={booking.id} slots={rescheduleSlots} rescheduleCount={booking.rescheduleCount} currentSlot={{ date: booking.bookingDate, startTime: booking.startTime, endTime: booking.endTime }} />}
        {canSelfServe && <><div><h3 className="mb-2 font-bold text-slate-900">ยกเลิกการจอง</h3><p className="mb-3 text-xs text-slate-500">ยกเลิกล่วงหน้าอย่างน้อย 24 ชั่วโมงคืนเต็ม; หากเป็นเครดิตแพ็กเกจจะคืนเป็นเครดิต ไม่ใช่เงินสด</p><CancelBookingButton bookingId={booking.id} label={role === 'teacher' ? 'ยกเลิกคลาสนี้' : 'ยกเลิกการจองนี้'} /></div><DisputeForm bookingId={booking.id} /></>}
        {role === 'teacher' && booking.status === 'completed' && <Link href={`/attendance/report/${booking.id}`} className="block w-full sm:w-auto"><Button className="w-full sm:w-auto">เขียน/แก้รายงานผลการเรียน</Button></Link>}
        <div><h3 className="mb-2 font-bold text-slate-900">คุยกับ{role === 'parent' ? 'ครู' : 'ผู้ปกครอง'}</h3><p className="mb-3 text-xs text-slate-500">เปิดห้องสนทนาของคลาสนี้</p><StartChatButton teacherId={booking.teacherId} parentId={booking.parentId} bookingId={booking.id} label={role === 'parent' ? 'ทักครู' : 'ทักผู้ปกครอง'} variant="primary" /></div>
      </div>
    </DashboardLayout>
  );
}

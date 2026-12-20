import { redirect } from 'next/navigation';
import Link from 'next/link';
import { CalendarDays, Clock, Lock } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { formatCurrency, formatDate, formatTime } from '@/lib/utils';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1PaymentBooking } from '@/lib/payments/d1-payment-page';
import { ensureD1FirstBookingCoupon, validateD1Coupon } from '@/lib/d1-promotions';
import { PaymentFlow } from '@/components/booking/payment-flow';

export default async function PaymentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSessionUser();
  const { id: bookingId } = await params;
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  if (session.role !== 'parent') redirect('/dashboard');
  const booking = await getD1PaymentBooking(d1, bookingId, session.uid);
  if (!booking || booking.status !== 'pending') redirect('/bookings');
  const ensuredCoupon = await ensureD1FirstBookingCoupon(d1, session.uid);
  const couponCheck = ensuredCoupon
    ? await validateD1Coupon(d1, ensuredCoupon.code, Math.round(booking.amount * 100), session.uid)
    : null;
  const initialCouponCode = couponCheck?.ok ? ensuredCoupon?.code : undefined;
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-5 py-10">
      <p className="text-sm text-slate-500">ชำระเงินเพื่อยืนยันการจองเรียน — ระบบ escrow ปกป้องทั้งผู้ปกครองและครู</p>
      <Card>
        <h2 className="font-semibold text-gray-900">{booking.courseTitle}</h2>
        <p className="text-sm text-gray-500">ครู{booking.teacherName} • {booking.studentName}</p>
        <p className="mt-2 text-sm text-slate-400">
          <CalendarDays className="mr-1 inline h-3.5 w-3.5" /> {formatDate(booking.bookingDate, 'd MMMM yyyy')}
          <Clock className="ml-3 mr-1 inline h-3.5 w-3.5" /> {formatTime(booking.startTime)} - {formatTime(booking.endTime)}
        </p>
        <p className="mt-3 flex justify-between border-t border-pink-100 pt-3 font-bold">
          <span>ยอดชำระ</span><span className="text-pink-700">{formatCurrency(booking.amount)}</span>
        </p>
      </Card>
      <Card>
        <PaymentFlow bookingId={bookingId} amount={booking.amount} studentName={booking.studentName} courseTitle={booking.courseTitle} initialCouponCode={initialCouponCode} />
      </Card>
      <p className="flex items-center justify-center gap-1.5 text-xs text-slate-400"><Lock className="h-3.5 w-3.5" /> ชำระเงินผ่านโหมดทดสอบบน Workers</p>
      <Link href="/bookings" className="block text-center text-xs font-bold text-pink-600 hover:underline">← กลับไปหน้าการจอง</Link>
    </main>
  );
}

export const dynamic = 'force-dynamic';

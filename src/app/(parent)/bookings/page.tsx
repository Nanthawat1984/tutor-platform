import { redirect } from 'next/navigation';
import Link from 'next/link';
import { formatCurrency, formatDate, formatTime } from '@/lib/utils';
import { BookingStatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DashboardLayout, EmptyState } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { CalendarDays, Clock } from 'lucide-react';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1ParentBookings, type D1ParentBooking } from '@/lib/bookings/d1-parent-bookings';
import CancelBookingButton from '@/components/booking/cancel-booking-button';

function D1BookingsPage({
  session,
  bookings,
  recurringCreated,
  recurringSkipped,
}: {
  session: Awaited<ReturnType<typeof requireSessionUser>>;
  bookings: D1ParentBooking[];
  recurringCreated: number;
  recurringSkipped: number;
}) {
  const upcoming = bookings.filter((booking) => booking.status === 'confirmed' || booking.status === 'pending');
  const past = bookings.filter((booking) => booking.status === 'completed' || booking.status === 'cancelled');
  return (
    <DashboardLayout title="การจองเรียน" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
      {recurringCreated > 0 && (
        <div className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">
          ✓ สร้างการจองแบบสัปดาห์ละครั้งแล้ว {recurringCreated} คาบ
          {recurringSkipped > 0 ? ` • ข้าม ${recurringSkipped} คาบที่ช่วงเวลาซ้ำ` : ''}
        </div>
      )}
      <div>
        <h2 className="mb-4 text-lg font-bold text-slate-900">กำลังจะมาถึง / รอยืนยัน</h2>
        {upcoming.length === 0 ? (
          <EmptyState icon={<CalendarDays className="h-7 w-7" />} title="ไม่มีการจองที่กำลังจะมาถึง" description="ค้นหาครูพิเศษและจองเรียนได้เลย" action={{ label: 'ค้นหาครู', href: '/explore' }} />
        ) : (
          <div className="space-y-3">
            {upcoming.map((booking) => (
              <Card key={booking.id} hoverable>
                <div className="responsive-card-row">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-3"><h3 className="font-semibold text-gray-900">{booking.studentName}</h3><BookingStatusBadge status={booking.status} /></div>
                    <p className="mt-1 text-sm text-gray-500">{booking.courseTitle} • ครู{booking.teacherName}</p>
                    <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-400"><span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> {formatDate(booking.bookingDate, 'd MMMM yyyy')}</span><span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> {formatTime(booking.startTime)} - {formatTime(booking.endTime)}</span></p>
                  </div>
                  <div className="w-full text-left sm:w-auto sm:text-right">
                    <p className="font-semibold text-pink-700">{formatCurrency(booking.totalPrice)}</p>
                    {booking.status === 'pending' && booking.paymentStatus !== 'awaiting_review' && <Link href={`/bookings/${booking.id}/payment`} className="mt-2 inline-block"><Button size="sm">{booking.paymentStatus === 'paid' ? 'ดูใบเสร็จ' : 'ชำระเงิน'}</Button></Link>}
                    {booking.status === 'pending' && booking.paymentStatus === 'awaiting_review' && <span className="mt-2 block text-xs font-semibold text-sky-700">รอตรวจสอบสลิป</span>}
                    {(booking.status === 'pending' || booking.status === 'confirmed') && <CancelBookingButton bookingId={booking.id} className="mt-2" />}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
      {past.length > 0 && <div className="mt-8"><h2 className="mb-4 text-lg font-bold text-slate-900">ประวัติ</h2><div className="space-y-2">{past.map((booking) => <Card key={booking.id} className="opacity-75"><div className="responsive-card-row"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium">{booking.studentName}</span><BookingStatusBadge status={booking.status} /></div><p className="text-xs text-gray-500">{booking.courseTitle} • {formatDate(booking.bookingDate, 'd MMM yyyy')}</p></div>{booking.status === 'completed' && <Link href={`/bookings/${booking.id}/review`}><Button size="sm" variant="outline">รีวิว</Button></Link>}</div></Card>)}</div></div>}
    </DashboardLayout>
  );
}

export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ recurring?: string; count?: string; skipped?: string }>;
}) {
  const session = await requireSessionUser();
  const params = await searchParams;
  const recurringCreated = Number(params.count) || 0;
  const recurringSkipped = Number(params.skipped) || 0;
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  if (session.role !== 'parent') redirect('/dashboard');
  return <D1BookingsPage session={session} bookings={await listD1ParentBookings(d1, session.uid)} recurringCreated={recurringCreated} recurringSkipped={recurringSkipped} />;
}

export const dynamic = 'force-dynamic';

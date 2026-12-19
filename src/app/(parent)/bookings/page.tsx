import { redirect } from 'next/navigation';
import Link from 'next/link';
import { formatCurrency, formatDate, formatTime } from '@/lib/utils';
import { BookingStatusBadge, Badge } from '@/components/ui/badge';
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
  if (d1) {
    if (session.role !== 'parent') redirect('/dashboard');
    return <D1BookingsPage session={session} bookings={await listD1ParentBookings(d1, session.uid)} recurringCreated={recurringCreated} recurringSkipped={recurringSkipped} />;
  }

  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { FieldValue } = await import('firebase-admin/firestore');
  const { requireRole } = await import('@/lib/auth/guards');
  const db = getServerDb();
  if (!db) return redirect('/login');
  const parentId = session.uid;

  const bookingsSnap = await db.collection(COLLECTIONS.BOOKINGS)
    .where('parentId', '==', parentId)
    .orderBy('bookingDate', 'desc')
    .get();

  const bookings = bookingsSnap.docs.map((doc: any) => ({ id: doc.id, ...doc.data() }));

  // ดึง payment ของผู้ปกครองเพื่อแสดงสถานะการชำระเงิน
  const paymentsSnap = await db.collection(COLLECTIONS.PAYMENTS)
    .where('parentId', '==', parentId)
    .get();
  const paymentsByBooking = new Map<string, any>();
  paymentsSnap.docs.forEach((doc: any) => {
    const p = { id: doc.id, ...doc.data() };
    if (!paymentsByBooking.has(p.bookingId)) paymentsByBooking.set(p.bookingId, p);
  });

  const upcoming = bookings.filter((b: any) => b.status === 'confirmed' || b.status === 'pending');
  const past = bookings.filter((b: any) => b.status === 'completed' || b.status === 'cancelled');

  return (
    <DashboardLayout
      title="การจองเรียน"
      navItems={PARENT_NAV_ITEMS}
      role="parent"
      userName={session.displayName || 'ผู้ปกครอง'}
    >
      {params.recurring === 'created' && recurringCreated > 0 && (
        <div className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <p className="text-sm font-bold text-emerald-800">
            ✓ สร้างการจองแบบสัปดาห์ละครั้งแล้ว {recurringCreated} คาบ
          </p>
          <p className="mt-1 text-xs text-emerald-700">
            กรุณาชำระเงินแต่ละคาบด้านล่างเพื่อยืนยันกับครู
            {recurringSkipped > 0
              ? ` • มีอีก ${recurringSkipped} คาบที่ช่วงเวลาซ้ำจึงถูกข้าม`
              : ''}
          </p>
        </div>
      )}

      <div>
        <h2 className="mb-4 text-lg font-bold text-slate-900">กำลังจะมาถึง / รอยืนยัน</h2>
        {upcoming.length === 0 ? (
          <EmptyState
            icon={<CalendarDays className="h-7 w-7" />}
            title="ไม่มีการจองที่กำลังจะมาถึง"
            description="ค้นหาครูพิเศษและจองเรียนได้เลย"
            action={{ label: 'ค้นหาครู', href: '/explore' }}
          />
        ) : (
          <div className="space-y-3">
            {upcoming.map((b: any) => (
              <Card key={b.id} hoverable>
                <div className="responsive-card-row">
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-3">
                      <h3 className="font-semibold text-gray-900">{b.studentName}</h3>
                      <BookingStatusBadge status={b.status} />
                      {b.dispute?.status === 'open' && <Badge variant="danger" dot>ข้อพิพาท</Badge>}
                      {b.lateReschedule === true && b.status !== 'completed' && <Badge variant="warning" dot>เลื่อนสาย</Badge>}
                    </div>
                    <p className="mt-1 text-sm text-gray-500">
                      {b.courseTitle} • ครู{b.teacherName}
                    </p>
                    <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-400">
                      <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> {formatDate(b.bookingDate, 'd MMMM yyyy')}</span>
                      <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> {formatTime(b.startTime)} - {formatTime(b.endTime)}</span>
                    </p>
                  </div>
                  <div className="w-full text-left sm:w-auto sm:text-right">
                    <p className="font-semibold text-pink-700">{formatCurrency(b.totalPrice)}</p>
                    {b.status === 'pending' && (
                      <div className="mt-2 flex flex-col gap-2 sm:items-end">
                        {paymentsByBooking.get(b.id)?.status === 'awaiting_review' ? (
                          <span className="text-xs font-semibold text-sky-700">รอตรวจสอบสลิป</span>
                        ) : (
                          <Link href={`/bookings/${b.id}/payment`} className="w-full sm:w-auto">
                            <Button size="sm" className="w-full sm:w-auto">
                              {paymentsByBooking.get(b.id)?.status === 'paid' ? 'ดูใบเสร็จ' : 'ชำระเงิน'}
                            </Button>
                          </Link>
                        )}
                        <form action={async () => {
                          'use server';
                          const dbRef = getServerDb();
                          if (!dbRef) return;
                          const current = (await requireRole(['parent'])).session;
                          const bookingRef = dbRef.collection(COLLECTIONS.BOOKINGS).doc(b.id);
                          const currentBooking = await bookingRef.get();
                          if (!currentBooking.exists || currentBooking.data()?.parentId !== current.uid || currentBooking.data()?.status !== 'pending') return;
                          const paymentsSnap = await dbRef.collection(COLLECTIONS.PAYMENTS)
                            .where('bookingId', '==', b.id)
                            .get();
                          const batch = dbRef.batch();
                          batch.update(bookingRef, {
                            status: 'cancelled',
                            updatedAt: FieldValue.serverTimestamp(),
                          });
                          paymentsSnap.docs.forEach((paymentDoc) => {
                            // ยกเลิกทั้ง pending และ awaiting_review — ผู้ปกครองยกเลิก
                            // การจองได้ก่อน Admin อนุมัติสลิป ไม่เช่นนั้นสลิปค้างตรวจได้
                            if (paymentDoc.data()?.status === 'pending' || paymentDoc.data()?.status === 'awaiting_review') {
                              batch.update(paymentDoc.ref, {
                                status: 'cancelled',
                                note: 'booking_cancelled',
                                updatedAt: FieldValue.serverTimestamp(),
                              });
                            }
                          });
                          await batch.commit();
                        }}>
                          <Button type="submit" size="sm" variant="outline" className="w-full border-rose-300 text-rose-600 sm:w-auto">
                            ยกเลิก
                          </Button>
                        </form>
                      </div>
                    )}
                    {b.status === 'confirmed' && (
                      <div className="mt-2 flex flex-col gap-2 sm:items-end">
                        {b.dispute?.status === 'open' ? (
                          <span className="text-xs font-semibold text-rose-600">รอแอดมินตัดสินข้อพิพาท</span>
                        ) : (
                          <Link href={`/bookings/${b.id}`} className="w-full sm:w-auto">
                            <Button size="sm" variant="outline" className="w-full sm:w-auto">
                              เลื่อนคาบ / จัดการ
                            </Button>
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {past.length > 0 && (
        <div className="mt-8">
          <h2 className="mb-4 text-lg font-bold text-slate-900">ประวัติ</h2>
          <div className="space-y-2">
            {past.map((b: any) => (
              <Card key={b.id} className="opacity-75">
                <div className="responsive-card-row">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm">{b.studentName}</span>
                      <BookingStatusBadge status={b.status} />
                    </div>
                    <p className="text-xs text-gray-500">
                      {b.courseTitle} • {formatDate(b.bookingDate, 'd MMM yyyy')}
                    </p>
                  </div>
                  {b.status === 'completed' && (
                    <Link href={`/bookings/${b.id}/review`} className="w-full sm:w-auto">
                      <Button size="sm" variant="outline" className="w-full sm:w-auto">รีวิว</Button>
                    </Link>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

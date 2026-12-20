import { redirect } from 'next/navigation';
import { requireSessionUser } from '@/lib/auth/session';
import { hoursUntilSession } from '@/lib/booking-policy';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1BookingDetails, listD1BookingRescheduleSlots } from '@/lib/bookings/d1-booking-detail';
import { D1BookingDetailsPage } from '@/components/booking/d1-booking-details';

// /sessions/[id] — รายละเอียดคลาสฝั่งครู (คู่ของ /bookings/[id] ฝั่งผู้ปกครอง)
// ครูจัดการคลาสของตัวเองได้ครบ: เลื่อนคาบ / เปิดข้อพิพาท / ยกเลิก / ทักผู้ปกครอง
export default async function TeacherSessionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
  const { id: bookingId } = await params;
  const booking = await getD1BookingDetails(d1, { bookingId, uid: session.uid, role: 'teacher' });
  if (!booking) return redirect('/attendance');
  const disputeOpen = booking.dispute?.status === 'open';
  const canReschedule = (booking.status === 'confirmed' || booking.status === 'pending') && !disputeOpen
    && (hoursUntilSession(booking.bookingDate, booking.startTime) || 0) > 0;
  const slots = canReschedule ? await listD1BookingRescheduleSlots(d1, booking) : [];
  return <D1BookingDetailsPage booking={booking} role="teacher" userName={session.displayName || 'คุณครู'} rescheduleSlots={slots} />;
}

export const dynamic = 'force-dynamic';

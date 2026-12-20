import { redirect } from 'next/navigation';
import { requireSessionUser } from '@/lib/auth/session';
import { hoursUntilSession } from '@/lib/booking-policy';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1BookingDetails, listD1BookingRescheduleSlots } from '@/lib/bookings/d1-booking-detail';
import { D1BookingDetailsPage } from '@/components/booking/d1-booking-details';

export default async function BookingDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSessionUser();
  const { id: bookingId } = await params;
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  if (session.role !== 'parent') redirect(session.role === 'admin' ? '/admin/dashboard' : '/dashboard');
  const booking = await getD1BookingDetails(d1, { bookingId, uid: session.uid, role: 'parent' });
  if (!booking) return redirect('/bookings');
  const disputeOpen = booking.dispute?.status === 'open';
  const canReschedule = (booking.status === 'confirmed' || booking.status === 'pending') && !disputeOpen
    && (hoursUntilSession(booking.bookingDate, booking.startTime) || 0) > 0;
  const slots = canReschedule ? await listD1BookingRescheduleSlots(d1, booking) : [];
  return <D1BookingDetailsPage booking={booking} role="parent" userName={session.displayName || 'ผู้ปกครอง'} rescheduleSlots={slots} />;
}

export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { rescheduleD1Booking } from '@/lib/bookings/d1-lifecycle';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

// POST /api/bookings/[id]/reschedule { slot: { scheduleId, date, startTime, endTime } }
// parent หรือ teacher ที่เป็นคู่สัญญาเรียกได้เอง — ไม่ต้องผ่านแอดมิน
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  sweepRateLimitBuckets();
  const limit = checkRateLimit(`booking_reschedule:${session.uid}`, 15, 10 * 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: 'rate_limited' }, {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil(limit.resetAfterMs / 1000)) },
    });
  }

  const d1 = getSessionDatabase();
  if (d1) {
    if (request.headers.get('Origin') !== new URL(request.url).origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
    if (session.role !== 'parent' && session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    const { id } = await params;
    const body = await request.json().catch(() => ({})) as { slot?: { scheduleId?: string; date?: string; startTime?: string; endTime?: string } };
    const slot = body.slot;
    if (!slot || !slot.scheduleId || !slot.date || !slot.startTime || !slot.endTime) {
      return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
    }
    const result = await rescheduleD1Booking(d1 as unknown as D1BookingDatabase, {
      bookingId: id, uid: session.uid, actorRole: session.role,
      slot: { scheduleId: String(slot.scheduleId), date: String(slot.date), startTime: String(slot.startTime), endTime: String(slot.endTime) },
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === 'forbidden' ? 403 : result.error === 'not_found' ? 404 : 409 });
    return NextResponse.json({ ok: true, late: result.late, rescheduleCount: result.rescheduleCount });
  }

  const { getServerDb } = await import('@/lib/firebase/server');
  const { rescheduleBooking } = await import('@/lib/booking-actions');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const { id } = await params;
  const body = await request.json().catch(() => ({})) as {
    slot?: { scheduleId?: string; date?: string; startTime?: string; endTime?: string };
  };
  const slot = body.slot || {};
  if (!slot.scheduleId || !slot.date || !slot.startTime || !slot.endTime) {
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  }

  const userSnap = await db.collection('users').doc(session.uid).get();
  const role = userSnap.data()?.role === 'teacher' ? 'teacher' : 'parent';

  const result = await rescheduleBooking(db, {
    bookingId: id,
    uid: session.uid,
    actorRole: role as 'parent' | 'teacher',
    slot: {
      scheduleId: String(slot.scheduleId),
      date: String(slot.date),
      startTime: String(slot.startTime),
      endTime: String(slot.endTime),
    },
  });
  if (!result.ok) {
    const status = result.error === 'forbidden' || result.error === 'not_found' ? 403 : 409;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json({ ok: true });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

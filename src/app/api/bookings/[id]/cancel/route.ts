import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { cancelD1Booking } from '@/lib/bookings/d1-lifecycle';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

// POST /api/bookings/[id]/cancel { reason? } — ยกเลิก self-service, เงินคืนเข้าวอลเล็ต
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (d1) {
    if (request.headers.get('Origin') !== new URL(request.url).origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
    const body = await request.json().catch(() => ({})) as { reason?: string };
    const result = await cancelD1Booking(d1 as unknown as D1BookingDatabase, {
      bookingId: (await params).id,
      uid: session.uid,
      actorRole: session.role === 'teacher' ? 'teacher' : 'parent',
      reason: typeof body.reason === 'string' ? body.reason : undefined,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === 'forbidden' || result.error === 'not_found' ? 403 : 409 });
    return NextResponse.json({ ok: true, refundedSatang: result.refundedSatang || 0, refundedCredits: result.refundedCredits || 0,
      refundPending: 'refundPending' in result && result.refundPending === true });
  }

  // 10 ครั้ง / 10 นาที ต่อผู้ใช้ — กันยิงรัวยกเลิกจองเพื่อรีเฟรชเครดิต (fail-open ถ้า limiter พัง)
  sweepRateLimitBuckets();
  const limit = checkRateLimit(`booking_cancel:${session.uid}`, 10, 10 * 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: 'rate_limited' }, {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil(limit.resetAfterMs / 1000)) },
    });
  }

  const { getServerDb } = await import('@/lib/firebase/server');
  const { cancelBooking } = await import('@/lib/booking-actions');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const { id } = await params;
  const body = await request.json().catch(() => ({})) as { reason?: string };
  const userSnap = await db.collection('users').doc(session.uid).get();
  const role = userSnap.data()?.role === 'teacher' ? 'teacher' : 'parent';

  const result = await cancelBooking(db, {
    bookingId: id,
    uid: session.uid,
    actorRole: role as 'parent' | 'teacher',
    reason: typeof body.reason === 'string' ? body.reason.slice(0, 500) : undefined,
  });
  if (!result.ok) {
    const status = result.error === 'forbidden' || result.error === 'not_found' ? 403 : 409;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json({ ok: true, refunded: result.refunded ?? 0 });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

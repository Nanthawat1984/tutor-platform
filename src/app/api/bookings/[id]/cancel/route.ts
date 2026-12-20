import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { cancelD1Booking } from '@/lib/bookings/d1-lifecycle';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

// POST /api/bookings/[id]/cancel { reason? } — ยกเลิก self-service, เงินคืนเข้าวอลเล็ต
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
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

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

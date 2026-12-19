import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { resolveD1BookingDispute } from '@/lib/bookings/d1-dispute-resolution';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const outcome = body.outcome === 'refund_full' || body.outcome === 'refund_half' || body.outcome === 'no_refund'
    ? body.outcome : null;
  if (!outcome) return NextResponse.json({ error: 'invalid_outcome' }, { status: 400 });
  const result = await resolveD1BookingDispute(
    getSessionDatabase() as unknown as D1BookingDatabase,
    { bookingId: (await params).id, adminId: session.uid, outcome, note: typeof body.note === 'string' ? body.note : undefined },
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === 'forbidden' ? 403 : 409 });
  return NextResponse.json({ ok: true, refundedSatang: result.refundedSatang || 0,
    refundPending: 'refundPending' in result && result.refundPending === true });
}

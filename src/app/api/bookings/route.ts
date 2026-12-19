import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { createD1Booking, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

const noStore = { 'Cache-Control': 'private, no-store' };

export async function POST(request: NextRequest) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: noStore });
  if (session.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: noStore });
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403, headers: noStore });
  }
  const db = getSessionDatabase();
  const body = await request.json().catch(() => null);
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });
  const result = await createD1Booking(db as unknown as D1BookingDatabase, {
    ...(body && typeof body === 'object' ? body : {}),
    parentId: session.uid,
  });
  if (!result.ok) {
    const status = result.error === 'invalid_slot' ? 400 : 409;
    return NextResponse.json({ error: result.error }, { status, headers: noStore });
  }
  return NextResponse.json(result, { status: 201, headers: noStore });
}

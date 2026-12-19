import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { markD1Attendance, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

export async function POST(request: NextRequest) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const status = body.status;
  if (status !== 'present' && status !== 'absent' && status !== 'late' && status !== 'excused' && status !== 'pending') {
    return NextResponse.json({ error: 'invalid_status' }, { status: 400 });
  }
  const result = await markD1Attendance(getSessionDatabase() as unknown as D1BookingDatabase, {
    bookingId: String(body.bookingId || ''),
    teacherId: session.uid,
    sessionDate: String(body.sessionDate || ''),
    status,
    notes: typeof body.notes === 'string' ? body.notes.slice(0, 1000) : null,
  });
  if (!result.ok) return NextResponse.json({ error: result.error || 'attendance_failed' }, { status: 409 });
  return NextResponse.json({ ok: true });
}

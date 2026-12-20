import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { createD1RecurringBookings, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

// POST /api/bookings/recurring { courseId, studentId, dates: [{date,startTime,endTime}], notes? }
// Creates up to 8 weekly bookings in one transaction after validating every
// slot against the teacher schedule (same guards as single booking).
// Each booking pays separately (existing payment flow per booking).
export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (session.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  const body = await request.json().catch(() => ({})) as {
    courseId?: string; studentId?: string; dates?: { date: string; startTime: string; endTime: string }[]; notes?: string;
  };
  const courseId = String(body.courseId || '').trim();
  const studentId = String(body.studentId || '').trim();
  const dates = Array.isArray(body.dates) ? body.dates.slice(0, 8) : [];
  if (!courseId || !studentId || dates.length === 0) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  if (dates.some((slot) => !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(slot.date || '') || !/^[0-9]{2}:[0-9]{2}$/.test(slot.startTime || '') || !/^[0-9]{2}:[0-9]{2}$/.test(slot.endTime || ''))) {
    return NextResponse.json({ error: 'invalid_slot' }, { status: 400 });
  }
  const result = await createD1RecurringBookings(d1 as unknown as D1BookingDatabase, {
    courseId, parentId: session.uid, studentId, dates, notes: body.notes?.slice(0, 500) || null,
  });
  return NextResponse.json({ ok: true, ...result });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

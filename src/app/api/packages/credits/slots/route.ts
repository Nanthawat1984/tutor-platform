import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1BookingFormData } from '@/lib/bookings/d1-booking-form';
import { buildAvailableBookingSlots } from '@/lib/booking/availability';

function getBangkokDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addBookingDays(value: string, days: number): string {
  const date = new Date(`${value}T12:00:00+07:00`);
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

// GET /api/packages/credits/slots?purchaseId= — ช่วงเวลาที่จองได้ด้วยเครดิตแพ็กเกจนี้
export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    const purchaseId = new URL(request.url).searchParams.get('purchaseId') || '';
    if (!purchaseId) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
    const purchase = await d1.prepare(`
      SELECT id, course_id AS courseId, sessions_remaining AS remaining
      FROM package_purchases
      WHERE id = ? AND parent_id = ? AND status = 'active' AND sessions_remaining > 0
    `).bind(purchaseId, session.uid).first() as { id?: string; courseId?: string; remaining?: number } | null;
    if (!purchase?.id || !purchase.courseId) return NextResponse.json({ error: 'insufficient_credit' }, { status: 409 });
    const fromDate = getBangkokDateString();
    const daysAhead = 60;
    const data = await getD1BookingFormData(d1, session.uid, purchase.courseId, fromDate, addBookingDays(fromDate, daysAhead));
    if (!data) return NextResponse.json({ error: 'course_not_found' }, { status: 404 });
    const slots = buildAvailableBookingSlots({
      schedules: data.schedules,
      bookings: data.bookings,
      courseDurationMinutes: data.course.durationMinutes,
      fromDate,
      daysAhead,
    });
    return NextResponse.json({ ok: true, remaining: Number(purchase.remaining || 0), slots: slots.slice(0, 200) });
  }

  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { slotOptionsForPurchase } = await import('@/lib/packages');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const purchaseId = new URL(request.url).searchParams.get('purchaseId') || '';
  if (!purchaseId) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  const purchaseSnap = await db.collection(COLLECTIONS.PACKAGE_PURCHASES).doc(purchaseId).get();
  if (!purchaseSnap.exists) return NextResponse.json({ error: 'purchase_not_found' }, { status: 404 });
  const purchase = { id: purchaseSnap.id, ...purchaseSnap.data() } as any;
  if (purchase.parentId !== session.uid) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (purchase.status !== 'active' || Number(purchase.sessionsRemaining) < 1) {
    return NextResponse.json({ error: 'insufficient_credit' }, { status: 409 });
  }

  const slots = await slotOptionsForPurchase(db, purchase, getBangkokDateString(), 60);
  return NextResponse.json({
    ok: true,
    remaining: Number(purchase.sessionsRemaining) || 0,
    slots: slots.slice(0, 200),
  });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

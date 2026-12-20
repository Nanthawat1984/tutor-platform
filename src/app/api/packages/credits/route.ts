import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1PackageCredits, consumeD1PackageCredit } from '@/lib/d1-package-credits';
import { createD1Booking, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

// GET /api/packages/credits — เครดิตแพ็กเกจคงเหลือของฉัน (+slot ว่างสำหรับจองต่อ)
export async function GET() {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (session.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  return NextResponse.json({ ok: true, items: await listD1PackageCredits(d1 as unknown as D1BookingDatabase, session.uid) });
}

// POST /api/packages/credits { purchaseId, slot: { scheduleId, date, startTime, endTime }, studentId? }
// จองด้วยเครดิตแพ็กเกจ — ไม่สร้าง payment ใหม่, หักเครดิต 1 ครั้ง, booking=confirmed ทันที
export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (session.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const body = await request.json().catch(() => ({})) as {
    purchaseId?: string; slot?: { date?: string; startTime?: string; endTime?: string }; studentId?: string;
  };
  const purchaseId = String(body.purchaseId || '').trim();
  const slot = body.slot || {};
  if (!purchaseId || !slot.date || !slot.startTime || !slot.endTime) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  const purchase = await d1.prepare(`
    SELECT id, course_id AS courseId, student_id AS studentId, sessions_remaining AS remaining
    FROM package_purchases WHERE id = ? AND parent_id = ? AND status = 'active' AND sessions_remaining > 0
  `).bind(purchaseId, session.uid).first() as { id?: string; courseId?: string; studentId?: string | null; remaining?: number } | null;
  if (!purchase?.id || !purchase.courseId) return NextResponse.json({ error: 'insufficient_credit' }, { status: 409 });
  const studentId = String(body.studentId || purchase.studentId || '');
  if (purchase.studentId && purchase.studentId !== studentId) return NextResponse.json({ error: 'student_mismatch' }, { status: 403 });
  const booking = await createD1Booking(d1 as unknown as D1BookingDatabase, {
    courseId: purchase.courseId, parentId: session.uid, studentId,
    bookingDate: slot.date, startTime: slot.startTime, endTime: slot.endTime,
    notes: 'จองด้วยเครดิตแพ็กเกจ',
  });
  if (!booking.ok || !booking.booking) return NextResponse.json({ error: booking.ok ? 'slot_unavailable' : booking.error }, { status: 409 });
  await d1.prepare(`
    UPDATE bookings SET status = 'confirmed', package_purchase_id = ?, paid_with_credit = 1, total_price_satang = 0
    WHERE id = ?
  `).bind(purchaseId, booking.booking.id).run();
  const consumed = await consumeD1PackageCredit(d1 as unknown as D1BookingDatabase, {
    purchaseId, parentId: session.uid, bookingId: booking.booking.id,
  });
  if (!consumed.ok) {
    await d1.prepare(`UPDATE bookings SET status = 'cancelled' WHERE id = ?`).bind(booking.booking.id).run();
    return NextResponse.json({ error: consumed.error }, { status: 409 });
  }
  return NextResponse.json({ ok: true, bookingId: booking.booking.id, remaining: consumed.remaining });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

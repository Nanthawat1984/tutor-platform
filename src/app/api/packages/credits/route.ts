import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import {
  buildAvailableBookingSlots,
  validateBookingSlot,
  type AvailabilityBooking,
  type AvailabilitySchedule,
} from '@/lib/booking/availability';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1PackageCredits, consumeD1PackageCredit } from '@/lib/d1-package-credits';
import { createD1Booking, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

// GET /api/packages/credits — เครดิตแพ็กเกจคงเหลือของฉัน (+slot ว่างสำหรับจองต่อ)
export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    return NextResponse.json({ ok: true, items: await listD1PackageCredits(d1 as unknown as D1BookingDatabase, session.uid) });
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const purchaseId = new URL(request.url).searchParams.get('purchaseId') || '';
  const q = db.collection(COLLECTIONS.PACKAGE_PURCHASES).where('parentId', '==', session.uid);
  const snap = purchaseId
    ? await db.collection(COLLECTIONS.PACKAGE_PURCHASES).doc(purchaseId).get().then((s) => ({ docs: s.exists ? [s] : [] }) as any)
    : await q.limit(50).get();

  const purchases = snap.docs
    .map((d: any) => ({ id: d.id, ...d.data() }))
    .filter((p: any) => !purchaseId || p.parentId === session.uid)
    .sort((a: any, b: any) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));

  return NextResponse.json({
    ok: true,
    items: purchases.map((p: any) => ({
      id: p.id,
      packageId: p.packageId,
      packageTitle: p.packageTitle,
      teacherId: p.teacherId,
      courseId: p.courseId,
      courseTitle: p.courseTitle,
      studentId: p.studentId,
      studentName: p.studentName,
      sessionsTotal: p.sessionsTotal,
      sessionsUsed: p.sessionsUsed,
      sessionsRemaining: p.sessionsRemaining,
      status: p.status,
    })),
  });
}

// POST /api/packages/credits { purchaseId, slot: { scheduleId, date, startTime, endTime }, studentId? }
// จองด้วยเครดิตแพ็กเกจ — ไม่สร้าง payment ใหม่, หักเครดิต 1 ครั้ง, booking=confirmed ทันที
export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (d1) {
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
  const { getServerDb } = await import('@/lib/firebase/server');
  const { FieldValue } = await import('firebase-admin/firestore');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { consumePackageCredit } = await import('@/lib/packages');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const body = await request.json().catch(() => ({})) as {
    purchaseId?: string; slot?: { scheduleId?: string; date?: string; startTime?: string; endTime?: string }; studentId?: string;
  };
  const purchaseId = String(body.purchaseId || '').trim();
  const slot = body.slot || {};
  if (!purchaseId || !slot.scheduleId || !slot.date || !slot.startTime || !slot.endTime) {
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  }

  const purchaseSnap = await db.collection(COLLECTIONS.PACKAGE_PURCHASES).doc(purchaseId).get();
  if (!purchaseSnap.exists) return NextResponse.json({ error: 'purchase_not_found' }, { status: 404 });
  const purchase = { id: purchaseSnap.id, ...purchaseSnap.data() } as any;
  if (purchase.parentId !== session.uid) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (purchase.status !== 'active' || Number(purchase.sessionsRemaining) < 1) {
    return NextResponse.json({ error: 'insufficient_credit' }, { status: 409 });
  }

  const courseSnap = await db.collection(COLLECTIONS.COURSES).doc(purchase.courseId).get();
  if (!courseSnap.exists) return NextResponse.json({ error: 'course_not_found' }, { status: 404 });
  const course = { id: courseSnap.id, ...courseSnap.data() } as any;
  if (course.isActive !== true) return NextResponse.json({ error: 'course_inactive' }, { status: 409 });

  const scheduleSnap = await db.collection(COLLECTIONS.SCHEDULES).doc(String(slot.scheduleId)).get();
  const schedule = scheduleSnap.exists
    ? ({ id: scheduleSnap.id, ...scheduleSnap.data() } as AvailabilitySchedule)
    : null;
  if (!schedule || schedule.courseId !== purchase.courseId) {
    return NextResponse.json({ error: 'slot_unavailable' }, { status: 409 });
  }

  const conflictsSnap = await db.collection(COLLECTIONS.BOOKINGS)
    .where('teacherId', '==', purchase.teacherId)
    .where('bookingDate', '==', slot.date)
    .where('status', 'in', ['pending', 'confirmed'])
    .get();
  const validation = validateBookingSlot({
    schedule,
    bookingDate: String(slot.date),
    startTime: String(slot.startTime),
    endTime: String(slot.endTime),
    courseDurationMinutes: Number(course.durationMinutes) || 0,
    bookings: conflictsSnap.docs.map((d: any) => d.data() as AvailabilityBooking),
  });
  if (!validation.ok) {
    return NextResponse.json(
      { error: validation.reason === 'booking_conflict' ? 'booking_conflict' : 'slot_unavailable' },
      { status: 409 },
    );
  }

  // นักเรียน: ใช้คนเดียวกับตอนซื้อ หรือลูกคนอื่นของบ้านเดียวกันก็ได้
  let studentId: string | null = purchase.studentId || null;
  let studentName = purchase.studentName || '';
  if (body.studentId && body.studentId !== purchase.studentId) {
    const stSnap = await db.collection(COLLECTIONS.STUDENTS).doc(String(body.studentId)).get();
    const st = stSnap.exists ? stSnap.data() as any : null;
    if (!st || st.parentId !== session.uid) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    studentId = stSnap.id;
    studentName = st.name;
  }

  // สร้าง booking (confirmed ทันที — จ่ายแล้วตอนซื้อแพ็กเกจ)
  const bookingRef = db.collection(COLLECTIONS.BOOKINGS).doc();
  await bookingRef.set({
    courseId: purchase.courseId,
    courseTitle: purchase.courseTitle,
    teacherId: purchase.teacherId,
    teacherName: course.teacherName || purchase.teacherId,
    parentId: session.uid,
    parentName: session.displayName,
    studentId,
    studentName,
    studentLevel: null,
    bookingDate: validation.slot.date,
    startTime: validation.slot.startTime,
    endTime: validation.slot.endTime,
    totalPrice: 0,
    notes: `จองด้วยเครดิตแพ็กเกจ ${purchase.packageTitle}`,
    status: 'confirmed',
    packagePurchaseId: purchase.id,
    paidWithCredit: true,
    creditReleased: false,
    rescheduleCount: 0,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const consumed = await consumePackageCredit(db, purchase.id, bookingRef.id);
  if (!consumed.ok) {
    // rollback booking กันค้าง
    await bookingRef.update({ status: 'cancelled', notes: 'credit_consume_failed', updatedAt: FieldValue.serverTimestamp() });
    return NextResponse.json({ error: consumed.reason || 'consume_failed' }, { status: 409 });
  }

  await db.collection(COLLECTIONS.NOTIFICATIONS).add({
    userId: purchase.teacherId,
    type: 'booking',
    title: 'มีการจองด้วยแพ็กเกจ',
    body: `${studentName} จอง ${purchase.courseTitle} วันที่ ${validation.slot.date} ${validation.slot.startTime}-${validation.slot.endTime} น. (เครดิตแพ็กเกจ เหลือ ${consumed.remaining} ครั้ง)`,
    data: { bookingId: bookingRef.id, purchaseId: purchase.id },
    isRead: false,
    createdAt: FieldValue.serverTimestamp(),
  });

  return NextResponse.json({ ok: true, bookingId: bookingRef.id, remaining: consumed.remaining });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

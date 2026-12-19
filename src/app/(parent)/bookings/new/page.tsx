import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Select, Textarea } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { StudentPicker } from '@/components/booking/student-picker';
import { RecurringBookingForm } from '@/components/booking/recurring-booking-form';
import { COLLECTIONS } from '@/types/firestore';
import { formatCurrency } from '@/lib/utils';
import { Users } from 'lucide-react';
import { requireSessionUser, type SessionUser } from '@/lib/auth/session';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import { requireRole } from '@/lib/auth/guards';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1BookingFormData } from '@/lib/bookings/d1-booking-form';
import { createD1Booking, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';
import {
  buildAvailableBookingSlots,
  validateBookingSlot,
  type AvailabilityBooking,
  type AvailabilitySchedule,
} from '@/lib/booking/availability';

class BookingSlotError extends Error {
  constructor(public readonly code: 'slot_unavailable' | 'booking_conflict' | 'student' | 'trial_used' | 'coupon_invalid') {
    super(code);
    this.name = 'BookingSlotError';
  }
}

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

function formatSlotLabel(date: string, startTime: string, endTime: string): string {
  const formattedDate = new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${date}T12:00:00+07:00`));
  return `${formattedDate} เวลา ${startTime} - ${endTime} น.`;
}

function addBookingDays(value: string, days: number): string {
  const date = new Date(value + 'T12:00:00+07:00');
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

async function D1NewBookingPage({
  db,
  session,
  courseId,
  params,
  isRecurringMode,
}: {
  db: D1SessionDatabase;
  session: SessionUser;
  courseId: string;
  params: { course_id?: string; error?: string; mode?: string };
  isRecurringMode: boolean;
}) {
  if (isRecurringMode) {
    return (
      <main className="mx-auto max-w-3xl space-y-4 px-5 py-10">
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">การจองรายสัปดาห์กำลังเตรียมใช้งาน</h2>
          <p className="text-sm text-slate-600">ขณะนี้ D1 รองรับการจองครั้งเดียว กรุณาเลือกโหมดจองครั้งเดียว</p>
          <Link href={"/bookings/new?course_id=" + encodeURIComponent(courseId)} className="font-semibold text-pink-700 hover:underline">กลับไปจองครั้งเดียว</Link>
        </Card>
      </main>
    );
  }

  const fromDate = getBangkokDateString();
  const data = await getD1BookingFormData(db, session.uid, courseId, fromDate, addBookingDays(fromDate, 90));
  if (!data) {
    return (
      <main className="mx-auto max-w-3xl px-5 py-10">
        <Card className="space-y-3 text-center">
          <p className="text-slate-600">ไม่พบคอร์สเรียนหรือคอร์สนี้ยังไม่เปิดรับจอง</p>
          <Link href="/explore" className="font-semibold text-pink-700 hover:underline">กลับไปค้นหาครู</Link>
        </Card>
      </main>
    );
  }

  const availableSlots = buildAvailableBookingSlots({
    schedules: data.schedules,
    bookings: data.bookings,
    courseDurationMinutes: data.course.durationMinutes,
    fromDate,
    daysAhead: 90,
  });
  const slotOptions = [
    { value: '', label: '-- เลือกวันและเวลาที่ครูเปิดไว้ --' },
    ...availableSlots.map((slot) => ({ value: JSON.stringify(slot), label: formatSlotLabel(slot.date, slot.startTime, slot.endTime) })),
  ];

  async function createD1BookingAction(formData: FormData) {
    'use server';
    const current = await requireSessionUser();
    const currentDb = getSessionDatabase();
    if (!currentDb || current.role !== 'parent' || current.uid !== session.uid) return;
    const rawSlot = String(formData.get('schedule_slot') || '');
    const studentId = String(formData.get('student_id') || '').trim();
    let slot: { date: string; startTime: string; endTime: string } | null = null;
    try {
      const value = JSON.parse(rawSlot) as Record<string, unknown>;
      if (typeof value.date === 'string' && typeof value.startTime === 'string' && typeof value.endTime === 'string') {
        slot = { date: value.date, startTime: value.startTime, endTime: value.endTime };
      }
    } catch {
      slot = null;
    }
    const errorPath = (code: string) => redirect('/bookings/new?course_id=' + encodeURIComponent(courseId) + '&error=' + encodeURIComponent(code));
    if (!slot || !studentId) {
      errorPath('invalid_input');
      return;
    }
    const result = await createD1Booking(currentDb as unknown as D1BookingDatabase, {
      courseId,
      parentId: current.uid,
      studentId,
      bookingDate: slot?.date,
      startTime: slot?.startTime,
      endTime: slot?.endTime,
      notes: typeof formData.get('notes') === 'string' ? String(formData.get('notes')).slice(0, 500) : null,
    });
    if (!result.ok || !result.booking) {
      errorPath(result.ok ? 'slot_unavailable' : (result.error || 'slot_unavailable'));
      return;
    }
    redirect('/bookings/' + result.booking.id + '/payment');
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-5 py-10">
      <Card className="mb-6">
        <h2 className="font-semibold text-gray-900">{data.course.title}</h2>
        <p className="text-sm text-gray-500">ครู{data.course.teacherName} • {data.course.subjectName} • ระดับ {data.course.level}</p>
        <p className="text-sm font-semibold text-pink-700">{formatCurrency(data.course.pricePerSession)} / เซสชัน</p>
      </Card>
      <form action={createD1BookingAction} className="space-y-6">
        <Card className="space-y-4">
          <h3 className="font-semibold text-gray-900">ข้อมูลนักเรียน</h3>
          <StudentPicker students={data.students.map((student) => ({ ...student, level: student.level ?? undefined }))} />
        </Card>
        <Card className="space-y-4">
          <Select label="เลือกช่วงเวลาที่ครูเปิดไว้" name="schedule_slot" options={slotOptions} required disabled={availableSlots.length === 0} />
          <Textarea label="หมายเหตุถึงครู (ถ้ามี)" name="notes" placeholder="เช่น ต้องการเน้นเรื่อง..." />
          {params.error && <p role="alert" className="text-sm text-rose-700">ช่วงเวลาหรือข้อมูลนักเรียนไม่พร้อม กรุณาเลือกใหม่</p>}
          <Button type="submit" disabled={availableSlots.length === 0}>ไปหน้าชำระเงิน</Button>
        </Card>
      </form>
    </main>
  );
}

export default async function NewBookingPage({
  searchParams,
}: {
  searchParams: Promise<{ course_id?: string; error?: string; mode?: string }>;
}) {
  const session = await requireSessionUser();
  const params = await searchParams;
  const courseId = params.course_id;
  const isRecurringMode = params.mode === 'recurring';

  if (!courseId) redirect('/explore');
  const resolvedCourseId = String(courseId);
  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'parent') redirect('/dashboard');
    return <D1NewBookingPage db={d1} session={session} courseId={resolvedCourseId} params={params} isRecurringMode={isRecurringMode} />;
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const db = getServerDb();
  if (!db) return redirect('/login');
  const { DashboardLayout } = await import('@/components/layout/dashboard');
  const userId = session.uid;
  const parentId = session.uid;

  const courseSnap = await db.collection(COLLECTIONS.COURSES).doc(resolvedCourseId).get();

  if (!courseSnap.exists) {
    return (
      <DashboardLayout title="จองเรียน" navItems={PARENT_NAV_ITEMS} role="parent"      userName={session.displayName || 'ผู้ปกครอง'}>
        <div className="text-center py-12">
          <p className="text-gray-500">ไม่พบคอร์สเรียน</p>
          <a href="/explore" className="text-pink-600 hover:underline">กลับไปค้นหาครู</a>
        </div>
      </DashboardLayout>
    );
  }

  const course = { id: courseSnap.id, ...courseSnap.data() } as any;
  const courseTeacherId = String(course.teacherId || '');

  const schedulesSnap = await db.collection(COLLECTIONS.SCHEDULES)
    .where('courseId', '==', resolvedCourseId)
    .get();
  const schedules = schedulesSnap.docs
    .map((doc: any) => ({ id: doc.id, ...doc.data() }) as AvailabilitySchedule)
    .filter((schedule) => schedule.isActive === true);

  const teacherBookingsSnap = await db.collection(COLLECTIONS.BOOKINGS)
    .where('teacherId', '==', courseTeacherId)
    .where('status', 'in', ['pending', 'confirmed'])
    .get();
  const teacherBookings = teacherBookingsSnap.docs
    .map((doc: any) => doc.data() as AvailabilityBooking);

  const availableSlots = buildAvailableBookingSlots({
    schedules,
    bookings: teacherBookings,
    courseDurationMinutes: Number(course.durationMinutes) || 0,
    fromDate: getBangkokDateString(),
    daysAhead: 90,
  });

  const slotOptions = [
    { value: '', label: '-- เลือกวันและเวลาที่ครูเปิดไว้ --' },
    ...availableSlots.map((slot) => ({
      value: JSON.stringify(slot),
      label: formatSlotLabel(slot.date, slot.startTime, slot.endTime),
    })),
  ];

  const studentsSnap = await db.collection(COLLECTIONS.STUDENTS)
    .where('parentId', '==', parentId)
    .get();
  // Serialize to plain objects — Firestore Timestamps (class instances) can't cross
  // the Server → Client component boundary.
  const students = [...studentsSnap.docs]
    .sort((a: any, b: any) => {
      const aCreatedAt = a.data().createdAt?.toMillis?.() || 0;
      const bCreatedAt = b.data().createdAt?.toMillis?.() || 0;
      return aCreatedAt - bCreatedAt;
    })
    .map((doc: any) => {
    const data = doc.data();
    return { id: doc.id, name: data.name, level: data.level };
    });

  async function createBooking(formData: FormData) {
    'use server';
    const { getServerDb } = await import('@/lib/firebase/server');
    const { FieldValue } = await import('firebase-admin/firestore');
    const { createPaymentForBooking } = await import('@/lib/payments/process');
    const dbRef = getServerDb();
    if (!dbRef) return;
    const current = await requireRole(['parent']);
    if (current.session.uid !== userId) return;

    const redirectWithError = (error: string) => {
      redirect(`/bookings/new?course_id=${encodeURIComponent(resolvedCourseId)}&error=${encodeURIComponent(error)}`);
    };

    const rawSlot = String(formData.get('schedule_slot') || '');
    let selectedSlot: { scheduleId: string; date: string; startTime: string; endTime: string } | null = null;
    try {
      const parsed = JSON.parse(rawSlot) as Record<string, unknown>;
      if (
        typeof parsed.scheduleId === 'string' &&
        typeof parsed.date === 'string' &&
        typeof parsed.startTime === 'string' &&
        typeof parsed.endTime === 'string'
      ) {
        selectedSlot = {
          scheduleId: parsed.scheduleId,
          date: parsed.date,
          startTime: parsed.startTime,
          endTime: parsed.endTime,
        };
      }
    } catch {
      // The server-side validation below remains the source of truth.
    }
    if (!selectedSlot) {
      redirectWithError('slot_unavailable');
      return;
    }

    const studentId = formData.get('student_id') as string;
    const isNewStudent = studentId === '__new__';
    if (!studentId) {
      redirectWithError('student');
      return;
    }

    const enteredStudentName = formData.get('student_name') as string;
    const enteredStudentLevel = formData.get('student_level') as string || null;
    const studentRef = isNewStudent
      ? dbRef.collection(COLLECTIONS.STUDENTS).doc()
      : studentId
        ? dbRef.collection(COLLECTIONS.STUDENTS).doc(studentId)
        : null;
    const bookingRef = dbRef.collection(COLLECTIONS.BOOKINGS).doc();
    let bookingForPayment: {
      id: string;
      parentId: string;
      teacherId: string;
      studentName: string;
      courseTitle: string;
      totalPrice: number;
    } | null = null;

    try {
      await dbRef.runTransaction(async (transaction) => {
        const courseRef = dbRef.collection(COLLECTIONS.COURSES).doc(resolvedCourseId);
        const scheduleRef = dbRef.collection(COLLECTIONS.SCHEDULES).doc(selectedSlot!.scheduleId);
        const conflictsQuery = dbRef.collection(COLLECTIONS.BOOKINGS)
          .where('teacherId', '==', courseTeacherId)
          .where('bookingDate', '==', selectedSlot!.date)
          .where('status', 'in', ['pending', 'confirmed']);

        const freshCourseSnap = await transaction.get(courseRef);
        const scheduleSnap = await transaction.get(scheduleRef);
        const conflictsSnap = await transaction.get(conflictsQuery);
        const studentSnap = studentRef && !isNewStudent ? await transaction.get(studentRef) : null;

        const freshCourse = freshCourseSnap.exists
          ? { id: freshCourseSnap.id, ...freshCourseSnap.data() } as any
          : null;
        const schedule = scheduleSnap.exists
          ? { id: scheduleSnap.id, ...scheduleSnap.data() } as AvailabilitySchedule
          : null;

        if (
          !freshCourse ||
          freshCourse.isActive !== true ||
          freshCourse.teacherId !== courseTeacherId ||
          !schedule ||
          schedule.courseId !== resolvedCourseId ||
          schedule.teacherId !== freshCourse.teacherId
        ) {
          throw new BookingSlotError('slot_unavailable');
        }

        const validation = validateBookingSlot({
          schedule,
          bookingDate: selectedSlot!.date,
          startTime: selectedSlot!.startTime,
          endTime: selectedSlot!.endTime,
          courseDurationMinutes: Number(freshCourse.durationMinutes) || 0,
          bookings: conflictsSnap.docs.map((doc: any) => doc.data() as AvailabilityBooking),
        });
        if (!validation.ok) {
          throw new BookingSlotError(validation.reason === 'booking_conflict' ? 'booking_conflict' : 'slot_unavailable');
        }

        let studentName = enteredStudentName;
        let studentLevel = enteredStudentLevel;
        if (studentSnap) {
          const student = studentSnap.exists ? studentSnap.data() as any : null;
          if (!student || student.parentId !== current.session.uid) {
            throw new BookingSlotError('student');
          }
          studentName = student.name;
          studentLevel = student.level || null;
        }

        // ── คลาสทดลอง (เฟส 3): ครั้งเดียวต่อผู้ปกครอง 1 คนต่อครู 1 คน ──
        let isTrial = false;
        let sessionPrice = freshCourse.pricePerSession;
        const wantsTrial = String(formData.get('is_trial') || '') === '1';
        if (wantsTrial) {
          if (freshCourse.trialEnabled !== true || !(Number(freshCourse.trialPrice) > 0)) {
            throw new BookingSlotError('slot_unavailable');
          }
          const priorTrialSnap = await transaction.get(
            dbRef.collection(COLLECTIONS.BOOKINGS)
              .where('parentId', '==', current.session.uid)
              .where('teacherId', '==', freshCourse.teacherId)
              .where('isTrial', '==', true),
          );
          const alreadyUsed = priorTrialSnap.docs.some((d: any) => d.data()?.status !== 'cancelled');
          if (alreadyUsed) throw new BookingSlotError('trial_used');
          isTrial = true;
          sessionPrice = Number(freshCourse.trialPrice);
        }

        if (isNewStudent && studentRef) {
          transaction.create(studentRef, {
            parentId,
            name: studentName,
            level: studentLevel,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }

        transaction.create(bookingRef, {
          courseId: resolvedCourseId,
          courseTitle: freshCourse.title,
          teacherId: freshCourse.teacherId,
          teacherName: freshCourse.teacherName,
          parentId: userId,
          studentId: studentRef?.id || null,
          studentName,
          studentLevel,
          bookingDate: validation.slot.date,
          startTime: validation.slot.startTime,
          endTime: validation.slot.endTime,
          totalPrice: sessionPrice,
          isTrial,
          notes: formData.get('notes') as string || null,
          status: 'pending',
          rescheduleCount: 0,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        bookingForPayment = {
          id: bookingRef.id,
          parentId: userId,
          teacherId: freshCourse.teacherId,
          studentName,
          courseTitle: freshCourse.title,
          totalPrice: sessionPrice,
        };
      });
    } catch (error) {
      if (error instanceof BookingSlotError) {
        redirectWithError(error.code);
        return;
      }
      throw error;
    }

    if (!bookingForPayment) {
      redirectWithError('slot_unavailable');
      return;
    }

    // สร้าง payment record (รอชำระเงิน) — escrow model
    await createPaymentForBooking(dbRef, bookingForPayment);

    redirect(`/bookings/${bookingRef.id}/payment`);
  }

  return (
    <DashboardLayout title="จองเรียน" navItems={PARENT_NAV_ITEMS} role="parent"      userName={session.displayName || 'ผู้ปกครอง'}>
      <div className="mb-4 inline-flex rounded-xl border border-pink-100 bg-white/85 p-1 shadow-card">
        <Link
          href={`/bookings/new?course_id=${encodeURIComponent(resolvedCourseId)}`}
          className={`rounded-lg px-4 py-2 text-sm font-bold transition-all ${isRecurringMode ? 'text-slate-500 hover:text-pink-600' : 'bg-pink-500 text-white shadow-sm'}`}
        >
          จองครั้งเดียว
        </Link>
        <Link
          href={`/bookings/new?course_id=${encodeURIComponent(resolvedCourseId)}&mode=recurring`}
          className={`rounded-lg px-4 py-2 text-sm font-bold transition-all ${isRecurringMode ? 'bg-pink-500 text-white shadow-sm' : 'text-slate-500 hover:text-pink-600'}`}
        >
          จองแบบสัปดาห์ละครั้ง
        </Link>
      </div>

      <Card className="mb-6">
        <div className="flex items-start gap-4">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-pink-100 to-rose-100 font-bold text-xl text-pink-700">
            {(course.teacherName?.[0] || 'ค').toUpperCase()}
          </div>
          <div className="min-w-0">
            <h2 className="font-semibold text-gray-900">{course.title}</h2>
            <p className="text-sm text-gray-500">
              ครู{course.teacherName} • {course.subjectName} • ระดับ {course.level}
            </p>
            <p className="text-sm font-semibold text-pink-700">{formatCurrency(course.pricePerSession)} / เซสชัน</p>
          </div>
        </div>
      </Card>

      {isRecurringMode ? (
        <RecurringBookingForm
          courseId={resolvedCourseId}
          courseTitle={course.title}
          pricePerSession={Number(course.pricePerSession) || 0}
          slots={availableSlots}
          students={students}
          errorCode={params.error}
        />
      ) : (
      <form action={createBooking} className="space-y-6">
        <Card className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-gray-900">ข้อมูลนักเรียน</h3>
            <Link href="/my-students" className="inline-flex items-center gap-1 text-xs font-bold text-pink-600 hover:underline">
              <Users className="h-3.5 w-3.5" />
              จัดการรายชื่อลูก
            </Link>
          </div>

          <StudentPicker students={students} />
        </Card>

        <Card className="space-y-4">
          <h3 className="font-semibold text-gray-900">วันที่และเวลา</h3>
          <Select
            label="เลือกช่วงเวลาที่ครูเปิดไว้"
            name="schedule_slot"
            options={slotOptions}
            required
            disabled={availableSlots.length === 0}
            helperText="วันและเวลานี้มาจากตารางสอนของครูโดยตรง"
          />
          {availableSlots.length === 0 && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {schedules.length === 0
                ? 'ครูยังไม่ได้เปิดตารางสอนสำหรับคอร์สนี้'
                : 'ขณะนี้ไม่มีช่วงเวลาว่างใน 90 วันข้างหน้า กรุณากลับมาเลือกใหม่ภายหลัง'}
            </p>
          )}
          {params.error === 'booking_conflict' && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              ช่วงเวลานี้เพิ่งถูกจองไปแล้ว กรุณาเลือกช่วงเวลาอื่น
            </p>
          )}
          {params.error === 'slot_unavailable' && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              ช่วงเวลาที่เลือกไม่ตรงกับตารางครูหรือไม่ว่างแล้ว กรุณาเลือกจากรายการใหม่
            </p>
          )}
          {params.error === 'student' && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              ไม่พบข้อมูลนักเรียนหรือคุณไม่มีสิทธิ์ใช้ข้อมูลนี้ กรุณาเลือกนักเรียนใหม่
            </p>
          )}
          {params.error === 'trial_used' && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              คุณเคยใช้สิทธิ์ทดลองเรียนกับครูท่านนี้แล้ว กรุณาจองแบบปกติ
            </p>
          )}
          <Textarea label="หมายเหตุถึงครู (ถ้ามี)" name="notes" placeholder="เช่น ต้องการเน้นเรื่อง..." />
        </Card>

        {course.trialEnabled === true && Number(course.trialPrice) > 0 && (
          <Card className="border-2 border-violet-200 bg-violet-50/50">
            <label className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" name="is_trial" value="1" className="mt-1 h-5 w-5 rounded border-slate-300 text-violet-600 focus:ring-violet-200" />
              <span>
                <span className="font-bold text-slate-900">
                  ทดลองเรียนครั้งแรก {formatCurrency(Number(course.trialPrice))}
                  <span className="ml-2 rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-bold text-white">TRIAL</span>
                </span>
                <span className="mt-1 block text-xs text-slate-500">
                  ราคาพิเศษเฉพาะครั้งแรกกับครูท่านนี้ (ปกติ {formatCurrency(Number(course.pricePerSession))}) — ใช้ได้ครั้งเดียว
                </span>
              </span>
            </label>
          </Card>
        )}

        <div className="responsive-actions">
          <Button type="submit" disabled={availableSlots.length === 0} className="w-full sm:w-auto">ยืนยันการจอง</Button>
          <Link href="/explore" className="w-full sm:w-auto">
            <Button type="button" variant="outline" className="w-full sm:w-auto">ยกเลิก</Button>
          </Link>
        </div>
      </form>
      )}
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

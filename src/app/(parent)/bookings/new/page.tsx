import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Select, Textarea } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { StudentPicker } from '@/components/booking/student-picker';
import { formatCurrency } from '@/lib/utils';
import { requireSessionUser, type SessionUser } from '@/lib/auth/session';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1BookingFormData } from '@/lib/bookings/d1-booking-form';
import { createD1Booking, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';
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
  if (!d1) return redirect('/login');
  if (session.role !== 'parent') redirect('/dashboard');
  return <D1NewBookingPage db={d1} session={session} courseId={resolvedCourseId} params={params} isRecurringMode={isRecurringMode} />;
}

export const dynamic = 'force-dynamic';

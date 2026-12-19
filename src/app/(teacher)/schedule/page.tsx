import { redirect } from 'next/navigation';
import Link from 'next/link';
import { CalendarDays, Plus, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DashboardLayout, EmptyState } from '@/components/layout/dashboard';
import { TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { formatTime } from '@/lib/utils';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import DeleteSubmitButton from '@/components/teacher/delete-submit-button';
import { deleteD1TeacherSchedule, listD1TeacherSchedules } from '@/lib/catalog/d1-teacher-editor';

const dayNames = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

export default async function SchedulePage() {
  const session = await requireSessionUser();
  const teacherId = session.uid;
  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
    const schedules = await listD1TeacherSchedules(d1, teacherId) as Array<{ id: string; courseTitle: string; dayOfWeek: number; startTime: string; endTime: string; startDate: string; endDate?: string | null; isRecurring: number }>;
    async function deleteD1ScheduleAction(formData: FormData) {
      'use server';
      const current = await requireSessionUser();
      const currentDb = getSessionDatabase();
      if (!currentDb || current.role !== 'teacher' || current.uid !== teacherId) return;
      await deleteD1TeacherSchedule(currentDb, { teacherId: current.uid, scheduleId: String(formData.get('schedule_id') || '') });
      redirect('/schedule');
    }
    return <DashboardLayout title="ตารางสอน" navItems={TEACHER_NAV_ITEMS} role="teacher" userName={session.displayName || 'คุณครู'}><div className="responsive-page-header mb-6"><p className="text-sm text-slate-500">จัดการตารางเวลาเรียนของคุณบน D1</p><Link href="/schedule/new" className="w-full sm:w-auto"><Button className="w-full sm:w-auto"><Plus className="h-4 w-4" /> เพิ่มตารางสอน</Button></Link></div>{schedules.length === 0 ? <EmptyState icon={<CalendarDays className="h-7 w-7" />} title="ยังไม่มีตารางสอน" description="เพิ่มวันและเวลาที่คุณพร้อมสอน" action={{ label: 'เพิ่มตารางสอน', href: '/schedule/new' }} /> : <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{schedules.map((item) => <Card key={item.id}><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold text-gray-900">{dayNames[item.dayOfWeek]}</h3><p className="mt-2 text-sm text-slate-600">{item.courseTitle}</p><p className="mt-1 text-xs text-slate-500"><Clock className="mr-1 inline h-3 w-3" />{formatTime(item.startTime)} - {formatTime(item.endTime)}</p><p className="mt-1 text-xs text-slate-400">เริ่ม {item.startDate}{item.endDate ? ` ถึง ${item.endDate}` : ''}{item.isRecurring ? ' • ทุกสัปดาห์' : ''}</p></div><form action={deleteD1ScheduleAction}><input type="hidden" name="schedule_id" value={item.id} /><DeleteSubmitButton label="ลบตารางนี้" /></form></div></Card>)}</div>}</DashboardLayout>;
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  type Schedule = import('@/types/firestore').Schedule;
  const { requireRole } = await import('@/lib/auth/guards');
  const db = getServerDb();
  if (!db) return redirect('/login');

  // Get teacher's courses first
  const coursesSnap = await db.collection(COLLECTIONS.COURSES)
    .where('teacherId', '==', teacherId)
    .where('isActive', '==', true)
    .get();

  const courseIds = coursesSnap.docs.map((d) => d.id);

  // ดึงเฉพาะตารางของคอร์สของครูคนนี้ (in-query ฟิลด์เดียว ไม่ต้องใช้ composite index)
  const schedulesSnap = courseIds.length
    ? await db.collection(COLLECTIONS.SCHEDULES)
        .where('courseId', 'in', courseIds)
        .get()
    : null;

  const schedules = (schedulesSnap?.docs ?? [])
    .map((doc: any) => ({ id: doc.id, ...doc.data() } as Schedule))
    .filter((s: any) => s.isActive !== false)
    .sort(
      (a: any, b: any) =>
        a.dayOfWeek - b.dayOfWeek ||
        String(a.startTime || '').localeCompare(String(b.startTime || ''))
    );

  const byDay: Record<number, Schedule[]> = {};
  schedules.forEach((s) => {
    if (!byDay[s.dayOfWeek]) byDay[s.dayOfWeek] = [];
    byDay[s.dayOfWeek].push(s);
  });

  async function deleteScheduleAction(formData: FormData) {
    'use server';
    const dbRef = getServerDb();
    if (!dbRef) return;
    const current = (await requireRole(['teacher'])).session;
    if (current.uid !== teacherId) return;
    const scheduleId = formData.get('schedule_id') as string;
    if (!scheduleId) return;

    const snap = await dbRef.collection(COLLECTIONS.SCHEDULES).doc(scheduleId).get();
    if (!snap.exists) {
      redirect('/schedule');
      return;
    }
    const data = snap.data() as any;
    // ตรวจสิทธิ์: เป็นตารางของครูคนนี้ หรืออยู่ในคอร์สของครูคนนี้
    const ownsDirectly = data?.teacherId === teacherId;
    const ownsViaCourse =
      typeof data?.courseId === 'string' && courseIds.includes(data.courseId);
    if (ownsDirectly || ownsViaCourse) {
      await dbRef.collection(COLLECTIONS.SCHEDULES).doc(scheduleId).delete();
    }
    redirect('/schedule');
  }

  return (
    <DashboardLayout
      title="ตารางสอน"
      navItems={TEACHER_NAV_ITEMS}
      role="teacher"
      userName={session.displayName || 'คุณครู'}
    >
      <div className="responsive-page-header mb-6">
        <p className="text-sm text-slate-500">จัดการตารางเวลาเรียนของคุณ</p>
        <Link href="/schedule/new" className="w-full sm:w-auto">
          <Button className="w-full sm:w-auto"><Plus className="h-4 w-4" /> เพิ่มตารางสอน</Button>
        </Link>
      </div>

      {schedules.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-7 w-7" />}
          title="ยังไม่มีตารางสอน"
          description="เพิ่มวันและเวลาที่คุณพร้อมสอน"
          action={{ label: 'เพิ่มตารางสอน', href: '/schedule/new' }}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {dayNames.map((dayName, dayIndex) => {
            const daySchedules = byDay[dayIndex] || [];
            if (daySchedules.length === 0) return null;
            return (
              <Card key={dayIndex}>
                <h3 className="mb-3 font-semibold text-gray-900">{dayName}</h3>
                <div className="space-y-2">
                  {daySchedules.map((s) => (
                    <div key={s.id} className="rounded-lg border border-pink-100/70 bg-pink-50/40 p-3">
                      <div className="flex items-center justify-between gap-3">
                        <p className="min-w-0 flex-1 truncate font-medium text-sm">{s.courseTitle}</p>
                        <form action={deleteScheduleAction} className="shrink-0">
                          <input type="hidden" name="schedule_id" value={s.id} />
                          <DeleteSubmitButton label="ลบตารางนี้" />
                        </form>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-gray-500">
                        <span className="flex items-center gap-1 whitespace-nowrap">
                          <Clock className="h-3 w-3" />
                          {formatTime(s.startTime)} - {formatTime(s.endTime)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

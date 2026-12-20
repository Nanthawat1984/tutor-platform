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
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
  const teacherId = session.uid;
  const schedules = await listD1TeacherSchedules(d1, teacherId) as Array<{ id: string; courseTitle: string; dayOfWeek: number; startTime: string; endTime: string; startDate: string; endDate?: string | null; isRecurring: number }>;
  async function deleteD1ScheduleAction(formData: FormData) {
    'use server';
    const currentDb = getSessionDatabase();
    if (!currentDb) return;
    const current = await requireSessionUser();
    if (current.role !== 'teacher' || current.uid !== teacherId) return;
    await deleteD1TeacherSchedule(currentDb, { teacherId: current.uid, scheduleId: String(formData.get('schedule_id') || '') });
    redirect('/schedule');
  }
  return <DashboardLayout title="ตารางสอน" navItems={TEACHER_NAV_ITEMS} role="teacher" userName={session.displayName || 'คุณครู'}><div className="responsive-page-header mb-6"><p className="text-sm text-slate-500">จัดการตารางเวลาเรียนของคุณบน D1</p><Link href="/schedule/new" className="w-full sm:w-auto"><Button className="w-full sm:w-auto"><Plus className="h-4 w-4" /> เพิ่มตารางสอน</Button></Link></div>{schedules.length === 0 ? <EmptyState icon={<CalendarDays className="h-7 w-7" />} title="ยังไม่มีตารางสอน" description="เพิ่มวันและเวลาที่คุณพร้อมสอน" action={{ label: 'เพิ่มตารางสอน', href: '/schedule/new' }} /> : <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{schedules.map((item) => <Card key={item.id}><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold text-gray-900">{dayNames[item.dayOfWeek]}</h3><p className="mt-2 text-sm text-slate-600">{item.courseTitle}</p><p className="mt-1 text-xs text-slate-500"><Clock className="mr-1 inline h-3 w-3" />{formatTime(item.startTime)} - {formatTime(item.endTime)}</p><p className="mt-1 text-xs text-slate-400">เริ่ม {item.startDate}{item.endDate ? ` ถึง ${item.endDate}` : ''}{item.isRecurring ? ' • ทุกสัปดาห์' : ''}</p></div><form action={deleteD1ScheduleAction}><input type="hidden" name="schedule_id" value={item.id} /><DeleteSubmitButton label="ลบตารางนี้" /></form></div></Card>)}</div>}</DashboardLayout>;
}

export const dynamic = 'force-dynamic';

import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Check, ClipboardCheck, X, Clock, FileCheck2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { AttendanceStatusBadge } from '@/components/ui/badge';
import { DashboardLayout, EmptyState } from '@/components/layout/dashboard';
import { TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { markD1Attendance, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ date?: string; reported?: string }> }) {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
  const teacherId = session.uid;
  const params = await searchParams;
  const selectedDate = params.date || today;
  const row = await d1.prepare(`SELECT json_group_array(json_object('id', b.id, 'studentName', s.name, 'courseTitle', c.title, 'startTime', b.start_time, 'endTime', b.end_time, 'attendanceStatus', coalesce(a.status, 'pending'))) AS payload FROM bookings AS b JOIN students AS s ON s.id = b.student_id JOIN courses AS c ON c.id = b.course_id LEFT JOIN attendance AS a ON a.booking_id = b.id AND a.session_date = ? WHERE b.teacher_id = ? AND b.booking_date = ? AND b.status IN ('confirmed', 'completed') ORDER BY b.start_time`).bind(selectedDate, teacherId, selectedDate).first() as { payload?: string } | null;
  const bookings = JSON.parse(row?.payload || '[]') as Array<{ id: string; studentName: string; courseTitle: string; startTime: string; endTime: string; attendanceStatus: string }>;
  async function markD1AttendanceAction(formData: FormData) {
    'use server';
    const currentDb = getSessionDatabase();
    if (!currentDb) return;
    const current = await requireSessionUser();
    if (current.role !== 'teacher' || current.uid !== teacherId) return;
    await markD1Attendance(currentDb as unknown as D1BookingDatabase, {
      bookingId: String(formData.get('booking_id') || ''),
      teacherId: current.uid,
      sessionDate: selectedDate,
      status: String(formData.get('status') || 'pending') as 'present' | 'absent' | 'late' | 'excused' | 'pending',
    });
    redirect(`/attendance?date=${encodeURIComponent(selectedDate)}`);
  }
  return <DashboardLayout title="เช็คชื่อเรียน" navItems={TEACHER_NAV_ITEMS} role="teacher" userName={session.displayName || 'คุณครู'}><p className="mb-6 text-sm text-slate-500">เช็คชื่อเซสชันของวันที่ {selectedDate} บน Cloudflare D1</p>{bookings.length === 0 ? <EmptyState icon={<ClipboardCheck className="h-7 w-7" />} title="วันนี้ไม่มีคลาส" description="เมื่อมีการจองของวันนี้ รายการจะปรากฏที่นี่" /> : <div className="space-y-3">{bookings.map((booking) => <Card key={booking.id}><div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><div><p className="font-semibold text-slate-900">{booking.studentName}</p><p className="text-sm text-slate-500">{booking.courseTitle} • {booking.startTime} - {booking.endTime}</p><AttendanceStatusBadge status={booking.attendanceStatus} /></div><div className="flex flex-wrap gap-2"><Link href={`/attendance/report/${booking.id}`}><Button size="sm" variant="outline"><FileCheck2 className="h-4 w-4" />รายงาน</Button></Link>{(['present', 'absent', 'late'] as const).map((status) => <form key={status} action={markD1AttendanceAction}><input type="hidden" name="booking_id" value={booking.id} /><input type="hidden" name="status" value={status} /><Button type="submit" size="sm" variant={status === 'present' ? 'primary' : 'outline'}>{status === 'present' ? <><Check className="h-4 w-4" />มา</> : status === 'absent' ? <><X className="h-4 w-4" />ขาด</> : <><Clock className="h-4 w-4" />สาย</>}</Button></form>)}</div></div></Card>)}</div>}</DashboardLayout>;
}

export const dynamic = 'force-dynamic';

import Link from 'next/link';
import { redirect, notFound } from 'next/navigation';
import { Input, Textarea, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { DashboardLayout } from '@/components/layout/dashboard';
import { TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1TeacherCourse, listD1TeacherSubjects, updateD1TeacherCourse } from '@/lib/catalog/d1-teacher-editor';

const levelOptions = [
  { value: '', label: '-- เลือกระดับ --' },
  ...Array.from({ length: 6 }, (_, i) => ({ value: `ป.${i + 1}`, label: `ป.${i + 1}` })),
  ...Array.from({ length: 6 }, (_, i) => ({ value: `ม.${i + 1}`, label: `ม.${i + 1}` })),
  { value: 'TGAT', label: 'TGAT' },
  { value: 'A-Level', label: 'A-Level' },
  { value: 'GED', label: 'GED' },
  { value: 'อื่นๆ', label: 'อื่นๆ' },
];

const formatOptions = [
  { value: '', label: '-- เลือกรูปแบบ --' },
  { value: 'one_on_one', label: '1-on-1 (ตัวต่อตัว)' },
  { value: 'small_group', label: 'กลุ่มเล็ก (2-10 คน)' },
  { value: 'online', label: 'ออนไลน์' },
  { value: 'hybrid', label: 'ผสม (Online + On-site)' },
];

export default async function EditCoursePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
  const { id } = await params;

  const course = await getD1TeacherCourse(d1, { teacherId: session.uid, courseId: id }) as {
    id?: string; subjectId?: string; title?: string; description?: string | null; level?: string;
    format?: string; pricePerSession?: number; durationMinutes?: number; maxStudents?: number;
    isActive?: number;
  } | null;
  if (!course?.id) notFound();
  const subjects = await listD1TeacherSubjects(d1);
  async function updateD1CourseAction(formData: FormData) {
    'use server';
    const currentDb = getSessionDatabase();
    if (!currentDb) return;
    const current = await requireSessionUser();
    if (current.role !== 'teacher' || current.uid !== session.uid) return;
    const priceBaht = Number(formData.get('price_per_session') || 0);
    const result = await updateD1TeacherCourse(currentDb, {
      courseId: id,
      teacherId: current.uid,
      subjectId: String(formData.get('subject_id') || ''),
      title: String(formData.get('title') || ''),
      description: String(formData.get('description') || '').trim() || null,
      level: String(formData.get('level') || ''),
      format: String(formData.get('format') || ''),
      priceSatang: Number.isFinite(priceBaht) ? Math.round(priceBaht * 100) : -1,
      durationMinutes: Number(formData.get('duration_minutes') || 0),
      maxStudents: Number(formData.get('max_students') || 1),
      isActive: formData.get('is_active') === 'on',
    });
    if (!result.ok) redirect(`/courses/${id}/edit?error=${encodeURIComponent(result.error)}`);
    redirect(`/courses/${id}`);
  }
  const subjectOptions = subjects.length ? subjects.map((subject) => ({ value: subject.id, label: subject.name })) : [{ value: '', label: '-- ยังไม่มีวิชาที่เปิดใช้งาน --' }];
  return (
    <DashboardLayout title="แก้ไขคอร์สเรียน" navItems={TEACHER_NAV_ITEMS} role="teacher" userName={session.displayName || 'คุณครู'}>
      <Link href={`/courses/${id}`} className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-pink-700">← กลับไปรายละเอียดคอร์ส</Link>
      <form action={updateD1CourseAction} className="space-y-6">
        <div className="form-card space-y-5 p-6 sm:p-8"><h2 className="text-lg font-bold text-slate-900">ข้อมูลคอร์ส</h2><Input label="ชื่อคอร์ส" name="title" required defaultValue={course.title || ''} /><div className="grid gap-4 sm:grid-cols-2"><Select label="วิชา" name="subject_id" options={[{ value: '', label: '-- เลือกวิชา --' }, ...subjectOptions]} defaultValue={course.subjectId || ''} required /><Select label="ระดับชั้น" name="level" options={levelOptions} defaultValue={course.level || ''} required /></div><div className="grid gap-4 sm:grid-cols-2"><Select label="รูปแบบการสอน" name="format" options={formatOptions} defaultValue={course.format || ''} required /><Input label="จำนวนนักเรียนสูงสุด" name="max_students" type="number" defaultValue={String(course.maxStudents || 1)} min="1" max="50" /></div><div className="grid gap-4 sm:grid-cols-2"><Input label="ราคาต่อเซสชัน (บาท)" name="price_per_session" type="number" required min="0" step="50" defaultValue={String(course.pricePerSession ?? '')} /><Input label="ระยะเวลา (นาที)" name="duration_minutes" type="number" defaultValue={String(course.durationMinutes || 60)} min="15" max="480" step="15" /></div><Textarea label="รายละเอียดคอร์ส" name="description" defaultValue={course.description || ''} /><label className="flex cursor-pointer select-none items-center gap-3"><input type="checkbox" name="is_active" defaultChecked={course.isActive !== 0} className="h-5 w-5 rounded border-slate-300 text-pink-600" /><span className="text-sm font-medium text-slate-700">เปิดรับนักเรียน</span></label></div>
        <div className="responsive-actions"><Button type="submit" className="w-full sm:w-auto">บันทึกการแก้ไข</Button><Link href={`/courses/${id}`} className="w-full sm:w-auto"><Button type="button" variant="outline" className="w-full sm:w-auto">ยกเลิก</Button></Link></div>
      </form>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Input, Textarea, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { DashboardLayout } from '@/components/layout/dashboard';
import { TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1TeacherSubjects, createD1TeacherCourse } from '@/lib/catalog/d1-teacher-editor';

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

export default async function NewCoursePage() {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
  const teacherId = session.uid;
  const subjects = await listD1TeacherSubjects(d1);
  const subjectOptions = subjects.length
    ? [{ value: '', label: '-- เลือกวิชา --' }, ...subjects.map((subject) => ({ value: subject.id, label: subject.name }))]
    : [{ value: '', label: '-- ยังไม่มีวิชาที่เปิดใช้งาน --' }];

  async function createD1CourseAction(formData: FormData) {
    'use server';
    const currentDb = getSessionDatabase();
    if (!currentDb) return;
    const current = await requireSessionUser();
    if (current.role !== 'teacher' || current.uid !== teacherId) return;
    const priceBaht = Number(formData.get('price_per_session') || 0);
    const result = await createD1TeacherCourse(currentDb, {
      teacherId: current.uid,
      subjectId: String(formData.get('subject_id') || ''),
      title: String(formData.get('title') || ''),
      description: String(formData.get('description') || '').trim() || null,
      level: String(formData.get('level') || ''),
      format: String(formData.get('format') || ''),
      priceSatang: Number.isFinite(priceBaht) ? Math.round(priceBaht * 100) : -1,
      durationMinutes: Number(formData.get('duration_minutes') || 0),
      maxStudents: Number(formData.get('max_students') || 1),
      district: String(formData.get('district') || '').trim() || null,
      province: String(formData.get('province') || '').trim() || null,
    });
    if (!result.ok) {
      redirect(`/courses/new?error=${encodeURIComponent(result.error)}`);
    }
    redirect('/courses');
  }

  return (
    <DashboardLayout title="สร้างคอร์สเรียนใหม่" navItems={TEACHER_NAV_ITEMS} role="teacher" userName={session.displayName || 'คุณครู'}>
      <p className="mb-6 text-sm text-slate-500">กรอกข้อมูลคอร์สเรียนที่จะเปิดสอน ข้อมูลจะถูกบันทึกใน Cloudflare D1 และรอการอนุมัติก่อนแสดงต่อสาธารณะ</p>
      <form action={createD1CourseAction} className="space-y-6">
        <div className="form-card space-y-5 p-6 sm:p-8">
          <h2 className="text-lg font-bold text-slate-900">ข้อมูลคอร์ส</h2>
          <Input label="ชื่อคอร์ส" name="title" required placeholder="เช่น คณิตศาสตร์ ป.6 เตรียมสอบ O-NET" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="วิชา" name="subject_id" options={subjectOptions} required />
            <Select label="ระดับชั้น" name="level" options={levelOptions} required />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="รูปแบบการสอน" name="format" options={formatOptions} required />
            <Input label="จำนวนนักเรียนสูงสุด" name="max_students" type="number" defaultValue="1" min="1" max="50" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="ราคาต่อเซสชัน (บาท)" name="price_per_session" type="number" required min="0" step="50" placeholder="500" />
            <Input label="ระยะเวลา (นาที)" name="duration_minutes" type="number" defaultValue="60" min="15" max="480" step="15" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="อำเภอ/เขต (ไม่บังคับ)" name="district" placeholder="เช่น คลองเตย" />
            <Input label="จังหวัด (ไม่บังคับ)" name="province" placeholder="เช่น กรุงเทพมหานคร" />
          </div>
          <Textarea label="รายละเอียดคอร์ส" name="description" placeholder="อธิบายเนื้อหา วิธีการสอน และกลุ่มผู้เรียน" />
        </div>
        <div className="responsive-actions">
          <Button type="submit" className="w-full sm:w-auto">สร้างคอร์ส</Button>
          <Link href="/courses" className="w-full sm:w-auto"><Button type="button" variant="outline" className="w-full sm:w-auto">ยกเลิก</Button></Link>
        </div>
      </form>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

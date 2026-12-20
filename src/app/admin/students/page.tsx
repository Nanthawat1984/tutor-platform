import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Table, TableCell, TableRow } from '@/components/ui/table';
import { DashboardLayout, StatCard, EmptyState } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import { ConfirmDeleteButton } from '@/components/admin/confirm-delete-button';
import { GraduationCap, School, Search, StickyNote, Users, X } from 'lucide-react';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import { requireSessionUser } from '@/lib/auth/session';
import { deleteD1AdminStudent, listD1AdminStudents } from '@/lib/admin/d1-students';

interface StudentsSearchParams {
  searchParams: Promise<{ q?: string; level?: string; sort?: string; page?: string; error?: string; deleted?: string }>;
}

export default async function AdminStudentsPage({ searchParams }: StudentsSearchParams) {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const admin = await requireSessionUser();
  if (admin.role !== 'admin') redirect(admin.role === 'parent' ? '/my-bookings' : '/dashboard');
  const { q = '', level = 'all', sort = 'newest', page = '1', error = '', deleted = '' } = await searchParams;
  const data = await listD1AdminStudents(d1, { search: q, level, sort, page: Number(page) || 1 });

  async function deleteD1StudentAction(formData: FormData) {
    'use server';
    const current = await requireSessionUser();
    const currentDb = getSessionDatabase();
    if (!currentDb || current.role !== 'admin') return;
    const result = await deleteD1AdminStudent(currentDb, {
      adminId: current.uid,
      studentId: String(formData.get('studentId') || ''),
    });
    if (!result.ok) {
      redirect(result.error === 'has_bookings'
        ? '/admin/students?error=student-has-bookings'
        : '/admin/students?error=student-not-found');
    }
    if (result.photoPath) {
      const files = getPrivateFiles();
      if (files) await files.delete(result.photoPath).catch(() => undefined);
    }
    redirect('/admin/students?deleted=1');
  }

  function pageHref(nextPage: number) {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (level !== 'all') params.set('level', level);
    if (sort !== 'newest') params.set('sort', sort);
    params.set('page', String(nextPage));
    return '/admin/students?' + params.toString();
  }

  return (
    <DashboardLayout title="นักเรียน" navItems={ADMIN_NAV_ITEMS} role="admin" userName={admin.displayName || 'แอดมิน'}>
      <p className="mb-6 text-sm text-slate-500">รายชื่อนักเรียนใน Cloudflare D1 • แสดงหน้าละ {data.pageSize} รายการ</p>
      {error === 'student-has-bookings' && <p role="alert" className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">ลบนักเรียนไม่ได้ เนื่องจากมีประวัติการจองที่ต้องเก็บไว้</p>}
      {error === 'student-not-found' && <p role="alert" className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">ไม่พบนักเรียนในระบบ กรุณาโหลดหน้าใหม่</p>}
      {deleted === '1' && <p className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">ลบนักเรียนที่ไม่มีประวัติการจองแล้ว</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[
          { label: 'นักเรียนทั้งหมด', value: data.totalStudents, icon: <GraduationCap className="h-6 w-6" />, color: 'from-pink-500 to-rose-600' },
          { label: 'ผู้ปกครองในระบบ', value: data.totalParents, icon: <Users className="h-6 w-6" />, color: 'from-indigo-500 to-blue-600' },
          { label: 'ระดับชั้นที่พบ', value: data.distinctLevels, icon: <School className="h-6 w-6" />, color: 'from-emerald-500 to-teal-600' },
        ].map((stat) => <StatCard key={stat.label} label={stat.label} value={stat.value} icon={stat.icon} iconGradient={stat.color} />)}
      </div>
      <div className="mt-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">นักเรียนทั้งหมด ({data.total})</h2>
          {(q || level !== 'all') && <Link href="/admin/students" className="inline-flex items-center gap-1 text-sm font-semibold text-pink-600 hover:underline"><X className="h-4 w-4" />ล้างตัวกรอง</Link>}
        </div>
        <form method="GET" action="/admin/students" className="mb-5 grid gap-3 rounded-2xl border border-pink-100 bg-white/70 p-4 backdrop-blur sm:grid-cols-2 lg:grid-cols-[1fr_180px_180px_auto]">
          <Input name="q" defaultValue={q} placeholder="ค้นหาชื่อนักเรียน โรงเรียน หรือผู้ปกครอง" leftIcon={<Search className="h-4 w-4" />} />
          <Select name="level" defaultValue={level} options={[{ value: 'all', label: 'ระดับชั้น: ทั้งหมด' }, ...data.levels.map((value) => ({ value, label: value }))]} />
          <Select name="sort" defaultValue={sort} options={[{ value: 'newest', label: 'เรียง: ใหม่สุด' }, { value: 'oldest', label: 'เรียง: เก่าสุด' }, { value: 'name_asc', label: 'เรียง: ชื่อ ก-ฮ' }, { value: 'name_desc', label: 'เรียง: ชื่อ ฮ-ก' }, { value: 'level_asc', label: 'เรียง: ระดับชั้น' }, { value: 'level_desc', label: 'เรียง: ระดับชั้น (กลับ)' }]} />
          <Button type="submit" size="md"><Search className="h-4 w-4" />ค้นหา</Button>
        </form>
        {data.students.length === 0 ? <EmptyState icon={<GraduationCap className="h-7 w-7" />} title={q || level !== 'all' ? 'ไม่พบนักเรียนที่ตรงเงื่อนไข' : 'ยังไม่มีนักเรียน'} description={q || level !== 'all' ? 'ลองเปลี่ยนคำค้นหาหรือตัวกรอง' : 'เมื่อนักเรียนถูกเพิ่มในระบบ รายชื่อจะแสดงที่นี่'} /> : (
          <Table headers={['นักเรียน', 'ระดับชั้น', 'ผู้ปกครอง / อีเมล', 'โรงเรียน', 'หมายเหตุ', 'การจอง', 'การจัดการ']}>
            {data.students.map((student) => <TableRow key={student.id}>
              <TableCell><div className="flex items-center gap-2.5"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-blue-600 text-xs font-bold text-white">{student.name.charAt(0) || 'น'}</div><span className="font-semibold text-slate-900">{student.name}</span></div></TableCell>
              <TableCell>{student.level ? <Badge variant="primary">{student.level}</Badge> : <span className="text-slate-400">—</span>}</TableCell>
              <TableCell><span className="block text-slate-700">{student.parentName}</span><span className="text-xs text-slate-400">{student.parentEmail}</span></TableCell>
              <TableCell className="text-slate-500">{student.school || '—'}</TableCell>
              <TableCell className="max-w-[220px]">{student.notes ? <span className="flex items-start gap-1.5 text-xs text-amber-800"><StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" /><span className="line-clamp-1">{student.notes}</span></span> : <span className="text-slate-400">—</span>}</TableCell>
              <TableCell><Badge variant={student.bookingCount > 0 ? 'info' : 'outline'}>{student.bookingCount}</Badge></TableCell>
              <TableCell>{student.bookingCount === 0 ? <ConfirmDeleteButton action={deleteD1StudentAction} hiddenName="studentId" hiddenValue={student.id} confirmMessage={`ลบรายชื่อ ${student.name}? นักเรียนนี้ไม่มีประวัติการจอง`} /> : <span className="text-xs text-slate-400">เก็บไว้เพราะมีประวัติ</span>}</TableCell>
            </TableRow>)}
          </Table>
        )}
        {data.totalPages > 1 && <div className="mt-5 flex items-center justify-between"><Link aria-disabled={data.page <= 1} className={`rounded-lg border px-3 py-2 text-sm ${data.page <= 1 ? 'pointer-events-none opacity-40' : 'hover:bg-pink-50'}`} href={pageHref(Math.max(1, data.page - 1))}>← ก่อนหน้า</Link><span className="text-sm text-slate-500">หน้า {data.page} / {data.totalPages}</span><Link aria-disabled={data.page >= data.totalPages} className={`rounded-lg border px-3 py-2 text-sm ${data.page >= data.totalPages ? 'pointer-events-none opacity-40' : 'hover:bg-pink-50'}`} href={pageHref(Math.min(data.totalPages, data.page + 1))}>ถัดไป →</Link></div>}
      </div>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

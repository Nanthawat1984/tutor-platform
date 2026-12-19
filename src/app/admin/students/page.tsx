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

async function deleteStudentAction(formData: FormData) {
  'use server';
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { adminCancelBookingsForAccountCleanup } = await import('@/lib/admin/account-cleanup');
  const { requireAdmin } = await import('@/lib/auth/guards');
  const dbRef = getServerDb();
  if (!dbRef) return;
  await requireAdmin();
  const studentId = formData.get('studentId') as string;

  const bookingsSnap = await dbRef.collection(COLLECTIONS.BOOKINGS)
    .where('studentId', '==', studentId)
    .get();

  await dbRef.collection(COLLECTIONS.STUDENTS).doc(studentId).delete();

  // การจองที่ผูกกับนักเรียนรายนี้ต้องผ่านการยกเลิกทางเงินเสมอ — คืนเงินผู้ปกครอง,
  // ตัด escrow ครูที่ยังไม่ปล่อย, ทิ้ง trail บน payment (เส้นทางเดียวกับ dispute)
  await adminCancelBookingsForAccountCleanup(dbRef, {
    bookingIds: bookingsSnap.docs.map((d) => d.id),
    note: 'ยกเลิกโดย admin (ลบรายชื่อนักเรียน)',
  });

  redirect('/admin/students');
}

export default async function AdminStudentsPage({ searchParams }: StudentsSearchParams) {
  const d1 = getSessionDatabase();
  if (d1) {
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
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const db = getServerDb();
  if (!db) return redirect('/login');

  const { q = '', level = 'all', sort = 'newest' } = await searchParams;
  const query = q.trim().toLowerCase();

  const [studentsSnap, parentsSnap] = await Promise.all([
    db.collection(COLLECTIONS.STUDENTS).orderBy('createdAt', 'desc').get(),
    db.collection(COLLECTIONS.USERS).where('role', '==', 'parent').get(),
  ]);

  const students = studentsSnap.docs.map((doc: any) => ({ id: doc.id, ...doc.data() }));

  // map parentId → displayName
  const parentNames = new Map<string, string>();
  parentsSnap.docs.forEach((d) => {
    const data = d.data() as any;
    parentNames.set(d.id, data.displayName || data.email || 'ไม่ระบุชื่อ');
  });

  const levels = new Map<string, number>();
  students.forEach((s: any) => {
    const lvl = s.level || 'ไม่ระบุ';
    levels.set(lvl, (levels.get(lvl) || 0) + 1);
  });
  const distinctLevels = levels.size;

  const levelOptions = [...levels.keys()].sort((a, b) => a.localeCompare(b, 'th'));
  const hasFilters = query !== '' || level !== 'all';

  const filteredStudents = students.filter((student: any) => {
    if (query) {
      const haystack = [student.name, student.school, student.notes, parentNames.get(student.parentId)]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    if (level !== 'all' && (student.level || 'ไม่ระบุ') !== level) return false;
    return true;
  });

  const createdMillis = (s: any) => {
    const t = s.createdAt;
    if (!t) return 0;
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t === 'object' && 'seconds' in t) return Number(t.seconds) * 1000;
    return 0;
  };

  const sortedStudents = [...filteredStudents].sort((a: any, b: any) => {
    switch (sort) {
      case 'oldest':
        return createdMillis(a) - createdMillis(b);
      case 'name_asc':
        return String(a.name || '').localeCompare(String(b.name || ''), 'th');
      case 'name_desc':
        return String(b.name || '').localeCompare(String(a.name || ''), 'th');
      case 'level_asc':
        return String(a.level || 'ไม่ระบุ').localeCompare(String(b.level || 'ไม่ระบุ'), 'th');
      case 'level_desc':
        return String(b.level || 'ไม่ระบุ').localeCompare(String(a.level || 'ไม่ระบุ'), 'th');
      default: // newest
        return createdMillis(b) - createdMillis(a);
    }
  });

    const STATS = [
    {
      label: 'นักเรียนทั้งหมด',
      value: students.length,
      icon: <GraduationCap className="h-6 w-6" />,
      iconGradient: 'from-pink-500 to-rose-600',
    },
    {
      label: 'ผู้ปกครองในระบบ',
      value: parentNames.size,
      icon: <Users className="h-6 w-6" />,
      iconGradient: 'from-indigo-500 to-blue-600',
    },
    {
      label: 'ระดับชั้นที่พบ',
      value: distinctLevels,
      icon: <School className="h-6 w-6" />,
      iconGradient: 'from-emerald-500 to-teal-600',
    },
  ];

  return (
    <DashboardLayout
      title="นักเรียน"
      navItems={ADMIN_NAV_ITEMS}
      role="admin"
      userName="แอดมิน"
    >
      <p className="mb-6 text-sm text-slate-500">รายชื่อนักเรียนทั้งหมดที่ผู้ปกครองบันทึกในระบบ</p>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {STATS.map((stat) => (
          <StatCard
            key={stat.label}
            label={stat.label}
            value={stat.value}
            icon={stat.icon}
            iconGradient={stat.iconGradient}
          />
        ))}
      </div>

      <div className="mt-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">นักเรียนทั้งหมด ({filteredStudents.length})</h2>
          {hasFilters && (
            <Link href="/admin/students" className="inline-flex items-center gap-1 text-sm font-semibold text-pink-600 hover:underline">
              <X className="h-4 w-4" />
              ล้างตัวกรอง
            </Link>
          )}
        </div>

        {/* ── Filter bar ── */}
        <form method="GET" action="/admin/students" className="mb-5 grid gap-3 rounded-2xl border border-pink-100 bg-white/70 p-4 backdrop-blur sm:grid-cols-2 lg:grid-cols-[1fr_180px_180px_auto]">
          <Input
            name="q"
            defaultValue={q}
            placeholder="ค้นหาชื่อนักเรียน โรงเรียน หรือผู้ปกครอง"
            leftIcon={<Search className="h-4 w-4" />}
          />
          <Select
            name="level"
            defaultValue={level}
            options={[
              { value: 'all', label: 'ระดับชั้น: ทั้งหมด' },
              ...levelOptions.map((lvl) => ({ value: lvl, label: lvl })),
            ]}
          />
          <Select
            name="sort"
            defaultValue={sort}
            options={[
              { value: 'newest', label: 'เรียง: ใหม่สุด' },
              { value: 'oldest', label: 'เรียง: เก่าสุด' },
              { value: 'name_asc', label: 'เรียง: ชื่อ ก-ฮ' },
              { value: 'name_desc', label: 'เรียง: ชื่อ ฮ-ก' },
              { value: 'level_asc', label: 'เรียง: ระดับชั้น' },
              { value: 'level_desc', label: 'เรียง: ระดับชั้น (กลับ)' },
            ]}
          />
          <Button type="submit" size="md">
            <Search className="h-4 w-4" />
            ค้นหา
          </Button>
        </form>

        {filteredStudents.length === 0 ? (
          <EmptyState
            icon={<GraduationCap className="h-7 w-7" />}
            title={hasFilters ? 'ไม่พบนักเรียนที่ตรงเงื่อนไข' : 'ยังไม่มีนักเรียน'}
            description={hasFilters ? 'ลองเปลี่ยนคำค้นหรือตัวกรอง' : 'เมื่อผู้ปกครองเพิ่มรายชื่อลูกในระบบ รายชื่อจะแสดงที่นี่'}
          />
        ) : (
          <Table headers={['นักเรียน', 'ระดับชั้น', 'ผู้ปกครอง', 'โรงเรียน', 'หมายเหตุ', 'การจัดการ']}>
            {sortedStudents.map((student: any) => (
              <TableRow key={student.id}>
                <TableCell>
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-blue-600 text-xs font-bold text-white">
                      {student.name?.charAt(0) ?? 'น'}
                    </div>
                    <span className="font-semibold text-slate-900">{student.name}</span>
                  </div>
                </TableCell>
                <TableCell>
                  {student.level ? (
                    <Badge variant="primary">{student.level}</Badge>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </TableCell>
                <TableCell className="text-slate-500">{parentNames.get(student.parentId) || 'ไม่ระบุ'}</TableCell>
                <TableCell className="text-slate-500">
                  {student.school ? (
                    <span className="inline-flex items-center gap-1.5">
                      <School className="h-3.5 w-3.5 text-slate-400" />
                      {student.school}
                    </span>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </TableCell>
                <TableCell className="max-w-[220px]">
                  {student.notes ? (
                    <span className="flex items-start gap-1.5 text-xs text-amber-800">
                      <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                      <span className="line-clamp-1">{student.notes}</span>
                    </span>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </TableCell>
                <TableCell>
                    <ConfirmDeleteButton
                      action={deleteStudentAction}
                      hiddenName="studentId"
                      hiddenValue={student.id}
                      confirmMessage={`ลบรายชื่อ ${student.name}?\n\nจะลบออกจากระบบและยกเลิกการจองที่อ้างถึง — ไม่สามารถย้อนกลับได้`}
                    />
                  </TableCell>
              </TableRow>
            ))}
          </Table>
        )}
      </div>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

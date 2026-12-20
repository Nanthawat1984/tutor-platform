import { redirect } from 'next/navigation';
import { Ticket } from 'lucide-react';
import { DashboardLayout, StatCard } from '@/components/layout/dashboard';
import { TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1TeacherPackageDashboard } from '@/lib/d1-package-catalog';
import { PackageManager } from '@/components/teacher/package-manager';

export const dynamic = 'force-dynamic';

export default async function TeacherPackagesPage() {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
  const dashboard = await listD1TeacherPackageDashboard(d1, session.uid);
  return (
    <DashboardLayout title="แพ็กเกจเรียน" navItems={TEACHER_NAV_ITEMS} role="teacher" userName={session.displayName || 'คุณครู'}>
      <p className="mb-6 text-sm text-slate-500">ขายคอร์สแบบแพ็กเกจ — ผู้ปกครองซื้อในโหมดทดสอบได้ เครดิตจะเข้าหลังการสั่งซื้อ</p>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="เครดิตที่ผู้เรียนถืออยู่" value={dashboard.activeCredits} icon={<Ticket className="h-6 w-6" />} iconGradient="from-pink-500 to-rose-600" />
        <StatCard label="แพ็กเกจที่ขายได้" value={dashboard.soldPackages} icon={<Ticket className="h-6 w-6" />} iconGradient="from-indigo-500 to-blue-600" />
        <StatCard label="รายได้จากแพ็กเกจ" value={dashboard.revenueBaht.toLocaleString() + ' บ.'} icon={<Ticket className="h-6 w-6" />} iconGradient="from-emerald-500 to-rose-600" />
      </div>
      <PackageManager courses={dashboard.courses} packages={dashboard.packages} />
    </DashboardLayout>
  );
}

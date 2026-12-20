import { redirect } from 'next/navigation';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { DashboardLayout } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1ExploreCourses } from '@/lib/catalog/d1-explore';
import ExploreResults from '@/components/parent/explore-results';

const levelOptions = [
  { value: '', label: 'ทุกระดับ' },
  ...Array.from({ length: 6 }, (_, i) => ({ value: `ป.${i + 1}`, label: `ป.${i + 1}` })),
  ...Array.from({ length: 6 }, (_, i) => ({ value: `ม.${i + 1}`, label: `ม.${i + 1}` })),
  { value: 'TGAT', label: 'TGAT' },
  { value: 'A-Level', label: 'A-Level' },
];

async function D1ExplorePage({ db, session, params }: { db: D1SessionDatabase; session: Awaited<ReturnType<typeof requireSessionUser>>; params: { subject?: string; level?: string; search?: string; province?: string; district?: string; page?: string } }) {
  const page = Math.max(1, Number(params.page) || 1);
  const data = await listD1ExploreCourses(db, { ...params, page });
  return (
    <DashboardLayout title="ค้นหาครูพิเศษ" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
      <Card className="mb-6">
        <form method="get" className="grid gap-3 md:grid-cols-[minmax(0,1fr)_150px_150px_150px_auto]">
          <Input name="search" placeholder="ค้นหาชื่อคอร์ส / ครู..." defaultValue={params.search || ''} />
          <Select name="level" options={levelOptions} defaultValue={params.level || ''} />
          <Select name="province" options={[{ value: '', label: 'ทุกจังหวัด' }, ...data.provinces.map((value) => ({ value, label: value }))]} defaultValue={params.province || ''} />
          <Select name="district" options={[{ value: '', label: 'ทุกเขต/อำเภอ' }, ...data.districts.map((value) => ({ value, label: value }))]} defaultValue={params.district || ''} />
          <Button type="submit" className="w-full md:w-auto"><Search className="h-4 w-4" /> ค้นหา</Button>
        </form>
      </Card>
      <ExploreResults courses={data.courses} favoriteTeacherIds={[]} />
      {data.hasMore && <div className="mt-6 text-center"><a href={`/explore?${new URLSearchParams({ ...(params.level ? { level: params.level } : {}), ...(params.search ? { search: params.search } : {}), ...(params.province ? { province: params.province } : {}), ...(params.district ? { district: params.district } : {}), page: String(page + 1) }).toString()}`} className="inline-flex min-h-[44px] items-center rounded-2xl border-2 border-pink-200 bg-white/80 px-6 py-2.5 text-sm font-bold text-pink-600 shadow-card">ดูเพิ่มเติม</a></div>}
    </DashboardLayout>
  );
}

export default async function ExplorePage({ searchParams }: { searchParams: Promise<{ subject?: string; level?: string; search?: string; province?: string; district?: string; page?: string }> }) {
  const session = await requireSessionUser();
  const params = await searchParams;
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  return <D1ExplorePage db={d1} session={session} params={params} />;
}

export const dynamic = 'force-dynamic';

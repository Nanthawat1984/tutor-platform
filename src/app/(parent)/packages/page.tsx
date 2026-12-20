import { redirect } from 'next/navigation';
import Link from 'next/link';
import { CalendarPlus, PackageOpen, Ticket, Users } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DashboardLayout, EmptyState, StatCard } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { formatCurrency } from '@/lib/utils';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1ParentPackages, type D1ParentPackage } from '@/lib/d1-parent-packages';

export const dynamic = 'force-dynamic';

function D1PackagesPage({ session, purchases }: { session: Awaited<ReturnType<typeof requireSessionUser>>; purchases: D1ParentPackage[] }) {
  const active = purchases.filter((item) => item.status === 'active');
  const credits = active.reduce((sum, item) => sum + Math.max(0, item.sessionsRemaining), 0);
  return <DashboardLayout title="แพ็กเกจของฉัน" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
    <p className="mb-6 text-sm text-slate-500">เครดิตแพ็กเกจที่ซื้อไว้ — ใช้จองเรียนได้โดยไม่ต้องชำระเงินซ้ำ</p>
    <div className="mb-6 grid gap-4 sm:grid-cols-3"><StatCard label="เครดิตคงเหลือรวม" value={credits} icon={<Ticket className="h-6 w-6" />} iconGradient="from-pink-500 to-rose-600" /><StatCard label="แพ็กเกจที่ใช้งานได้" value={active.length} icon={<PackageOpen className="h-6 w-6" />} iconGradient="from-indigo-500 to-blue-600" /><StatCard label="ใกล้หมด (≤ 2 ครั้ง)" value={active.filter((item) => item.sessionsRemaining <= 2).length} icon={<Users className="h-6 w-6" />} iconGradient="from-amber-500 to-orange-500" /></div>
    {purchases.length === 0 ? <EmptyState icon={<Ticket className="h-7 w-7" />} title="ยังไม่มีแพ็กเกจ" description="แพ็กเกจจะแสดงที่นี่เมื่อซื้อสำเร็จ" action={{ label: 'ค้นหาครู', href: '/explore' }} /> : <div className="space-y-4">{purchases.map((item) => <Card key={item.id}><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-2"><span className="font-bold text-slate-900">{item.packageTitle}</span><Badge variant={item.status === 'active' ? 'success' : item.status === 'pending' ? 'warning' : 'outline'}>{item.status === 'active' ? 'พร้อมใช้' : item.status === 'pending' ? 'รอชำระเงิน' : item.status}</Badge></div><p className="mt-1 text-sm text-slate-500">{item.courseTitle}</p><p className="mt-1 text-xs text-slate-400">{formatCurrency(item.amount)}</p></div><div className="text-right"><p className="text-2xl font-extrabold text-pink-700">{item.sessionsRemaining}<span className="text-sm font-bold text-slate-400">/{item.sessionsTotal}</span></p><p className="text-[11px] text-slate-400">ครั้งคงเหลือ</p></div></div>{item.status === 'active' && item.sessionsRemaining > 0 && <Link href={`/packages/${item.id}/book`} className="mt-4 inline-flex"><Button><CalendarPlus className="mr-1.5 h-4 w-4" />จองด้วยเครดิต</Button></Link>}</Card>)}</div>}
  </DashboardLayout>;
}

export default async function PackagesPage() {
  const session = await requireSessionUser();
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  return <D1PackagesPage session={session} purchases={await listD1ParentPackages(d1, session.uid)} />;
}

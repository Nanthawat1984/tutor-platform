import { redirect } from 'next/navigation';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1Disputes } from '@/lib/bookings/d1-lifecycle';
import { D1DisputeList } from '@/components/admin/d1-dispute-list';

// /admin/disputes — คิวข้อพิพาทของการจองจาก Cloudflare D1
export default async function AdminDisputesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; error?: string; refunded?: string }>;
}) {
  const session = await requireSessionUser();
  const params = await searchParams;
  const showResolved = params.status === 'resolved';
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  if (session.role !== 'admin') redirect('/dashboard');
  const items = await listD1Disputes(d1 as never, showResolved ? 'resolved' : 'open');
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-5 py-10">
      <h1 className="text-2xl font-bold text-slate-900">ข้อพิพาทการจอง</h1>
      <p className="text-sm text-slate-600">ตรวจสอบเหตุผลและตัดสินการคืนเงินจาก D1</p>
      <D1DisputeList initialItems={items} />
    </main>
  );
}

export const dynamic = 'force-dynamic';

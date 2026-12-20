import { redirect } from 'next/navigation';
import Link from 'next/link';
import { DashboardLayout } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { D1PayoutReviewList } from '@/components/admin/d1-payout-review-list';
import { listD1AdminPayouts } from '@/lib/payments/d1-payouts';
import { getStripeConnectMode } from '@/lib/payments/connect';

export default async function AdminPayoutsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; error?: string }>;
}) {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'admin') redirect('/dashboard');
  const params = await searchParams;
  const statusFilter = params.status || '';
  const items = await listD1AdminPayouts(d1 as never, statusFilter);
  return (
    <DashboardLayout title="จัดการการเบิกเงินครู" navItems={ADMIN_NAV_ITEMS} role="admin" userName={session.displayName || 'Admin'}>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Link href="/admin/dashboard" className="text-sm text-slate-600 hover:text-pink-700">← กลับไปแดชบอร์ดแอดมิน</Link>
        <form method="get" className="flex items-center gap-2">
          <select name="status" defaultValue={statusFilter} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
            <option value="">ทุกสถานะ</option>
            <option value="requested">รอดำเนินการ</option>
            <option value="processing">กำลังโอน</option>
            <option value="paid">โอนแล้ว</option>
            <option value="rejected">ปฏิเสธ</option>
          </select>
          <button type="submit" className="rounded-lg bg-pink-600 px-4 py-2 text-sm font-semibold text-white">กรอง</button>
        </form>
      </div>
      <D1PayoutReviewList
        stripeMode={getStripeConnectMode()}
        initialItems={items.map((item) => ({
          id: String(item.id),
          teacherName: String(item.teacherName || ''),
          amountSatang: Number(item.amountSatang || 0),
          status: String(item.status || ''),
          paymentProvider: item.paymentProvider === 'stripe' ? 'stripe' : 'manual',
          allocationReserved: Number(item.allocationReserved) === 1,
          bankName: typeof item.bankName === 'string' ? item.bankName : null,
          accountName: typeof item.accountName === 'string' ? item.accountName : null,
          accountNumber: typeof item.accountNumber === 'string' ? item.accountNumber : null,
          note: typeof item.note === 'string' ? item.note : null,
          slipAvailable: Number(item.slipAvailable) === 1,
        }))}
      />
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

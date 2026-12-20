import { redirect } from 'next/navigation';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { requireSessionUser } from '@/lib/auth/session';
import { listD1PaymentReviews } from '@/lib/payments/d1-payment-review';
import { D1PaymentReviewList } from '@/components/admin/d1-payment-review-list';
import { listD1PackageRefunds } from '@/lib/payments/d1-package-refund-list';
import { PackageRefundList } from '@/components/admin/package-refund-list';

interface AdminPaymentsProps {
  searchParams: Promise<{ status?: string }>;
}

export default async function AdminPaymentsPage({ searchParams }: AdminPaymentsProps) {
  const params = await searchParams;
  const statusFilter = params.status === 'all' ? '' : (params.status || 'awaiting_review');
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'admin') redirect('/dashboard');
  const [items, packages] = await Promise.all([listD1PaymentReviews(d1, statusFilter || 'all'), listD1PackageRefunds(d1)]);
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-5 py-10">
      <h1 className="text-2xl font-bold text-slate-900">ตรวจสอบการชำระเงิน</h1>
      <p className="text-sm text-slate-600">ตรวจสอบสลิปจาก R2 ก่อนอนุมัติการโอนเงิน</p>
      <D1PaymentReviewList initialItems={items} />
      <PackageRefundList items={packages} />
    </main>
  );
}

export const dynamic = 'force-dynamic';

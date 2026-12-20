import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import PaymentReceipt from '@/components/parent/payment-receipt';
import { formatDate } from '@/lib/utils';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { PAYMENT_METHODS } from '@/lib/payments/config';
import { getD1ParentPaymentReceipt } from '@/lib/payments/d1-parent-receipt';

export default async function PaymentReceiptPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSessionUser();
  const { id } = await params;
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  if (session.role !== 'parent') redirect(session.role === 'admin' ? '/admin/dashboard' : '/dashboard');
  const payment = await getD1ParentPaymentReceipt(d1, { paymentId: id, parentId: session.uid });
  if (!payment) return redirect('/payments');
  const methodLabel = PAYMENT_METHODS.find((method) => method.id === payment.method)?.label
    || (payment.method === 'bank_transfer' ? 'โอนเงิน / สลิป' : 'ชำระเงิน');
  const paidDate = payment.paidAt ? new Date(payment.paidAt) : null;
  return (
    <DashboardLayout title="ใบเสร็จรับเงิน" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
      <div className="mx-auto max-w-2xl">
        <div className="mb-5 print:hidden"><Link href="/payments" className="inline-flex items-center gap-1 text-sm font-semibold text-slate-600 hover:text-pink-700"><ArrowLeft className="h-4 w-4" />กลับประวัติการชำระเงิน</Link></div>
        <PaymentReceipt
          reference={payment.receiptNumber || payment.id}
          courseTitle={payment.courseTitle}
          studentName={payment.studentName}
          methodLabel={methodLabel}
          amount={payment.amount}
          paidDateLabel={paidDate ? formatDate(paidDate, 'd MMMM yyyy') : undefined}
          status={payment.status}
          buyerName={payment.buyerName || session.displayName}
          buyerEmail={payment.buyerEmail || session.email}
        />
      </div>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

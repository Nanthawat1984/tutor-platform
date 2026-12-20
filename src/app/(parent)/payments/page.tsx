import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Receipt, ReceiptText, CalendarDays, QrCode, CreditCard, Smartphone, Landmark } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DashboardLayout, EmptyState } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { formatCurrency, formatDate } from '@/lib/utils';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1ParentPayments, type D1ParentPayment } from '@/lib/payments/d1-parent-payments';
import { getD1ParentWallet, listD1ParentWalletTransactions, type D1ParentWalletSummary, type D1ParentWalletTransaction } from '@/lib/payments/d1-parent-wallet';
import { D1_FIRST_BOOKING_MIN_BAHT, ensureD1FirstBookingCoupon, validateD1Coupon } from '@/lib/d1-promotions';
import { PaymentStatusBadge } from '@/components/ui/badge';
import { PAYMENT_METHODS } from '@/lib/payments/config';

function methodIcon(method: string) {
  switch (method) {
    case 'stripe_checkout': return <CreditCard className="h-4 w-4" />;
    case 'promptpay': return <QrCode className="h-4 w-4" />;
    case 'credit_card': return <CreditCard className="h-4 w-4" />;
    case 'truemoney': return <Smartphone className="h-4 w-4" />;
    case 'bank_transfer': return <Landmark className="h-4 w-4" />;
    default: return <Receipt className="h-4 w-4" />;
  }
}

function methodLabel(method: string) {
  const legacyLabels: Record<string, string> = {
    promptpay: 'พร้อมเพย์',
    credit_card: 'บัตรเครดิต / เดบิต',
    truemoney: 'TrueMoney (รายการเดิม)',
    bank_transfer: 'โอนเงิน / สลิป',
  };
  return PAYMENT_METHODS.find((m) => m.id === method)?.label || legacyLabels[method] || method;
}

function D1PaymentsPage({ session, payments, wallet, walletTransactions, welcomeCoupon }: {
  session: Awaited<ReturnType<typeof requireSessionUser>>;
  payments: D1ParentPayment[];
  wallet: D1ParentWalletSummary;
  walletTransactions: D1ParentWalletTransaction[];
  welcomeCoupon: { code: string; discount: number } | null;
}) {
  return (
    <DashboardLayout title="การชำระเงิน" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}>
      <p className="mb-6 text-sm text-slate-500">ประวัติการชำระเงินและใบเสร็จของคุณ</p>
      {welcomeCoupon && <Card className="mb-6 border-emerald-100 bg-emerald-50/50"><p className="font-semibold text-emerald-800">คูปองลูกค้าใหม่ ลด {formatCurrency(welcomeCoupon.discount)}</p><p className="mt-1 font-mono text-sm font-bold text-emerald-700">{welcomeCoupon.code}</p><p className="mt-1 text-xs text-slate-500">ใช้ได้กับการจองขั้นต่ำ {formatCurrency(D1_FIRST_BOOKING_MIN_BAHT)}</p></Card>}
      <Card className="mb-6 border-emerald-100 bg-emerald-50/50">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-emerald-800">เครดิตเงินคืน</p>
            <p className="mt-1 text-xs text-slate-500">เงินคืนจากการยกเลิกหรือแก้ไขรายการ</p>
          </div>
          <p className="text-2xl font-extrabold text-emerald-700">{formatCurrency(wallet.balance)}</p>
        </div>
        <p className="mt-2 text-xs text-slate-500">รับคืนแล้ว {formatCurrency(wallet.totalCredited)} • ใช้ไป {formatCurrency(wallet.totalSpent)}</p>
        {walletTransactions.length > 0 && (
          <ul className="mt-3 space-y-1 border-t border-emerald-100 pt-3 text-xs text-slate-600">
            {walletTransactions.slice(0, 5).map((transaction) => (
              <li key={transaction.id} className="flex justify-between gap-3">
                <span>{transaction.note || (transaction.kind === 'refund' ? 'เงินคืน' : transaction.kind)}</span>
                <span className="font-semibold">{transaction.amount > 0 ? '+' : ''}{formatCurrency(transaction.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {payments.length === 0 ? <EmptyState icon={<ReceiptText className="h-7 w-7" />} title="ยังไม่มีรายการชำระเงิน" description="เมื่อคุณจองเรียนและชำระเงิน รายการจะแสดงที่นี่" action={{ label: 'ค้นหาครู', href: '/explore' }} /> : (
        <div className="space-y-3">{payments.map((payment) => <Card key={payment.id}><div className="responsive-card-row"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-pink-50 text-pink-600">{methodIcon(payment.method)}</span><span className="font-semibold text-gray-900">{payment.courseTitle}</span><PaymentStatusBadge status={payment.status} /></div><p className="mt-1 text-sm text-gray-500">{payment.studentName} • {methodLabel(payment.method)}</p><p className="mt-1 text-xs text-gray-400"><CalendarDays className="mr-1 inline h-3 w-3" />{formatDate(new Date(payment.paidAt || payment.createdAt), 'd MMM yyyy')}</p></div><div className="w-full text-left sm:w-auto sm:text-right"><p className="font-bold text-pink-700">{formatCurrency(payment.amount)}</p>{payment.status === 'pending' && <Link href={`/bookings/${payment.bookingId}/payment`} className="mt-2 inline-block"><Button size="sm">ชำระเงิน</Button></Link>}{(payment.status === 'paid' || payment.status === 'refunded') && <Link href={`/payments/${payment.id}/receipt`} className="mt-2 inline-block"><Button size="sm" variant="secondary">ดูใบเสร็จ</Button></Link>}</div></div></Card>)}</div>
      )}
    </DashboardLayout>
  );
}

export default async function PaymentsPage() {
  const session = await requireSessionUser();
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  if (session.role !== 'parent') redirect('/dashboard');
  const [payments, wallet, walletTransactions, ensuredCoupon] = await Promise.all([
    listD1ParentPayments(d1, session.uid),
    getD1ParentWallet(d1, session.uid),
    listD1ParentWalletTransactions(d1, session.uid, 20),
    ensureD1FirstBookingCoupon(d1, session.uid),
  ]);
  const couponCheck = ensuredCoupon
    ? await validateD1Coupon(d1, ensuredCoupon.code, D1_FIRST_BOOKING_MIN_BAHT * 100, session.uid)
    : null;
  const welcomeCoupon = couponCheck?.ok ? { code: ensuredCoupon!.code, discount: couponCheck.discount } : null;
  return <D1PaymentsPage session={session} payments={payments} wallet={wallet} walletTransactions={walletTransactions} welcomeCoupon={welcomeCoupon} />;
}

export const dynamic = 'force-dynamic';

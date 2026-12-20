import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { BANK_ACCOUNT, getPaymentProvider } from '@/lib/payments/config';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { createD1PackagePurchase } from '@/lib/d1-package-purchase';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

// POST /api/packages/purchase { packageId, studentId, method?, couponCode?, useWallet? }
// สร้าง purchase (pending) + payment แล้วคืนช่องทางชำระ (Stripe URL / QR mock / bank details)
export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (session.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (request.headers.get('Origin') !== new URL(request.url).origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  const body = await request.json().catch(() => ({})) as { packageId?: string; studentId?: string; method?: string; idempotencyKey?: string; useWallet?: boolean; couponCode?: string };
  const packageId = String(body.packageId || '').trim();
  const studentId = String(body.studentId || '').trim();
  const method = body.method === 'bank_transfer' ? 'bank_transfer'
    : process.env.PAYMENT_PROVIDER === 'stripe' ? 'stripe_checkout' : 'promptpay';
  if (method === 'stripe_checkout' && getPaymentProvider() !== 'stripe') return NextResponse.json({ error: 'stripe_not_configured' }, { status: 503 });
  if (!packageId || !studentId) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  const result = await createD1PackagePurchase(d1 as unknown as D1BookingDatabase, {
    packageId, parentId: session.uid, studentId, method,
    idempotencyKey: body.idempotencyKey || 'package:' + packageId + ':' + studentId,
    useWallet: body.useWallet === true,
    couponCode: typeof body.couponCode === 'string' ? body.couponCode.trim().toUpperCase().slice(0, 32) : null,
  });
  if (!result.ok) {
    const status = result.error === 'forbidden' ? 403
      : result.error === 'coupon_invalid' ? 422
      : result.error === 'package_not_found' ? 404
        : result.error === 'invalid_input' ? 400 : 409;
    return NextResponse.json({ error: result.error, reason: 'reason' in result ? result.reason : undefined, minAmount: 'minAmount' in result ? result.minAmount : undefined }, { status });
  }
  if (method === 'stripe_checkout' && !result.paidByMock && result.paymentId) {
    try {
      const { createD1StripeCheckout } = await import('@/lib/payments/d1-stripe-checkout');
      const checkout = await createD1StripeCheckout(d1 as unknown as D1BookingDatabase, {
        paymentId: result.paymentId, parentId: session.uid, appUrl: new URL(request.url).origin, kind: 'package',
      });
      return NextResponse.json({ ok: true, purchaseId: result.purchaseId, paymentId: result.paymentId,
        amount: result.amountSatang / 100, mode: 'stripe', provider: 'stripe', ...checkout });
    } catch { return NextResponse.json({ error: 'stripe_checkout_unavailable' }, { status: 502 }); }
  }
  return NextResponse.json({
    ok: true, purchaseId: result.purchaseId, paymentId: result.paymentId, created: result.created, paidByCredit: result.paidByMock,
    awaitingReview: 'awaitingReview' in result ? result.awaitingReview : false,
    walletApplied: (result.walletAppliedSatang || 0) / 100,
    discount: (result.discountSatang || 0) / 100,
    couponCode: result.couponCode || null,
    amount: (result.amountSatang || 0) / 100,
    mode: 'mock', provider: 'mock',
    bankDetails: method === 'bank_transfer'
      ? { ...BANK_ACCOUNT, ref: 'TF-' + result.paymentId?.slice(0, 10) }
      : null,
  });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

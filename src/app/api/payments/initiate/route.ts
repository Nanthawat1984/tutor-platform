import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import type { PaymentMethod } from '@/types/firestore';
import {
  BANK_ACCOUNT,
  getPaymentProvider,
  PAYMENT_METHODS,
} from '@/lib/payments/config';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { createD1Payment, markD1PaymentPaid, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

const VALID_METHODS = PAYMENT_METHODS.map((method) => method.id) as PaymentMethod[];

function normalizeMethod(value: unknown): PaymentMethod | null {
  if (value === 'promptpay' || value === 'credit_card') return 'stripe_checkout';
  return typeof value === 'string' && VALID_METHODS.includes(value as PaymentMethod)
    ? value as PaymentMethod
    : null;
}

/**
 * POST /api/payments/initiate
 * Body: { bookingId, method, couponCode?, useWallet? }
 * - คูปอง: ตรวจ + ล็อกส่วนลดไว้ที่ payment (consume จริงตอน paid)
 * - วอลเล็ต: หักเครดิตได้บางส่วน/ทั้งหมด ถ้ายอดเหลือ 0 จะ mark paid ทันที
 * Stripe Checkout handles card/PromptPay; bank transfer and Mock remain available.
 */
export async function POST(request: NextRequest) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (session.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const bookingId = typeof body.bookingId === 'string' ? body.bookingId.trim() : '';
  const method = normalizeMethod(body.method);
  const couponCode = typeof body.couponCode === 'string' ? body.couponCode.trim().toUpperCase().slice(0, 32) : null;
  if (!bookingId || !method) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  const suppliedKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey : '';
  const idempotencyKey = suppliedKey || 'booking:' + bookingId + ':' + method;
  const result = await createD1Payment(d1 as unknown as D1BookingDatabase, {
    bookingId,
    parentId: session.uid,
    method,
    idempotencyKey,
    useWallet: body.useWallet === true,
    couponCode,
  });
  if (!result.ok || !result.payment) {
    const status = result.error === 'coupon_invalid' ? 422 : 409;
    return NextResponse.json({ error: result.error, reason: 'reason' in result ? result.reason : undefined, minAmount: 'minAmount' in result ? result.minAmount : undefined }, { status });
  }
  const payment = result.payment;
  const gross = payment.grossAmountSatang / 100;
  const walletApplied = payment.walletAppliedSatang / 100;
  const discount = payment.discountSatang / 100;
  if (method === 'stripe_checkout' && process.env.PAYMENT_PROVIDER === 'stripe' && payment.amountSatang > 0) {
    if (getPaymentProvider() !== 'stripe') {
      return NextResponse.json({ error: 'stripe_not_configured' }, { status: 503 });
    }
    try {
      const { createD1StripeCheckout } = await import('@/lib/payments/d1-stripe-checkout');
      const checkout = await createD1StripeCheckout(d1 as unknown as D1BookingDatabase, {
        paymentId: payment.id, parentId: session.uid, appUrl: request.nextUrl.origin,
      });
      return NextResponse.json({ ok: true, paymentId: payment.id, mode: 'stripe', method,
        gross, discount, walletApplied, amountDue: payment.amountSatang / 100,
        ...checkout }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch {
      return NextResponse.json({ error: 'stripe_checkout_unavailable' }, { status: 502 });
    }
  }
  if (payment.amountSatang === 0 && walletApplied > 0) {
    const paid = await markD1PaymentPaid(d1 as unknown as D1BookingDatabase, payment.id, 'wallet_' + payment.id.slice(0, 12));
    if (!paid.ok) return NextResponse.json({ error: paid.reason }, { status: 409 });
    return NextResponse.json({
      ok: true, paymentId: payment.id, created: result.created, paidByCredit: true,
      gross, discount, walletApplied, couponCode: payment.couponCode, amountDue: 0, mode: 'mock', method,
    });
  }
  return NextResponse.json({
    ok: true,
    paymentId: payment.id,
    created: result.created,
    amountSatang: payment.amountSatang,
    platformFeeSatang: payment.platformFeeSatang,
    netAmountSatang: payment.netAmountSatang + payment.walletPayoutSatang,
    gross,
    discount,
    couponCode: payment.couponCode,
    walletApplied,
    amountDue: payment.amountSatang / 100,
    mode: 'mock',
    method,
    provider: 'mock',
    bankDetails: method === 'bank_transfer'
      ? { bankName: BANK_ACCOUNT.bankName, accountName: BANK_ACCOUNT.accountName, accountNumber: BANK_ACCOUNT.accountNumber, ref: 'TF-' + result.payment.id.slice(0, 10) }
      : null,
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

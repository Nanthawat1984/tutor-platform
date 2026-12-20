import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { markD1PaymentPaid, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';
import { markD1PackagePaymentPaid } from '@/lib/d1-package-purchase';

/**
 * POST /api/payments/confirm
 * Body: { paymentId }
 *
 * MOCK MODE: จำลอง gateway สำเร็จทันที (transactionId = mock_xxx) แล้วประมวลผลชำระเงิน
 * STRIPE MODE: Checkout Session จะยืนยันผ่าน Stripe webhook
 */
export async function POST(request: NextRequest) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  const body = await request.json().catch(() => ({}));
  const paymentId = typeof body.paymentId === 'string' ? body.paymentId : '';
  if (!paymentId) return NextResponse.json({ error: 'missing_payment_id' }, { status: 400 });
  const payment = await d1.prepare(
    'SELECT id, booking_id AS bookingId, status, method, payment_provider AS paymentProvider, slip_object_key AS slipObjectKey FROM payments WHERE id = ? AND parent_id = ?',
  ).bind(paymentId, session.uid).first() as { id?: string; bookingId?: string; status?: string; method?: string; paymentProvider?: string; slipObjectKey?: string | null } | null;
  if (!payment?.id) {
    const packagePayment = await d1.prepare(
      'SELECT id, purchase_id AS purchaseId, status, method, payment_provider AS paymentProvider, slip_object_key AS slipObjectKey FROM package_payment_records WHERE id = ? AND parent_id = ?',
    ).bind(paymentId, session.uid).first() as { id?: string; purchaseId?: string; status?: string; method?: string; paymentProvider?: string; slipObjectKey?: string | null } | null;
    if (!packagePayment?.id) {
      const mockPurchase = await d1.prepare(`SELECT id FROM package_purchases WHERE id = ? AND payment_id = ? AND parent_id = ? AND status = 'active'`)
        .bind(paymentId, paymentId, session.uid).first();
      if (mockPurchase) return NextResponse.json({ ok: true, duplicate: true, purchaseId: paymentId });
      return NextResponse.json({ error: 'payment_not_found' }, { status: 404 });
    }
    if (packagePayment.status === 'paid') return NextResponse.json({ ok: true, duplicate: true, purchaseId: packagePayment.purchaseId });
    if (packagePayment.method === 'bank_transfer') {
      if (packagePayment.status === 'awaiting_review') return NextResponse.json({ ok: true, awaitingReview: true, duplicate: true, purchaseId: packagePayment.purchaseId }, { status: 202 });
      if (packagePayment.status !== 'pending') return NextResponse.json({ error: 'payment_not_pending' }, { status: 409 });
      if (!packagePayment.slipObjectKey) return NextResponse.json({ error: 'slip_required' }, { status: 400 });
      const queued = await d1.prepare(`UPDATE package_payment_records SET status = 'awaiting_review', updated_at = unixepoch()
        WHERE id = ? AND parent_id = ? AND method = 'bank_transfer' AND status = 'pending'`)
        .bind(paymentId, session.uid).run();
      if (queued.meta.changes !== 1) return NextResponse.json({ error: 'payment_not_pending' }, { status: 409 });
      return NextResponse.json({ ok: true, awaitingReview: true, purchaseId: packagePayment.purchaseId }, { status: 202 });
    }
    if (packagePayment.status !== 'pending') return NextResponse.json({ error: 'payment_not_pending' }, { status: 409 });
    if (packagePayment.paymentProvider === 'stripe' || (packagePayment.method === 'stripe_checkout' && process.env.PAYMENT_PROVIDER === 'stripe')) {
      return NextResponse.json({ error: 'awaiting_stripe_webhook' }, { status: 409 });
    }
    const packageResult = await markD1PackagePaymentPaid(
      d1 as unknown as D1BookingDatabase,
      paymentId,
      'mock_' + paymentId.slice(0, 12),
    );
    if (!packageResult.ok) return NextResponse.json({ error: packageResult.error }, { status: 409 });
    return NextResponse.json({ ok: true, purchaseId: packagePayment.purchaseId });
  }
  if (payment.status === 'paid') return NextResponse.json({ ok: true, duplicate: true, bookingId: payment.bookingId });
  if (payment.status !== 'pending' && payment.status !== 'awaiting_review') {
    return NextResponse.json({ error: 'payment_not_pending', status: payment.status }, { status: 409 });
  }
  if (payment.method === 'bank_transfer') {
    if (!payment.slipObjectKey) return NextResponse.json({ error: 'slip_required' }, { status: 400 });
    const queued = await d1.prepare(
      `UPDATE payments SET status = 'awaiting_review', updated_at = unixepoch() WHERE id = ? AND parent_id = ? AND status = 'pending'`,
    ).bind(paymentId, session.uid).run();
    if (queued.meta.changes !== 1) return NextResponse.json({ error: 'payment_not_pending' }, { status: 409 });
    return NextResponse.json({ ok: true, awaitingReview: true, bookingId: payment.bookingId }, { status: 202 });
  }
  if (payment.paymentProvider === 'stripe' || (payment.method === 'stripe_checkout' && process.env.PAYMENT_PROVIDER === 'stripe')) {
    return NextResponse.json({ error: 'awaiting_stripe_webhook' }, { status: 409 });
  }
  const result = await markD1PaymentPaid(
    d1 as unknown as D1BookingDatabase,
    paymentId,
    'mock_' + paymentId.slice(0, 12),
  );
  if (!result.ok) return NextResponse.json({ error: result.reason || 'payment_failed' }, { status: 409 });
  return NextResponse.json({ ok: true, duplicate: !result.changed, bookingId: payment.bookingId });
}

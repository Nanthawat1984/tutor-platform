import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { MOCK_MODE, BANK_ACCOUNT, generateRef } from '@/lib/payments/config';
import { analyzePaymentSlip } from '@/lib/payments/slip-agent';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { markD1PaymentPaid, type D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';
import { markD1PackagePaymentPaid } from '@/lib/d1-package-purchase';

/**
 * POST /api/payments/confirm
 * Body: { paymentId, slipPath? }
 *
 * MOCK MODE: จำลอง gateway สำเร็จทันที (transactionId = mock_xxx) แล้วประมวลผลชำระเงิน
 * STRIPE MODE: Checkout Session จะยืนยันผ่าน Stripe webhook
 */
export async function POST(request: NextRequest) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (d1) {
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

  // 10 ครั้ง / 10 นาที ต่อผู้ใช้ — กันยิงรัวยืนยันชำระ/อ่านสลิปด้วย LLM (fail-open ถ้า limiter พัง)
  sweepRateLimitBuckets();
  const limit = checkRateLimit(`pay_confirm:${session.uid}`, 10, 10 * 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: 'rate_limited' }, {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil(limit.resetAfterMs / 1000)) },
    });
  }

  const { getServerDb, getServerStorage } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { markPaymentPaid, markPaymentFailed } = await import('@/lib/payments/process');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const body = await request.json().catch(() => ({}));
  const paymentId = body.paymentId as string | undefined;
  const slipPath = typeof body.slipPath === 'string' ? body.slipPath.trim() : '';

  if (!paymentId) return NextResponse.json({ error: 'missing_payment_id' }, { status: 400 });

  const paymentSnap = await db.collection(COLLECTIONS.PAYMENTS).doc(paymentId).get();
  if (!paymentSnap.exists) return NextResponse.json({ error: 'payment_not_found' }, { status: 404 });
  const payment = { id: paymentSnap.id, ...paymentSnap.data() } as any;

  if (payment.parentId !== session.uid) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  if (payment.status !== 'pending') {
    return NextResponse.json({ error: 'payment_not_pending', status: payment.status }, { status: 409 });
  }

  // การโอนเข้าบัญชีบริษัทต้องผ่าน Admin review ห้าม mark paid จาก client
  if (payment.method === 'bank_transfer') {
    // แพ็กเกจใช้ bookingId=null — prefix สลิปอ้าง paymentId แทน
    const expectedPrefix = payment.kind === 'package' && payment.packagePurchaseId
      ? `payment-slips/package-${payment.packagePurchaseId}/`
      : `payment-slips/${payment.bookingId}/`;
    if (!slipPath || !slipPath.startsWith(expectedPrefix) || slipPath.length > 512) {
      return NextResponse.json({ error: 'invalid_slip_path' }, { status: 400 });
    }
    const paymentRef = db.collection(COLLECTIONS.PAYMENTS).doc(paymentId);
    await paymentRef.update({
      slipPath,
      status: 'awaiting_review',
      submittedAt: new Date(),
      reviewNote: null,
      updatedAt: new Date(),
    } as any);
    let agentResult;
    let slipHash: string | null = null;
    try {
      const storage = getServerStorage();
      const bucketName = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || `${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.firebasestorage.app`;
      const fileRef = storage?.bucket(bucketName).file(slipPath);
      if (!fileRef) throw new Error('storage_unavailable');
      const [buffer] = await fileRef.download();
      const [metadata] = await fileRef.getMetadata();
      const mimeType = metadata.contentType || 'image/jpeg';
      const expectedReference = typeof payment.providerRef === 'string'
        ? payment.providerRef.replace(/^manual_/, '')
        : null;
      const { hashSlipBuffer } = await import('@/lib/payments/slip-dedupe');
      slipHash = hashSlipBuffer(buffer);
      agentResult = await analyzePaymentSlip({
        buffer,
        mimeType,
        expectedAmount: Number(payment.amount) || 0,
        expectedReference,
      });
    } catch {
      agentResult = { status: 'unavailable', confidence: null, extracted: {}, reasons: ['agent_input_unavailable'], model: null };
    }
    const recipientLast4 = (agentResult.extracted as any)?.recipientAccountLast4 || null;
    const recipientMatchesCompany = (() => {
      if (!recipientLast4) return null;
      const companyDigits = BANK_ACCOUNT.accountNumber.replace(/\D/g, '').slice(-4);
      return companyDigits ? recipientLast4 === companyDigits : null;
    })();

    // สลิปซ้ำ = สัญญาณเตือนแอดมิน ไม่ใช่เงื่อนไขอนุมัติ (ระบบไม่อนุมัติอัตโนมัติ)
    let duplicateSlip = false;
    if (slipHash) {
      const { isDuplicateSlip } = await import('@/lib/payments/slip-dedupe');
      const dupeSnap = await db.collection(COLLECTIONS.PAYMENTS)
        .where('slipHash', '==', slipHash)
        .limit(5)
        .get();
      duplicateSlip = isDuplicateSlip(dupeSnap.docs, paymentId);
    }

    await paymentRef.update({
      agentStatus: agentResult.status,
      agentConfidence: agentResult.confidence,
      agentExtracted: agentResult.extracted,
      agentReasons: agentResult.reasons,
      agentModel: agentResult.model,
      agentAnalyzedAt: new Date(),
      recipientLast4,
      recipientMatchesCompany,
      slipHash,
      duplicateSlip,
      updatedAt: new Date(),
    } as any);

    // ── การอนุมัติทั้งหมดขึ้นกับแอดมินเท่านั้น ──
    // เดิมมี auto-approve ตรงนี้ (อนุมัติทันทีถ้าผ่านทุกเงื่อนไข) แต่ทุกเงื่อนไข
    // มาจาก LLM ที่อ่านรูปซึ่งผู้ใช้ควบคุมเนื้อหาได้ ใส่ข้อความสั่งให้ผ่าน
    // ทุกข้อพร้อมกันได้ → เป็นช่องโกงเงิน จึงถอดออกแล้ว
    // ผลวิเคราะห์ข้างบนคงไว้เป็นข้อมูลประกอบการตัดสินของแอดมินเท่านั้น

    if (payment.kind === 'package') {
      return NextResponse.json({ ok: true, awaitingReview: true, purchaseId: payment.packagePurchaseId }, { status: 202 });
    }
    return NextResponse.json({ ok: true, awaitingReview: true, bookingId: payment.bookingId }, { status: 202 });
  }

  try {
    if (payment.provider === 'stripe') {
      return NextResponse.json(
        { error: 'awaiting_webhook', message: 'Stripe จะยืนยันการชำระเงินผ่าน webhook' },
        { status: 202 },
      );
    }

    if (MOCK_MODE) {
      // ── MOCK GATEWAY: สำเร็จทันที ──
      const transactionId = `mock_${generateRef('CHG')}`;
      const result = await markPaymentPaid(db, paymentId, { transactionId, providerRef: payment.providerRef });
      if (!result.ok) {
        return NextResponse.json({ error: result.reason }, { status: 409 });
      }
      // แพ็กเกจ (bookingId=null) คืน purchaseId ให้ client พาไปหน้าสำเร็จถูก
      if (payment.kind === 'package') {
        return NextResponse.json({ ok: true, purchaseId: payment.packagePurchaseId, transactionId });
      }
      return NextResponse.json({ ok: true, bookingId: payment.bookingId, transactionId });
    }

    // Legacy non-mock records are finalized only by their provider webhook.
    return NextResponse.json(
      { error: 'awaiting_webhook', message: 'การชำระเงินจะยืนยันเมื่อ gateway ส่ง webhook กลับมา' },
      { status: 202 },
    );
  } catch (e: any) {
    console.error('Confirm payment error:', e);
    return NextResponse.json({ error: 'confirm_failed', message: e.message }, { status: 502 });
  }
}

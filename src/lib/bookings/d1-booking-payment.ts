import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import { createD1Notification } from '@/lib/notifications/d1';
import { generateReceiptNumber } from '@/lib/payments/receipt-number';
import { calculateTaxWithholding } from '@/lib/payments/tax-withholding';
import { releaseD1PackageSessionEscrow } from '@/lib/d1-package-escrow';
import { buildD1ReferralRewardStatements, validateD1Coupon } from '@/lib/d1-promotions';
import {allowsNewPayment,serverFinancialConfiguration} from '@/lib/payments/financial-environment';

type D1Result = { success: boolean; meta: { changes: number } };
type D1BoundStatement = {
  first(): Promise<unknown>;
  run(): Promise<D1Result>;
};
type D1PreparedStatement = {
  bind(...values: (string | number | null)[]): D1BoundStatement;
};
export type D1BookingDatabase = {
  prepare(sql: string): D1PreparedStatement;
  batch(statements: D1BoundStatement[]): Promise<D1Result[]>;
};

const bookingInput = z.object({
  courseId: z.string().min(1).max(128),
  parentId: z.string().min(1).max(128),
  studentId: z.string().min(1).max(128),
  bookingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  notes: z.string().trim().max(500).nullable().default(null),
});

const bookingRow = z.object({
  id: z.string(),
  teacherId: z.string(),
  parentId: z.string(),
  studentId: z.string(),
  totalPriceSatang: z.number().int().nonnegative(),
});

export async function createD1Booking(db: D1BookingDatabase, input: unknown) {
  const parsed = bookingInput.safeParse(input);
  if (!parsed.success || parsed.data.endTime <= parsed.data.startTime) return { ok: false, error: 'invalid_slot' as const };
  const value = parsed.data;
  const row = bookingRow.safeParse(await db.prepare(`
    INSERT INTO bookings (
      id, course_id, teacher_id, parent_id, student_id, booking_date, start_time, end_time,
      total_price_satang, notes
    )
    SELECT ?, c.id, c.teacher_id, p.id, s.id, ?, ?, ?, c.price_satang, ?
    FROM courses AS c
    JOIN accounts AS p ON p.id = ? AND p.role = 'parent' AND p.disabled_at IS NULL
    JOIN students AS s ON s.id = ? AND s.parent_id = p.id
    JOIN teacher_profiles AS t ON t.account_id = c.teacher_id AND t.is_active = 1 AND t.is_approved = 1
    WHERE c.id = ? AND c.is_active = 1
      AND EXISTS (
        SELECT 1 FROM schedules AS sch
        WHERE sch.course_id = c.id AND sch.is_active = 1
          AND ? >= sch.start_date AND (sch.end_date IS NULL OR ? <= sch.end_date)
          AND (
            (sch.is_recurring = 1 AND sch.day_of_week = CAST(strftime('%w', ?) AS INTEGER))
            OR (sch.is_recurring = 0 AND sch.start_date = ?)
          )
          AND sch.start_time <= ? AND sch.end_time >= ?
      )
      AND NOT EXISTS (
        SELECT 1 FROM bookings AS b
        WHERE b.teacher_id = c.teacher_id AND b.booking_date = ?
          AND b.status IN ('pending', 'confirmed')
          AND b.start_time < ? AND b.end_time > ?
      )
    RETURNING id, teacher_id AS teacherId, parent_id AS parentId, student_id AS studentId,
      total_price_satang AS totalPriceSatang
  `).bind(
    crypto.randomUUID(), value.bookingDate, value.startTime, value.endTime, value.notes,
    value.parentId, value.studentId, value.courseId,
    value.bookingDate, value.bookingDate, value.bookingDate, value.bookingDate,
    value.startTime, value.endTime,
    value.bookingDate, value.endTime, value.startTime,
  ).first());
  if (!row.success) return { ok: false, error: 'slot_unavailable' as const };
  await createD1Notification(db, {
    userId: row.data.teacherId,
    type: 'booking',
    entityId: `created:${row.data.id}`,
    title: 'มีการจองเรียนใหม่',
    body: 'มีผู้ปกครองสร้างรายการจองใหม่ กรุณาตรวจสอบตารางสอน',
    data: { bookingId: row.data.id },
  });
  return { ok: true, booking: row.data };
}

export async function createD1RecurringBookings(
  db: D1BookingDatabase,
  input: {
    courseId: string;
    parentId: string;
    studentId: string;
    dates: Array<{ date: string; startTime: string; endTime: string }>;
    notes?: string | null;
  },
) {
  const created: string[] = [];
  const skipped: Array<{ date: string; reason: string }> = [];
  for (const slot of input.dates.slice(0, 8)) {
    const result = await createD1Booking(db, {
      courseId: input.courseId,
      parentId: input.parentId,
      studentId: input.studentId,
      bookingDate: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      notes: input.notes ?? null,
    });
    if (result.ok && result.booking) created.push(result.booking.id);
    else skipped.push({ date: slot.date, reason: result.ok ? 'slot_unavailable' : (result.error || 'slot_unavailable') });
  }
  return { created, skipped };
}

const paymentInput = z.object({
  bookingId: z.string().min(1).max(128),
  parentId: z.string().min(1).max(128),
  method: z.enum(['stripe_checkout', 'promptpay', 'credit_card', 'truemoney', 'bank_transfer']),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9:_-]{16,128}$/),
  useWallet: z.boolean().optional().default(false),
  couponCode: z.string().trim().max(32).nullable().optional().default(null),
});

const paymentRow = z.object({
  id: z.string(),
  amountSatang: z.number().int().nonnegative(),
  platformFeeSatang: z.number().int().nonnegative(),
  netAmountSatang: z.number().int().nonnegative(),
  grossAmountSatang: z.number().int().nonnegative(),
  walletAppliedSatang: z.number().int().nonnegative(),
  walletPayoutSatang: z.number().int().nonnegative(),
  couponId: z.string().nullable(),
  couponCode: z.string().nullable(),
  discountSatang: z.number().int().nonnegative(),
});

export async function createD1Payment(db: D1BookingDatabase, input: unknown) {
  const parsed = paymentInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  const value = parsed.data;
  const existing = paymentRow.safeParse(await db.prepare(`
    SELECT id, amount_satang AS amountSatang, platform_fee_satang AS platformFeeSatang,
      net_amount_satang AS netAmountSatang, coalesce(nullif(gross_amount_satang, 0), amount_satang) AS grossAmountSatang,
      wallet_applied_satang AS walletAppliedSatang, wallet_payout_satang AS walletPayoutSatang,
      coupon_id AS couponId, coupon_code AS couponCode, discount_amount_satang AS discountSatang
    FROM payments WHERE idempotency_key = ? AND parent_id = ? AND booking_id = ?
  `).bind(value.idempotencyKey, value.parentId, value.bookingId).first());
  if (existing.success) return { ok: true, created: false, payment: existing.data };

  const booking = await db.prepare(`SELECT total_price_satang AS grossAmountSatang FROM bookings
    WHERE id = ? AND parent_id = ? AND status = 'pending'`)
    .bind(value.bookingId, value.parentId).first() as { grossAmountSatang?: number } | null;
  if (!booking || !Number.isSafeInteger(booking.grossAmountSatang) || (booking.grossAmountSatang || 0) <= 0) {
    return { ok: false, error: 'booking_not_payable' as const };
  }
  const listPriceSatang = booking.grossAmountSatang || 0;
  let couponId: string | null = null;
  let couponCode: string | null = null;
  let discountSatang = 0;
  if (value.couponCode) {
    const coupon = await validateD1Coupon(db, value.couponCode, listPriceSatang, value.parentId);
    if (!coupon.ok) return { ok: false, error: 'coupon_invalid' as const, reason: coupon.reason, minAmount: coupon.minAmount };
    couponId = coupon.coupon.id;
    couponCode = coupon.coupon.code;
    discountSatang = coupon.discountSatang;
  }
  const grossAmountSatang = Math.max(0, listPriceSatang - discountSatang);
  const walletRow = value.useWallet ? await db.prepare(`SELECT coalesce(sum(amount_satang), 0) AS balanceSatang
    FROM parent_wallet_transactions WHERE parent_id = ?`).bind(value.parentId).first() as { balanceSatang?: number } | null : null;
  const walletAppliedSatang = value.useWallet
    ? Math.max(0, Math.min(grossAmountSatang, Number(walletRow?.balanceSatang) || 0))
    : 0;
  const amountSatang = grossAmountSatang - walletAppliedSatang;
  const financialConfig=serverFinancialConfiguration();
  if(financialConfig.FINANCIAL_ENVIRONMENT==='live'&&!allowsNewPayment('live',financialConfig,value.method,amountSatang)) {
    return {ok:false,error:'live_payments_unavailable' as const};
  }
  const totalFeeSatang = Math.round(grossAmountSatang * 20 / 100);
  const platformFeeSatang = Math.round(amountSatang * 20 / 100);
  const netAmountSatang = amountSatang - platformFeeSatang;
  const walletPlatformFeeSatang = totalFeeSatang - platformFeeSatang;
  const walletPayoutSatang = walletAppliedSatang - walletPlatformFeeSatang;

  const row = paymentRow.safeParse(await db.prepare(`
    INSERT INTO payments (
      id, booking_id, parent_id, teacher_id, amount_satang, platform_fee_satang,
      net_amount_satang, method, idempotency_key, gross_amount_satang, wallet_applied_satang,
      wallet_platform_fee_satang, wallet_payout_satang, coupon_id, coupon_code, discount_amount_satang
    )
    SELECT ?, b.id, b.parent_id, b.teacher_id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    FROM bookings AS b
    WHERE b.id = ? AND b.parent_id = ? AND b.status = 'pending'
      AND b.total_price_satang = ?
    RETURNING id, amount_satang AS amountSatang, platform_fee_satang AS platformFeeSatang,
      net_amount_satang AS netAmountSatang, gross_amount_satang AS grossAmountSatang,
      wallet_applied_satang AS walletAppliedSatang, wallet_payout_satang AS walletPayoutSatang,
      coupon_id AS couponId, coupon_code AS couponCode, discount_amount_satang AS discountSatang
  `).bind(
    crypto.randomUUID(), amountSatang, platformFeeSatang, netAmountSatang, value.method, value.idempotencyKey,
    listPriceSatang, walletAppliedSatang, walletPlatformFeeSatang, walletPayoutSatang,
    couponId, couponCode, discountSatang, value.bookingId, value.parentId, listPriceSatang,
  ).first());
  if (!row.success) return { ok: false, error: 'booking_not_payable' as const };
  return { ok: true, created: true, payment: row.data };
}

export async function markD1PaymentPaid(
  db: D1BookingDatabase,
  paymentId: string,
  providerRef: string,
) {
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(providerRef)) return { ok: false, reason: 'invalid_provider_ref' as const };
  const receiptIssuedAt = Math.floor(Date.now() / 1000);
  const receiptNumber = generateReceiptNumber(paymentId, new Date(receiptIssuedAt * 1000));
  const result = await db.batch([
    db.prepare(`
      UPDATE payments SET status = 'paid', provider_ref = ?, escrow_processed = 1,
        paid_at = unixepoch(), receipt_number = coalesce(receipt_number, ?),
        receipt_issued_at = coalesce(receipt_issued_at, ?), coupon_consumed = CASE WHEN coupon_id IS NULL THEN coupon_consumed ELSE 1 END,
        updated_at = unixepoch()
      WHERE id = ? AND status IN ('pending', 'awaiting_review') AND escrow_processed = 0
        AND (?=0 OR (payment_provider='stripe' AND lower(substr(?,1,5))<>'mock_') OR method='bank_transfer' OR amount_satang=0)
        AND (wallet_applied_satang = 0 OR wallet_applied_satang <= coalesce((
          SELECT sum(amount_satang) FROM parent_wallet_transactions WHERE parent_id = payments.parent_id
        ), 0))
        AND (coupon_id IS NULL OR EXISTS (
          SELECT 1 FROM coupons c WHERE c.id = payments.coupon_id AND c.is_active = 1
            AND (c.expires_at IS NULL OR c.expires_at >= unixepoch())
            AND (c.usage_limit IS NULL OR c.used_count < c.usage_limit)
            AND (c.scope <> 'first_booking' OR (
              c.owner_id = payments.parent_id
              AND NOT EXISTS (SELECT 1 FROM payments p2 WHERE p2.parent_id = payments.parent_id AND p2.id <> payments.id AND p2.status = 'paid')
              AND NOT EXISTS (SELECT 1 FROM package_purchases pp WHERE pp.parent_id = payments.parent_id AND pp.status IN ('active', 'depleted'))
            ))
        ))
    `).bind(providerRef, receiptNumber, receiptIssuedAt, paymentId,process.env.FINANCIAL_ENVIRONMENT==='live'?1:0,providerRef),
    db.prepare(`INSERT INTO coupon_redemptions (idempotency_key, coupon_id, parent_id, payment_id, package_purchase_id, discount_amount_satang)
      SELECT 'payment:' || id, coupon_id, parent_id, id, NULL, discount_amount_satang
      FROM payments WHERE id = ? AND status = 'paid' AND coupon_id IS NOT NULL
      ON CONFLICT(idempotency_key) DO NOTHING`).bind(paymentId),
    db.prepare(`UPDATE coupons SET used_count = used_count + 1, updated_at = unixepoch()
      WHERE id = (SELECT coupon_id FROM coupon_redemptions WHERE idempotency_key = 'payment:' || ?)
        AND changes() = 1 AND (usage_limit IS NULL OR used_count < usage_limit)`).bind(paymentId),
    db.prepare(`
      INSERT INTO parent_wallet_transactions (
        id, parent_id, kind, amount_satang, balance_after_satang, payment_id, booking_id, note, idempotency_key
      )
      SELECT ?, p.parent_id, 'spend', -p.wallet_applied_satang,
        coalesce((SELECT sum(t.amount_satang) FROM parent_wallet_transactions t WHERE t.parent_id = p.parent_id), 0) - p.wallet_applied_satang,
        p.id, p.booking_id, 'ใช้เครดิตชำระค่าคอร์ส', 'spend:' || p.id
      FROM payments p WHERE p.id = ? AND p.status = 'paid' AND p.escrow_processed = 1 AND p.wallet_applied_satang > 0
      ON CONFLICT(idempotency_key) DO NOTHING
    `).bind(crypto.randomUUID(), paymentId),
    ...buildD1ReferralRewardStatements(db, { paymentId }),
    db.prepare(`
      INSERT INTO wallet_ledger (id, teacher_id, payment_id, kind, bucket, amount_satang)
      SELECT ?, teacher_id, id, 'escrow_hold', 'pending', net_amount_satang + wallet_payout_satang
      FROM payments WHERE id = ? AND status = 'paid' AND escrow_processed = 1
      ON CONFLICT(payment_id, kind, bucket) DO NOTHING
    `).bind(crypto.randomUUID(), paymentId),
    db.prepare(`
      UPDATE bookings SET status = 'confirmed', updated_at = unixepoch()
      WHERE id = (SELECT booking_id FROM payments WHERE id = ?)
        AND status = 'pending'
        AND EXISTS (SELECT 1 FROM payments p WHERE p.id = ? AND p.status = 'paid')
    `).bind(paymentId, paymentId),
  ]);
  const changed = (result[0]?.meta.changes ?? 0) === 1;
  if (!changed) {
    const current = await db.prepare('SELECT status, wallet_applied_satang AS walletAppliedSatang, coupon_id AS couponId FROM payments WHERE id = ?')
      .bind(paymentId).first() as { status?: string; walletAppliedSatang?: number; couponId?: string | null } | null;
    if (current?.status === 'paid') return { ok: true, changed: false };
    if (current?.couponId) return { ok: false, reason: 'coupon_unavailable' as const };
    return { ok: false, reason: (Number(current?.walletAppliedSatang) || 0) > 0 ? 'insufficient_credit' as const : 'payment_not_pending' as const };
  }
  if (changed) {
    const owner = await db.prepare(`
      SELECT b.parent_id AS parentId, b.student_id AS studentId
      FROM payments AS p JOIN bookings AS b ON b.id = p.booking_id WHERE p.id = ?
    `).bind(paymentId).first() as { parentId?: string; studentId?: string } | null;
    if (owner?.parentId) await createD1Notification(db, {
      userId: owner.parentId,
      type: 'payment',
      entityId: `paid:${paymentId}`,
      title: 'ชำระเงินสำเร็จ',
      body: 'การจองเรียนของคุณได้รับการยืนยันแล้ว',
      data: { paymentId },
    });
  }
  return { ok: true, changed };
}

export async function markD1Attendance(
  db: D1BookingDatabase,
  input: { bookingId: string; teacherId: string; sessionDate: string; status: 'present' | 'absent' | 'late' | 'excused' | 'pending'; notes?: string | null },
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.sessionDate)) return { ok: false, error: 'invalid_date' as const };
  const prior = await db.prepare(`
    SELECT status FROM attendance WHERE booking_id = ? AND session_date = ?
  `).bind(input.bookingId, input.sessionDate).first() as { status?: string } | null;
  if (prior?.status === 'present' && input.status !== 'present') {
    return { ok: false, error: 'attendance_locked' as const };
  }
  const payment = input.status === 'present' ? await db.prepare(`
    SELECT p.id, p.net_amount_satang AS cashNetSatang, p.net_amount_satang + p.wallet_payout_satang AS netAmountSatang, p.payout_amount_satang AS payoutAmountSatang,
      p.tax_withheld_at AS taxWithheldAt,
      EXISTS (SELECT 1 FROM wallet_ledger l WHERE l.payment_id = p.id AND l.kind = 'escrow_release' AND l.bucket = 'available') AS alreadyReleased
    FROM payments p JOIN bookings b ON b.id = p.booking_id
      WHERE b.id = ? AND b.teacher_id = ? AND p.status = 'paid' LIMIT 1
  `).bind(input.bookingId, input.teacherId).first() as {
    id?: string; cashNetSatang?: number; netAmountSatang?: number; payoutAmountSatang?: number | null; taxWithheldAt?: number | null; alreadyReleased?: number;
  } | null : null;
  const hasUnreleasedTaxMarker = Boolean(payment?.id)
    && !payment?.taxWithheldAt
    && payment?.payoutAmountSatang == null
    && payment?.alreadyReleased !== 1;
  const tax = payment?.id && hasUnreleasedTaxMarker
    ? calculateTaxWithholding(Number(payment.netAmountSatang) || 0)
    : null;
  const releasedAt = Math.floor(Date.now() / 1000);
  const statements = [
    db.prepare(`
      INSERT INTO attendance (id, booking_id, teacher_id, session_date, status, notes)
      SELECT ?, b.id, b.teacher_id, ?, ?, ?
      FROM bookings AS b
      WHERE b.id = ? AND b.teacher_id = ?
      ON CONFLICT(booking_id, session_date) DO UPDATE SET
        status = excluded.status, notes = excluded.notes, updated_at = unixepoch()
    `).bind(crypto.randomUUID(), input.sessionDate, input.status, input.notes ?? null, input.bookingId, input.teacherId),
    db.prepare(`
      UPDATE bookings SET status = 'completed', updated_at = unixepoch()
      WHERE id = ? AND teacher_id = ? AND status = 'confirmed' AND ? = 'present'
    `).bind(input.bookingId, input.teacherId, input.status),
    ...(payment?.id && tax ? [db.prepare(`
      UPDATE payments SET tax_withheld_satang = ?, payout_amount_satang = ?, tax_withheld_at = ?,
        tax_exempt_reason = ?, stripe_cash_payout_cap_satang = CASE WHEN payment_provider='stripe' THEN
        ? ELSE NULL END, updated_at = unixepoch()
      WHERE id = ? AND status = 'paid' AND tax_withheld_at IS NULL AND payout_amount_satang IS NULL
        AND NOT EXISTS (SELECT 1 FROM wallet_ledger l WHERE l.payment_id = payments.id AND l.kind = 'escrow_release' AND l.bucket = 'available')
    `).bind(tax.taxWithheldSatang, tax.payoutAmountSatang, releasedAt, tax.taxExemptReason,
      Number(BigInt(tax.payoutAmountSatang) * BigInt(payment.cashNetSatang || 0) / BigInt(payment.netAmountSatang || 1)), payment.id)] : []),
    db.prepare(`
      INSERT INTO wallet_ledger (id, teacher_id, payment_id, kind, bucket, amount_satang)
      SELECT ?, p.teacher_id, p.id, 'escrow_release', 'pending', -(p.net_amount_satang + p.wallet_payout_satang)
      FROM payments AS p JOIN bookings AS b ON b.id = p.booking_id
      WHERE p.booking_id = ? AND p.status = 'paid' AND (p.net_amount_satang + p.wallet_payout_satang) > 0 AND b.teacher_id = ? AND ? = 'present'
      ON CONFLICT(payment_id, kind, bucket) DO NOTHING
    `).bind(crypto.randomUUID(), input.bookingId, input.teacherId, input.status),
    db.prepare(`
      INSERT INTO wallet_ledger (id, teacher_id, payment_id, kind, bucket, amount_satang)
      SELECT ?, p.teacher_id, p.id, 'escrow_release', 'available', coalesce(p.payout_amount_satang, p.net_amount_satang + p.wallet_payout_satang)
      FROM payments AS p JOIN bookings AS b ON b.id = p.booking_id
      WHERE p.booking_id = ? AND p.status = 'paid' AND (p.net_amount_satang + p.wallet_payout_satang) > 0 AND b.teacher_id = ? AND ? = 'present'
      ON CONFLICT(payment_id, kind, bucket) DO NOTHING
    `).bind(crypto.randomUUID(), input.bookingId, input.teacherId, input.status),
  ];
  const result = await db.batch(statements);
  if ((result[0]?.meta.changes ?? 0) !== 1) return { ok: false };
  if (input.status === 'present') {
    const packageRelease = await releaseD1PackageSessionEscrow(db, input.bookingId, input.teacherId);
    if (!packageRelease.ok && packageRelease.error !== 'not_credit_booking') return { ok: false, error: packageRelease.error };
  }
  const parent = await db.prepare('SELECT parent_id AS parentId FROM bookings WHERE id = ? AND teacher_id = ?').bind(input.bookingId, input.teacherId).first() as { parentId?: string } | null;
  if (parent?.parentId) await createD1Notification(db, {
    userId: parent.parentId,
    type: 'attendance',
    entityId: `attendance:${input.bookingId}:${input.sessionDate}`,
    title: 'แจ้งการเข้าเรียน',
    body: `สถานะการเข้าเรียน: ${input.status}`,
    data: { bookingId: input.bookingId, sessionDate: input.sessionDate, status: input.status },
  });
  return { ok: true };
}

export async function getD1TeacherWallet(db: D1SessionDatabase, teacherId: string) {
  const row = z.object({
    pending: z.number().int(),
    available: z.number().int(),
  }).parse(await db.prepare(`
    SELECT
      coalesce(sum(CASE WHEN bucket = 'pending' THEN amount_satang ELSE 0 END), 0)
        - coalesce((SELECT sum(teacher_debit_satang) FROM stripe_refund_teacher_adjustments WHERE teacher_id=? AND bucket='pending'),0)
        - coalesce((SELECT sum(teacher_debit_satang) FROM stripe_wallet_refund_adjustments WHERE teacher_id=? AND bucket='pending'),0)
        - coalesce((SELECT sum(pending_debit_satang) FROM stripe_dispute_teacher_adjustments WHERE teacher_id=? AND booking_payment_id IS NOT NULL),0)
        + coalesce((SELECT sum(pending_neutralization_satang) FROM stripe_cancellation_settlements WHERE teacher_id=? AND status='released'),0) AS pending,
      coalesce(sum(CASE WHEN bucket = 'available' THEN amount_satang ELSE 0 END), 0)
        - coalesce((SELECT sum(teacher_debit_satang) FROM stripe_refund_teacher_adjustments WHERE teacher_id=? AND bucket='available'),0)
        - coalesce((SELECT sum(teacher_debit_satang) FROM stripe_wallet_refund_adjustments WHERE teacher_id=? AND bucket='available'),0)
        - coalesce((SELECT sum(available_debit_satang) FROM stripe_dispute_teacher_adjustments WHERE teacher_id=? AND booking_payment_id IS NOT NULL),0)
        - coalesce((SELECT sum(refund_debit_satang+dispute_debit_satang) FROM stripe_cancellation_loss_adjustments WHERE teacher_id=?),0) AS available
    FROM wallet_ledger WHERE teacher_id = ?
  `).bind(teacherId, teacherId, teacherId, teacherId, teacherId, teacherId, teacherId, teacherId, teacherId).first());
  return {
    pendingSatang: Math.max(0, row.pending),
    availableSatang: Math.max(0, row.available),
  };
}

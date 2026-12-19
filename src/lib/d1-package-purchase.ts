import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';
import { z } from 'zod';
import { buildD1ReferralRewardStatements, validateD1Coupon } from '@/lib/d1-promotions';
import {allowsNewPayment,serverFinancialConfiguration} from '@/lib/payments/financial-environment';

const idempotencyKeySchema = z.string().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/);

export async function createD1PackagePurchase(
  db: D1BookingDatabase,
  input: { packageId: string; parentId: string; studentId: string; method: string; idempotencyKey: string; useWallet?: boolean; couponCode?: string | null },
) {
  const key = idempotencyKeySchema.safeParse(input.idempotencyKey);
  if (!key.success) return { ok: false, error: 'invalid_input' as const };

  const idempotentResult = async (prior: { id?: string; packageId?: string; parentId?: string; studentId?: string | null; amountSatang?: number; walletAppliedSatang?: number; discountSatang?: number; couponCode?: string | null; paymentId?: string | null; paymentMethod?: string | null; paymentStatus?: string | null; paymentAmountSatang?: number | null; status?: string } | null) => {
    if (!prior?.id) return null;
    if (prior.packageId !== input.packageId || prior.parentId !== input.parentId || prior.studentId !== input.studentId) {
      return { ok: false as const, error: 'idempotency_conflict' as const };
    }
    if (prior.status === 'pending' && (prior.paymentMethod === 'bank_transfer' || prior.paymentMethod === 'stripe_checkout') && prior.paymentId) {
      return { ok: true as const, created: false, paidByMock: false, paymentId: prior.paymentId, purchaseId: prior.id,
        amountSatang: prior.paymentAmountSatang ?? 0, walletAppliedSatang: prior.walletAppliedSatang || 0,
        discountSatang: prior.discountSatang || 0, couponCode: prior.couponCode || null,
        awaitingReview: prior.paymentStatus === 'awaiting_review' };
    }
    if (prior.status !== 'active') return { ok: false as const, error: 'purchase_not_active' as const };
    return { ok: true as const, created: false, paidByMock: true, paymentId: prior.paymentId || prior.id, purchaseId: prior.id, amountSatang: prior.amountSatang || 0, walletAppliedSatang: prior.walletAppliedSatang || 0, discountSatang: prior.discountSatang || 0, couponCode: prior.couponCode || null };
  };
  const readByKey = () => db.prepare(`
    SELECT p.id, p.package_id AS packageId, p.parent_id AS parentId, p.student_id AS studentId,
      p.amount_satang AS amountSatang, p.wallet_applied_satang AS walletAppliedSatang,
      p.discount_amount_satang AS discountSatang, p.coupon_code AS couponCode, p.payment_id AS paymentId, p.status,
      r.method AS paymentMethod, r.status AS paymentStatus, r.amount_satang AS paymentAmountSatang
    FROM package_purchases p LEFT JOIN package_payment_records r ON r.id = p.payment_id
    WHERE p.idempotency_key = ?
  `).bind(key.data).first() as Promise<{ id?: string; packageId?: string; parentId?: string; studentId?: string | null; amountSatang?: number; walletAppliedSatang?: number; discountSatang?: number; couponCode?: string | null; paymentId?: string | null; paymentMethod?: string | null; paymentStatus?: string | null; paymentAmountSatang?: number | null; status?: string } | null>;
  const previous = await idempotentResult(await readByKey());
  if (previous) return previous;

  const pkg = await db.prepare(`
    SELECT p.id, p.teacher_id AS teacherId, p.course_id AS courseId,
      p.sessions_total AS sessionsTotal, p.price_satang AS amountSatang
    FROM packages AS p
    JOIN courses AS c ON c.id = p.course_id AND c.is_active = 1
    JOIN teacher_profiles AS t ON t.account_id = p.teacher_id AND t.is_active = 1 AND t.is_approved = 1
    WHERE p.id = ? AND p.is_active = 1
  `).bind(input.packageId).first() as { id?: string; teacherId?: string; courseId?: string; sessionsTotal?: number; amountSatang?: number } | null;
  if (!pkg?.id || !pkg.teacherId || !pkg.courseId) return { ok: false, error: 'package_not_found' as const };
  const student = await db.prepare('SELECT id FROM students WHERE id = ? AND parent_id = ?').bind(input.studentId, input.parentId).first();
  if (!student) return { ok: false, error: 'forbidden' as const };
  const activePurchase = await db.prepare(`
    SELECT id FROM package_purchases
    WHERE package_id = ? AND parent_id = ? AND student_id = ?
      AND status = 'active' AND sessions_remaining > 0 LIMIT 1
  `).bind(pkg.id, input.parentId, input.studentId).first() as { id?: string } | null;
  if (activePurchase?.id) return { ok: false, error: 'already_owned' as const };

  let couponId: string | null = null;
  let couponCode: string | null = null;
  let discountSatang = 0;
  if (input.couponCode) {
    const coupon = await validateD1Coupon(db, input.couponCode, Number(pkg.amountSatang) || 0, input.parentId);
    if (!coupon.ok) return { ok: false, error: 'coupon_invalid' as const, reason: coupon.reason, minAmount: coupon.minAmount };
    couponId = coupon.coupon.id;
    couponCode = coupon.coupon.code;
    discountSatang = coupon.discountSatang;
  }
  const grossAfterDiscount = Math.max(0, (Number(pkg.amountSatang) || 0) - discountSatang);

  const wallet = input.useWallet
    ? await db.prepare('SELECT coalesce(sum(amount_satang), 0) AS balanceSatang FROM parent_wallet_transactions WHERE parent_id = ?').bind(input.parentId).first() as { balanceSatang?: number } | null
    : null;
  const walletAppliedSatang = input.useWallet
    ? Math.max(0, Math.min(grossAfterDiscount, Number(wallet?.balanceSatang) || 0))
    : 0;

  const cashAmountSatang = grossAfterDiscount - walletAppliedSatang;
  const financialConfig=serverFinancialConfiguration();
  if(financialConfig.FINANCIAL_ENVIRONMENT==='live'&&!allowsNewPayment('live',financialConfig,input.method,cashAmountSatang)) {
    return {ok:false,error:'live_payments_unavailable' as const};
  }
  if ((input.method === 'bank_transfer' || input.method === 'stripe_checkout') && cashAmountSatang > 0) {
    const purchaseId = crypto.randomUUID();
    const paymentId = crypto.randomUUID();
    const cashFeeSatang = Math.round(cashAmountSatang * 20 / 100);
    try {
      const results = await db.batch([
        db.prepare(`
          INSERT INTO package_purchases (
            id, package_id, parent_id, teacher_id, course_id, student_id, idempotency_key,
            sessions_total, sessions_remaining, amount_satang, net_amount_satang, status, payment_id,
            wallet_applied_satang, coupon_id, coupon_code, discount_amount_satang
          ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, round(? * 80 / 100), 'pending', ?, ?, ?, ?, ?
            WHERE ? <= coalesce((SELECT sum(amount_satang) FROM parent_wallet_transactions WHERE parent_id = ?), 0)
              AND NOT EXISTS (SELECT 1 FROM package_purchases WHERE package_id = ? AND parent_id = ? AND student_id = ?
                AND status = 'active' AND sessions_remaining > 0)
              AND (? IS NULL OR EXISTS (
                SELECT 1 FROM coupons c WHERE c.id = ? AND c.is_active = 1
                  AND (c.expires_at IS NULL OR c.expires_at >= unixepoch())
                  AND (c.usage_limit IS NULL OR c.used_count < c.usage_limit)
                  AND (c.scope <> 'first_booking' OR (c.owner_id = ?
                    AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.parent_id = ? AND p.status = 'paid')
                    AND NOT EXISTS (SELECT 1 FROM package_purchases p WHERE p.parent_id = ? AND p.status IN ('active', 'depleted'))))
              ))
          ON CONFLICT(idempotency_key) DO NOTHING
        `).bind(
          purchaseId, pkg.id, input.parentId, pkg.teacherId, pkg.courseId, input.studentId,
          key.data, pkg.sessionsTotal ?? 0, pkg.sessionsTotal ?? 0, grossAfterDiscount, grossAfterDiscount,
          paymentId, walletAppliedSatang, couponId, couponCode, discountSatang,
          walletAppliedSatang, input.parentId, pkg.id, input.parentId, input.studentId,
          couponId, couponId, input.parentId, input.parentId, input.parentId,
        ),
        db.prepare(`
          INSERT INTO package_payment_records (
            id, purchase_id, parent_id, teacher_id, amount_satang, platform_fee_satang,
            net_amount_satang, method, status, idempotency_key
          ) SELECT ?, p.id, p.parent_id, p.teacher_id, ?, ?, ?, ?, 'pending', ?
            FROM package_purchases p WHERE p.id = ? AND p.status = 'pending' AND changes() = 1
          ON CONFLICT(idempotency_key) DO NOTHING
        `).bind(paymentId, cashAmountSatang, cashFeeSatang, cashAmountSatang - cashFeeSatang, input.method, key.data + ':payment', purchaseId),
      ]);
      if ((results[0]?.meta.changes ?? 0) !== 1 || (results[1]?.meta.changes ?? 0) !== 1) {
        const previous = await idempotentResult(await readByKey());
        if (previous) return previous;
        if (couponId) return { ok: false, error: 'coupon_invalid' as const, reason: 'exhausted' };
        if (walletAppliedSatang > 0) return { ok: false, error: 'insufficient_credit' as const };
        return { ok: false, error: 'purchase_failed' as const };
      }
      return { ok: true, created: true, paidByMock: false, paymentId, purchaseId,
        amountSatang: cashAmountSatang, walletAppliedSatang, discountSatang, couponCode, awaitingReview: false };
    } catch {
      const previous = await idempotentResult(await readByKey());
      if (previous) return previous;
      return { ok: false, error: 'purchase_failed' as const };
    }
  }

  const purchaseId = crypto.randomUUID();
  try {
    const results = await db.batch([
      db.prepare(`
        INSERT INTO package_purchases (
          id, package_id, parent_id, teacher_id, course_id, student_id, idempotency_key,
          sessions_total, sessions_remaining, amount_satang, net_amount_satang, status, payment_id,
          wallet_applied_satang, coupon_id, coupon_code, discount_amount_satang
        ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, round(? * 80 / 100), 'active', ?, ?, ?, ?, ?
          WHERE ? <= coalesce((SELECT sum(amount_satang) FROM parent_wallet_transactions WHERE parent_id = ?), 0)
            AND (? IS NULL OR EXISTS (
              SELECT 1 FROM coupons c WHERE c.id = ? AND c.is_active = 1
                AND (c.expires_at IS NULL OR c.expires_at >= unixepoch())
                AND (c.usage_limit IS NULL OR c.used_count < c.usage_limit)
                AND (c.scope <> 'first_booking' OR (c.owner_id = ?
                  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.parent_id = ? AND p.status = 'paid')
                  AND NOT EXISTS (SELECT 1 FROM package_purchases p WHERE p.parent_id = ? AND p.status IN ('active', 'depleted'))))
            ))
        ON CONFLICT(idempotency_key) DO NOTHING
      `).bind(
        purchaseId, pkg.id, input.parentId, pkg.teacherId, pkg.courseId, input.studentId,
        key.data, pkg.sessionsTotal ?? 0, pkg.sessionsTotal ?? 0, grossAfterDiscount,
        grossAfterDiscount, purchaseId, walletAppliedSatang, couponId, couponCode, discountSatang,
        walletAppliedSatang, input.parentId, couponId, couponId, input.parentId, input.parentId, input.parentId,
      ),
      db.prepare(`
        INSERT INTO package_credit_ledger (id, purchase_id, parent_id, booking_id, kind, sessions_delta, balance_after)
        SELECT ?, p.id, p.parent_id, NULL, 'purchase', p.sessions_total, p.sessions_remaining
        FROM package_purchases p WHERE p.id = ? AND changes() = 1
      `).bind(crypto.randomUUID(), purchaseId),
      db.prepare(`UPDATE packages SET sold_count = sold_count + 1 WHERE id = ? AND changes() = 1`).bind(pkg.id),
      db.prepare(`INSERT INTO parent_wallet_transactions (
          id, parent_id, kind, amount_satang, balance_after_satang, package_purchase_id, note, idempotency_key
        )
        SELECT ?, p.parent_id, 'spend', -p.wallet_applied_satang,
          coalesce((SELECT sum(t.amount_satang) FROM parent_wallet_transactions t WHERE t.parent_id = p.parent_id), 0) - p.wallet_applied_satang,
          p.id, 'ใช้เครดิตซื้อแพ็กเกจ', 'package-spend:' || p.id
        FROM package_purchases p WHERE p.id = ? AND p.wallet_applied_satang > 0 AND changes() = 1
        ON CONFLICT(idempotency_key) DO NOTHING
      `).bind(crypto.randomUUID(), purchaseId),
      db.prepare(`INSERT INTO coupon_redemptions (idempotency_key,coupon_id,parent_id,payment_id,package_purchase_id,discount_amount_satang)
        SELECT 'package:' || id,coupon_id,parent_id,NULL,id,discount_amount_satang
        FROM package_purchases WHERE id = ? AND status = 'active' AND coupon_id IS NOT NULL
        ON CONFLICT(idempotency_key) DO NOTHING`).bind(purchaseId),
      db.prepare(`UPDATE coupons SET used_count = used_count + 1, updated_at = unixepoch()
        WHERE id = (SELECT coupon_id FROM coupon_redemptions WHERE idempotency_key = 'package:' || ?)
          AND changes() = 1 AND (usage_limit IS NULL OR used_count < usage_limit)`).bind(purchaseId),
      ...buildD1ReferralRewardStatements(db, { packagePurchaseId: purchaseId }),
    ]);
    if ((results[0]?.meta.changes ?? 0) === 0) {
      const previous = await idempotentResult(await readByKey());
      if (previous) return previous;
      if (couponId) return { ok: false, error: 'coupon_invalid' as const, reason: 'exhausted' };
      if (walletAppliedSatang > 0) return { ok: false, error: 'insufficient_credit' as const };
      return { ok: false, error: 'purchase_failed' as const };
    }
    if ((results[1]?.meta.changes ?? 0) !== 1 || (results[2]?.meta.changes ?? 0) !== 1
      || (walletAppliedSatang > 0 && (results[3]?.meta.changes ?? 0) !== 1)
      || (couponId && ((results[4]?.meta.changes ?? 0) !== 1 || (results[5]?.meta.changes ?? 0) !== 1))) {
      return { ok: false, error: 'purchase_failed' as const };
    }
    return { ok: true, created: true, paidByMock: true, paymentId: purchaseId, purchaseId, amountSatang: grossAfterDiscount, walletAppliedSatang, discountSatang, couponCode };
  } catch {
    const repeated = await idempotentResult(await readByKey());
    if (repeated) return repeated;
    const duplicate = await db.prepare(`
      SELECT id FROM package_purchases
      WHERE package_id = ? AND parent_id = ? AND student_id = ?
        AND status = 'active' AND sessions_remaining > 0 LIMIT 1
    `).bind(pkg.id, input.parentId, input.studentId).first() as { id?: string } | null;
    return duplicate?.id
      ? { ok: false, error: 'already_owned' as const }
      : { ok: false, error: 'purchase_failed' as const };
  }
}

export async function markD1PackagePaymentPaid(db: D1BookingDatabase, paymentId: string, providerRef: string) {
  if (!/^[A-Za-z0-9:_-]{1,160}$/.test(providerRef)) return { ok: false, error: 'invalid_provider_ref' as const };
  const payment = await db.prepare(`
    SELECT id, purchase_id AS purchaseId, parent_id AS parentId, status
    FROM package_payment_records WHERE id = ?
  `).bind(paymentId).first() as { id?: string; purchaseId?: string; parentId?: string; status?: string } | null;
  if (!payment?.id || !payment.purchaseId) return { ok: false, error: 'payment_not_found' as const };
  if (payment.status === 'paid') return { ok: true, duplicate: true, purchaseId: payment.purchaseId };
  if (payment.status !== 'pending' && payment.status !== 'awaiting_review') return { ok: false, error: 'payment_not_pending' as const };
  const couponPaymentClause = `AND (p.coupon_id IS NULL OR EXISTS (
    SELECT 1 FROM coupons c WHERE c.id = p.coupon_id AND c.is_active = 1
      AND (c.expires_at IS NULL OR c.expires_at >= unixepoch())
      AND (c.usage_limit IS NULL OR c.used_count < c.usage_limit)
      AND (c.scope <> 'first_booking' OR (c.owner_id=p.parent_id
        AND NOT EXISTS(SELECT 1 FROM payments other WHERE other.parent_id=p.parent_id AND other.status='paid')
        AND NOT EXISTS(SELECT 1 FROM package_purchases other WHERE other.parent_id=p.parent_id
          AND other.id<>p.id AND other.status IN ('active','depleted'))))
  ))`;
  const results = await db.batch([
    db.prepare(`UPDATE package_payment_records SET status = 'paid', provider_ref = ?, paid_at = unixepoch(), updated_at = unixepoch()
      WHERE id = ? AND status IN ('pending', 'awaiting_review')
        AND (?=0 OR (payment_provider='stripe' AND lower(substr(?,1,5))<>'mock_') OR method='bank_transfer' OR amount_satang=0) AND EXISTS (
        SELECT 1 FROM package_purchases p WHERE p.id = package_payment_records.purchase_id AND p.status = 'pending'
          AND p.wallet_applied_satang <= coalesce((SELECT sum(amount_satang) FROM parent_wallet_transactions WHERE parent_id = p.parent_id), 0)
          ${couponPaymentClause}
      )`).bind(providerRef, paymentId,process.env.FINANCIAL_ENVIRONMENT==='live'?1:0,providerRef),
    db.prepare(`UPDATE package_purchases SET status = 'active', updated_at = unixepoch()
      WHERE id = ? AND status = 'pending' AND EXISTS (SELECT 1 FROM package_payment_records r WHERE r.id = ? AND r.status = 'paid')`)
      .bind(payment.purchaseId, paymentId),
    db.prepare(`INSERT INTO package_credit_ledger (id, purchase_id, parent_id, booking_id, kind, sessions_delta, balance_after)
      SELECT ?, p.id, p.parent_id, NULL, 'purchase', p.sessions_total, p.sessions_remaining
      FROM package_purchases p WHERE p.id = ? AND p.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM package_credit_ledger l WHERE l.purchase_id = p.id AND l.kind = 'purchase')`)
      .bind(crypto.randomUUID(), payment.purchaseId),
    db.prepare(`UPDATE packages SET sold_count = sold_count + 1
      WHERE id = (SELECT package_id FROM package_purchases WHERE id = ?) AND changes() = 1`)
      .bind(payment.purchaseId),
    db.prepare(`INSERT INTO parent_wallet_transactions (
        id, parent_id, kind, amount_satang, balance_after_satang, package_purchase_id, note, idempotency_key
      ) SELECT ?, p.parent_id, 'spend', -p.wallet_applied_satang,
        coalesce((SELECT sum(t.amount_satang) FROM parent_wallet_transactions t WHERE t.parent_id = p.parent_id), 0) - p.wallet_applied_satang,
        p.id, 'ใช้เครดิตซื้อแพ็กเกจ', 'package-spend:' || p.id
      FROM package_purchases p WHERE p.id = ? AND p.status = 'active' AND p.wallet_applied_satang > 0
        AND EXISTS (SELECT 1 FROM package_payment_records r WHERE r.id = ? AND r.status = 'paid')
      ON CONFLICT(idempotency_key) DO NOTHING`).bind(crypto.randomUUID(), payment.purchaseId, paymentId),
    db.prepare(`INSERT INTO coupon_redemptions (idempotency_key,coupon_id,parent_id,payment_id,package_purchase_id,discount_amount_satang)
      SELECT 'package:' || p.id,p.coupon_id,p.parent_id,NULL,p.id,p.discount_amount_satang
      FROM package_purchases p WHERE p.id = ? AND p.status = 'active' AND p.coupon_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM package_payment_records r WHERE r.id = ? AND r.status = 'paid')
      ON CONFLICT(idempotency_key) DO NOTHING`).bind(payment.purchaseId, paymentId),
    db.prepare(`UPDATE coupons SET used_count = used_count + 1, updated_at = unixepoch()
      WHERE id = (SELECT coupon_id FROM coupon_redemptions WHERE idempotency_key = 'package:' || ?)
        AND changes() = 1 AND (usage_limit IS NULL OR used_count < usage_limit)`).bind(payment.purchaseId),
    ...buildD1ReferralRewardStatements(db, { packagePurchaseId: payment.purchaseId }),
  ]);
  if ((results[0]?.meta.changes ?? 0) !== 1) {
    const current = await db.prepare('SELECT status FROM package_payment_records WHERE id = ?').bind(paymentId).first() as { status?: string } | null;
    if (current?.status === 'paid') return { ok: true, duplicate: true, purchaseId: payment.purchaseId };
    const wallet = await db.prepare(`SELECT p.wallet_applied_satang AS walletAppliedSatang,
      coalesce((SELECT sum(amount_satang) FROM parent_wallet_transactions WHERE parent_id = p.parent_id), 0) AS walletBalance
      FROM package_purchases p WHERE p.id = ?`).bind(payment.purchaseId).first() as { walletAppliedSatang?: number; walletBalance?: number } | null;
    if ((Number(wallet?.walletAppliedSatang) || 0) > (Number(wallet?.walletBalance) || 0)) return { ok: false, error: 'insufficient_credit' as const };
    return { ok: false, error: 'payment_not_pending' as const };
  }
  return { ok: true, duplicate: false, purchaseId: payment.purchaseId };
}

import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

export const D1_FIRST_BOOKING_DISCOUNT_BAHT = 100;
export const D1_FIRST_BOOKING_MIN_BAHT = 500;
export const D1_FIRST_BOOKING_VALID_DAYS = 90;
export const D1_REFERRAL_REWARD_SATANG = 10000;
export const D1_REFERRAL_REWARD_BAHT = D1_REFERRAL_REWARD_SATANG / 100;

export type D1Coupon = {
  id: string; code: string; kind: 'percent' | 'fixed'; value: number;
  maxDiscount: number | null; minAmount: number | null; usageLimit: number | null;
  usedCount: number; isActive: boolean; scope: 'general' | 'first_booking';
  ownerUid: string | null; expiresAt: Date | null; createdAt: Date;
};

type CouponRow = {
  id: string; code: string; kind: string; value: number; maxDiscountBaht: number | null;
  minAmountBaht: number | null; usageLimit: number | null; usedCount: number;
  isActive: number; scope: string; ownerId: string | null; expiresAt: number | null; createdAt: number;
};

function mapCoupon(row: CouponRow): D1Coupon {
  return {
    id: row.id, code: row.code, kind: row.kind === 'percent' ? 'percent' : 'fixed',
    value: Number(row.value) || 0,
    maxDiscount: row.maxDiscountBaht == null ? null : Number(row.maxDiscountBaht),
    minAmount: row.minAmountBaht == null ? null : Number(row.minAmountBaht),
    usageLimit: row.usageLimit == null ? null : Number(row.usageLimit),
    usedCount: Number(row.usedCount) || 0, isActive: row.isActive === 1,
    scope: row.scope === 'first_booking' ? 'first_booking' : 'general',
    ownerUid: row.ownerId || null,
    expiresAt: row.expiresAt == null ? null : new Date(Number(row.expiresAt) * 1000),
    createdAt: new Date(Number(row.createdAt || 0) * 1000),
  };
}

async function isFirstTimeBuyer(db: D1SessionDatabase, parentId: string) {
  const row = await db.prepare("SELECT CASE WHEN EXISTS (SELECT 1 FROM payments WHERE parent_id = ? AND status = 'paid' LIMIT 1) OR EXISTS (SELECT 1 FROM package_purchases WHERE parent_id = ? AND status IN ('active', 'depleted') LIMIT 1) THEN 0 ELSE 1 END AS firstTime")
    .bind(parentId, parentId).first() as { firstTime?: number } | null;
  return row?.firstTime === 1;
}

export async function validateD1Coupon(db: D1SessionDatabase, code: unknown, amountSatang: number, parentId: string) {
  const normalized = String(code || '').trim().toUpperCase().slice(0, 32);
  if (!normalized) return { ok: false as const, reason: 'missing_code' };
  if (!Number.isSafeInteger(amountSatang) || amountSatang <= 0) return { ok: false as const, reason: 'invalid_amount' };
  const row = await db.prepare("SELECT id,code,kind,value,max_discount_baht AS maxDiscountBaht,min_amount_baht AS minAmountBaht,usage_limit AS usageLimit,used_count AS usedCount,is_active AS isActive,scope,owner_id AS ownerId,expires_at AS expiresAt,created_at AS createdAt FROM coupons WHERE code = ? LIMIT 1")
    .bind(normalized).first() as CouponRow | null;
  if (!row) return { ok: false as const, reason: 'not_found' };
  const coupon = mapCoupon(row);
  if (!coupon.isActive) return { ok: false as const, reason: 'inactive' };
  if (coupon.expiresAt && coupon.expiresAt.getTime() < Date.now()) return { ok: false as const, reason: 'expired' };
  if (coupon.usageLimit != null && coupon.usedCount >= coupon.usageLimit) return { ok: false as const, reason: 'exhausted' };
  const amountBaht = amountSatang / 100;
  if (coupon.minAmount != null && amountBaht < coupon.minAmount) return { ok: false as const, reason: 'min_amount', minAmount: coupon.minAmount };
  if (coupon.scope === 'first_booking') {
    if (coupon.ownerUid && coupon.ownerUid !== parentId) return { ok: false as const, reason: 'not_owner' };
    if (!(await isFirstTimeBuyer(db, parentId))) return { ok: false as const, reason: 'not_first_booking' };
  }
  let discountBaht = coupon.kind === 'percent' ? Math.floor(amountBaht * coupon.value / 100) : coupon.value;
  if (coupon.maxDiscount != null) discountBaht = Math.min(discountBaht, coupon.maxDiscount);
  discountBaht = Math.max(0, Math.min(discountBaht, amountBaht));
  const discountSatang = Math.min(amountSatang, Math.round(discountBaht * 100));
  return { ok: true as const, coupon, discount: discountSatang / 100, discountSatang };
}

export async function ensureD1FirstBookingCoupon(db: D1SessionDatabase, parentId: string) {
  const existing = await db.prepare("SELECT code FROM coupons WHERE scope = 'first_booking' AND owner_id = ? LIMIT 1")
    .bind(parentId).first() as { code?: string } | null;
  if (existing?.code) return { code: existing.code, created: false };
  if (!(await isFirstTimeBuyer(db, parentId))) return null;
  const suffix = String(parentId || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  let code = 'NEW-' + suffix.slice(0, 6);
  const clash = await db.prepare('SELECT id FROM coupons WHERE code = ? LIMIT 1').bind(code).first();
  if (clash) code = 'NEW-' + suffix.slice(-10);
  if (code.length < 7) return null;
  const expiresAt = Math.floor(Date.now() / 1000) + D1_FIRST_BOOKING_VALID_DAYS * 24 * 60 * 60;
  await db.prepare("INSERT INTO coupons (id,code,kind,value,min_amount_baht,usage_limit,used_count,is_active,scope,owner_id,expires_at) SELECT ?,?,'fixed',?,?,1,0,1,'first_booking',?,? WHERE NOT EXISTS (SELECT 1 FROM payments WHERE parent_id = ? AND status = 'paid') AND NOT EXISTS (SELECT 1 FROM package_purchases WHERE parent_id = ? AND status IN ('active','depleted')) ON CONFLICT DO NOTHING")
    .bind(crypto.randomUUID(), code, D1_FIRST_BOOKING_DISCOUNT_BAHT, D1_FIRST_BOOKING_MIN_BAHT, parentId, expiresAt, parentId, parentId).run();
  const saved = await db.prepare("SELECT code FROM coupons WHERE scope = 'first_booking' AND owner_id = ? LIMIT 1")
    .bind(parentId).first() as { code?: string } | null;
  return saved?.code ? { code: saved.code, created: true } : null;
}

export async function createD1Coupon(
  db: D1SessionDatabase,
  input: { code: string; kind: 'percent' | 'fixed'; value: number; maxDiscount?: number | null; minAmount?: number | null; usageLimit?: number | null; validDays?: number | null },
) {
  const code = String(input.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
  if (code.length < 3) throw new Error('invalid_code');
  if (input.kind !== 'percent' && input.kind !== 'fixed') throw new Error('invalid_kind');
  const value = Number(input.value);
  if (!Number.isFinite(value) || value <= 0) throw new Error('invalid_value');
  if (input.kind === 'percent' && value > 100) throw new Error('invalid_percent');
  const usageLimit = Number(input.usageLimit) > 0 ? Math.floor(Number(input.usageLimit)) : null;
  const expiresAt = Number(input.validDays) > 0 ? Math.floor(Date.now() / 1000) + Math.floor(Number(input.validDays)) * 24 * 60 * 60 : null;
  const created = await db.prepare("INSERT INTO coupons (id,code,kind,value,max_discount_baht,min_amount_baht,usage_limit,used_count,is_active,scope,expires_at) VALUES (?,?,?,?,?,?,?,0,1,'general',?) ON CONFLICT(code) DO NOTHING RETURNING id,code")
    .bind(crypto.randomUUID(), code, input.kind, value,
      Number(input.maxDiscount) > 0 ? Number(input.maxDiscount) : null,
      Number(input.minAmount) > 0 ? Number(input.minAmount) : null,
      usageLimit, expiresAt).first() as { id?: string; code?: string } | null;
  if (!created?.id) throw new Error('code_taken');
  return { id: created.id, code: created.code || code };
}

export async function setD1CouponActive(db: D1SessionDatabase, couponId: string, isActive: boolean) {
  const result = await db.prepare('UPDATE coupons SET is_active = ?, updated_at = unixepoch() WHERE id = ?')
    .bind(isActive ? 1 : 0, couponId).run();
  return { ok: result.meta.changes === 1 };
}

export async function listD1Coupons(db: D1SessionDatabase, limit = 300) {
  const row = await db.prepare("SELECT json_group_array(json_object('id',id,'code',code,'kind',kind,'value',value,'maxDiscountBaht',max_discount_baht,'minAmountBaht',min_amount_baht,'usageLimit',usage_limit,'usedCount',used_count,'isActive',is_active,'scope',scope,'ownerId',owner_id,'expiresAt',expires_at,'createdAt',created_at)) AS payload FROM (SELECT id,code,kind,value,max_discount_baht,min_amount_baht,usage_limit,used_count,is_active,scope,owner_id,expires_at,created_at FROM coupons ORDER BY created_at DESC,id DESC LIMIT ?)")
    .bind(Math.max(1, Math.min(300, Math.floor(limit)))).first() as { payload?: string | null } | null;
  let rows: CouponRow[] = [];
  try { rows = JSON.parse(row?.payload || '[]') as CouponRow[]; } catch { rows = []; }
  return rows.map(mapCoupon);
}

export const D1_REFERRAL_CODE_PREFIX = 'TF-';
export function buildD1ReferralCode(uid: string) {
  return D1_REFERRAL_CODE_PREFIX + String(uid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase();
}

function maskReferralEmail(email: string) {
  const value = String(email || '');
  const at = value.indexOf('@');
  if (at <= 0) return '***';
  const name = value.slice(0, at);
  return name.slice(0, 1) + '*'.repeat(Math.max(2, name.length - 2)) + (name.length > 2 ? name.slice(-1) : '') + value.slice(at);
}

export async function getD1ReferralSummary(db: D1SessionDatabase, uid: string) {
  const code = buildD1ReferralCode(uid);
  const row = await db.prepare("SELECT json_group_array(json_object('id',id,'email',referred_email,'status',status,'rewardAmountSatang',reward_amount_satang,'createdAt',created_at*1000)) AS payload FROM (SELECT id,referred_email,status,reward_amount_satang,created_at FROM referrals WHERE referrer_id = ? ORDER BY created_at DESC LIMIT 50)")
    .bind(uid).first() as { payload?: string | null } | null;
  let rows: Array<Record<string, unknown>> = [];
  try { rows = JSON.parse(row?.payload || '[]') as Array<Record<string, unknown>>; } catch { rows = []; }
  const entries = rows.map((entry) => ({
    id: String(entry.id || ''), email: maskReferralEmail(String(entry.email || '')),
    status: entry.status === 'rewarded' ? 'rewarded' as const : 'pending' as const,
    rewardAmount: (Number(entry.rewardAmountSatang) || D1_REFERRAL_REWARD_SATANG) / 100,
    createdAt: Number(entry.createdAt) || null,
  }));
  const rewarded = entries.filter((entry) => entry.status === 'rewarded').length;
  return { code, total: entries.length, pending: entries.length - rewarded, rewarded, earnedAmount: entries.reduce((sum, entry) => sum + entry.rewardAmount, 0), entries };
}

export async function claimD1Referral(db: D1SessionDatabase, input: { uid: string; email: string; code: unknown }) {
  const code = String(input.code || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 16);
  if (!/^TF-[A-Z0-9]{4,12}$/.test(code)) return { ok: false as const, reason: 'invalid_code' as const };
  if (code === buildD1ReferralCode(input.uid)) return { ok: false as const, reason: 'self_referral' as const };
  const referrers = await db.prepare("SELECT json_group_array(id) AS payload FROM (SELECT id FROM accounts WHERE role = 'parent' AND disabled_at IS NULL AND 'TF-' || upper(substr(replace(id, '-', ''),1,6)) = ? LIMIT 2)")
    .bind(code).first() as { payload?: string | null } | null;
  let referrerIds: string[] = [];
  try { referrerIds = JSON.parse(referrers?.payload || '[]') as string[]; } catch { referrerIds = []; }
  if (referrerIds.length !== 1) return { ok: false as const, reason: 'invalid_code' as const };
  const referrerId = referrerIds[0];
  if (referrerId === input.uid) return { ok: false as const, reason: 'self_referral' as const };
  const existing = await db.prepare('SELECT id FROM referrals WHERE referred_uid = ? OR referred_email = ? LIMIT 1')
    .bind(input.uid, input.email).first();
  if (existing) return { ok: false as const, reason: 'already_claimed' as const };
  const created = await db.prepare("INSERT INTO referrals (id,referrer_id,referrer_code,referred_uid,referred_email,status,reward_amount_satang) SELECT ?,referrer.id,?,referred.id,referred.email,'pending',? FROM accounts referrer JOIN accounts referred ON referred.id = ? WHERE referrer.id = ? AND referrer.role = 'parent' AND referrer.disabled_at IS NULL AND referred.role = 'parent' AND referred.email = ? AND referred.disabled_at IS NULL ON CONFLICT DO NOTHING RETURNING id")
    .bind(crypto.randomUUID(), code, D1_REFERRAL_REWARD_SATANG, input.uid, referrerId, input.email).first() as { id?: string } | null;
  if (!created?.id) return { ok: false as const, reason: 'already_claimed' as const };
  return { ok: true as const, id: created.id, code };
}

export function buildD1ReferralRewardStatements(db: D1BookingDatabase, input: { paymentId: string } | { packagePurchaseId: string }) {
  const isPayment = 'paymentId' in input;
  const sourceId = isPayment ? input.paymentId : input.packagePurchaseId;
  const sourceParent = isPayment
    ? "SELECT parent_id FROM payments WHERE id = ? AND status = 'paid'"
    : "SELECT parent_id FROM package_purchases WHERE id = ? AND status IN ('active','depleted')";
  const paymentId = isPayment ? sourceId : null;
  const packagePurchaseId = isPayment ? null : sourceId;
  return [
    db.prepare("UPDATE referrals SET status = 'rewarded', rewarded_at = unixepoch() WHERE referred_uid = (" + sourceParent + ") AND status = 'pending'").bind(sourceId),
    db.prepare("INSERT INTO parent_wallet_transactions (id,parent_id,kind,amount_satang,balance_after_satang,payment_id,package_purchase_id,note,idempotency_key) SELECT ?,r.referrer_id,'credit',r.reward_amount_satang,coalesce((SELECT sum(t.amount_satang) FROM parent_wallet_transactions t WHERE t.parent_id = r.referrer_id),0)+r.reward_amount_satang,?,?, 'รางวัลชวนเพื่อน','referral:' || r.id FROM referrals r WHERE r.referred_uid = (" + sourceParent + ") AND r.status = 'rewarded' AND NOT EXISTS (SELECT 1 FROM parent_wallet_transactions t WHERE t.idempotency_key = 'referral:' || r.id) ON CONFLICT(idempotency_key) DO NOTHING")
      .bind(crypto.randomUUID(), paymentId, packagePurchaseId, sourceId),
  ];
}

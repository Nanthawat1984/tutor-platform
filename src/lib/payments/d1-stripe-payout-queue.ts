import type { D1BookingDatabase } from '../bookings/d1-booking-payment';
import { getStripeConnectMode } from './connect';
import { executeD1StripeTransfer } from './d1-stripe-transfer-executor';

type Source = { paymentId: string; chargeId: string; availableSatang: number; kind?: 'booking' | 'package' };
export function planStripePayout(amountSatang: number, sources: Source[]) {
  if (!Number.isSafeInteger(amountSatang) || amountSatang <= 0) throw new Error('invalid_payout_amount');
  let remaining = amountSatang;
  const seen = new Set<string>();
  const result: Array<Source & { amountSatang: number }> = [];
  for (const source of sources) {
    if (seen.has(source.paymentId) || !Number.isSafeInteger(source.availableSatang) || source.availableSatang < 0) {
      throw new Error('invalid_payout_source');
    }
    seen.add(source.paymentId);
    const amount = Math.min(remaining, source.availableSatang);
    if (amount > 0) result.push({ ...source, amountSatang: amount });
    remaining -= amount;
    if (remaining === 0) break;
  }
  if (remaining !== 0) throw new Error('insufficient_stripe_funded_balance');
  return result;
}

export async function queueD1StripePayout(db: D1BookingDatabase, payoutId: string, adminId: string) {
  const mode = getStripeConnectMode();
  if (mode !== 'test' && mode !== 'live') throw new Error('stripe_transfer_locked');
  const admin = await db.prepare("SELECT id FROM accounts WHERE id=? AND role='admin' AND disabled_at IS NULL")
    .bind(adminId).first();
  if (!admin) throw new Error('forbidden');
  const payout = await db.prepare(`SELECT po.teacher_id AS teacherId,po.amount_satang AS amountSatang,
    po.status,po.payment_provider AS provider,t.stripe_connect_account_id AS accountId
    FROM payouts po JOIN teacher_profiles t ON t.account_id=po.teacher_id
    JOIN accounts a ON a.id=po.teacher_id WHERE po.id=? AND a.disabled_at IS NULL AND t.kyc_status='verified'`)
    .bind(payoutId).first() as { teacherId: string; amountSatang: number; status: string; provider: string; accountId: string | null } | null;
  if (!payout?.accountId || !['requested', 'processing', 'paid'].includes(payout.status)) throw new Error('payout_not_eligible');
  if (payout.status === 'paid' && payout.provider !== 'stripe') throw new Error('payout_already_paid');
  if (payout.status !== 'paid' && payout.provider !== 'stripe') {
    const candidates = await db.prepare(`SELECT json_group_array(json_object('paymentId',id,'chargeId',stripe_charge_id,
      'availableSatang',available,'kind',kind)) AS payload FROM (
      SELECT p.id,p.stripe_charge_id,'booking' AS kind,source.available_satang AS available
      FROM payments p JOIN bookings b ON b.id=p.booking_id JOIN stripe_booking_source_balances source ON source.payment_id=p.id
      WHERE p.teacher_id=? AND p.payment_provider='stripe'
        AND p.status='paid' AND (b.status='completed' OR (b.status='cancelled' AND EXISTS(SELECT 1 FROM stripe_cancellation_settlements s WHERE s.payment_id=p.id AND s.status='released'))) AND p.stripe_livemode=? AND p.stripe_charge_id IS NOT NULL
        AND p.stripe_cash_payout_cap_satang IS NOT NULL
      UNION ALL SELECT p.id,p.stripe_charge_id,'package' AS kind,s.available_satang AS available
      FROM package_payment_records p JOIN stripe_package_source_balances s ON s.payment_id=p.id
      WHERE p.teacher_id=? AND p.payment_provider='stripe'
        AND p.status='paid' AND p.stripe_livemode=? AND p.stripe_charge_id IS NOT NULL
      ORDER BY kind,id LIMIT 500
    ) WHERE available>0`).bind(payout.teacherId, mode === 'live' ? 1 : 0, payout.teacherId, mode === 'live' ? 1 : 0).first() as { payload?: string } | null;
    const plan = planStripePayout(payout.amountSatang, JSON.parse(candidates?.payload || '[]') as Source[]);
    const token = crypto.randomUUID();
    await db.batch([
      db.prepare(`UPDATE payouts SET status='processing',payment_provider='stripe',stripe_reservation_token=?,updated_at=unixepoch()
        WHERE id=? AND status='requested' AND payment_provider='manual'`).bind(token, payoutId),
      ...plan.map(source => db.prepare(`INSERT INTO ${source.kind === 'package' ? 'stripe_package_transfer_allocations' : 'stripe_transfer_allocations'}
        (id,payout_id,payment_id,account_id,charge_id,amount_satang,livemode)
        SELECT ?,id,?,?,?,?,? FROM payouts WHERE id=? AND stripe_reservation_token=?`)
        .bind(crypto.randomUUID(), source.paymentId, payout.accountId, source.chargeId, source.amountSatang,
          mode === 'live' ? 1 : 0, payoutId, token)),
    ]);
  }
  const queued = await db.prepare(`SELECT json_group_array(json_object('id',id,'amountSatang',amount_satang,'kind',kind)) AS payload
    FROM stripe_all_transfer_allocations WHERE payout_id=?`).bind(payoutId).first() as { payload?: string } | null;
  const jobs = JSON.parse(queued?.payload || '[]') as Array<{ id: string; amountSatang: number; kind: 'booking' | 'package' }>;
  if (!jobs.length || jobs.reduce((sum, job) => sum + job.amountSatang, 0) !== payout.amountSatang) {
    throw new Error('stripe_allocation_incomplete');
  }
  return jobs;
}

export async function settleD1StripePayout(db: D1BookingDatabase, payoutId: string, adminId: string) {
  const jobs = await queueD1StripePayout(db, payoutId, adminId);
  for (const job of jobs) await executeD1StripeTransfer(db, job.id, undefined, job.kind);
  await db.prepare(`UPDATE payouts SET status='paid',paid_at=coalesce(paid_at,unixepoch()),updated_at=unixepoch()
    WHERE id=? AND status='processing' AND payment_provider='stripe'`).bind(payoutId).run();
  return { ok: true, settlementDestination: 'stripe_balance' as const };
}

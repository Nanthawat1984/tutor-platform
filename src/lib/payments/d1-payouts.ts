import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';
import { createD1Notification } from '@/lib/notifications/d1';

async function availableD1TeacherBalance(db: D1BookingDatabase, teacherId: string) {
  const row = await db.prepare('SELECT available FROM teacher_adjusted_payables WHERE teacher_id=?')
    .bind(teacherId).first() as { available?:number } | null;
  const value = row?.available ?? 0;
  if (!Number.isSafeInteger(value)) throw new Error('invalid_teacher_payable_balance');
  return Math.max(0,value);
}

export async function getD1PayoutSummary(db: D1BookingDatabase, teacherId: string) {
  const balance = await availableD1TeacherBalance(db, teacherId);
  const row = await db.prepare(`
    SELECT json_group_array(json_object('id', id, 'amountSatang', amount_satang, 'status', status,
      'paymentProvider',payment_provider,'bankName', bank_name, 'accountName', account_name, 'createdAt', created_at * 1000)) AS payload
    FROM payouts WHERE teacher_id = ? ORDER BY created_at DESC LIMIT 50
  `).bind(teacherId).first() as { payload?: string } | null;
  return { availableSatang: balance, payouts: JSON.parse(row?.payload || '[]') };
}

export async function listD1AdminPayouts(db: D1BookingDatabase, status?: string) {
  const allowed = new Set(['requested', 'processing', 'paid', 'rejected']);
  const filter = status && allowed.has(status) ? status : '';
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', p.id, 'teacherId', p.teacher_id, 'teacherName', a.display_name,
      'amountSatang', p.amount_satang, 'status', p.status,'paymentProvider',p.payment_provider,
      'allocationReserved',EXISTS(SELECT 1 FROM stripe_all_transfer_allocations a WHERE a.payout_id=p.id),
      'bankName', p.bank_name, 'accountName', p.account_name, 'accountNumber', p.account_number,
      'note', p.note, 'createdAt', p.created_at * 1000, 'paidAt', p.paid_at * 1000,
      'slipAvailable', CASE WHEN p.slip_object_key IS NULL THEN 0 ELSE 1 END
    )) AS payload
    FROM payouts AS p JOIN accounts AS a ON a.id = p.teacher_id
    WHERE (? = '' OR p.status = ?)
    ORDER BY p.created_at DESC LIMIT 200
  `).bind(filter, filter).first() as { payload?: string } | null;
  return JSON.parse(row?.payload || '[]') as Array<Record<string, unknown>>;
}

export async function requestD1Payout(
  db: D1BookingDatabase,
  input: { teacherId: string; amountSatang: number },
) {
  if (!Number.isSafeInteger(input.amountSatang) || input.amountSatang <= 0) return { ok: false, error: 'invalid_amount' as const };
  const profile = await db.prepare(`
    SELECT p.kyc_status AS kycStatus, p.payout_bank_name AS bankName,
      p.payout_account_name AS accountName, p.payout_account_number AS accountNumber
    FROM teacher_profiles AS p JOIN accounts AS a ON a.id = p.account_id
    WHERE p.account_id = ? AND a.role = 'teacher' AND a.disabled_at IS NULL
  `).bind(input.teacherId).first() as { kycStatus?: string; bankName?: string; accountName?: string; accountNumber?: string } | null;
  if (!profile || profile.kycStatus !== 'verified') return { ok: false, error: 'kyc_required' as const };
  if (!profile.bankName || !profile.accountName || !profile.accountNumber) return { ok: false, error: 'bank_account_required' as const };
  const available = await availableD1TeacherBalance(db, input.teacherId);
  if (input.amountSatang > available) return { ok: false, error: 'insufficient_balance' as const };
  const payoutId = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(`
      INSERT INTO payouts (id, teacher_id, amount_satang, bank_name, account_name, account_number)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(payoutId, input.teacherId, input.amountSatang, profile.bankName, profile.accountName, profile.accountNumber),
    db.prepare(`
      INSERT INTO teacher_payout_ledger (id, payout_id, teacher_id, amount_satang, kind)
      VALUES (?, ?, ?, ?, 'hold')
    `).bind(crypto.randomUUID(), payoutId, input.teacherId, input.amountSatang),
  ]);
  const ok = (results[0]?.meta.changes ?? 0) === 1;
  if (ok) {
    const admins = await db.prepare(`SELECT json_group_array(id) AS payload FROM accounts WHERE role = 'admin' AND disabled_at IS NULL LIMIT 20`).bind().first() as { payload?: string } | null;
    for (const userId of JSON.parse(admins?.payload || '[]') as string[]) await createD1Notification(db, { userId, type: 'payout', entityId: `requested:${payoutId}`, title: 'มีคำขอเบิกเงินครู', body: 'มีคำขอเบิกเงินใหม่รอการตรวจสอบ', data: { payoutId } });
  }
  return { ok, payoutId };
}

export async function reviewD1Payout(
  db: D1BookingDatabase,
  input: { payoutId: string; adminId: string; decision: 'approve' | 'reject'; note?: string },
) {
  const admin = await db.prepare(`SELECT id FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL`)
    .bind(input.adminId).first();
  if (!admin) return { ok: false, error: 'forbidden' as const };
  const payout = await db.prepare('SELECT id, teacher_id AS teacherId, amount_satang AS amountSatang, status, slip_object_key AS slipObjectKey FROM payouts WHERE id = ?')
    .bind(input.payoutId).first() as { id?: string; teacherId?: string; amountSatang?: number; status?: string; slipObjectKey?: string | null } | null;
  if (!payout?.id || !payout.teacherId) return { ok: false, error: 'payout_not_found' as const };
  if (payout.status !== 'requested' && payout.status !== 'processing') return { ok: false, error: 'payout_not_reviewable' as const };
  if (input.decision === 'approve') {
    if (!payout.slipObjectKey) return { ok: false, error: 'slip_required' as const };
    const result = await db.prepare(`
      UPDATE payouts SET status = 'paid', paid_at = unixepoch(), note = ?, updated_at = unixepoch()
      WHERE id = ? AND status IN ('requested', 'processing')
    `).bind(input.note || null, input.payoutId).run();
    const ok = result.meta.changes === 1;
    if (ok) await createD1Notification(db, { userId: payout.teacherId, type: 'payout', entityId: `reviewed:${payout.id}`, title: 'คำขอเบิกเงินได้รับการอนุมัติ', body: 'คำขอเบิกเงินของคุณได้รับการอนุมัติแล้ว', data: { payoutId: payout.id } });
    return { ok };
  }
  const results = await db.batch([
    db.prepare(`
      UPDATE payouts SET status = 'rejected', note = ?, updated_at = unixepoch()
      WHERE id = ? AND status IN ('requested', 'processing')
    `).bind(input.note || null, input.payoutId),
    db.prepare(`
      INSERT INTO teacher_payout_ledger (id, payout_id, teacher_id, amount_satang, kind)
      VALUES (?, ?, ?, ?, 'release') ON CONFLICT(payout_id, kind) DO NOTHING
    `).bind(crypto.randomUUID(), input.payoutId, payout.teacherId, payout.amountSatang || 0),
  ]);
  const ok = (results[0]?.meta.changes ?? 0) === 1;
  if (ok) await createD1Notification(db, { userId: payout.teacherId, type: 'payout', entityId: `reviewed:${payout.id}`, title: 'คำขอเบิกเงินถูกปฏิเสธ', body: input.note || 'กรุณาตรวจสอบข้อมูลแล้วลองใหม่', data: { payoutId: payout.id } });
  return { ok };
}

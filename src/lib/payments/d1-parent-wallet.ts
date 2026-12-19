import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

export type D1ParentWalletSummary = {
  balance: number;
  totalCredited: number;
  totalSpent: number;
};

export type D1ParentWalletTransaction = {
  id: string;
  kind: string;
  amount: number;
  balanceAfter: number;
  note: string | null;
  bookingId: string | null;
  paymentId: string | null;
  createdAt: number;
};

export async function getD1ParentWallet(db: D1SessionDatabase, parentId: string): Promise<D1ParentWalletSummary> {
  const row = await db.prepare(`SELECT
    coalesce(sum(amount_satang), 0) AS balanceSatang,
    coalesce(sum(CASE WHEN amount_satang > 0 THEN amount_satang ELSE 0 END), 0) AS creditedSatang,
    coalesce(sum(CASE WHEN amount_satang < 0 THEN -amount_satang ELSE 0 END), 0) AS spentSatang
    FROM parent_wallet_transactions WHERE parent_id = ?`).bind(parentId).first() as { balanceSatang?: number; creditedSatang?: number; spentSatang?: number } | null;
  return {
    balance: (Number(row?.balanceSatang) || 0) / 100,
    totalCredited: (Number(row?.creditedSatang) || 0) / 100,
    totalSpent: (Number(row?.spentSatang) || 0) / 100,
  };
}

export async function listD1ParentWalletTransactions(db: D1SessionDatabase, parentId: string, limit = 50) {
  const safeLimit = Number.isSafeInteger(limit) ? Math.max(1, Math.min(50, limit)) : 50;
  const row = await db.prepare(`SELECT json_group_array(json_object(
      'id', id, 'kind', kind, 'amountSatang', amount_satang,
      'balanceAfterSatang', balance_after_satang, 'note', note,
      'bookingId', booking_id, 'paymentId', payment_id, 'createdAt', created_at * 1000
    )) AS payload
    FROM (SELECT id, kind, amount_satang, balance_after_satang, note, booking_id, payment_id, created_at
      FROM parent_wallet_transactions WHERE parent_id = ? ORDER BY created_at DESC, id DESC LIMIT ?)`)
    .bind(parentId, safeLimit).first() as { payload?: string | null } | null;
  let rows: Array<Record<string, unknown>> = [];
  try {
    rows = JSON.parse(row?.payload || '[]') as Array<Record<string, unknown>>;
  } catch {
    rows = [];
  }
  return rows.map((item) => ({
    id: String(item.id || ''),
    kind: String(item.kind || ''),
    amount: (Number(item.amountSatang) || 0) / 100,
    balanceAfter: (Number(item.balanceAfterSatang) || 0) / 100,
    note: typeof item.note === 'string' ? item.note : null,
    bookingId: typeof item.bookingId === 'string' ? item.bookingId : null,
    paymentId: typeof item.paymentId === 'string' ? item.paymentId : null,
    createdAt: Number(item.createdAt) || 0,
  })) as D1ParentWalletTransaction[];
}

export function createD1WalletRefundStatement(
  db: D1BookingDatabase,
  input: { paymentId: string; parentId: string; amountSatang: number; note: string },
) {
  return db.prepare(`INSERT INTO parent_wallet_transactions (
      id, parent_id, kind, amount_satang, balance_after_satang, payment_id, booking_id, note, idempotency_key
    )
    SELECT ?, p.parent_id, 'refund', ?, coalesce((
      SELECT sum(t.amount_satang) FROM parent_wallet_transactions t WHERE t.parent_id = p.parent_id
    ), 0) + ?, p.id, p.booking_id, ?, 'refund:' || p.id
    FROM payments p
    WHERE p.id = ? AND p.parent_id = ? AND p.refund_destination = 'parent_wallet'
      AND p.refund_amount_satang = ?
    ON CONFLICT(idempotency_key) DO NOTHING`)
    .bind(
      crypto.randomUUID(), input.amountSatang, input.amountSatang, input.note,
      input.paymentId, input.parentId, input.amountSatang,
    );
}

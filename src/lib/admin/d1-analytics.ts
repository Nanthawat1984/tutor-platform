import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

const statsSchema = z.object({ teacherCount: z.number().int().nonnegative(), parentCount: z.number().int().nonnegative() });
const rowsSchema = z.object({ payload: z.string().nullable() });
const bookingSchema = z.object({ status: z.string(), createdAt: z.number().int() });
const paymentSchema = z.object({ paidAt: z.number().int(), amountSatang: z.number().int().nonnegative(), feeSatang: z.number().int().nonnegative() });

function parseRows<T extends z.ZodType>(payload: string | null, schema: T): z.infer<T>[] {
  if (!payload) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return [];
  }
  return z.array(schema).parse(parsed);
}

function monthKey(value: number) {
  const date = new Date(value);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function getD1AdminAnalytics(db: D1SessionDatabase) {
  const [statsValue, bookingsValue, paymentsValue] = await Promise.all([
    db.prepare(`SELECT
      (SELECT count(*) FROM accounts WHERE role = 'teacher' AND disabled_at IS NULL) AS teacherCount,
      (SELECT count(*) FROM accounts WHERE role = 'parent' AND disabled_at IS NULL) AS parentCount`).bind().first(),
    db.prepare(`SELECT json_group_array(json_object('status', recent.status, 'createdAt', recent.created_at * 1000)) AS payload
      FROM (SELECT status, created_at FROM bookings ORDER BY created_at DESC, id DESC LIMIT 500) AS recent`).bind().first(),
    db.prepare(`SELECT json_group_array(json_object('paidAt', recent.paid_at * 1000,
      'amountSatang', recent.amount_satang, 'feeSatang', recent.platform_fee_satang)) AS payload
      FROM (SELECT paid_at, amount_satang, platform_fee_satang FROM payments
        WHERE status = 'paid' AND paid_at IS NOT NULL ORDER BY paid_at DESC, id DESC LIMIT 500) AS recent`).bind().first(),
  ]);

  const stats = statsSchema.parse(statsValue);
  const bookings = parseRows(rowsSchema.parse(bookingsValue).payload, bookingSchema);
  const payments = parseRows(rowsSchema.parse(paymentsValue).payload, paymentSchema);
  const monthly = new Map<string, { bookings: number; revenue: number }>();
  for (const booking of bookings) {
    const key = monthKey(booking.createdAt);
    const row = monthly.get(key) || { bookings: 0, revenue: 0 };
    row.bookings += 1;
    monthly.set(key, row);
  }
  for (const payment of payments) {
    const key = monthKey(payment.paidAt);
    const row = monthly.get(key) || { bookings: 0, revenue: 0 };
    row.revenue += payment.amountSatang / 100;
    monthly.set(key, row);
  }

  const months = [...monthly.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 6);
  return {
    ...stats,
    confirmed: bookings.filter((booking) => booking.status === 'confirmed').length,
    completed: bookings.filter((booking) => booking.status === 'completed').length,
    cancelled: bookings.filter((booking) => booking.status === 'cancelled').length,
    grossRevenue: payments.reduce((total, payment) => total + payment.amountSatang / 100, 0),
    platformFees: payments.reduce((total, payment) => total + payment.feeSatang / 100, 0),
    months,
    bookingsLimit: 500,
    paymentsLimit: 500,
  };
}

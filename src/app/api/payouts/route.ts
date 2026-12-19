import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1PayoutSummary, requestD1Payout } from '@/lib/payments/d1-payouts';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

export async function GET() {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  return NextResponse.json({ ok: true, ...(await getD1PayoutSummary(getSessionDatabase() as unknown as D1BookingDatabase, session.uid)) });
}

export async function POST(request: NextRequest) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  const body = await request.json().catch(() => ({})) as { amountSatang?: number; amount?: number };
  const amountSatang = Number.isSafeInteger(body.amountSatang)
    ? Number(body.amountSatang)
    : Math.round((Number(body.amount) || 0) * 100);
  const result = await requestD1Payout(getSessionDatabase() as unknown as D1BookingDatabase, {
    teacherId: session.uid, amountSatang,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === 'kyc_required' || result.error === 'bank_account_required' ? 409 : 422 });
  return NextResponse.json(result, { status: 201 });
}

import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { reviewD1Payout } from '@/lib/payments/d1-payouts';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  if (body.decision === 'stripe_transfer') {
    const d1 = getSessionDatabase();
    if (!d1) return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
    try {
      const { settleD1StripePayout } = await import('@/lib/payments/d1-stripe-payout-queue');
      const result = await settleD1StripePayout(d1 as unknown as D1BookingDatabase, (await params).id, session.uid);
      return NextResponse.json(result);
    } catch {
      return NextResponse.json({ error: 'stripe_settlement_pending' }, { status: 409 });
    }
  }
  const decision = body.decision === 'approve' || body.decision === 'reject' ? body.decision : null;
  if (!decision) return NextResponse.json({ error: 'invalid_decision' }, { status: 400 });
  const result = await reviewD1Payout(getSessionDatabase() as unknown as D1BookingDatabase, {
    payoutId: (await params).id,
    adminId: session.uid,
    decision,
    note: typeof body.note === 'string' ? body.note.slice(0, 1000) : undefined,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === 'forbidden' ? 403 : 409 });
  return NextResponse.json({ ok: true });
}

import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import { reviewD1Payment } from '@/lib/payments/d1-payment-review';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  const db = getSessionDatabase();
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const decision = body.decision === 'approve' || body.decision === 'reject' ? body.decision : null;
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 2000) : '';
  if (!decision) return NextResponse.json({ error: 'invalid_decision' }, { status: 400 });
  const files = getPrivateFiles();
  if (!files) return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
  const result = await reviewD1Payment(
    db as unknown as D1BookingDatabase,
    files,
    session.uid,
    (await params).id,
    decision,
    note,
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === 'forbidden' ? 403 : 409 });
  return NextResponse.json({ ok: true });
}

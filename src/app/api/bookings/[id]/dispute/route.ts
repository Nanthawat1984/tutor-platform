import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { fileD1BookingDispute } from '@/lib/bookings/d1-lifecycle';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';

// PUT /api/bookings/[id]/dispute { reason, note? } — เปิดข้อพิพาทเมื่อไม่เห็นด้วย
// (เคยอยู่เป็น PUT ใน cancel/route.ts ซึ่งไม่มีทางถูกเรียกถูก — UAT จับได้ว่า 404)
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (request.headers.get('Origin') !== new URL(request.url).origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  const body = await request.json().catch(() => ({})) as { reason?: string; note?: string };
  const result = await fileD1BookingDispute(d1 as unknown as D1BookingDatabase, {
    bookingId: (await params).id,
    uid: session.uid,
    reason: String(body.reason || ''),
    note: body.note,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === 'forbidden' || result.error === 'not_found' ? 403 : 409 });
  return NextResponse.json({ ok: true });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

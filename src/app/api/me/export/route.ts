import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { exportD1ParentData } from '@/lib/auth/d1-pdpa';

// GET /api/me/export — PDPA self-service: returns the caller's own profile,
// students, bookings, payments (without internal fee fields), reviews and
// notifications as JSON. No other user's data is included.
export async function GET() {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (session.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const data = await exportD1ParentData(d1, session.uid);
  return data ? NextResponse.json(data) : NextResponse.json({ error: 'not_found' }, { status: 404 });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

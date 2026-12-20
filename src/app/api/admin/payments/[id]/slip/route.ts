import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';

export const runtime = 'nodejs';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (session.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const files = getPrivateFiles();
  if (!files) return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
  const { id } = await params;
  const row = await d1.prepare('SELECT slip_object_key AS slipObjectKey, method FROM payments WHERE id = ?').bind(id).first() as { slipObjectKey?: string | null; method?: string } | null
    || await d1.prepare('SELECT slip_object_key AS slipObjectKey, method FROM package_payment_records WHERE id = ?').bind(id).first() as { slipObjectKey?: string | null; method?: string } | null;
  if (!row || row.method !== 'bank_transfer' || !row.slipObjectKey) return NextResponse.json({ error: 'slip_not_available' }, { status: 404 });
  const object = await files.get(row.slipObjectKey);
  if (!object) return NextResponse.json({ error: 'slip_not_found' }, { status: 404 });
  return new Response(object.body, {
    headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'image/*', 'Content-Disposition': 'inline' },
  });
}

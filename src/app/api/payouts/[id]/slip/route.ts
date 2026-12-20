import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import type { PrivateFiles } from '@/lib/catalog/teacher-documents';

export const runtime = 'nodejs';

/**
 * หลักฐานการโอนของ payout (เก็บใน private R2 storage)
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  const { id } = await params;
  const payout = await d1.prepare(`SELECT teacher_id AS teacherId, slip_object_key AS slipObjectKey,
      slip_content_type AS slipContentType, slip_file_name AS slipFileName
    FROM payouts WHERE id = ?`).bind(id).first() as {
      teacherId?: string; slipObjectKey?: string | null; slipContentType?: string | null; slipFileName?: string | null;
    } | null;
  if (!payout) return NextResponse.json({ error: 'payout_not_found' }, { status: 404 });
  const account = await d1.prepare('SELECT role FROM accounts WHERE id = ? AND disabled_at IS NULL')
    .bind(session.uid).first() as { role?: string } | null;
  if (!account || (account.role !== 'admin' && payout.teacherId !== session.uid)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const key = payout.slipObjectKey;
  if (!key || !key.startsWith('payout-slips/' + id + '/')) {
    return NextResponse.json({ error: 'slip_not_available' }, { status: 404 });
  }
  let files: PrivateFiles;
  try {
    const availableFiles = getPrivateFiles();
    if (!availableFiles) return NextResponse.json({ error: 'storage_not_configured' }, { status: 503 });
    files = availableFiles;
  } catch {
    return NextResponse.json({ error: 'storage_not_configured' }, { status: 503 });
  }
  const object = await files.get(key);
  if (!object) return NextResponse.json({ error: 'slip_not_found' }, { status: 404 });
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
  const contentType = payout.slipContentType && allowedTypes.has(payout.slipContentType)
    ? payout.slipContentType
    : 'application/octet-stream';
  const fileName = (payout.slipFileName || 'payout-slip').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80) || 'payout-slip';
  return new Response(object.body, {
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Type': contentType,
      'Content-Disposition': 'inline; filename="' + fileName + '"',
    },
  });
}

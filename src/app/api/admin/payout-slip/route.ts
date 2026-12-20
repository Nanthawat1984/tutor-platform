import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import type { PrivateFiles } from '@/lib/catalog/teacher-documents';
import { uploadD1PayoutSlip } from '@/lib/payments/d1-payout-slips';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';
import { logEvent } from '@/lib/log';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (session.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  let files: PrivateFiles;
  try {
    const availableFiles = getPrivateFiles();
    if (!availableFiles) return NextResponse.json({ error: 'storage_not_configured' }, { status: 503 });
    files = availableFiles;
  } catch {
    return NextResponse.json({ error: 'storage_not_configured' }, { status: 503 });
  }
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'invalid_form_data' }, { status: 400 });
  }
  const payoutId = String(formData.get('payoutId') || '').trim();
  const file = formData.get('file');
  if (!payoutId) return NextResponse.json({ error: 'missing_payout_id' }, { status: 400 });
  if (!(file instanceof File)) return NextResponse.json({ error: 'missing_file' }, { status: 400 });

  sweepRateLimitBuckets();
  const limit = checkRateLimit('payout-slip:' + session.uid, 20, 10 * 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: 'rate_limited' }, {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil(limit.resetAfterMs / 1000)) },
    });
  }
  const result = await uploadD1PayoutSlip(d1, files, session, payoutId, file);
  if (!result.ok) {
    if (result.error === 'upload_failed') logEvent('error', 'payout_slip_upload_failed', { payoutId });
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true, path: result.path }, { status: 201 });
}

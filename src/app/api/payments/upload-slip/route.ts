import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import { uploadD1PaymentSlip } from '@/lib/payments/d1-payment-review';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';

export const runtime = 'nodejs';

/**
 * POST /api/payments/upload-slip
 * multipart/form-data: { bookingId, file }
 * อัปโหลดสลิปโอนเงินไปยัง private R2 storage
 * — ตรวจ session + ยืนยันว่าเป็นผู้ปกครองเจ้าของการจอง
 * คืนค่า: { ok, path, url }
 */
export async function POST(request: NextRequest) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  sweepRateLimitBuckets();
  const limit = checkRateLimit(`slip:${session.uid}`, 10, 10 * 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: 'rate_limited' }, {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil(limit.resetAfterMs / 1000)) },
    });
  }
  const form = await request.formData().catch(() => null);
  const bookingId = String(form?.get('bookingId') || '');
  const file = form?.get('file');
  if (!bookingId || !(file instanceof File)) {
    return NextResponse.json({ error: 'missing_file' }, { status: 400 });
  }
  const files = getPrivateFiles();
  if (!files) return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
  const result = await uploadD1PaymentSlip(d1, files, session, bookingId, file);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, path: result.path, url: null }, { status: 201 });
}

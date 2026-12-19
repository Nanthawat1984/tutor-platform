import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { COLLECTIONS } from '@/types/firestore';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';
import { logEvent } from '@/lib/log';

export const runtime = 'nodejs';

/**
 * POST /api/packages/[id]/upload-slip
 * multipart/form-data: { file } — id ใน path คือ purchaseId
 * อัปโหลดสลิปแพ็กเกจผ่าน Admin SDK (ข้าม Storage rules)
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  sweepRateLimitBuckets();
  const limit = checkRateLimit(`slip:pkg:${session.uid}`, 10, 10 * 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: 'rate_limited' }, {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil(limit.resetAfterMs / 1000)) },
    });
  }

  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    if (request.headers.get('Origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
    const { id: purchaseId } = await params;
    const payment = await d1.prepare(`SELECT r.id, r.status, r.method, r.slip_object_key AS slipObjectKey
      FROM package_purchases p JOIN package_payment_records r ON r.id = p.payment_id
      WHERE p.id = ? AND p.parent_id = ?`)
      .bind(purchaseId, session.uid).first() as { id?: string; status?: string; method?: string; slipObjectKey?: string | null } | null;
    if (!payment?.id) return NextResponse.json({ error: 'purchase_not_payable' }, { status: 409 });
    if (payment.method !== 'bank_transfer' || payment.status !== 'pending') {
      return NextResponse.json({ error: payment.status === 'awaiting_review' ? 'slip_awaiting_review' : 'purchase_not_payable' }, { status: 409 });
    }
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json({ error: 'invalid_form_data' }, { status: 400 });
    }
    const file = formData.get('file');
    if (!(file instanceof File)) return NextResponse.json({ error: 'missing_file' }, { status: 400 });
    if (file.size <= 0 || file.size > 5 * 1024 * 1024) return NextResponse.json({ error: 'file_too_large' }, { status: 413 });
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const extension = file.type === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'jpg'
      : file.type === 'image/png' && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value) ? 'png'
        : file.type === 'image/webp' && new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' ? 'webp' : null;
    if (!extension) return NextResponse.json({ error: 'invalid_file_type' }, { status: 415 });
    const files = getPrivateFiles();
    if (!files) return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
    const objectKey = `payment-slips/package-${purchaseId}/${crypto.randomUUID()}.${extension}`;
    await files.put(objectKey, await file.arrayBuffer());
    const saved = await d1.prepare(`UPDATE package_payment_records
      SET slip_object_key = ?, status = 'awaiting_review', updated_at = unixepoch()
      WHERE id = ? AND method = 'bank_transfer' AND status = 'pending'`)
      .bind(objectKey, payment.id).run();
    if (saved.meta.changes !== 1) {
      await files.delete(objectKey).catch(() => undefined);
      return NextResponse.json({ error: 'payment_not_pending' }, { status: 409 });
    }
    if (payment.slipObjectKey) await files.delete(payment.slipObjectKey).catch(() => undefined);
    return NextResponse.json({ ok: true, path: objectKey, url: null }, { status: 201 });
  }

  const { getServerDb, getServerStorage } = await import('@/lib/firebase/server');
  const db = getServerDb();
  const storage = getServerStorage();
  if (!db || !storage) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const { id: purchaseId } = await params;
  const purchaseSnap = await db.collection(COLLECTIONS.PACKAGE_PURCHASES).doc(purchaseId).get();
  if (!purchaseSnap.exists) return NextResponse.json({ error: 'purchase_not_found' }, { status: 404 });
  const purchase = purchaseSnap.data() as any;
  if (purchase.parentId !== session.uid) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (purchase.status !== 'pending') return NextResponse.json({ error: 'purchase_not_payable' }, { status: 409 });

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: 'invalid_form_data' }, { status: 400 });
  }
  const file = formData.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'missing_file' }, { status: 400 });
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
  if (!allowedTypes.has(file.type)) return NextResponse.json({ error: 'invalid_file_type' }, { status: 400 });
  if (file.size > 5 * 1024 * 1024) return NextResponse.json({ error: 'file_too_large' }, { status: 400 });

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const extByType: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    const path = `payment-slips/package-${purchaseId}/slip-${Date.now()}.${extByType[file.type]}`;
    const bucketName =
      process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
      `${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.firebasestorage.app`;
    const fileRef = storage.bucket(bucketName).file(path);
    await fileRef.save(buffer, { contentType: file.type, metadata: { contentType: file.type } });
    const [url] = await fileRef.getSignedUrl({ action: 'read', expires: Date.now() + 24 * 60 * 60 * 1000 });
    return NextResponse.json({ url, path });
  } catch (error) {
    logEvent('error', 'package_slip_upload_failed', { uid: session.uid, purchaseId });
    console.error('Package slip upload error:', (error as any)?.message || error);
    return NextResponse.json({ error: 'upload_failed' }, { status: 500 });
  }
}

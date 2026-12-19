import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import type { PrivateFiles } from '@/lib/catalog/teacher-documents';

export const runtime = 'nodejs';

/**
 * หลักฐานการโอนของ payout
 *
 * ใน Firestore เก็บเป็น path (`payout-slips/{payoutId}/...`) ไม่ใช่ URL ตรง ๆ
 * เพราะ signed URL หมดอายุ — ครูต้องกลับมาเปิดหลักฐานได้นาน ๆ หลังแอดมินอัปโหลด
 * จึง mint URL สั้น ๆ 15 นาทีต่อครั้งที่เปิด ทั้งแอดมินและครูเจ้าของ payout
 * ที่ต้องเป็นคนดูได้
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const d1 = getSessionDatabase();
  if (d1) {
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

  const { getServerDb, getServerStorage } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const db = getServerDb();
  const storage = getServerStorage();
  if (!db || !storage) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const { id } = await params;
  const payoutSnap = await db.collection(COLLECTIONS.PAYOUTS).doc(id).get();
  if (!payoutSnap.exists) return NextResponse.json({ error: 'payout_not_found' }, { status: 404 });

  const payout = payoutSnap.data() as { teacherId?: string; slipPath?: string; slipURL?: string };

  const userSnap = await db.collection(COLLECTIONS.USERS).doc(session.uid).get();
  const isAdmin = userSnap.exists && userSnap.data()?.role === 'admin';
  if (!isAdmin && payout.teacherId !== session.uid) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  // ข้อมูลที่บันทึกไว้ก่อนย้ายไปเก็บเป็น path — URL เดิมยังเปิดได้ถ้ายังไม่หมดอายุ
  if (!payout.slipPath) {
    if (payout.slipURL) return NextResponse.redirect(payout.slipURL);
    return NextResponse.json({ error: 'slip_not_available' }, { status: 404 });
  }

  if (!payout.slipPath.startsWith(`payout-slips/${id}/`)) {
    return NextResponse.json({ error: 'slip_not_available' }, { status: 404 });
  }

  try {
    const fileRef = storage.bucket(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || `${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.firebasestorage.app`).file(payout.slipPath);
    const [exists] = await fileRef.exists();
    if (!exists) return NextResponse.json({ error: 'slip_not_found' }, { status: 404 });
    const [url] = await fileRef.getSignedUrl({ action: 'read', expires: Date.now() + 15 * 60 * 1000 });
    return NextResponse.redirect(url);
  } catch (error) {
    console.error('Payout slip view error:', error instanceof Error ? error.message : 'unknown error');
    return NextResponse.json({ error: 'slip_view_failed' }, { status: 500 });
  }
}

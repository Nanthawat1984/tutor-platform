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
  if (d1) {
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

  const { getServerDb, getServerStorage } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const db = getServerDb();
  const storage = getServerStorage();
  if (!db || !storage) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const adminSnap = await db.collection(COLLECTIONS.USERS).doc(session.uid).get();
  if (!adminSnap.exists || adminSnap.data()?.role !== 'admin') {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const { id } = await params;
  const paymentSnap = await db.collection(COLLECTIONS.PAYMENTS).doc(id).get();
  if (!paymentSnap.exists) return NextResponse.json({ error: 'payment_not_found' }, { status: 404 });

  const payment = paymentSnap.data() as { method?: string; slipPath?: string };
  if (payment.method !== 'bank_transfer' || !payment.slipPath?.startsWith(`payment-slips/`)) {
    return NextResponse.json({ error: 'slip_not_available' }, { status: 404 });
  }

  try {
    const fileRef = storage.bucket(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || `${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.firebasestorage.app`).file(payment.slipPath);
    const [exists] = await fileRef.exists();
    if (!exists) return NextResponse.json({ error: 'slip_not_found' }, { status: 404 });
    const [url] = await fileRef.getSignedUrl({ action: 'read', expires: Date.now() + 15 * 60 * 1000 });
    return NextResponse.redirect(url);
  } catch (error) {
    console.error('Admin payment slip view error:', error instanceof Error ? error.message : 'unknown error');
    return NextResponse.json({ error: 'slip_view_failed' }, { status: 500 });
  }
}

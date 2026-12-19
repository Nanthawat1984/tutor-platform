import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { setD1TeacherPackageActive } from '@/lib/d1-package-catalog';

// PATCH /api/packages/[id] { isActive?, title?, priceTotal? } — ครูเจ้าของแก้/ปิดการขาย
// DELETE /api/packages/[id] — ปิดการขาย (soft close, ไม่ลบประวัติ)
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (d1) {
    if (request.headers.get('Origin') !== new URL(request.url).origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
    if (session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    const { id } = await params;
    const body = await request.json().catch(() => ({})) as { isActive?: unknown };
    if (typeof body.isActive !== 'boolean') return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
    const result = await setD1TeacherPackageActive(d1, { teacherId: session.uid, packageId: id, isActive: body.isActive });
    if (result !== 'updated') return NextResponse.json({ error: result }, { status: result === 'not_found' ? 404 : 403 });
    return NextResponse.json({ ok: true });
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { FieldValue } = await import('firebase-admin/firestore');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const { id } = await params;
  const ref = db.collection(COLLECTIONS.PACKAGES).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const pkg = snap.data() as any;
  if (pkg.teacherId !== session.uid) return NextResponse.json({ error: 'forbidden' }, { status: 403 });

  const body = await request.json().catch(() => ({})) as { isActive?: boolean; title?: string; priceTotal?: number };
  const updates: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
  if (typeof body.isActive === 'boolean') updates.isActive = body.isActive;
  if (typeof body.title === 'string' && body.title.trim()) updates.title = body.title.trim().slice(0, 120);
  if (typeof body.priceTotal === 'number' && body.priceTotal > 0) {
    const courseSnap = await db.collection(COLLECTIONS.COURSES).doc(pkg.courseId).get();
    const single = Number(courseSnap.data()?.pricePerSession) || 0;
    const listTotal = single * Number(pkg.sessionsTotal);
    if (body.priceTotal < listTotal) {
      updates.priceTotal = Math.round(body.priceTotal);
      updates.discountPercent = listTotal > 0 ? Math.max(0, Math.round(((listTotal - (updates.priceTotal as number)) / listTotal) * 100)) : 0;
    }
  }
  await ref.update(updates);
  return NextResponse.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (d1) {
    if (_request.headers.get('Origin') !== new URL(_request.url).origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
    if (session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    const { id } = await params;
    const result = await setD1TeacherPackageActive(d1, { teacherId: session.uid, packageId: id, isActive: false });
    if (result !== 'updated') return NextResponse.json({ error: result }, { status: result === 'not_found' ? 404 : 403 });
    return NextResponse.json({ ok: true });
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { FieldValue } = await import('firebase-admin/firestore');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const { id } = await params;
  const ref = db.collection(COLLECTIONS.PACKAGES).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if ((snap.data() as any).teacherId !== session.uid) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  await ref.update({ isActive: false, updatedAt: FieldValue.serverTimestamp() });
  return NextResponse.json({ ok: true });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

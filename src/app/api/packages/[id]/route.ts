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
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (request.headers.get('Origin') !== new URL(request.url).origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  if (session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const { id } = await params;
  const body = await request.json().catch(() => ({})) as { isActive?: unknown };
  if (typeof body.isActive !== 'boolean') return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  const result = await setD1TeacherPackageActive(d1, { teacherId: session.uid, packageId: id, isActive: body.isActive });
  if (result !== 'updated') return NextResponse.json({ error: result }, { status: result === 'not_found' ? 404 : 403 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (_request.headers.get('Origin') !== new URL(_request.url).origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  if (session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const { id } = await params;
  const result = await setD1TeacherPackageActive(d1, { teacherId: session.uid, packageId: id, isActive: false });
  if (result !== 'updated') return NextResponse.json({ error: result }, { status: result === 'not_found' ? 404 : 403 });
  return NextResponse.json({ ok: true });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

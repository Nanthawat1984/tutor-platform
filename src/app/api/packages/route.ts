import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { createD1TeacherPackage, listD1PublicPackages } from '@/lib/d1-package-catalog';

// GET /api/packages?courseId= / ?teacherId= — แพ็กเกจที่เปิดขาย
export async function GET(request: Request) {
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  const q = new URL(request.url).searchParams;
  const items = await listD1PublicPackages(d1, {
    courseId: q.get('courseId') || undefined,
    teacherId: q.get('teacherId') || undefined,
  });
  return NextResponse.json({ ok: true, items });
}

// POST /api/packages { courseId, title, sessionsTotal, priceTotal } — ครูสร้างแพ็กเกจของตัวเอง
export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  if (session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const body = await request.json().catch(() => ({})) as {
    courseId?: unknown; title?: unknown; sessionsTotal?: unknown; priceTotal?: unknown;
  };
  const result = await createD1TeacherPackage(d1, {
    teacherId: session.uid,
    courseId: typeof body.courseId === 'string' ? body.courseId : '',
    title: typeof body.title === 'string' ? body.title : '',
    sessionsTotal: Number(body.sessionsTotal),
    priceTotal: Number(body.priceTotal),
  });
  if (!result.ok) {
    const status = result.error === 'course_not_found' ? 404 : result.error === 'no_discount' ? 422 : 400;
    return NextResponse.json({ error: result.error, ...(result.listTotal !== undefined ? { listTotal: result.listTotal } : {}) }, { status });
  }
  return NextResponse.json({ ok: true, id: result.id, discountPercent: result.discountPercent });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

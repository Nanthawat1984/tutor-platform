import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1ParentFavorites, setD1ParentFavorite } from '@/lib/catalog/d1-favorites';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';
import { logEvent } from '@/lib/log';

// รายการโปรดครู — เอกสารส่วนตัวของผู้ปกครอง
//
// GET  /api/favorites — รายการครูที่ฉันกดหัวใจ
// POST /api/favorites { teacherId, favorite } — true = เพิ่ม, false = เอาออก

async function requireParent() {
  const session = await getSessionUser();
  if (!session) return { error: NextResponse.json({ error: 'unauthorized' }, { status: 401 }) };
  const d1 = getSessionDatabase();
  if (!d1) return { error: NextResponse.json({ error: 'database_unavailable' }, { status: 503 }) };
  if (session.role !== 'parent') return { error: NextResponse.json({ error: 'parents_only' }, { status: 403 }) };
  return { session, d1 };
}

export async function GET() {
  const auth = await requireParent();
  if ('error' in auth) return auth.error;
  return NextResponse.json({ ok: true, items: await listD1ParentFavorites(auth.d1, auth.session.uid) });
}

export async function POST(request: Request) {
  const auth = await requireParent();
  if ('error' in auth) return auth.error;
  const { session, d1 } = auth;

  // 60 ครั้ง / 10 นาที ต่อผู้ใช้ — กันยิงรัวสร้าง/ลบรายการ (fail-open ถ้า limiter พัง)
  sweepRateLimitBuckets();
  const limit = checkRateLimit(`favorites:${session.uid}`, 60, 10 * 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: 'rate_limited' }, {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil(limit.resetAfterMs / 1000)) },
    });
  }

  const body = await request.json().catch(() => ({})) as { teacherId?: string; favorite?: boolean };
  const teacherId = String(body.teacherId || '').trim();
  const favorite = body.favorite !== false;
  if (!teacherId) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  if (teacherId === session.uid) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });

  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  const result = await setD1ParentFavorite(d1, { parentId: session.uid, teacherId, favorite });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.error === 'teacher_not_found' ? 404 : 403 });
  }
  if (favorite) logEvent('info', 'parent_favorite_added', { uid: session.uid, teacherId });
  return NextResponse.json(result);
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

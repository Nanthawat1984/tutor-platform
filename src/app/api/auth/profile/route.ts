import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';

export async function GET() {
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const user = await d1.prepare(`SELECT id AS uid, email, display_name AS displayName, role
      FROM accounts WHERE id = ? AND disabled_at IS NULL`).bind(session.uid).first();
  if (!user) return NextResponse.json({ user: null }, { status: 404 });
  return NextResponse.json({ user });
}

export async function POST(request: NextRequest) {
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  const body = await request.json().catch(() => ({})) as { displayName?: unknown };
  const displayName = typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 120) : '';
  if (displayName) {
    await d1.prepare(`UPDATE accounts SET display_name = ? WHERE id = ? AND disabled_at IS NULL`)
      .bind(displayName, session.uid).run();
  }
  const user = await d1.prepare(`SELECT id AS uid, email, display_name AS displayName, role
      FROM accounts WHERE id = ? AND disabled_at IS NULL`).bind(session.uid).first();
  if (!user) return NextResponse.json({ error: 'user_not_found' }, { status: 404 });
  return NextResponse.json({ user, created: false });
}

import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';

// GET /api/notifications?limit=20 — list own notifications (newest first).
// POST /api/notifications { action: 'read', id } | { action: 'readAll' }
export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  const limit = Math.min(50, Math.max(1, Number(new URL(request.url).searchParams.get('limit')) || 20));
  const row = await d1.prepare(`
    SELECT json_group_array(json_object('id', id, 'type', type, 'title', title, 'body', body,
      'data', json(data_json), 'isRead', is_read, 'createdAt', created_at * 1000)) AS payload
    FROM (SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?)
  `).bind(session.uid, limit).first() as { payload?: string } | null;
  const unread = await d1.prepare('SELECT count(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0').bind(session.uid).first() as { count?: number } | null;
  return NextResponse.json({ ok: true, unreadCount: unread?.count || 0, items: JSON.parse(row?.payload || '[]') });
}

export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  const body = await request.json().catch(() => ({})) as { action?: string; id?: string };
  if (body.action === 'readAll') {
    const result = await d1.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').bind(session.uid).run();
    return NextResponse.json({ ok: true, marked: result.meta.changes });
  }
  if (body.action === 'read' && body.id) {
    const result = await d1.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').bind(body.id, session.uid).run();
    return result.meta.changes === 1
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  return NextResponse.json({ error: 'invalid_action' }, { status: 400 });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';

// GET /api/notifications?limit=20 — list own notifications (newest first).
// POST /api/notifications { action: 'read', id } | { action: 'readAll' }
export async function GET(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (d1) {
    const limit = Math.min(50, Math.max(1, Number(new URL(request.url).searchParams.get('limit')) || 20));
    const row = await d1.prepare(`
      SELECT json_group_array(json_object('id', id, 'type', type, 'title', title, 'body', body,
        'data', json(data_json), 'isRead', is_read, 'createdAt', created_at * 1000)) AS payload
      FROM (SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?)
    `).bind(session.uid, limit).first() as { payload?: string } | null;
    const unread = await d1.prepare('SELECT count(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0').bind(session.uid).first() as { count?: number } | null;
    return NextResponse.json({ ok: true, unreadCount: unread?.count || 0, items: JSON.parse(row?.payload || '[]') });
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const limit = Math.min(50, Math.max(1, Number(new URL(request.url).searchParams.get('limit')) || 20));
  try {
    const snap = await db.collection(COLLECTIONS.NOTIFICATIONS)
      .where('userId', '==', session.uid)
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();
    const unreadSnap = await db.collection(COLLECTIONS.NOTIFICATIONS)
      .where('userId', '==', session.uid)
      .where('isRead', '==', false)
      .count()
      .get();

    return NextResponse.json({
      ok: true,
      unreadCount: unreadSnap.data().count,
      items: snap.docs.map((d: any) => {
        const data = d.data();
        return {
          id: d.id,
          type: data.type,
          title: data.title,
          body: data.body,
          data: data.data || {},
          isRead: Boolean(data.isRead),
          createdAt: data.createdAt?.toMillis?.() || null,
        };
      }),
    });
  } catch (error: any) {
    const { logEvent } = await import('@/lib/log');
    logEvent('error', 'notifications_list_failed', {});
    const code = error?.code === 9 ? 'index_building' : 'list_failed';
    return NextResponse.json({ error: code }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (d1) {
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
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { FieldValue } = await import('firebase-admin/firestore');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const body = await request.json().catch(() => ({})) as { action?: string; id?: string };
  if (body.action === 'readAll') {
    const snap = await db.collection(COLLECTIONS.NOTIFICATIONS)
      .where('userId', '==', session.uid)
      .where('isRead', '==', false)
      .limit(200)
      .get();
    const batch = db.batch();
    snap.docs.forEach((d: any) => batch.update(d.ref, { isRead: true }));
    await batch.commit();
    return NextResponse.json({ ok: true, marked: snap.size });
  }
  if (body.action === 'read' && typeof body.id === 'string' && body.id) {
    const ref = db.collection(COLLECTIONS.NOTIFICATIONS).doc(body.id);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.userId !== session.uid) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }
    await ref.update({ isRead: true });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: 'invalid_action' }, { status: 400 });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

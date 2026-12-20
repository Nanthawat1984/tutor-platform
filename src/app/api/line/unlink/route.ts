import { NextRequest, NextResponse } from 'next/server';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getSessionUser } from '@/lib/auth/session';

export async function POST(request: NextRequest) {
  const d1 = getSessionDatabase();
  if (!d1) {
    return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  }
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'parent' && session.role !== 'teacher') {
    return NextResponse.json({ error: 'role_not_allowed' }, { status: 403 });
  }
  const result = await d1.prepare(`
      UPDATE accounts SET line_user_id = NULL, line_linked_at = NULL,
        line_notification_enabled = 0
      WHERE id = ? AND role IN ('parent', 'teacher') AND disabled_at IS NULL
    `).bind(session.uid).run();
  if (result.meta.changes !== 1) {
    return NextResponse.json({ error: 'account_not_available' }, { status: 403 });
  }
  const now = Math.floor(Date.now() / 1000);
  await d1.prepare(`
      UPDATE line_outbox SET status = 'skipped', messages_json = '[]',
        last_error = 'line_unlinked', next_attempt_at = NULL, updated_at = ?
      WHERE recipient_id = ? AND status IN ('pending', 'processing')
    `).bind(now, session.uid).run();
  return NextResponse.json({ linked: false });
}

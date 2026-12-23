import { NextRequest, NextResponse } from 'next/server';
import { unlinkLineAccount } from '@/lib/auth/d1-identities';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';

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

  // unlinkLineAccount atomically sets line_user_id = NULL and line_notification_enabled = 0
  // only when at least one non-LINE authentication method remains on the account.
  const result = await unlinkLineAccount(d1, session.uid);
  if (!result.ok) {
    return NextResponse.json({ error: 'cannot_unlink_last_login_method' }, { status: 409 });
  }

  if (!result.alreadyUnlinked) {
    const now = Math.floor(Date.now() / 1000);
    await d1.prepare(`
      UPDATE line_outbox SET status = 'skipped', messages_json = '[]',
        last_error = 'line_unlinked', next_attempt_at = NULL, updated_at = ?
      WHERE recipient_id = ? AND status IN ('pending', 'processing')
    `).bind(now, session.uid).run();
  }

  return NextResponse.json({ linked: false });
}

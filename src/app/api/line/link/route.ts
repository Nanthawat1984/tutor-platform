import { NextRequest, NextResponse } from 'next/server';
import {
  findAccountByIdentity,
  isEmptySyntheticLineAccount,
  LINE_ISSUER,
  linkAccountIdentity,
  reclaimEmptySyntheticLineAccount,
} from '@/lib/auth/d1-identities';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { verifyLineIdToken, LineTokenVerificationError } from '@/lib/line/liff';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';

function maskLineUserId(lineUserId: string): string {
  if (lineUserId.length <= 6) return '******';
  return `${lineUserId.slice(0, 3)}…${lineUserId.slice(-3)}`;
}

function flagEnabled(value?: string): boolean {
  return ['1', 'true', 'yes', 'on'].includes((value || '').trim().toLowerCase());
}

async function linkD1Account(request: NextRequest) {
  const db = getSessionDatabase();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'parent' && session.role !== 'teacher') {
    return NextResponse.json({ error: 'role_not_allowed' }, { status: 403 });
  }

  sweepRateLimitBuckets();
  const limit = checkRateLimit(`d1_line_link:${session.uid}`, 10, 10 * 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: 'rate_limited' }, {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil(limit.resetAfterMs / 1000)) },
    });
  }

  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
  const reclaimEmptyLineAccount = body.reclaimEmptyLineAccount === true;
  if (!idToken || idToken.length > 4096) {
    return NextResponse.json({ error: 'invalid_id_token' }, { status: 400 });
  }

  const { env } = await import('cloudflare:workers');
  const channelId = env.LINE_LOGIN_CHANNEL_ID?.trim() || env.LINE_LIFF_ID?.split('-')[0]?.trim() || '';
  if (!/^\d{5,}$/.test(channelId)) {
    return NextResponse.json({ error: 'line_not_configured' }, { status: 503 });
  }

  let lineUserId: string;
  try {
    lineUserId = (await verifyLineIdToken(idToken, channelId)).lineUserId;
  } catch (error) {
    if (error instanceof LineTokenVerificationError) {
      return NextResponse.json({ error: 'invalid_line_token' }, { status: 401 });
    }
    return NextResponse.json({ error: 'line_verification_failed' }, { status: 502 });
  }

  const owner = await db.prepare('SELECT id FROM accounts WHERE line_user_id = ? LIMIT 1')
    .bind(lineUserId).first() as { id?: string } | null;
  const existingIdentity = await findAccountByIdentity(db, LINE_ISSUER, lineUserId);
  const conflictingAccountId = (owner?.id && owner.id !== session.uid)
    ? owner.id
    : (existingIdentity && existingIdentity.id !== session.uid)
      ? existingIdentity.id
      : null;

  if (conflictingAccountId) {
    const transferable = await isEmptySyntheticLineAccount(db, conflictingAccountId, session.role);
    if (!transferable) {
      return NextResponse.json({ error: 'line_account_already_linked' }, { status: 409 });
    }
    if (!reclaimEmptyLineAccount) {
      return NextResponse.json(
        { error: 'line_account_already_linked', transferable: true },
        { status: 409 },
      );
    }
    const reclaimed = await reclaimEmptySyntheticLineAccount(db, {
      fromAccountId: conflictingAccountId,
      expectedRole: session.role,
    });
    if (!reclaimed.ok) {
      return NextResponse.json({ error: 'line_account_already_linked' }, { status: 409 });
    }
  }

  const identityLink = await linkAccountIdentity(db, {
    accountId: session.uid,
    issuer: LINE_ISSUER,
    subject: lineUserId,
  });
  if (!identityLink.ok) {
    if (identityLink.error === 'already_linked') {
      return NextResponse.json({ error: 'line_account_already_linked' }, { status: 409 });
    }
    if (identityLink.error === 'account_already_has_provider') {
      return NextResponse.json({ error: 'account_already_has_provider' }, { status: 409 });
    }
    return NextResponse.json({ error: 'account_not_available' }, { status: 403 });
  }

  const notificationsEnabled = flagEnabled(env.LINE_NOTIFICATIONS_ENABLED)
    && Boolean(env.LINE_CHANNEL_ACCESS_TOKEN?.trim());
  const now = Math.floor(Date.now() / 1000);
  try {
    const result = await db.prepare(`
      UPDATE accounts SET line_user_id = ?, line_notification_enabled = ?, line_linked_at = ?
      WHERE id = ? AND role IN ('parent', 'teacher') AND disabled_at IS NULL
    `).bind(lineUserId, notificationsEnabled ? 1 : 0, now, session.uid).run();
    if (result.meta.changes !== 1) {
      await db.prepare(`
        DELETE FROM account_identities WHERE issuer = ? AND subject = ? AND account_id = ?
      `).bind(LINE_ISSUER, lineUserId, session.uid).run().catch(() => undefined);
      return NextResponse.json({ error: 'account_not_available' }, { status: 403 });
    }
    // A link change invalidates messages addressed to the previous LINE user.
    await db.prepare(`
      UPDATE line_outbox SET status = 'skipped', messages_json = '[]',
        last_error = 'line_account_changed', next_attempt_at = NULL, updated_at = ?
      WHERE recipient_id = ? AND status IN ('pending', 'processing')
    `).bind(now, session.uid).run();
  } catch {
    const currentOwner = await db.prepare('SELECT id FROM accounts WHERE line_user_id = ? LIMIT 1')
      .bind(lineUserId).first() as { id?: string } | null;
    if (currentOwner?.id && currentOwner.id !== session.uid) {
      await db.prepare(`
        DELETE FROM account_identities WHERE issuer = ? AND subject = ? AND account_id = ?
      `).bind(LINE_ISSUER, lineUserId, session.uid).run().catch(() => undefined);
      return NextResponse.json({ error: 'line_account_already_linked' }, { status: 409 });
    }
    return NextResponse.json({ error: 'line_link_failed' }, { status: 503 });
  }

  return NextResponse.json({
    linked: true,
    notificationsEnabled,
    lineUserIdMasked: maskLineUserId(lineUserId),
  });
}

export async function POST(request: NextRequest) {
  if (!getSessionDatabase()) {
    return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  }
  return linkD1Account(request);
}

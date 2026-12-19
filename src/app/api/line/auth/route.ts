import { NextRequest, NextResponse } from 'next/server';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { issueD1Session } from '@/lib/auth/d1-session';
import { SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { getRoleHomePath } from '@/lib/auth/role-routes';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';
import { verifyLineIdToken, LineTokenVerificationError } from '@/lib/line/liff';

const cookieOptions = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const;

export async function POST(request: NextRequest) {
  const d1 = getSessionDatabase();
  if (d1) {
    if (request.headers.get('Origin') !== request.nextUrl.origin) {
      return NextResponse.json({ error: 'origin_required' }, { status: 403 });
    }
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
    if (!idToken || idToken.length > 4096) return NextResponse.json({ error: 'invalid_id_token' }, { status: 400 });

    const { env } = await import('cloudflare:workers');
    const channelId = env.LINE_LOGIN_CHANNEL_ID?.trim() || env.LINE_LIFF_ID?.split('-')[0]?.trim() || '';
    if (!/^\d{5,}$/.test(channelId)) return NextResponse.json({ error: 'line_not_configured' }, { status: 503 });

    let lineUserId: string;
    try {
      lineUserId = (await verifyLineIdToken(idToken, channelId)).lineUserId;
    } catch (error) {
      if (error instanceof LineTokenVerificationError) return NextResponse.json({ error: 'invalid_line_token' }, { status: 401 });
      return NextResponse.json({ error: 'line_verification_failed' }, { status: 502 });
    }
    sweepRateLimitBuckets();
    const limit = checkRateLimit('line_login:' + lineUserId, 10, 10 * 60_000);
    if (!limit.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });

    const account = await d1.prepare("SELECT id, role FROM accounts WHERE line_user_id = ? AND disabled_at IS NULL LIMIT 1")
      .bind(lineUserId).first() as { id?: string; role?: string } | null;
    if (!account?.id) return NextResponse.json({ error: 'line_not_linked' }, { status: 404 });
    if (account.role !== 'parent' && account.role !== 'teacher') {
      return NextResponse.json({ error: 'line_role_not_allowed' }, { status: 403 });
    }
    const session = await issueD1Session(d1, account.id);
    if (!session) return NextResponse.json({ error: 'line_session_failed' }, { status: 500 });
    const response = NextResponse.json({ ok: true, role: account.role, redirectTo: getRoleHomePath(account.role) });
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.set(SESSION_COOKIE_NAME, session.token, {
      ...cookieOptions,
      expires: new Date(session.expiresAt * 1000),
    });
    return response;
  }

  const { getServerAuth, getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const auth = getServerAuth();
  const db = getServerDb();
  if (!auth || !db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
  if (!idToken || idToken.length > 4096) return NextResponse.json({ error: 'invalid_id_token' }, { status: 400 });
  let lineUserId: string;
  try {
    lineUserId = (await verifyLineIdToken(idToken)).lineUserId;
  } catch (error) {
    if (error instanceof LineTokenVerificationError) return NextResponse.json({ error: 'invalid_line_token' }, { status: 401 });
    return NextResponse.json({ error: 'line_verification_failed' }, { status: 502 });
  }
  const linked = await db.collection(COLLECTIONS.USERS).where('lineUserId', '==', lineUserId).limit(2).get();
  if (linked.empty) return NextResponse.json({ error: 'line_not_linked' }, { status: 404 });
  if (linked.size > 1) return NextResponse.json({ error: 'line_account_ambiguous' }, { status: 409 });
  const uid = linked.docs[0].id;
  const role = linked.docs[0].data()?.role;
  if (role !== 'parent' && role !== 'teacher') return NextResponse.json({ error: 'line_role_not_allowed' }, { status: 403 });
  const customToken = await auth.createCustomToken(uid, { role, via: 'line' });
  return NextResponse.json({ customToken });
}

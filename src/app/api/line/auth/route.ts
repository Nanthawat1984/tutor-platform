import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  buildPendingCookie,
  createOAuthAccount,
  createPendingOAuthRegistration,
  findAccountByIdentity,
  LINE_ISSUER,
  PENDING_OAUTH_TTL_SECONDS,
  sanitizeDisplayName,
} from '@/lib/auth/d1-identities';
import { issueD1Session } from '@/lib/auth/d1-session';
import { getPostRegistrationPath, getSafeRedirectPath } from '@/lib/auth/redirects';
import { getRoleHomePath } from '@/lib/auth/role-routes';
import { SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { PRIVACY_VERSION, TERMS_VERSION } from '@/lib/legal/consent';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';
import { verifyLineIdToken, LineTokenVerificationError } from '@/lib/line/liff';

const cookieOptions = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const;
const emailSchema = z.string().trim().email().max(254).transform((value) => value.toLowerCase());

function flagEnabled(value?: string): boolean {
  return ['1', 'true', 'yes', 'on'].includes((value || '').trim().toLowerCase());
}

function hasValidRegistrationConsent(consent: unknown): boolean {
  if (consent === true) return true;
  if (!consent || typeof consent !== 'object') return false;
  const record = consent as Record<string, unknown>;
  return record.termsVersion === TERMS_VERSION && record.privacyVersion === PRIVACY_VERSION;
}

export async function POST(request: NextRequest) {
  const d1 = getSessionDatabase();
  if (!d1) {
    return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  }
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
  if (!idToken || idToken.length > 4096) {
    return NextResponse.json({ error: 'invalid_id_token' }, { status: 400 });
  }

  const { env } = await import('cloudflare:workers');
  const channelId = env.LINE_LOGIN_CHANNEL_ID?.trim() || env.LINE_LIFF_ID?.split('-')[0]?.trim() || '';
  if (!/^\d{5,}$/.test(channelId)) {
    return NextResponse.json({ error: 'line_not_configured' }, { status: 503 });
  }

  let verified: { lineUserId: string; channelId: string; name?: string; email?: string };
  try {
    verified = await verifyLineIdToken(idToken, channelId);
  } catch (error) {
    if (error instanceof LineTokenVerificationError) {
      return NextResponse.json({ error: 'invalid_line_token' }, { status: 401 });
    }
    return NextResponse.json({ error: 'line_verification_failed' }, { status: 502 });
  }

  const { lineUserId } = verified;
  sweepRateLimitBuckets();
  const limit = checkRateLimit('line_login:' + lineUserId, 10, 10 * 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  }

  let account = await findAccountByIdentity(d1, LINE_ISSUER, lineUserId);
  if (!account) {
    const legacyRow = await d1.prepare(`
      SELECT id, role, disabled_at AS disabledAt
      FROM accounts
      WHERE line_user_id = ?
      LIMIT 1
    `).bind(lineUserId).first() as {
      id?: string;
      role?: 'parent' | 'teacher' | 'admin';
      disabledAt?: number | null;
    } | null;

    if (
      legacyRow?.id &&
      (legacyRow.role === 'parent' || legacyRow.role === 'teacher' || legacyRow.role === 'admin')
    ) {
      account = {
        id: legacyRow.id,
        role: legacyRow.role,
        disabledAt: legacyRow.disabledAt ?? null,
      };
      if (account.disabledAt === null) {
        await d1.prepare(`
          INSERT OR IGNORE INTO account_identities (issuer, subject, account_id)
          VALUES (?, ?, ?)
        `).bind(LINE_ISSUER, lineUserId, account.id).run();
      }
    }
  }

  if (account) {
    if (account.disabledAt !== null) {
      return NextResponse.json({ error: 'account_disabled' }, { status: 403 });
    }
    if (account.role !== 'parent' && account.role !== 'teacher') {
      return NextResponse.json({ error: 'line_role_not_allowed' }, { status: 403 });
    }

    const session = await issueD1Session(d1, account.id);
    if (!session) {
      return NextResponse.json({ error: 'line_session_failed' }, { status: 500 });
    }

    const safeRedirect = getSafeRedirectPath(
      typeof body.redirectTo === 'string' ? body.redirectTo : undefined,
      '',
    );
    const redirectTo = safeRedirect || getRoleHomePath(account.role);
    const response = NextResponse.json({ ok: true, role: account.role, redirectTo });
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.set(SESSION_COOKIE_NAME, session.token, {
      ...cookieOptions,
      expires: new Date(session.expiresAt * 1000),
    });
    return response;
  }

  const mode = body.mode === 'register' ? 'register' : 'login';
  if (mode === 'register') {
    if (!hasValidRegistrationConsent(body.consent)) {
      return NextResponse.json({ error: 'consent_required' }, { status: 400 });
    }

    const role = body.role;
    if (role !== 'parent' && role !== 'teacher') {
      return NextResponse.json({ error: 'invalid_role' }, { status: 400 });
    }

    const suppliedEmail = typeof body.email === 'string' ? body.email.trim() : '';
    let resolvedEmail: string | null = null;
    if (suppliedEmail.length > 0) {
      const parsedSupplied = emailSchema.safeParse(suppliedEmail);
      if (!parsedSupplied.success) {
        return NextResponse.json({ error: 'invalid_email' }, { status: 400 });
      }
      resolvedEmail = parsedSupplied.data;
    } else if (verified.email) {
      const parsedVerified = emailSchema.safeParse(verified.email);
      if (parsedVerified.success) {
        resolvedEmail = parsedVerified.data;
      }
    }

    const lineNotificationsEnabled = flagEnabled(env.LINE_NOTIFICATIONS_ENABLED)
      && Boolean(env.LINE_CHANNEL_ACCESS_TOKEN?.trim());
    const displayName = sanitizeDisplayName(
      typeof body.displayName === 'string' ? body.displayName : null,
      verified.name ?? (resolvedEmail ? resolvedEmail.split('@')[0] : null),
    );

    const created = await createOAuthAccount(d1, {
      issuer: LINE_ISSUER,
      subject: lineUserId,
      email: resolvedEmail,
      displayName,
      role,
      lineUserId,
      lineNotificationsEnabled,
    });
    if (!created.ok) {
      const status = created.error === 'email_unavailable' || created.error === 'already_linked'
        ? 409
        : created.error === 'invalid_input'
          ? 400
          : 500;
      return NextResponse.json({ error: created.error }, {
        status,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    const session = await issueD1Session(d1, created.accountId);
    if (!session) {
      return NextResponse.json({ error: 'line_session_failed' }, { status: 500 });
    }

    const response = NextResponse.json({
      ok: true,
      role: created.role,
      redirectTo: getPostRegistrationPath(created.role),
    });
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.set(SESSION_COOKIE_NAME, session.token, {
      ...cookieOptions,
      expires: new Date(session.expiresAt * 1000),
    });
    return response;
  }

  const pending = await createPendingOAuthRegistration(d1, {
    issuer: LINE_ISSUER,
    subject: lineUserId,
    email: verified.email ?? null,
    emailVerified: false,
    displayName: verified.name ?? null,
  });

  const response = NextResponse.json({
    ok: true,
    needsRegistration: true,
    redirectTo: '/register?complete=line',
  });
  response.headers.set('Cache-Control', 'no-store');
  response.cookies.set(buildPendingCookie(pending.token, PENDING_OAUTH_TTL_SECONDS));
  return response;
}

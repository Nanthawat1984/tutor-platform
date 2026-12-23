import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  buildPendingCookie,
  buildSyntheticLineEmail,
  consumePendingOAuthRegistration,
  createOAuthAccount,
  findAccountByIdentity,
  GOOGLE_ISSUER,
  LINE_ISSUER,
  peekPendingOAuthRegistration,
  PENDING_OAUTH_COOKIE,
  sanitizeDisplayName,
} from '@/lib/auth/d1-identities';
import { issueD1Session } from '@/lib/auth/d1-session';
import { getPostRegistrationPath } from '@/lib/auth/redirects';
import { SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { PRIVACY_VERSION, TERMS_VERSION } from '@/lib/legal/consent';

const sessionCookieOptions = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const;
const emailSchema = z.string().trim().email().max(254).transform((value) => value.toLowerCase());

function hasCurrentConsent(consent: unknown): boolean {
  if (!consent || typeof consent !== 'object') return false;
  const record = consent as Record<string, unknown>;
  return record.termsVersion === TERMS_VERSION && record.privacyVersion === PRIVACY_VERSION;
}

function flagEnabled(value?: string): boolean {
  return ['1', 'true', 'yes', 'on'].includes((value || '').trim().toLowerCase());
}

export async function GET(request: NextRequest) {
  const db = getSessionDatabase();
  if (!db) {
    return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
  }

  const token = request.cookies.get(PENDING_OAUTH_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ error: 'pending_registration_not_found' }, {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const pending = await peekPendingOAuthRegistration(db, token);
  if (!pending || (pending.issuer !== GOOGLE_ISSUER && pending.issuer !== LINE_ISSUER)) {
    const response = NextResponse.json({ error: 'pending_registration_not_found' }, {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
    response.cookies.set(buildPendingCookie('', 0));
    return response;
  }

  const provider = pending.issuer === LINE_ISSUER ? 'line' : 'google';
  return NextResponse.json(
    {
      provider,
      email: pending.email,
      displayName: pending.displayName,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const db = getSessionDatabase();
  if (!db) {
    return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
  }
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }

  const token = request.cookies.get(PENDING_OAUTH_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ error: 'pending_registration_not_found' }, {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const pending = await peekPendingOAuthRegistration(db, token);
  if (!pending || (pending.issuer !== GOOGLE_ISSUER && pending.issuer !== LINE_ISSUER)) {
    const response = NextResponse.json({ error: 'pending_registration_not_found' }, {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
    response.cookies.set(buildPendingCookie('', 0));
    return response;
  }

  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  if (!hasCurrentConsent(body.consent)) {
    return NextResponse.json({ error: 'consent_required' }, { status: 400 });
  }

  const role = body.role;
  if (role !== 'parent' && role !== 'teacher') {
    return NextResponse.json({ error: 'invalid_role' }, { status: 400 });
  }

  const rawDisplayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
  if (!rawDisplayName || rawDisplayName.length > 120) {
    return NextResponse.json({ error: 'invalid_display_name' }, { status: 400 });
  }

  let resolvedEmail: string | null = null;
  if (pending.issuer === GOOGLE_ISSUER) {
    const parsedGoogleEmail = emailSchema.safeParse(pending.email ?? '');
    if (!parsedGoogleEmail.success) {
      return NextResponse.json({ error: 'invalid_email' }, { status: 400 });
    }
    resolvedEmail = parsedGoogleEmail.data;
  } else {
    const suppliedEmail = typeof body.email === 'string' ? body.email.trim() : '';
    if (suppliedEmail.length > 0) {
      const parsedSupplied = emailSchema.safeParse(suppliedEmail);
      if (!parsedSupplied.success) {
        return NextResponse.json({ error: 'invalid_email' }, { status: 400 });
      }
      resolvedEmail = parsedSupplied.data;
    } else if (pending.email) {
      const parsedPending = emailSchema.safeParse(pending.email);
      resolvedEmail = parsedPending.success ? parsedPending.data : null;
    }
  }

  const emailToCheck = resolvedEmail ?? buildSyntheticLineEmail(pending.subject);
  const existingEmail = await db.prepare('SELECT id FROM accounts WHERE email = ? LIMIT 1')
    .bind(emailToCheck).first() as { id?: string } | null;
  if (existingEmail?.id) {
    return NextResponse.json({ error: 'email_unavailable' }, { status: 409 });
  }

  const existingIdentity = await findAccountByIdentity(db, pending.issuer, pending.subject);
  if (existingIdentity) {
    return NextResponse.json({ error: 'already_linked' }, { status: 409 });
  }
  if (pending.issuer === LINE_ISSUER) {
    const existingLine = await db.prepare('SELECT id FROM accounts WHERE line_user_id = ? LIMIT 1')
      .bind(pending.subject).first() as { id?: string } | null;
    if (existingLine?.id) {
      return NextResponse.json({ error: 'already_linked' }, { status: 409 });
    }
  }

  const consumed = await consumePendingOAuthRegistration(db, token);
  if (!consumed) {
    return NextResponse.json({ error: 'pending_registration_not_found' }, {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  let lineNotificationsEnabled = false;
  if (consumed.issuer === LINE_ISSUER) {
    const { env } = await import('cloudflare:workers');
    lineNotificationsEnabled = flagEnabled(env.LINE_NOTIFICATIONS_ENABLED)
      && Boolean(env.LINE_CHANNEL_ACCESS_TOKEN?.trim());
  }

  const created = await createOAuthAccount(db, {
    issuer: consumed.issuer,
    subject: consumed.subject,
    email: resolvedEmail,
    displayName: sanitizeDisplayName(rawDisplayName),
    role,
    lineUserId: consumed.issuer === LINE_ISSUER ? consumed.subject : null,
    lineNotificationsEnabled,
  });

  if (!created.ok) {
    const status = created.error === 'email_unavailable' || created.error === 'already_linked'
      ? 409
      : created.error === 'invalid_input'
        ? 400
        : 500;
    const response = NextResponse.json({ error: created.error }, {
      status,
      headers: { 'Cache-Control': 'no-store' },
    });
    response.cookies.set(buildPendingCookie('', 0));
    return response;
  }

  const session = await issueD1Session(db, created.accountId);
  if (!session) {
    const response = NextResponse.json({ error: 'session_failed' }, {
      status: 500,
      headers: { 'Cache-Control': 'no-store' },
    });
    response.cookies.set(buildPendingCookie('', 0));
    return response;
  }

  const response = NextResponse.json(
    {
      ok: true,
      role: created.role,
      redirectTo: getPostRegistrationPath(created.role),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
  response.cookies.set(buildPendingCookie('', 0));
  response.cookies.set(SESSION_COOKIE_NAME, session.token, {
    ...sessionCookieOptions,
    expires: new Date(session.expiresAt * 1000),
  });
  return response;
}

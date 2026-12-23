import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  buildPendingCookie,
  createOAuthAccount,
  createPendingOAuthRegistration,
  findAccountByIdentity,
  findAndLinkAccountByVerifiedEmail,
  GOOGLE_ISSUER,
  linkAccountIdentity,
  sanitizeDisplayName,
} from '@/lib/auth/d1-identities';
import { issueD1Session } from '@/lib/auth/d1-session';
import { getPostRegistrationPath, getSafeRedirectPath } from '@/lib/auth/redirects';
import { getRoleHomePath } from '@/lib/auth/role-routes';
import { getSessionUser, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { logEvent } from '@/lib/log';

const route = '/api/auth/google';
const stateCookie = '__Host-tutorfinder-oauth';
const csrf = z.string().regex(/^[a-f0-9]{64}$/);
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const;
const providerToken = z.object({ access_token: z.string().min(1) });
const providerIdentity = z.object({
  sub: z.string().min(1),
  email: z.string().trim().email().max(254),
  email_verified: z.literal(true),
  name: z.string().optional(),
});
const statePayloadSchema = z.object({
  state: csrf,
  verifier: z.string().min(1),
  intent: z.enum(['login', 'register', 'link']),
  role: z.enum(['parent', 'teacher']).optional(),
  consent: z.boolean().optional(),
  returnTo: z.string().optional(),
  uid: z.string().min(1).optional(),
});

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array | null {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function encodeStatePayload(payload: z.infer<typeof statePayloadSchema>): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
}

function decodeStatePayload(raw: string | undefined) {
  if (!raw) return null;
  const bytes = fromBase64Url(raw);
  if (!bytes) return null;
  try {
    const parsedJson = JSON.parse(new TextDecoder().decode(bytes));
    const parsed = statePayloadSchema.safeParse(parsedJson);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const db = getSessionDatabase();
  let clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  let clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  let appOrigin = process.env.AUTH_ORIGIN;
  if (db) {
    const { env } = await import('cloudflare:workers');
    clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
    clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
    appOrigin = env.AUTH_ORIGIN?.trim() || env.APP_URL?.trim();
  }
  if (!db || !clientId || !clientSecret || !appOrigin || !URL.canParse(appOrigin)) {
    return NextResponse.json({ error: 'google_sign_in_unavailable' }, { status: 503 });
  }

  const callback = new URL(route, appOrigin);
  if (callback.protocol !== 'https:' && !(callback.protocol === 'http:' && callback.hostname === 'localhost')) {
    return NextResponse.json({ error: 'google_sign_in_unavailable' }, { status: 503 });
  }

  function finish(path: string, params?: Record<string, string>) {
    const target = new URL(path, callback);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        target.searchParams.set(key, value);
      }
    }
    const response = NextResponse.redirect(target);
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.cookies.set(stateCookie, '', { ...cookieOptions, maxAge: 0 });
    return response;
  }

  const query = request.nextUrl.searchParams;
  const code = query.get('code');
  if (!query.has('code') && !query.has('state') && !query.has('error')) {
    const rawIntent = query.get('intent');
    if (rawIntent !== null && rawIntent !== 'login' && rawIntent !== 'register' && rawIntent !== 'link') {
      return finish('/login', { google: 'failed' });
    }
    const intent: 'login' | 'register' | 'link' = rawIntent ?? 'login';
    const returnTo = getSafeRedirectPath(query.get('returnTo'), '');

    let role: 'parent' | 'teacher' | undefined;
    let consent = false;
    let uid: string | undefined;

    if (intent === 'link') {
      const session = await getSessionUser();
      if (!session) {
        return finish('/login');
      }
      uid = session.uid;
    } else if (intent === 'register') {
      const rawRole = query.get('role');
      const rawConsent = query.get('consent');
      if ((rawRole !== 'parent' && rawRole !== 'teacher') || rawConsent !== '1') {
        return finish('/register', { google: 'failed' });
      }
      role = rawRole;
      consent = true;
    }

    const state = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const verifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const authorize = new URL('/o/oauth2/v2/auth', GOOGLE_ISSUER);
    authorize.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback.href,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      code_challenge: toBase64Url(new Uint8Array(hash)),
      code_challenge_method: 'S256',
    }).toString();

    const encodedCookie = encodeStatePayload({
      state,
      verifier,
      intent,
      ...(role ? { role } : {}),
      ...(consent ? { consent } : {}),
      ...(returnTo ? { returnTo } : {}),
      ...(uid ? { uid } : {}),
    });

    const response = NextResponse.redirect(authorize);
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.set(stateCookie, encodedCookie, { ...cookieOptions, maxAge: 600 });
    return response;
  }

  const parsedState = decodeStatePayload(request.cookies.get(stateCookie)?.value);
  const safeReturnTo = getSafeRedirectPath(parsedState?.returnTo, '');
  const errBase = parsedState?.intent === 'link'
    ? (safeReturnTo || '/my-profile')
    : parsedState?.intent === 'register'
      ? '/register'
      : '/login';

  if (!parsedState || query.has('error') || !code || query.get('state') !== parsedState.state) {
    return finish(errBase, { google: 'failed' });
  }

  try {
    const exchange = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        code_verifier: parsedState.verifier,
        grant_type: 'authorization_code',
        redirect_uri: callback.href,
      }),
    });
    if (!exchange.ok) {
      logEvent('warn', 'google_oauth_callback_failed', {
        stage: 'token_exchange',
        status: exchange.status,
      });
      return finish(errBase, { google: 'failed' });
    }
    const token = providerToken.parse(await exchange.json());
    const userinfo = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    if (!userinfo.ok) {
      logEvent('warn', 'google_oauth_callback_failed', {
        stage: 'userinfo',
        status: userinfo.status,
      });
      return finish(errBase, { google: 'failed' });
    }
    const identity = providerIdentity.parse(await userinfo.json());

    if (parsedState.intent === 'link') {
      const session = await getSessionUser();
      if (!session || !parsedState.uid || session.uid !== parsedState.uid) {
        return finish(errBase, { google: 'failed' });
      }
      const linked = await linkAccountIdentity(db, {
        accountId: session.uid,
        issuer: GOOGLE_ISSUER,
        subject: identity.sub,
      });
      if (!linked.ok) {
        if (linked.error === 'already_linked' || linked.error === 'account_already_has_provider') {
          return finish(errBase, { google: 'already_linked' });
        }
        return finish(errBase, { google: 'failed' });
      }
      return finish(errBase, { google: 'linked' });
    }

    const existing = await findAccountByIdentity(db, GOOGLE_ISSUER, identity.sub);
    if (existing) {
      if (existing.disabledAt !== null) {
        return finish(errBase, { google: 'disabled' });
      }
      const session = await issueD1Session(db, existing.id);
      if (!session) return finish(errBase, { google: 'failed' });
      const target = parsedState.intent === 'login' && safeReturnTo
        ? safeReturnTo
        : getRoleHomePath(existing.role);
      const response = finish(target);
      response.cookies.set(SESSION_COOKIE_NAME, session.token, {
        ...cookieOptions,
        expires: new Date(session.expiresAt * 1000),
      });
      return response;
    }

    const autoLinked = await findAndLinkAccountByVerifiedEmail(db, {
      issuer: GOOGLE_ISSUER,
      subject: identity.sub,
      email: identity.email,
    });
    if (autoLinked.ok) {
      const session = await issueD1Session(db, autoLinked.account.id);
      if (!session) return finish(errBase, { google: 'failed' });
      const target = parsedState.intent === 'login' && safeReturnTo
        ? safeReturnTo
        : getRoleHomePath(autoLinked.account.role);
      const response = finish(target);
      response.cookies.set(SESSION_COOKIE_NAME, session.token, {
        ...cookieOptions,
        expires: new Date(session.expiresAt * 1000),
      });
      return response;
    }
    if (autoLinked.error === 'account_disabled') {
      return finish(errBase, { google: 'disabled' });
    }
    if (autoLinked.error === 'already_linked' || autoLinked.error === 'account_already_has_provider') {
      return finish(errBase, { google: 'already_linked' });
    }

    if (parsedState.intent === 'register') {
      if (!parsedState.role || parsedState.consent !== true) {
        return finish('/register', { google: 'failed' });
      }
      const created = await createOAuthAccount(db, {
        issuer: GOOGLE_ISSUER,
        subject: identity.sub,
        email: identity.email,
        displayName: sanitizeDisplayName(identity.name, identity.email.split('@')[0]),
        role: parsedState.role,
      });
      if (!created.ok) {
        if (created.error === 'already_linked' || created.error === 'email_unavailable') {
          return finish('/register', { google: 'already_linked' });
        }
        return finish('/register', { google: 'failed' });
      }
      const session = await issueD1Session(db, created.accountId);
      if (!session) return finish('/register', { google: 'failed' });
      const response = finish(getPostRegistrationPath(created.role));
      response.cookies.set(SESSION_COOKIE_NAME, session.token, {
        ...cookieOptions,
        expires: new Date(session.expiresAt * 1000),
      });
      return response;
    }

    const pending = await createPendingOAuthRegistration(db, {
      issuer: GOOGLE_ISSUER,
      subject: identity.sub,
      email: identity.email,
      emailVerified: true,
      displayName: identity.name ?? null,
    });
    const response = finish('/register', { complete: 'google' });
    response.cookies.set(buildPendingCookie(pending.token));
    return response;
  } catch (error) {
    logEvent('error', 'google_oauth_callback_exception', {
      errorName: error instanceof Error ? error.name : 'unknown',
      errorMessage: error instanceof Error ? error.message.slice(0, 160) : 'unknown',
    });
    return finish(errBase, { google: 'failed' });
  }
}

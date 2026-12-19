import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { issueD1Session } from '@/lib/auth/d1-session';
import { getRoleHomePath } from '@/lib/auth/role-routes';
import { SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';

const route = '/api/auth/google';
const issuer = 'https://accounts.google.com';
const stateCookie = '__Host-tutorfinder-oauth';
const csrf = z.string().regex(/^[a-f0-9]{64}$/);
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' } as const;
const providerToken = z.object({ access_token: z.string().min(1) });
const providerIdentity = z.object({ sub: z.string().min(1), email_verified: z.literal(true) });
const accountSchema = z.object({ id: z.string().min(1), role: z.enum(['parent', 'teacher', 'admin']) });

function toBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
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

  const query = request.nextUrl.searchParams;
  const code = query.get('code');
  if (!query.has('code') && !query.has('state') && !query.has('error')) {
    const state = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const verifier = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const authorize = new URL('/o/oauth2/v2/auth', issuer);
    authorize.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback.href,
      response_type: 'code',
      scope: 'openid email',
      state,
      code_challenge: toBase64Url(new Uint8Array(hash)),
      code_challenge_method: 'S256',
    }).toString();
    const response = NextResponse.redirect(authorize);
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.set(stateCookie, `${state}.${verifier}`, { ...cookieOptions, maxAge: 600 });
    return response;
  }

  function finish(path: string) {
    const response = NextResponse.redirect(new URL(path, callback));
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.cookies.set(stateCookie, '', { ...cookieOptions, maxAge: 0 });
    return response;
  }

  const [expectedState, verifier] = (request.cookies.get(stateCookie)?.value ?? '').split('.');
  if (!code || !csrf.safeParse(expectedState).success || !verifier || query.get('state') !== expectedState) {
    return finish('/login?google=failed');
  }

  try {
    const exchange = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: callback.href,
      }),
    });
    if (!exchange.ok) return finish('/login?google=failed');
    const token = providerToken.parse(await exchange.json());
    const userinfo = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    if (!userinfo.ok) return finish('/login?google=failed');
    const identity = providerIdentity.parse(await userinfo.json());

    const account = accountSchema.safeParse(await db.prepare(`
      SELECT a.id, a.role FROM accounts AS a
      JOIN account_identities AS i ON a.id = i.account_id
      WHERE i.issuer = ? AND i.subject = ? AND a.disabled_at IS NULL
    `).bind(issuer, identity.sub).first());
    if (!account.success) return finish('/login?google=unlinked');

    const session = await issueD1Session(db, account.data.id);
    if (!session) return finish('/login?google=unlinked');
    const response = finish(getRoleHomePath(account.data.role));
    response.cookies.set(SESSION_COOKIE_NAME, session.token, {
      ...cookieOptions,
      expires: new Date(session.expiresAt * 1000),
    });
    return response;
  } catch {
    return finish('/login?google=failed');
  }
}

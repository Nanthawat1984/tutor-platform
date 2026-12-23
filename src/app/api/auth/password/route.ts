import { NextRequest, NextResponse } from 'next/server';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { createD1PasswordAccount, signInD1Password } from '@/lib/auth/d1-password';
import { SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { PRIVACY_VERSION, TERMS_VERSION } from '@/lib/legal/consent';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';

const cookie = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/' };

function hasValidRegistrationConsent(consent: unknown): boolean {
  if (consent === true) return true;
  if (!consent || typeof consent !== 'object') return false;
  const record = consent as Record<string, unknown>;
  return record.termsVersion === TERMS_VERSION && record.privacyVersion === PRIVACY_VERSION;
}

export async function POST(request: NextRequest) {
  const db = getSessionDatabase();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  try {
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const action = body.action === 'register' ? 'register' : 'login';
    sweepRateLimitBuckets();
    const rate = checkRateLimit('password_auth:' + email.toLowerCase(), 10, 10 * 60_000);
    if (!rate.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
    if (action === 'register') {
      if (!hasValidRegistrationConsent(body.consent)) {
        return NextResponse.json({ error: 'consent_required' }, { status: 400 });
      }
      const rawRole = body.role;
      const role = rawRole === undefined ? 'parent' : rawRole;
      if (role !== 'parent' && role !== 'teacher') {
        return NextResponse.json({ error: 'invalid_role' }, { status: 400 });
      }
      const result = await createD1PasswordAccount(db, {
        email,
        password,
        displayName: typeof body.displayName === 'string' ? body.displayName : '',
        role,
      });
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === 'email_unavailable' ? 409 : 400 });
      const signed = await signInD1Password(db, { email, password });
      if (!signed.ok) return NextResponse.json({ error: 'session_failed' }, { status: 500 });
      if (!signed.session) return NextResponse.json({ error: 'session_failed' }, { status: 500 });
      const response = NextResponse.json({ ok: true, registered: true });
      response.headers.set('Cache-Control', 'no-store');
      response.cookies.set(SESSION_COOKIE_NAME, signed.session.token, { ...cookie, expires: new Date(signed.session.expiresAt * 1000) });
      response.headers.set('X-Tutor-Role', signed.role || 'parent');
      return response;
    }
    const result = await signInD1Password(db, { email, password });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 401 });
    if (!result.session) return NextResponse.json({ error: 'session_failed' }, { status: 500 });
    const response = NextResponse.json({ ok: true });
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.set(SESSION_COOKIE_NAME, result.session.token, { ...cookie, expires: new Date(result.session.expiresAt * 1000) });
    response.headers.set('X-Tutor-Role', result.role || 'parent');
    return response;
  } catch (error) {
    console.error('D1 password auth failed', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'password_auth_failed' }, { status: 500 });
  }
}

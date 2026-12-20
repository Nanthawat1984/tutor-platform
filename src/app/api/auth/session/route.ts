import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { revokeD1Session } from '@/lib/auth/d1-session';

/**
 * POST /api/auth/session
 * Legacy Firebase ID token sign-in is disabled; D1 session auth is required.
 */
export async function POST() {
  if (!getSessionDatabase()) {
    return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  }
  return NextResponse.json({ error: 'unsupported_sign_in' }, { status: 400 });
}

/**
 * DELETE /api/auth/session
 * Clears the session cookie (logout).
 */
export async function DELETE(request: NextRequest) {
  const db = getSessionDatabase();
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (db && token) {
    try {
      await revokeD1Session(db, token);
    } catch {
      return NextResponse.json({ error: 'session_revoke_failed' }, { status: 503 });
    }
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 0,
    path: '/',
  });
  return response;
}

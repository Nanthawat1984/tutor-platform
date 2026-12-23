import { NextRequest, NextResponse } from 'next/server';
import {
  getAccountAuthMethods,
  GOOGLE_ISSUER,
  unlinkAccountIdentity,
} from '@/lib/auth/d1-identities';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';

export async function GET() {
  const db = getSessionDatabase();
  if (!db) {
    return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const methods = await getAccountAuthMethods(db, session.uid);
  return NextResponse.json(methods, {
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function DELETE(request: NextRequest) {
  const db = getSessionDatabase();
  if (!db) {
    return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
  }
  if (request.headers.get('Origin') !== request.nextUrl.origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  if (body.provider !== 'google') {
    return NextResponse.json({ error: 'invalid_provider' }, { status: 400 });
  }

  const result = await unlinkAccountIdentity(db, {
    accountId: session.uid,
    issuer: GOOGLE_ISSUER,
  });
  if (!result.ok) {
    const status = result.error === 'cannot_unlink_last_login_method' ? 409 : 404;
    return NextResponse.json({ error: result.error }, { status });
  }

  return NextResponse.json(
    { ok: true, googleLinked: false },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

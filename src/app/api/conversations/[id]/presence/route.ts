import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1Presence, updateD1Presence } from '@/lib/chat/d1';

const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers });
  const db = getSessionDatabase();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 503, headers });
  const presence = await getD1Presence(db, (await params).id, session.uid);
  return presence ? NextResponse.json({ ok: true, presence }, { headers }) : NextResponse.json({ error: 'forbidden' }, { status: 403, headers });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers });
  const db = getSessionDatabase();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 503, headers });
  const body = await request.json().catch(() => ({})) as { typing?: unknown; markRead?: unknown };
  const result = await updateD1Presence(db, { conversationId: (await params).id, userId: session.uid, typing: body.typing === true, markRead: body.markRead === true });
  return result.ok ? NextResponse.json({ ok: true }, { headers }) : NextResponse.json({ error: result.error }, { status: 403, headers });
}

import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1Messages, sendD1TextMessage } from '@/lib/chat/d1';
import { checkRateLimit, sweepRateLimitBuckets } from '@/lib/rate-limit';

interface RouteContext {
  params: Promise<{ id: string }>;
}

// GET  /api/conversations/[id]/messages?before=<ms>&limit=<n> — ประวัติเก่ากว่า before
// POST /api/conversations/[id]/messages — ส่งข้อความ (ข้อความ/เสียง)
export async function GET(request: Request, { params }: RouteContext) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  const { id } = await params;
  const search = new URL(request.url).searchParams;
  const before = Number(search.get('before'));
  const limit = Math.min(Math.max(Number(search.get('limit')) || 50, 1), 200);
  const items = await listD1Messages(d1, id, session.uid, Number.isFinite(before) ? before : undefined, limit);
  if (items === null) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  return NextResponse.json({ ok: true, items, hasMore: items.length === limit });
}

export async function POST(request: Request, { params }: RouteContext) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  sweepRateLimitBuckets();
  const limit = checkRateLimit(`chat:${session.uid}`, 30, 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: 'rate_limited' }, {
      status: 429,
      headers: { 'Retry-After': String(Math.ceil(limit.resetAfterMs / 1000)) },
    });
  }
  const { id } = await params;
  const body = await request.json().catch(() => ({})) as { clientMsgId?: string; type?: string; text?: string };
  if (body.type === 'audio') return NextResponse.json({ error: 'audio_not_supported' }, { status: 400 });
  const result = await sendD1TextMessage(d1, { conversationId: id, senderId: session.uid, clientMsgId: String(body.clientMsgId || ''), text: String(body.text || '') });
  const message = 'message' in result ? result.message : undefined;
  if (!result.ok || !message) return NextResponse.json({ error: result.ok ? 'send_failed' : result.error }, { status: result.ok ? 500 : result.error === 'forbidden' ? 403 : 400 });
  return NextResponse.json({ ok: true, id: message.id, created: 'created' in result ? result.created : false, message });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

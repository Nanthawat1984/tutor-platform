import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { markD1ConversationRead } from '@/lib/chat/d1';

interface RouteContext {
  params: Promise<{ id: string }>;
}

// POST /api/conversations/[id]/read — เคลียร์ตัวเลขข้อความค้างของผู้เรียก
// (presence.lastReadAt เขียนจาก client เพื่อแสดงเครื่องหมาย "อ่านแล้ว")
export async function POST(_request: Request, { params }: RouteContext) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  const result = await markD1ConversationRead(d1, (await params).id, session.uid);
  return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'forbidden' }, { status: 403 });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

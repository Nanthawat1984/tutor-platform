import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getOrCreateD1Conversation, listD1Conversations } from '@/lib/chat/d1';

// GET  /api/conversations — ห้องคุยทั้งหมดของผู้ใช้ (ใหม่สุดก่อน)
// POST /api/conversations { teacherId | parentId, bookingId? } — เปิดห้องคุย (idempotent)
// ผู้ปกครองส่ง teacherId, ครูส่ง parentId (ครูเปิดกับผู้ปกครองที่เคยจองด้วยกันได้เท่านั้น)
export async function GET() {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (session.role !== 'parent' && session.role !== 'teacher') return NextResponse.json({ error: 'forbidden_party' }, { status: 403 });
  return NextResponse.json({ ok: true, items: await listD1Conversations(d1, session.uid) });
}

export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (session.role !== 'parent' && session.role !== 'teacher') return NextResponse.json({ error: 'forbidden_party' }, { status: 403 });
  const body = await request.json().catch(() => ({})) as { teacherId?: string; parentId?: string; bookingId?: string };
  let parentId = session.role === 'parent' ? session.uid : String(body.parentId || '').trim();
  let teacherId = session.role === 'teacher' ? session.uid : String(body.teacherId || '').trim();
  if (!parentId || !teacherId || parentId === teacherId) return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  const target = await d1.prepare(`SELECT id, role FROM accounts WHERE id IN (?, ?) AND disabled_at IS NULL`).bind(parentId, teacherId).first();
  if (!target) return NextResponse.json({ error: 'party_not_found' }, { status: 404 });
  const parties = await d1.prepare(`SELECT json_group_array(json_object('id', id, 'role', role)) AS payload FROM accounts WHERE id IN (?, ?) AND disabled_at IS NULL`).bind(parentId, teacherId).first() as { payload?: string } | null;
  const roles = JSON.parse(parties?.payload || '[]') as Array<{ id: string; role: string }>;
  if (roles.length !== 2 || !roles.some((row) => row.id === parentId && row.role === 'parent') || !roles.some((row) => row.id === teacherId && row.role === 'teacher')) return NextResponse.json({ error: 'party_not_found' }, { status: 404 });
  if (session.role === 'teacher') {
    const shared = await d1.prepare('SELECT 1 FROM bookings WHERE teacher_id = ? AND parent_id = ? LIMIT 1').bind(teacherId, parentId).first();
    if (!shared) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }
  const bookingId = String(body.bookingId || '').trim() || null;
  let contextLabel: string | null = null;
  if (bookingId) {
    const booking = await d1.prepare(`SELECT c.title AS courseTitle, b.booking_date AS bookingDate, b.start_time AS startTime FROM bookings AS b JOIN courses AS c ON c.id = b.course_id WHERE b.id = ? AND b.parent_id = ? AND b.teacher_id = ?`).bind(bookingId, parentId, teacherId).first() as { courseTitle?: string; bookingDate?: string; startTime?: string } | null;
    if (!booking) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    contextLabel = `การจอง: ${booking.courseTitle || 'คอร์สเรียน'} · ${booking.bookingDate || ''} ${booking.startTime || ''}`;
  }
  const conversation = await getOrCreateD1Conversation(d1, { parentId, teacherId, bookingId, contextLabel });
  if (!conversation) return NextResponse.json({ error: 'open_failed' }, { status: 500 });
  return NextResponse.json({ ok: true, created: false, conversation: (await listD1Conversations(d1, session.uid)).find((item) => item.id === conversation.id) || null });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

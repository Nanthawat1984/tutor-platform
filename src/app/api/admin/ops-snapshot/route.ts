import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { countD1OpsQueues } from '@/lib/admin/d1-ops-queues';
import { buildOpsQueueCards, countOpsQueues, summarizeOpsQueues, type OpsQueueCounts } from '@/lib/admin/ops-queues';

// GET /api/admin/ops-snapshot — one JSON snapshot of queues an admin must watch.
// Admin-only. Counts only (no PII, no document bodies) so it stays cheap and
// safe to poll from a status dashboard or uptime monitor with an admin token.
// ตัวเลขมาจาก countOpsQueues ตัวเดียวกับหน้าแดชบอร์ดแอดมิน จึงไม่เพี้ยนคนละที่
export async function GET() {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  let queues: OpsQueueCounts;
  const d1 = getSessionDatabase();
  if (d1) {
    const admin = await d1.prepare(`SELECT id FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL`)
      .bind(session.uid).first();
    if (!admin) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    queues = await countD1OpsQueues(d1);
  } else {
    const { getServerDb } = await import('@/lib/firebase/server');
    const { COLLECTIONS } = await import('@/types/firestore');
    const db = getServerDb();
    if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });
    const adminSnap = await db.collection(COLLECTIONS.USERS).doc(session.uid).get();
    if (!adminSnap.exists || adminSnap.data()?.role !== 'admin') {
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }
    queues = await countOpsQueues(db);
  }
  const cards = buildOpsQueueCards(queues);

  return NextResponse.json({
    ok: true,
    at: new Date().toISOString(),
    queues,
    // ระดับความเร่งด่วนและหน้าที่ต้องไปแก้ เพื่อให้ผู้ตรวจสอบภายนอก
    // (uptime monitor) ตัดสินใจได้โดยไม่ต้องรู้เกณฑ์ของระบบ
    summary: summarizeOpsQueues(cards),
    items: cards.map(({ key, label, count, severity, actionHref }) => ({
      key, label, count, severity, actionHref: actionHref || null,
    })),
  });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

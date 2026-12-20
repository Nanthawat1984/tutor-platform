import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1ParentWallet, listD1ParentWalletTransactions } from '@/lib/payments/d1-parent-wallet';

// GET /api/wallet — ยอดเครดิต + ประวัติของฉัน
export async function GET() {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const d1 = getSessionDatabase();
  if (!d1) return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  if (session.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const [wallet, transactions] = await Promise.all([
    getD1ParentWallet(d1, session.uid),
    listD1ParentWalletTransactions(d1, session.uid),
  ]);
  return NextResponse.json({ ok: true, wallet, transactions }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getStripeConnectMode, retrieveStripeConnectAccount } from '@/lib/payments/connect';

export async function GET() {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const mode = getStripeConnectMode();
  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    const user = await d1.prepare("SELECT a.email,a.display_name AS displayName,p.stripe_connect_account_id AS accountId,p.stripe_connect_transfers_status AS transfersStatus,p.stripe_connect_payouts_status AS payoutsStatus FROM accounts a JOIN teacher_profiles p ON p.account_id=a.id WHERE a.id=? AND a.role='teacher' AND a.disabled_at IS NULL")
      .bind(session.uid).first() as { email?: string; displayName?: string; accountId?: string | null; transfersStatus?: string | null; payoutsStatus?: string | null } | null;
    if (!user) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    if (!user.accountId || (mode !== 'test' && mode !== 'live')) {
      const status = user.accountId ? {
        accountId: user.accountId,
        transfersStatus: user.transfersStatus || null,
        payoutsStatus: user.payoutsStatus || null,
        requirementsCurrentlyDue: [],
        mode,
      } : null;
      return NextResponse.json({ enabled: mode === 'test' || mode === 'live', mode, status }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    try {
      const status = await retrieveStripeConnectAccount(user.accountId);
      await d1.prepare("UPDATE teacher_profiles SET stripe_connect_status=?,stripe_connect_transfers_status=?,stripe_connect_payouts_status=?,stripe_connect_updated_at=unixepoch() WHERE account_id=?")
        .bind(status.transfersStatus || 'pending', status.transfersStatus, status.payoutsStatus, session.uid).run();
      return NextResponse.json({ enabled: true, mode, status }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch {
      return NextResponse.json({ error: 'connect_status_unavailable' }, { status: 502 });
    }
  }

  const { requireRole } = await import('@/lib/auth/guards');
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { FieldValue } = await import('firebase-admin/firestore');
  const { session: legacySession, db } = await requireRole(['teacher']);
  const userRef = db.collection(COLLECTIONS.USERS).doc(legacySession.uid);
  const userSnap = await userRef.get();
  const user = userSnap.exists ? userSnap.data() as Record<string, unknown> : {};
  if (!getServerDb()) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });
  if (typeof user.stripeConnectAccountId !== 'string' || !user.stripeConnectAccountId) {
    return NextResponse.json({ enabled: mode === 'test' || mode === 'live', mode, status: null });
  }
  try {
    const status = await retrieveStripeConnectAccount(user.stripeConnectAccountId);
    await userRef.set({
      stripeConnectStatus: status.transfersStatus || 'pending',
      stripeConnectTransfersStatus: status.transfersStatus,
      stripeConnectPayoutsStatus: status.payoutsStatus,
      stripeConnectUpdatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return NextResponse.json({ enabled: mode === 'test' || mode === 'live', mode, status });
  } catch {
    return NextResponse.json({ error: 'connect_status_unavailable' }, { status: 502 });
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

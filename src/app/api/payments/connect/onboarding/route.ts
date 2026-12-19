import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import {
  createStripeConnectAccount,
  createStripeConnectOnboardingLink,
  getStripeConnectMode,
  retrieveStripeConnectAccount,
} from '@/lib/payments/connect';

export async function POST(request: NextRequest) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const mode = getStripeConnectMode();
  if (mode === 'disabled') return NextResponse.json({ error: 'connect_disabled' }, { status: 409 });
  if (mode === 'locked') return NextResponse.json({ error: 'connect_locked' }, { status: 409 });

  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    if (request.headers.get('Origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });
    const user = await d1.prepare("SELECT a.email,a.display_name AS displayName,p.stripe_connect_account_id AS accountId FROM accounts a JOIN teacher_profiles p ON p.account_id=a.id WHERE a.id=? AND a.role='teacher' AND a.disabled_at IS NULL")
      .bind(session.uid).first() as { email?: string; displayName?: string; accountId?: string | null } | null;
    if (!user) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    try {
      const status = user.accountId
        ? await retrieveStripeConnectAccount(user.accountId)
        : await createStripeConnectAccount({ uid: session.uid, email: user.email || session.email, displayName: user.displayName || session.displayName });
      const appUrl = (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || 'https://tutorfinder.pilotai.space').replace(/\/$/, '');
      const onboardingUrl = await createStripeConnectOnboardingLink({
        accountId: status.accountId,
        returnUrl: appUrl + '/profile/payout?connect=complete',
        refreshUrl: appUrl + '/profile/payout?connect=refresh',
      });
      await d1.prepare("UPDATE teacher_profiles SET stripe_connect_account_id=?,stripe_connect_status=?,stripe_connect_transfers_status=?,stripe_connect_payouts_status=?,stripe_connect_updated_at=unixepoch() WHERE account_id=?")
        .bind(status.accountId, status.transfersStatus || 'pending', status.transfersStatus, status.payoutsStatus, session.uid).run();
      return NextResponse.json({ ok: true, onboardingUrl, status }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch {
      return NextResponse.json({ error: 'connect_onboarding_failed' }, { status: 502 });
    }
  }

  const { requireRole } = await import('@/lib/auth/guards');
  const { getServerDb } = await import('@/lib/firebase/server');
  const { FieldValue } = await import('firebase-admin/firestore');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { session: legacySession, db } = await requireRole(['teacher']);
  if (!getServerDb()) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });
  const userRef = db.collection(COLLECTIONS.USERS).doc(legacySession.uid);
  const userSnap = await userRef.get();
  const user = userSnap.exists ? userSnap.data() as Record<string, unknown> : {};

  try {
    const status = typeof user.stripeConnectAccountId === 'string' && user.stripeConnectAccountId
      ? await retrieveStripeConnectAccount(user.stripeConnectAccountId)
      : await createStripeConnectAccount({ uid: legacySession.uid, email: legacySession.email, displayName: legacySession.displayName });
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
    const onboardingUrl = await createStripeConnectOnboardingLink({
      accountId: status.accountId,
      returnUrl: appUrl + '/profile/payout?connect=complete',
      refreshUrl: appUrl + '/profile/payout?connect=refresh',
    });
    await userRef.set({
      stripeConnectAccountId: status.accountId,
      stripeConnectStatus: status.transfersStatus || 'pending',
      stripeConnectTransfersStatus: status.transfersStatus,
      stripeConnectPayoutsStatus: status.payoutsStatus,
      stripeConnectUpdatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return NextResponse.json({ ok: true, onboardingUrl, status });
  } catch {
    return NextResponse.json({ error: 'connect_onboarding_failed' }, { status: 502 });
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

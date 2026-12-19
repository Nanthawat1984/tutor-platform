import { NextResponse } from 'next/server';
import { getSessionDatabase } from '@/lib/auth/session-db';

// GET /api/health — shallow liveness/readiness probe for monitoring.
// Reports build version and which integrations are configured (booleans only,
// never secrets). Does not touch Firestore. The Worker boundary separately
// checks its cached D1 environment marker before dispatching this probe.
export async function GET() {
  let lineNotificationsEnabled = process.env.LINE_NOTIFICATIONS_ENABLED === 'true';
  if (getSessionDatabase()) {
    const { env } = await import('cloudflare:workers');
    lineNotificationsEnabled = ['1', 'true', 'yes', 'on'].includes(
      (env.LINE_NOTIFICATIONS_ENABLED || '').trim().toLowerCase(),
    ) && Boolean(env.LINE_CHANNEL_ACCESS_TOKEN?.trim());
  }
  const stripeConfigured = Boolean(
    process.env.STRIPE_SECRET_KEY?.trim() && process.env.STRIPE_WEBHOOK_SECRET?.trim(),
  );
  return NextResponse.json({
    ok: true,
    service: 'tutor-platform',
    version: process.env.npm_package_version || '0.1.0',
    at: new Date().toISOString(),
    integrations: {
      paymentProvider: process.env.PAYMENT_PROVIDER || 'mock',
      stripeConfigured,
      lineNotificationsEnabled,
      slipAgentEnabled: process.env.PAYMENT_SLIP_AGENT_ENABLED === 'true',
    },
  });
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

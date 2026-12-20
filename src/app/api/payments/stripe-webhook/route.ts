import { NextRequest, NextResponse } from 'next/server';
import { constructStripeWebhookEventAsync } from '@/lib/payments/stripe';
import { logEvent } from '@/lib/log';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { processD1StripeEvent } from '@/lib/payments/d1-stripe-webhook';
import type { D1BookingDatabase } from '@/lib/bookings/d1-booking-payment';
import {assertWebhookEnvironment} from '@/lib/payments/financial-environment';

export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  let event;
  try {
    event = await constructStripeWebhookEventAsync(rawBody, request.headers.get('stripe-signature'));
  } catch {
    logEvent('warn', 'stripe_webhook_invalid_signature');
    return NextResponse.json({ error: 'invalid_signature' }, { status: 400 });
  }
  const d1 = getSessionDatabase();
  if (!d1) {
    return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  }
  try {
    await assertWebhookEnvironment(d1,event.livemode);
    const result = await processD1StripeEvent(d1 as unknown as D1BookingDatabase, event as unknown as {
      id: string;
      type: string;
      data?: { object?: Record<string, unknown> };
    });
    return NextResponse.json({ received: true, ...result });
  } catch (error) {
    if (error instanceof Error && error.message === 'stripe_environment_mismatch') {
      logEvent('warn', 'stripe_webhook_environment_mismatch', {
        eventType: event.type,
        livemode: typeof event.livemode === 'boolean' ? event.livemode : null,
      });
      return NextResponse.json({ error: 'environment_mismatch' }, { status: 400 });
    }
    logEvent('error', 'stripe_webhook_processing_failed', { eventType: event.type });
    return NextResponse.json({ error: 'processing_failed' }, { status: 500 });
  }
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

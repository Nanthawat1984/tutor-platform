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
  if (d1) {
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

  const { getServerDb } = await import('@/lib/firebase/server');
  const { FieldValue } = await import('firebase-admin/firestore');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { markPaymentExpired, markPaymentFailed, markPaymentPaid, refundPayment } = await import('@/lib/payments/process');
  const db = getServerDb();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const eventRef = db.collection(COLLECTIONS.STRIPE_EVENTS).doc(event.id);
  try {
    await eventRef.create({
      type: event.type,
      status: 'processing',
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch {
    return NextResponse.json({ received: true, duplicate: true });
  }

  let paymentId: string | null = null;
  try {
    const data = event.data.object as Record<string, any>;
    paymentId = await findPaymentId(db, data);

    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
      case 'payment_intent.succeeded':
        if (paymentId && (event.type !== 'checkout.session.completed' || data.payment_status === 'paid')) {
          await markPaymentPaid(db, paymentId, {
            transactionId: data.payment_intent || data.id,
            providerRef: data.id || null,
          });
        }
        break;
      case 'checkout.session.async_payment_failed':
      case 'payment_intent.payment_failed':
        if (paymentId) await markPaymentFailed(db, paymentId, 'stripe_payment_failed');
        break;
      case 'checkout.session.expired':
        if (paymentId) {
          await markPaymentExpired(db, paymentId, { providerRef: data.id });
        }
        break;
      case 'charge.refunded':
        if (paymentId) await refundPayment(db, paymentId);
        break;
      case 'charge.dispute.created':
        if (paymentId) {
          await db.collection(COLLECTIONS.PAYMENTS).doc(paymentId).update({
            note: 'stripe_dispute_created',
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        break;
      default:
        break;
    }

    await eventRef.update({ status: 'processed', processedAt: FieldValue.serverTimestamp() });
    return NextResponse.json({ received: true });
  } catch (error) {
    await eventRef.delete().catch(() => undefined);
    logEvent('error', 'stripe_webhook_processing_failed', {
      eventType: event.type,
      paymentId: paymentId ?? null,
    });
    console.error('Stripe webhook processing failed:', error instanceof Error ? error.message : 'unknown error');
    return NextResponse.json({ error: 'processing_failed' }, { status: 500 });
  }
}

async function findPaymentId(db: import('firebase-admin/firestore').Firestore, data: Record<string, any>): Promise<string | null> {
  const metadataPaymentId = typeof data.metadata?.payment_id === 'string' ? data.metadata.payment_id : null;
  if (metadataPaymentId) return metadataPaymentId;

  const providerRef = typeof data.id === 'string' ? data.id : null;
  if (!providerRef) return null;
  const snap = await db.collection('payments')
    .where('providerRef', '==', providerRef)
    .limit(1)
    .get();
  return snap.empty ? null : snap.docs[0].id;
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

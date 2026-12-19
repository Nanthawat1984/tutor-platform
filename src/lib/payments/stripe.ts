import crypto from 'node:crypto';
import Stripe from 'stripe';

let stripeClient: Stripe | null | undefined;

export function getStripeClient(): Stripe | null {
  if (stripeClient !== undefined) return stripeClient;

  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  stripeClient = secretKey
    ? new Stripe(secretKey, { apiVersion: '2026-07-29.dahlia', httpClient: Stripe.createFetchHttpClient() })
    : null;
  return stripeClient;
}

export function isStripeConfigured(): boolean {
  return Boolean(getStripeClient());
}

export function createStripeIntegrationIdentifier(idempotencyKey?: string): string {
  const suffix = idempotencyKey
    ? crypto.createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 16)
    : crypto.randomBytes(8).toString('hex').slice(0, 8);
  return `tutorfinder_${suffix}`;
}

type CheckoutInput = {
  amount: number;
  bookingId: string;
  paymentId: string;
  courseTitle: string;
  studentName: string;
  appUrl?: string;
  successPath?: string;
  cancelPath?: string;
  idempotencyKey?: string;
  paymentKind?: 'booking' | 'package';
};

export function buildStripeCheckoutParams(opts: CheckoutInput): Stripe.Checkout.SessionCreateParams {
  const amountInSatang = Math.round(opts.amount * 100);
  if (!Number.isSafeInteger(amountInSatang) || amountInSatang <= 0) {
    throw new Error('Payment amount must be a positive THB amount');
  }

  const appUrl = (opts.appUrl || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  const bookingPath = opts.successPath
    ? opts.successPath.split('?')[0]
    : `/bookings/${encodeURIComponent(opts.bookingId)}/payment`;
  const successPath = opts.successPath
    || `${bookingPath}/success?paymentId=${encodeURIComponent(opts.paymentId)}&session_id={CHECKOUT_SESSION_ID}`;
  const cancelPath = opts.cancelPath || `${bookingPath}?paymentId=${encodeURIComponent(opts.paymentId)}&cancelled=1`;

  return {
    mode: 'payment',
    line_items: [{
      price_data: {
        currency: 'thb',
        unit_amount: amountInSatang,
        product_data: {
          name: `ค่าเรียน ${opts.courseTitle || 'TutorFinder'}`,
          description: opts.studentName ? `นักเรียน: ${opts.studentName}` : undefined,
        },
      },
      quantity: 1,
    }],
    success_url: `${appUrl}${successPath}`,
    cancel_url: `${appUrl}${cancelPath}`,
    // Stable parameters are required when retrying the same idempotency key.
    ...(opts.idempotencyKey ? {} : { expires_at: Math.floor(Date.now() / 1000) + 30 * 60 }),
    metadata: {
      application: 'tutorfinder',
      payment_kind: opts.paymentKind || 'booking',
      booking_id: opts.bookingId,
      payment_id: opts.paymentId,
    },
    payment_intent_data: {
      metadata: {
        application: 'tutorfinder',
        payment_kind: opts.paymentKind || 'booking',
        booking_id: opts.bookingId,
        payment_id: opts.paymentId,
      },
    },
    integration_identifier: createStripeIntegrationIdentifier(opts.idempotencyKey),
  };
}

export async function createStripeCheckoutSession(opts: CheckoutInput): Promise<Stripe.Checkout.Session> {
  const stripe = getStripeClient();
  if (!stripe) throw new Error('Stripe is not configured');
  return stripe.checkout.sessions.create(buildStripeCheckoutParams(opts),
    opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : undefined);
}

export function constructStripeWebhookEvent(
  rawBody: string,
  signature: string | null,
): Stripe.Event {
  const stripe = getStripeClient();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!stripe || !webhookSecret || !signature) {
    throw new Error('Stripe webhook is not configured');
  }
  return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
}

// WebCrypto verification works in Workers without synchronous Node crypto.
export async function constructStripeWebhookEventAsync(rawBody: string, signature: string | null): Promise<Stripe.Event> {
  const stripe = getStripeClient();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!stripe || !webhookSecret || !signature) throw new Error('Stripe webhook is not configured');
  return stripe.webhooks.constructEventAsync(rawBody, signature, webhookSecret, 300,
    Stripe.createSubtleCryptoProvider());
}

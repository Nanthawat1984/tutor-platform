import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import { constructStripeWebhookEventAsync } from './stripe';

// Synthetic local values, never provider credentials and never used for network calls.
const secret = 'whsec_local_signature_fixture';
const body = JSON.stringify({ id: 'evt_local', object: 'event', type: 'checkout.session.completed',
  livemode: false, data: { object: {} } });

test('validates raw signed webhook payload with WebCrypto and rejects tampering/replay', async () => {
  const oldKey = process.env.STRIPE_SECRET_KEY;
  const oldSecret = process.env.STRIPE_WEBHOOK_SECRET;
  process.env.STRIPE_SECRET_KEY = 'sk_test_local_signature_fixture';
  process.env.STRIPE_WEBHOOK_SECRET = secret;
  try {
    const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret });
    const event = await constructStripeWebhookEventAsync(body, signature);
    assert.equal(event.id, 'evt_local');
    await assert.rejects(constructStripeWebhookEventAsync(body + ' ', signature));
    await assert.rejects(constructStripeWebhookEventAsync(body, null));
    const expired = Stripe.webhooks.generateTestHeaderString({ payload: body, secret,
      timestamp: Math.floor(Date.now() / 1000) - 600 });
    await assert.rejects(constructStripeWebhookEventAsync(body, expired));
    const wrong = Stripe.webhooks.generateTestHeaderString({ payload: body, secret: 'whsec_wrong_fixture' });
    await assert.rejects(constructStripeWebhookEventAsync(body, wrong));
  } finally {
    if (oldKey === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = oldKey;
    if (oldSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = oldSecret;
  }
});

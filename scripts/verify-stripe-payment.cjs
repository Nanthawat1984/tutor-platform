const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (relativePath) => {
  const absolutePath = path.join(root, relativePath);
  return fs.existsSync(absolutePath) ? fs.readFileSync(absolutePath, 'utf8') : '';
};

const gateway = read('src/lib/payments/stripe.ts');
const webhookRoute = read('src/app/api/payments/stripe-webhook/route.ts');
const paymentConfig = read('src/lib/payments/config.ts');
const paymentFlow = read('src/components/booking/payment-flow.tsx');
const confirmRoute = read('src/app/api/payments/confirm/route.ts');
const successPage = read('src/app/(parent)/bookings/[id]/payment/success/page.tsx');
const d1Checkout = read('src/lib/payments/d1-stripe-checkout.ts');
const d1Webhook = read('src/lib/payments/d1-stripe-webhook.ts');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(gateway.includes("import Stripe from 'stripe'"), 'Worker gateway must use the bundled Stripe ESM entrypoint');
assert(gateway.includes('export function getStripeClient') && gateway.includes('if (stripeClient !== undefined)'), 'Stripe client must initialize on demand and reuse the singleton');
assert(gateway.indexOf('new Stripe(') > gateway.indexOf('export function getStripeClient'), 'Stripe client must not initialize during module startup');
assert(!/['"]use client['"]/.test(gateway) && !gateway.includes('NEXT_PUBLIC_STRIPE_SECRET_KEY'), 'Stripe credentials must stay in server code');
assert(gateway.includes('STRIPE_SECRET_KEY'), 'Stripe gateway must use a server-side secret');
assert(gateway.includes('checkout.sessions.create'), 'Stripe gateway must create Checkout Sessions');
assert(gateway.includes('integration_identifier'), 'Stripe Checkout must include an integration identifier');
assert(gateway.includes('booking_id') && gateway.includes('payment_id'), 'Stripe Checkout must carry payment metadata');
assert(!gateway.includes('payment_method_types'), 'Stripe Checkout must use Dashboard-managed dynamic methods');
assert(gateway.includes('constructEvent') && gateway.includes('constructEventAsync'), 'Stripe gateway must verify webhook signatures');
assert(webhookRoute.includes('await request.text()') && webhookRoute.includes('await constructStripeWebhookEventAsync'), 'Worker webhook must verify the unmodified raw body asynchronously');
assert(webhookRoute.includes('processD1StripeEvent') && d1Webhook.includes("metadata.application !== 'tutorfinder'"), 'Worker must scope shared Stripe account events to TutorFinder');
assert(d1Webhook.includes('checkout.session.completed') && d1Webhook.includes('payment_intent.succeeded'), 'D1 Stripe webhook must handle completed Stripe payments');
assert(d1Webhook.includes('checkout.session.expired'), 'D1 Stripe webhook must handle expired Checkout Sessions');
assert(d1Webhook.includes('validateTerminalCheckout') && d1Webhook.includes('stripe_checkout_reference_mismatch'), 'Expiration transition must reject mismatched Stripe sessions');
assert(d1Webhook.includes("status IN ('pending','awaiting_review') AND paid_at IS NULL"), 'Expiration transition must never undo a paid record');
assert(d1Webhook.includes('markD1PaymentPaid') && d1Webhook.includes('markD1PackagePaymentPaid'), 'D1 Stripe webhook must use the D1 escrow payment transitions');
assert(d1Webhook.includes('lease_token') && d1Webhook.includes('stripe_event_in_progress'), 'D1 webhook retries must preserve event ownership');
assert(d1Webhook.includes('Number(event.livemode) !== payment.livemode') && d1Webhook.includes('amount !== payment.amountSatang'), 'D1 payment fulfillment must validate provider mode and amount');
assert(d1Checkout.includes('^(sk|rk)_(test|live)_') && d1Checkout.includes('stripe_live_locked') && d1Checkout.includes('STRIPE_PAYMENTS_LIVE_ENABLED'), 'D1 Stripe checkout must fail closed on invalid or locked keys');
assert(d1Checkout.includes('tutorfinder-checkout-') && d1Checkout.includes('session.livemode !== live || session.amount_total !== reserved.amountSatang'), 'D1 Stripe checkout must enforce idempotency and validate returned session mode/amount');
assert(paymentFlow.includes('checkoutUrl') && paymentFlow.includes('window.location.assign'), 'Payment UI must redirect to Stripe Checkout');
assert(!paymentFlow.includes('placeholder="4242 4242 4242 4242"'), 'Payment UI must not collect raw card details');
assert(!paymentConfig.includes("id: 'truemoney'"), 'TrueMoney must not be offered as a new Stripe method');
assert(paymentConfig.includes('^(sk|rk)_(test|live)_') && paymentConfig.includes('^whsec_'), 'Stripe provider must fail closed on wrong key formats');
assert((confirmRoute.includes("payment.paymentProvider === 'stripe'") || confirmRoute.includes("method === 'stripe_checkout'")) && !confirmRoute.includes('createCardCharge'), 'Confirm route must wait for Stripe Checkout webhook instead of accepting Omise card tokens');
assert(
  successPage.includes("session.role !== 'parent'")
    && successPage.includes("getD1BookingDetails(d1, { bookingId, uid: session.uid, role: 'parent' })")
    && successPage.includes('WHERE id = ? AND booking_id = ? AND parent_id = ?')
    && successPage.includes('.bind(paymentId, bookingId, session.uid)')
    && successPage.includes("payment?.status === 'paid'"),
  'Payment success page must enforce owner/booking/payment scope on D1 and wait for a paid record',
);

console.log('Stripe payment migration checks passed');

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const failures = [];
const assert = (condition, message) => {
  if (!condition) failures.push(message);
};

const receipt = read('src/components/parent/payment-receipt.tsx');
const paymentsPage = read('src/app/(parent)/payments/page.tsx');
const successPage = read('src/app/(parent)/bookings/[id]/payment/success/page.tsx');
const connect = read('src/lib/payments/connect.ts');
const workerConfig = read('cloudflare.config.ts');
const example = read('.env.example');
const payoutPage = read('src/app/(teacher)/profile/payout/page.tsx');
const payoutReviewList = read('src/components/admin/d1-payout-review-list.tsx');
const payoutReviewRoute = read('src/app/api/admin/payouts/[id]/review/route.ts');
const payoutQueue = read('src/lib/payments/d1-stripe-payout-queue.ts');
const transferExecutor = read('src/lib/payments/d1-stripe-transfer-executor.ts');
const bookingDetails = read('src/app/(parent)/bookings/[id]/page.tsx');
const d1BookingDetails = read('src/components/booking/d1-booking-details.tsx');
const globalStyles = read('src/app/globals.css');
const d1BookingPayment = read('src/lib/bookings/d1-booking-payment.ts');

assert(receipt.includes('<PrintButton'), 'parent receipt must offer browser PDF printing');
assert(receipt.includes('print:hidden'), 'receipt print action must be hidden in print output');
assert(receipt.includes('receipt-a4-document'), 'parent receipt must use the A4 print document layout');
assert(globalStyles.includes('@page') && globalStyles.includes('size: A4'), 'print styles must define A4 paper size');
assert(
  paymentsPage.includes('/payments/${payment.id}/receipt') || paymentsPage.includes('/payments/${p.id}/receipt'),
  'payments history must link to the protected receipt page',
);
assert(successPage.includes('PaymentReceipt'), 'payment success must render the shared receipt');
assert(d1BookingPayment.includes('generateReceiptNumber'), 'successful payments must receive a deterministic receipt number');
assert(d1BookingPayment.includes('receipt_number') && d1BookingPayment.includes('receipt_issued_at'), 'successful payments must persist receipt issuance metadata');
assert(successPage.includes('receiptNumber') || read('src/app/(parent)/payments/[id]/receipt/page.tsx').includes('receiptNumber'), 'receipt pages must prefer the issued receipt number');
assert(connect.includes('STRIPE_CONNECT_ENABLED'), 'Connect must have an explicit feature flag');
assert(connect.includes('STRIPE_CONNECT_LIVE_ENABLED'), 'live Connect transfers must have a separate kill switch');
assert(connect.includes('/v2/core/accounts'), 'new connected accounts must use Stripe Accounts v2');
assert(connect.includes('/v2/core/account_links'), 'teacher onboarding must be hosted by Stripe');
assert(connect.includes('source_transaction'), 'transfer helper must bind transfers to the source charge');
assert(connect.includes('STRIPE_CONNECT_LIVE_ENABLED') && connect.includes('sk_live_'), 'live transfer helper must fail closed');
assert(workerConfig.includes('STRIPE_CONNECT_ENABLED'), 'cloudflare.config.ts must define Connect mode');
assert(workerConfig.includes('STRIPE_CONNECT_LIVE_ENABLED'), 'cloudflare.config.ts must define live Connect lock');
assert(
  /STRIPE_CONNECT_ENABLED:\s*bindings\.text\(["']false["']\)/.test(workerConfig)
    && /STRIPE_CONNECT_LIVE_ENABLED:\s*bindings\.text\(["']false["']\)/.test(workerConfig),
  'Connect must remain fail-closed in cloudflare.config.ts by default',
);
assert(example.includes('STRIPE_CONNECT_LIVE_ENABLED=false'), 'example env must document live Connect lock');
assert(payoutPage.includes('StripeConnectOnboarding'), 'teacher payout page must expose Connect onboarding');
assert(payoutReviewList.includes('stripe_transfer') && payoutReviewRoute.includes('settleD1StripePayout'), 'admin payout approval must have an explicit Connect choice');
assert(transferExecutor.includes("transfersStatus === 'active'"), 'Connect payout execution must re-check transfersStatus is active');
assert(payoutQueue.includes("payment_provider='stripe'"), 'Connect payout must be auditable on the payout record');
assert(payoutQueue.includes('db.batch('), 'payout approval must atomically reserve allocations and update payout status');
assert(
  bookingDetails.includes("session.role !== 'parent'")
    && bookingDetails.includes("getD1BookingDetails(d1, { bookingId, uid: session.uid, role: 'parent' })"),
  'booking details must enforce parent ownership',
);
assert(d1BookingDetails.includes('PaymentStatusBadge'), 'booking details must show payment status');

if (failures.length > 0) {
  console.error(`Receipt and Stripe Connect contract checks failed (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('Receipt and Stripe Connect contract checks passed');

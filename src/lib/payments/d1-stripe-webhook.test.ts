import test from 'node:test';
import assert from 'node:assert/strict';
import { processD1StripeEvent } from './d1-stripe-webhook';
import type { D1BookingDatabase } from '../bookings/d1-booking-payment';

function database(options: { claim?: boolean; status?: string; failFinish?: boolean; payment?: Record<string, unknown>; financialMatch?: { id: string; kind: string } } = {}) {
  const writes: string[] = [];
  const db: D1BookingDatabase = {
    prepare(sql) {
      return { bind() {
        return {
          async first() {
            if (sql.includes('INSERT INTO stripe_events')) return options.claim === false ? null : { id: 'evt_test' };
            if (sql.includes("SELECT id,'booking'")) return options.financialMatch || null;
            if (sql.includes('SELECT r.amount_satang AS chargedSatang')) return null;
            if (sql.includes('FROM stripe_package_unfulfillable_captures')) return null;
            if (sql.includes('FROM stripe_package_retained_settlements')) return null;
            if (sql.includes('FROM payments') || sql.includes('FROM package_payment_records')) return options.payment || null;
            return { status: options.status };
          },
          async run() {
            writes.push(sql);
            if (options.failFinish && sql.includes("status = 'processed'")) throw new Error('D1 unavailable');
            return { success: true, meta: { changes: 1 } };
          },
        };
      } };
    },
    async batch(statements) {
      const results=[];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
  };
  return { db, writes };
}

test('acknowledges a completed duplicate without financial writes', async () => {
  const { db, writes } = database({ claim: false, status: 'processed' });
  assert.deepEqual(await processD1StripeEvent(db, { id: 'evt_test', type: 'ignored' }), { ok: true, duplicate: true });
  assert.equal(writes.length, 0);
});

test('metadata-free package refund records hold and retries while package funding is missing', async () => {
  const { db, writes } = database({ payment: paymentRow, financialMatch: { id: 'pkg_payment', kind: 'package' } });
  await assert.rejects(processD1StripeEvent(db, { id: 'evt_pkg_refund', type: 'charge.refunded', livemode: false,
    data: { object: { id: 'ch_package', payment_intent: 'pi_expected', amount_refunded: 5000, currency: 'thb' } } }), /funding_pending/);
  assert.equal(writes.length, 2);
  assert.match(writes[0], /INSERT INTO stripe_package_financial_observations/);
  assert.match(writes[1], /status = 'processing'/);
});

const paymentRow = { amountSatang: 50000, livemode: 0, sessionId: 'cs_expected', intentId: 'pi_expected', chargeId: null };
const paidObject = { id: 'cs_expected', payment_intent: 'pi_expected', payment_status: 'paid',
  amount_total: 50000, currency: 'thb', metadata: { application: 'tutorfinder', payment_id: 'payment' } };

for (const type of ['checkout.session.expired','checkout.session.async_payment_failed']) {
  test(`${type} checks session, intent and money before changing payment state`,async()=>{
    for (const override of [{id:'cs_another'},{payment_intent:'pi_another'},{amount_total:1},{currency:'usd'}]) {
      const {db,writes}=database({payment:paymentRow});
      await assert.rejects(processD1StripeEvent(db,{id:'evt_terminal_wrong',type,livemode:false,
        data:{object:{...paidObject,...override}}}),/stripe_checkout_reference_mismatch/);
      assert.equal(writes.length,1);
      assert.match(writes[0],/status = 'processing'/);
    }
    const {db,writes}=database({payment:paymentRow});
    await processD1StripeEvent(db,{id:'evt_terminal_owned',type,livemode:false,data:{object:paidObject}});
    assert.equal(writes.length,3);
    assert.match(writes[0],/UPDATE payments SET status/);
    assert.match(writes[1],/UPDATE bookings SET status='cancelled'/);
    assert.match(writes[2],/status = 'processed'/);
  });
}

for (const [name, override] of Object.entries({ amount: { amount_total: 50001 }, currency: { currency: 'usd' },
  intent: { payment_intent: 'pi_wrong' }, session: { id: 'cs_wrong' }, fractional: { amount_total: 0.5 } })) {
  test(`rejects mismatched ${name} without changing payment or wallet`, async () => {
    const { db, writes } = database({ payment: paymentRow });
    await assert.rejects(processD1StripeEvent(db, { id: 'evt_bad', type: 'checkout.session.completed',
      livemode: false, data: { object: { ...paidObject, ...override } } }), /stripe_payment_mismatch/);
    assert.equal(writes.length, 1);
    assert.match(writes[0], /status = 'processing' AND lease_token =/);
  });
}

test('rejects live event for a test payment', async () => {
  const { db, writes } = database({ payment: paymentRow });
  await assert.rejects(processD1StripeEvent(db, { id: 'evt_live', type: 'checkout.session.completed',
    livemode: true, data: { object: paidObject } }), /stripe_payment_mismatch/);
  assert.equal(writes.length, 1);
});

test('unpaid Checkout completion does not fulfill an asynchronous payment', async () => {
  const { db, writes } = database({ payment: paymentRow });
  await processD1StripeEvent(db, { id: 'evt_unpaid', type: 'checkout.session.completed', livemode: false,
    data: { object: { ...paidObject, payment_status: 'unpaid' } } });
  assert.equal(writes.length, 1);
  assert.match(writes[0], /status = 'processed'/);
});

test('failed PaymentIntent attempt does not terminally fail the order', async () => {
  const { db, writes } = database({ payment: paymentRow });
  await processD1StripeEvent(db, { id: 'evt_attempt_failed', type: 'payment_intent.payment_failed', livemode: false,
    data: { object: { id: 'pi_expected', metadata: { application: 'tutorfinder', payment_id: 'payment' } } } });
  assert.equal(writes.length, 1);
  assert.match(writes[0], /status = 'processed'/);
});

test('unpaid package Checkout does not open credits', async () => {
  const { db, writes } = database({ payment: paymentRow });
  await processD1StripeEvent(db, { id: 'evt_package_unpaid', type: 'checkout.session.completed', livemode: false,
    data: { object: { ...paidObject, payment_status: 'unpaid',
      metadata: { application: 'tutorfinder', payment_id: 'package_payment', payment_kind: 'package' } } } });
  assert.equal(writes.length, 1);
  assert.match(writes[0], /status = 'processed'/);
});

test('wrong package Checkout amount cannot grant package credits', async () => {
  const { db, writes } = database({ payment: paymentRow });
  await assert.rejects(processD1StripeEvent(db, { id: 'evt_package_amount', type: 'checkout.session.completed', livemode: false,
    data: { object: { ...paidObject, amount_total: 1,
      metadata: { application: 'tutorfinder', payment_id: 'package_payment', payment_kind: 'package' } } } }), /mismatch/);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /status = 'processing'/);
});

test('does not acknowledge an event held by a concurrent worker', async () => {
  const { db } = database({ claim: false, status: 'processing' });
  await assert.rejects(processD1StripeEvent(db, { id: 'evt_test', type: 'ignored' }), /in_progress/);
});

test('releases its lease when D1 completion fails so delivery can retry', async () => {
  const { db, writes } = database({ failFinish: true });
  await assert.rejects(processD1StripeEvent(db, { id: 'evt_test', type: 'ignored' }), /D1 unavailable/);
  assert.equal(writes.length, 2);
  assert.match(writes[1], /status = 'processing' AND lease_token =/);
});

test('finishes only with the owning lease and ignores unrelated metadata-free events', async () => {
  const { db, writes } = database();
  assert.deepEqual(await processD1StripeEvent(db, { id: 'evt_test', type: 'ignored' }), { ok: true, paymentId: null });
  assert.equal(writes.length, 1);
  assert.match(writes[0], /WHERE id = \? AND lease_token = \?/);
});

test('shared-account events cannot target a payment without the TutorFinder application marker', async () => {
  const { db, writes } = database();
  const result = await processD1StripeEvent(db, { id: 'evt_shared', type: 'payment_intent.succeeded',
    data: { object: { metadata: { payment_id: 'some_payment' }, amount_received: 50000, currency: 'thb' } } });
  assert.deepEqual(result, { ok: true, paymentId: null });
  assert.equal(writes.length, 1);
});

test('a TutorFinder event with no matching Stripe payment releases the lease and fails', async () => {
  const { db, writes } = database();
  await assert.rejects(processD1StripeEvent(db, { id: 'evt_missing', type: 'payment_intent.succeeded',
    livemode: false, data: { object: { metadata: { application: 'tutorfinder', payment_id: 'missing' } } } }),
  /stripe_payment_mismatch/);
  assert.match(writes.at(-1) || '', /status = 'processing' AND lease_token =/);
});

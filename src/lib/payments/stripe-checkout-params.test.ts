import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStripeCheckoutParams } from './stripe';

const input={amount:123.45,bookingId:'booking',paymentId:'payment',courseTitle:'Math',studentName:'',
  appUrl:'https://example.test',idempotencyKey:'checkout:payment:fixture'};

test('retrying Checkout preserves every request parameter including integration identifier',()=>{
  const first=buildStripeCheckoutParams(input);
  const retry=buildStripeCheckoutParams({...input});
  assert.deepEqual(retry,first);
  assert.equal(first.expires_at,undefined);
  assert.equal(first.line_items?.[0]?.price_data?.unit_amount,12345);
  assert.equal(first.metadata?.application,'tutorfinder');
  assert.notEqual(buildStripeCheckoutParams({...input,idempotencyKey:'checkout:another:fixture'}).integration_identifier,
    first.integration_identifier);
});

test('package return URLs and intent ownership remain stable across retries',()=>{
  const params=buildStripeCheckoutParams({...input,paymentKind:'package',
    successPath:'/packages/purchase?checkout=returned',cancelPath:'/packages/purchase?checkout=cancelled'});
  assert.equal(params.success_url,'https://example.test/packages/purchase?checkout=returned');
  assert.equal(params.cancel_url,'https://example.test/packages/purchase?checkout=cancelled');
  assert.equal(params.payment_intent_data?.metadata?.payment_kind,'package');
  assert.equal(params.payment_intent_data?.metadata?.payment_id,'payment');
});

test('invalid money never produces Checkout parameters',()=>{
  for (const amount of [0,-1,NaN,Infinity,Number.MAX_SAFE_INTEGER]) {
    assert.throws(()=>buildStripeCheckoutParams({...input,amount}),/positive THB/);
  }
});

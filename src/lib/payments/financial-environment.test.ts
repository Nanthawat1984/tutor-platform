import test from 'node:test';
import assert from 'node:assert/strict';
import type {D1SessionDatabase} from '../auth/d1-session';
import {assertDatabaseEnvironment,assertWebhookEnvironment,environmentAllowsRequest,moneyConfigurationMatches,
  allowsNewPayment,readFinancialEnvironment} from './financial-environment';

function database(environment:unknown,failFirst=false) {
  let reads=0;
  const db:D1SessionDatabase={prepare(){return {bind(){return {
    async first(){reads++;if(failFirst&&reads===1) throw new Error('temporary');return {environment};},
    async run(){throw new Error('Read-only guard must never write');},
  };}};}};
  return {db,reads:()=>reads};
}
const live={FINANCIAL_ENVIRONMENT:'live',PAYMENT_PROVIDER:'stripe',STRIPE_SECRET_KEY:'sk_live_local_fixture',STRIPE_PAYMENTS_LIVE_ENABLED:'true'};
test('immutable database environment is cached per binding and must match declared context',async()=>{
  const a=database('sandbox'),b=database('live');
  await assertDatabaseEnvironment(a.db,{});await assertDatabaseEnvironment(a.db,{FINANCIAL_ENVIRONMENT:'sandbox'});
  assert.equal(a.reads(),1);
  await assert.rejects(assertDatabaseEnvironment(a.db,{FINANCIAL_ENVIRONMENT:'live'}),/mismatch/);
  await assertDatabaseEnvironment(b.db,live);assert.equal(b.reads(),1);
  await assert.rejects(assertDatabaseEnvironment(b.db,{}),/mismatch/);
});
test('missing or temporary environment read fails closed and is retried rather than cached forever',async()=>{
  await assert.rejects(readFinancialEnvironment(database(undefined).db),/unavailable/);
  const a=database('sandbox',true);await assert.rejects(readFinancialEnvironment(a.db),/unavailable/);
  assert.equal(await readFinancialEnvironment(a.db),'sandbox');assert.equal(a.reads(),2);
});
test('Sandbox cannot invoke Live-key money paths even when other flags are accidentally enabled',()=>{
  for(const config of [{...live},{STRIPE_SECRET_KEY:live.STRIPE_SECRET_KEY,STRIPE_CONNECT_ENABLED:'true'},
    {STRIPE_SECRET_KEY:live.STRIPE_SECRET_KEY,STRIPE_CONNECT_LIVE_ENABLED:'true'},
    {STRIPE_SECRET_KEY:live.STRIPE_SECRET_KEY,STRIPE_REFUND_WORKER_ENABLED:'true'}]) {
    assert.equal(environmentAllowsRequest('sandbox',config,'/api/payments/initiate','POST'),false);
    assert.equal(environmentAllowsRequest('sandbox',config,'/api/payments/connect/status','GET'),false);
  }
  assert.equal(environmentAllowsRequest('sandbox',{},'/api/payments/initiate','POST'),true);
  assert.equal(environmentAllowsRequest('sandbox',{PAYMENT_PROVIDER:'stripe',STRIPE_SECRET_KEY:'sk_test_local_fixture'},'/api/payments/initiate','POST'),true);
});
test('Live new cash gateway payments require a Live key and explicit activation, bank and actual wallet remain compatible',()=>{
  assert.equal(allowsNewPayment('live',{},'stripe_checkout',10000),false);
  assert.equal(allowsNewPayment('live',{...live,STRIPE_SECRET_KEY:'sk_test_local_fixture'},'stripe_checkout',10000),false);
  assert.equal(allowsNewPayment('live',{...live,STRIPE_PAYMENTS_LIVE_ENABLED:'false'},'stripe_checkout',10000),false);
  assert.equal(allowsNewPayment('live',live,'stripe_checkout',10000),true);
  assert.equal(allowsNewPayment('live',{},'bank_transfer',10000),true);
  assert.equal(allowsNewPayment('live',{},'stripe_checkout',0),true);
  assert.equal(allowsNewPayment('live',{},'bank_transfer',NaN),false);
  assert.equal(moneyConfigurationMatches('live',{}),false);
  assert.equal(moneyConfigurationMatches('sandbox',live),false);
  assert.equal(moneyConfigurationMatches('live',{...live,STRIPE_CONNECT_LIVE_ENABLED:'false'}),true);
});
test('Live Connect routes require STRIPE_CONNECT_LIVE_ENABLED when Connect is enabled without blocking non-Connect Live',()=>{
  assert.equal(environmentAllowsRequest('live',{...live,STRIPE_CONNECT_ENABLED:'true'},'/api/payments/connect/status','GET'),false);
  assert.equal(environmentAllowsRequest('live',{...live,STRIPE_CONNECT_ENABLED:'true',STRIPE_CONNECT_LIVE_ENABLED:'false'},'/api/payments/connect/onboarding','POST'),false);
  assert.equal(environmentAllowsRequest('live',{...live,STRIPE_CONNECT_ENABLED:'true',STRIPE_CONNECT_LIVE_ENABLED:'true'},'/api/payments/connect/status','GET'),true);
  assert.equal(environmentAllowsRequest('live',{...live,STRIPE_CONNECT_ENABLED:'false',STRIPE_CONNECT_LIVE_ENABLED:'false'},'/api/payments/initiate','POST'),true);
});
test('paused new payments do not suppress genuine Live webhook reconciliation; Test events cannot enter Live data',async()=>{
  const a=database('live'),b=database('sandbox');
  assert.equal(environmentAllowsRequest('live',{},'/api/payments/stripe-webhook','POST'),true);
  await assertWebhookEnvironment(a.db,true);await assertWebhookEnvironment(b.db,false);
  await assert.rejects(assertWebhookEnvironment(a.db,false),/stripe_environment_mismatch/);
  await assert.rejects(assertWebhookEnvironment(b.db,true),/stripe_environment_mismatch/);
  await assert.rejects(assertWebhookEnvironment(a.db,undefined),/stripe_environment_mismatch/);
});

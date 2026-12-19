import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyStripeSandboxAccount} from './stripe-sandbox-connection';

test('connection check rejects Live/unconfigured keys before any provider read',async()=>{
  const old=process.env.STRIPE_SECRET_KEY;let reads=0;
  try {
    for(const key of ['', 'sk_live_local_fixture','rk_live_local_fixture']) {
      process.env.STRIPE_SECRET_KEY=key;
      await assert.rejects(verifyStripeSandboxAccount('acct_sandbox',async()=>{reads++;return {id:'acct_sandbox'};}),/requires_test_key/);
    }
    assert.equal(reads,0);
  } finally {if(old===undefined) delete process.env.STRIPE_SECRET_KEY;else process.env.STRIPE_SECRET_KEY=old;}
});
test('connection check verifies the selected own Sandbox account with a read-only adapter',async()=>{
  const old=process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY='sk_test_local_connection_fixture';
  try {
    assert.equal(await verifyStripeSandboxAccount('acct_sandbox',async()=>({id:'acct_sandbox'})),'acct_sandbox');
    await assert.rejects(verifyStripeSandboxAccount('acct_sandbox',async()=>({id:'acct_other'})),/account_mismatch/);
    await assert.rejects(verifyStripeSandboxAccount('not-an-account',async()=>({id:'acct_sandbox'})),/invalid_connection_account/);
  } finally {if(old===undefined) delete process.env.STRIPE_SECRET_KEY;else process.env.STRIPE_SECRET_KEY=old;}
});
test('default connection lookup uses the SDK fetch client and only GET own account',async()=>{
  const oldKey=process.env.STRIPE_SECRET_KEY;
  const oldFetch=globalThis.fetch;
  process.env.STRIPE_SECRET_KEY='sk_test_local_http_connection_fixture';
  let reads=0;
  globalThis.fetch=async(input,init)=>{
    reads++;
    assert.equal(String(input),'https://api.stripe.com/v1/account');
    assert.equal(init?.method,'GET');
    return new Response(JSON.stringify({object:'account',id:'acct_sandbox'}),{status:200,headers:{'content-type':'application/json'}});
  };
  try {assert.equal(await verifyStripeSandboxAccount('acct_sandbox'),'acct_sandbox');assert.equal(reads,1);}
  finally {globalThis.fetch=oldFetch;if(oldKey===undefined) delete process.env.STRIPE_SECRET_KEY;else process.env.STRIPE_SECRET_KEY=oldKey;}
});

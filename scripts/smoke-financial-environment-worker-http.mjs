import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {bindings} from 'cf/config';
import Stripe from 'stripe';
import config from '../cloudflare.config.ts';

// All fixtures run in isolated Miniflare databases. No provider requests or
// physical Live resources/keys/transactions are used.
const {Miniflare}=createRequire(import.meta.resolve('@cloudflare/vite-plugin'))('miniflare');
const bundle=resolve('.cloudflare/output/v1/workers/default/bundle');
const modules=Object.fromEntries(readdirSync(bundle,{recursive:true}).filter(f=>f.endsWith('.js'))
  .map(f=>[f.replaceAll('\\','/'),{type:'esm',contents:readFileSync(join(bundle,f),'utf8')}]));
const {name,compatibilityDate,compatibilityFlags,env}=config.worker;
const files=readdirSync('cloudflare/migrations').filter(f=>f.endsWith('.sql')).sort();
const secret='whsec_local_environment_fixture';

async function fixture(declared,database,key='sk_test_local_environment_fixture',provider='mock') {
  const runtime=new Miniflare({workers:[{config:{name,compatibilityDate,compatibilityFlags,
    env:{DB:env.DB,PRIVATE_FILES:env.PRIVATE_FILES,FINANCIAL_ENVIRONMENT:bindings.text(declared),
      PAYMENT_PROVIDER:bindings.text(provider),STRIPE_SECRET_KEY:bindings.text(key),STRIPE_WEBHOOK_SECRET:bindings.text(secret),
      STRIPE_PAYMENTS_LIVE_ENABLED:bindings.text('true'),STRIPE_CONNECT_ENABLED:bindings.text('true')},
    manifest:{mainModule:'index.js',modules},
  }}]});
  try {
    const db=await runtime.getD1Database('DB');
    if(database==='live') {
      const bootstrap=readFileSync('cloudflare/migrations/0087_financial_environment_boundary.sql','utf8')
        .split('CREATE TRIGGER')[0].replace("VALUES(1,'sandbox')","VALUES(1,'live')");
      for(const sql of bootstrap.split(';').map(s=>s.trim()).filter(Boolean)) await db.prepare(sql).run();
    }
    for(const file of files) {
      const statements=readFileSync(join('cloudflare/migrations',file),'utf8')
        .split(/;\s*(?=CREATE\b|ALTER\b|$)/i).map(s=>s.trim()).filter(Boolean);
      await db.batch(statements.map(s=>db.prepare(s)));
    }
    return {runtime,db};
  } catch(error) {await runtime.dispose();throw error;}
}

const mismatch=await fixture('live','sandbox');
try {
  const result=await mismatch.runtime.dispatchFetch('http://localhost/api/payments/initiate',{
    method:'POST',headers:{'content-type':'application/json'},body:'{}',
  });
  assert.equal(result.status,503);
  assert.equal(result.headers.get('cache-control'),'no-store');
  assert.equal((await mismatch.db.prepare('SELECT count(*) AS n FROM payments').first()).n,0);
} finally {await mismatch.runtime.dispose();}

const liveAttempt=await fixture('sandbox','sandbox','sk_live_local_environment_fixture','stripe');
try {
  assert.equal((await liveAttempt.runtime.dispatchFetch('http://localhost/api/payments/initiate',{
    method:'POST',headers:{'content-type':'application/json'},body:'{}',
  })).status,503);
  assert.equal((await liveAttempt.runtime.dispatchFetch('http://localhost/api/payments/connect/status')).status,503);
  assert.equal((await liveAttempt.db.prepare('SELECT count(*) AS n FROM stripe_events').first()).n,0);
} finally {await liveAttempt.runtime.dispose();}

const paused=await fixture('live','live');
try {
  const db=paused.db;
  await db.batch([
    db.prepare("INSERT INTO accounts(id,email,display_name,role) VALUES('teacher','teacher@example.test','Teacher','teacher'),('parent','parent@example.test','Parent','parent')"),
    db.prepare("INSERT INTO courses(id,teacher_id,subject_id,title,level,format,price_satang,duration_minutes) VALUES('course','teacher','math','Math','primary','online',10000,60)"),
    db.prepare("INSERT INTO students(id,parent_id,name) VALUES('student','parent','Student')"),
    db.prepare(`INSERT INTO bookings(id,course_id,teacher_id,parent_id,student_id,booking_date,start_time,end_time,total_price_satang)
      VALUES('booking','course','teacher','parent','student','2099-01-01','10:00','11:00',10000)`),
    db.prepare(`INSERT INTO payments(id,booking_id,parent_id,teacher_id,amount_satang,platform_fee_satang,net_amount_satang,
      method,status,idempotency_key,payment_provider,stripe_livemode,stripe_payment_intent_id)
      VALUES('payment','booking','parent','teacher',10000,2000,8000,'stripe_checkout','pending','paused:live:fixture','stripe',1,'pi_existinglive')`),
  ]);
  const event={id:'evt_existing_live',object:'event',type:'payment_intent.succeeded',livemode:true,
    data:{object:{id:'pi_existinglive',amount_received:10000,currency:'thb',latest_charge:'ch_existinglive',
      metadata:{application:'tutorfinder',payment_id:'payment'}}}};
  async function send(value) {
    const body=JSON.stringify(value),signature=Stripe.webhooks.generateTestHeaderString({payload:body,secret});
    return paused.runtime.dispatchFetch('http://localhost/api/payments/stripe-webhook',{
      method:'POST',headers:{'content-type':'application/json','stripe-signature':signature},body,
    });
  }
  const receipt=await send(event);
  assert.equal(receipt.status,200,await receipt.text());
  assert.equal((await db.prepare("SELECT status FROM payments WHERE id='payment'").first()).status,'paid');
  assert.equal((await db.prepare('SELECT count(*) AS n FROM wallet_ledger').first()).n,1);
  const mismatched=await send({...event,id:'evt_test_into_live',livemode:false});
  assert.equal(mismatched.status,400);
  assert.deepEqual(await mismatched.json(),{error:'environment_mismatch'});
  assert.equal((await db.prepare("SELECT count(*) AS n FROM stripe_events WHERE id='evt_test_into_live'").first()).n,0);
  assert.equal((await send(event)).status,200);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM wallet_ledger').first()).n,1);
} finally {await paused.runtime.dispose();}

console.log('Built Worker environment isolation: mismatched DB/Live-in-Sandbox blocked; paused Live receipt reconciles once; Test event cannot enter Live data; no provider requests');

import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import Stripe from 'stripe';
import {bindings} from 'cf/config';
import config from '../cloudflare.config.ts';
import {issueD1Session} from '../src/lib/auth/d1-session.ts';
import {createD1PackagePurchase} from '../src/lib/d1-package-purchase.ts';

// Local built artifact only. Synthetic credentials sign fixtures; no Stripe
// SDK/API requests, charges, refunds, transfers or provider onboarding occur.
const secret='whsec_local_http_fixture';
const {Miniflare}=createRequire(import.meta.resolve('@cloudflare/vite-plugin'))('miniflare');
const bundle=resolve('.cloudflare/output/v1/workers/default/bundle');
const modules=Object.fromEntries(readdirSync(bundle,{recursive:true}).filter(file=>file.endsWith('.js'))
  .map(file=>[file.replaceAll('\\','/'),{type:'esm',contents:readFileSync(join(bundle,file),'utf8')}]));
const {name,compatibilityDate,compatibilityFlags,env}=config.worker;
const runtime=new Miniflare({workers:[{config:{name,compatibilityDate,compatibilityFlags,
  env:{DB:env.DB,PRIVATE_FILES:env.PRIVATE_FILES,PAYMENT_PROVIDER:bindings.text('mock'),FINANCIAL_ENVIRONMENT:bindings.text('sandbox'),
    STRIPE_SECRET_KEY:bindings.text('sk_test_local_http_fixture'),STRIPE_WEBHOOK_SECRET:bindings.text(secret)},
  manifest:{mainModule:'index.js',modules},
}}]});

try {
  const db=await runtime.getD1Database('DB');
  for(const file of readdirSync('cloudflare/migrations').filter(file=>file.endsWith('.sql')).sort()) {
    const statements=readFileSync(join('cloudflare/migrations',file),'utf8')
      .split(/;\s*(?=CREATE\b|ALTER\b|$)/i).map(sql=>sql.trim()).filter(Boolean);
    await db.batch(statements.map(sql=>db.prepare(sql)));
  }
  await db.batch([
    db.prepare(`INSERT INTO accounts(id,email,display_name,role) VALUES
      ('teacher','teacher@example.test','Teacher','teacher'),('parent','parent@example.test','Parent','parent'),
      ('other','other@example.test','Other','parent'),('admin','admin@example.test','Admin','admin')`),
    db.prepare("UPDATE teacher_profiles SET is_active=1,is_approved=1 WHERE account_id='teacher'"),
    db.prepare(`INSERT INTO courses(id,teacher_id,subject_id,title,level,format,price_satang,duration_minutes,is_active)
      VALUES('course','teacher','math','Math','primary','online',10000,60,1)`),
    db.prepare("INSERT INTO students(id,parent_id,name) VALUES('student','parent','Student')"),
    db.prepare(`INSERT INTO bookings(id,course_id,teacher_id,parent_id,student_id,booking_date,start_time,end_time,total_price_satang)
      VALUES('booking','course','teacher','parent','student','2099-01-01','10:00','11:00',10000)`),
    db.prepare(`INSERT INTO payments(id,booking_id,parent_id,teacher_id,amount_satang,platform_fee_satang,net_amount_satang,
      method,status,idempotency_key,payment_provider,stripe_livemode)
      VALUES('payment','booking','parent','teacher',10000,2000,8000,'stripe_checkout','pending','http:stripe:booking','stripe',0)`),
    db.prepare("INSERT INTO packages(id,teacher_id,course_id,title,sessions_total,price_satang) VALUES('package','teacher','course','Math Pack',2,18000)"),
    db.prepare(`INSERT INTO package_purchases(id,package_id,parent_id,teacher_id,course_id,student_id,sessions_total,sessions_remaining,
      amount_satang,net_amount_satang,status,payment_id) VALUES('purchase','package','parent','teacher','course','student',2,2,18000,14400,'pending','package_payment')`),
    db.prepare(`INSERT INTO package_payment_records(id,purchase_id,parent_id,teacher_id,amount_satang,platform_fee_satang,net_amount_satang,
      method,status,idempotency_key,payment_provider,stripe_livemode)
      VALUES('package_payment','purchase','parent','teacher',18000,3600,14400,'stripe_checkout','pending','http:stripe:package','stripe',0)`),
  ]);
  const sessions={};
  for(const role of ['teacher','parent','other','admin']) {
    const session=await issueD1Session(db,role);
    assert.ok(session);
    sessions[role]='__session='+session.token;
  }
  const confirm=(cookie,origin='http://localhost')=>runtime.dispatchFetch('http://localhost/api/payments/confirm',{
    method:'POST',headers:{'content-type':'application/json',origin,...(cookie?{cookie}:{})},
    body:JSON.stringify({paymentId:'payment'}),
  });
  assert.equal((await confirm()).status,401);
  assert.equal((await confirm(sessions.other)).status,404);
  assert.equal((await confirm(sessions.parent,'https://wrong.example.test')).status,403);
  const bypass=await confirm(sessions.parent);
  assert.equal(bypass.status,409);
  assert.equal((await bypass.json()).error,'awaiting_stripe_webhook');

  const event={id:'evt_http_booking',object:'event',type:'payment_intent.succeeded',livemode:false,
    created:Math.floor(Date.now()/1000),data:{object:{id:'pi_httpbooking',object:'payment_intent',latest_charge:'ch_httpbooking',
      amount_received:10000,currency:'thb',metadata:{application:'tutorfinder',payment_id:'payment',payment_kind:'booking'}}}};
  const send=async(value,{tamper=false,signingSecret=secret}={})=>{
    const body=JSON.stringify(value);
    const signature=Stripe.webhooks.generateTestHeaderString({payload:body,secret:signingSecret});
    return runtime.dispatchFetch('http://localhost/api/payments/stripe-webhook',{
      method:'POST',headers:{'content-type':'application/json','stripe-signature':signature},body:tamper?body+' ':body,
    });
  };
  assert.equal((await send(event,{tamper:true})).status,400);
  assert.equal((await send(event,{signingSecret:'whsec_wrong_local_fixture'})).status,400);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM stripe_events').first()).n,0);
  const liveProbe=await send({...event,id:'evt_http_live_probe',type:'customer.created',livemode:true,data:{object:{
    id:'cus_httpprobe',livemode:true,metadata:{application:'tutorfinder',purpose:'connection-check',
      probe_id:'http-probe-live-guard',expected_account_id:'acct_sandbox'},
  }}});
  assert.equal(liveProbe.status,400);
  assert.deepEqual(await liveProbe.json(),{error:'environment_mismatch'});
  assert.equal((await db.prepare('SELECT count(*) AS n FROM stripe_sandbox_connection_checks').first()).n,0);
  const paid=await send(event);
  assert.equal(paid.status,200,await paid.text());
  assert.equal((await send(event)).status,200);
  assert.equal((await send({...event,id:'evt_http_booking_second'})).status,200);
  assert.equal((await db.prepare("SELECT status FROM bookings WHERE id='booking'").first()).status,'confirmed');
  assert.equal((await db.prepare('SELECT count(*) AS n FROM wallet_ledger').first()).n,1);

  const packageEvent={...event,id:'evt_http_package',data:{object:{...event.data.object,
    id:'pi_httppackage',latest_charge:'ch_httppackage',amount_received:18000,
    metadata:{application:'tutorfinder',payment_id:'package_payment',payment_kind:'package'}}}};
  assert.equal((await send(packageEvent)).status,200);
  assert.equal((await send({...packageEvent,id:'evt_http_package_second'})).status,200);
  assert.equal((await db.prepare("SELECT status FROM package_purchases WHERE id='purchase'").first()).status,'active');
  assert.equal((await db.prepare('SELECT count(*) AS n FROM package_credit_ledger').first()).n,1);

  const adminPayments=await runtime.dispatchFetch('http://localhost/admin/payments',{headers:{cookie:sessions.admin}});
  assert.equal(adminPayments.status,200);
  const adminHtml=await adminPayments.text();
  assert.match(adminHtml,/คืนเงินแพ็กเกจผ่าน Stripe/);
  assert.match(adminHtml,/โหมดทดสอบ Sandbox/);
  assert.match(adminHtml,/ยอดคืนรวมเงินสดและเครดิต/);
  const approve=(cookie,body,origin='http://localhost')=>runtime.dispatchFetch('http://localhost/api/admin/package-payments/package_payment/refund',{
    method:'POST',headers:{'content-type':'application/json',origin,...(cookie?{cookie}:{})},body:JSON.stringify(body),
  });
  const approval={totalRefundSatang:9000,note:'Local synthetic admin decision',revokeRemainingSessions:true};
  assert.equal((await approve(undefined,approval)).status,401);
  assert.equal((await approve(sessions.parent,approval)).status,403);
  assert.equal((await approve(sessions.teacher,approval)).status,403);
  assert.equal((await approve(sessions.admin,approval,'https://wrong.example.test')).status,403);
  assert.equal((await approve(sessions.admin,{...approval,revokeRemainingSessions:false})).status,400);
  assert.equal((await approve(sessions.admin,{...approval,totalRefundSatang:18001})).status,409);
  const approved=await approve(sessions.admin,approval);
  assert.equal(approved.status,202,await approved.clone().text());
  const {requestId}=await approved.json();
  assert.equal((await approve(sessions.admin,approval)).status,202);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM stripe_package_refund_authorizations').first()).n,1);
  assert.equal((await db.prepare("SELECT sessions_remaining FROM package_purchases WHERE id='purchase'").first()).sessions_remaining,0);
  const pendingPage=await runtime.dispatchFetch('http://localhost/admin/payments',{headers:{cookie:sessions.admin}});
  assert.equal(pendingPage.status,200);
  assert.match(await pendingPage.text(),/รอดำเนินการ/);
  assert.equal((await send({...event,id:'evt_http_approved_refund',type:'refund.updated',data:{object:{
    id:'re_httpactive',amount:9000,currency:'thb',status:'succeeded',payment_intent:'pi_httppackage',
    metadata:{application:'tutorfinder',payment_kind:'package',payment_id:'package_payment',refund_request_id:requestId},
  }}})).status,200);

  for(const [paymentIntent,charge,amount] of [['pi_httpbooking','ch_httpbooking',10000],['pi_httppackage','ch_httppackage',9000]]) {
    const refund={...event,id:'evt_http_refund_'+charge,type:'charge.refunded',data:{object:{
      id:charge,object:'charge',payment_intent:paymentIntent,amount_refunded:amount,currency:'thb',
    }}};
    const result=await send(refund);
    assert.equal(result.status,200,await result.text());
    assert.equal((await send({...refund,id:refund.id+'_second'})).status,200);
  }
  assert.equal((await db.prepare("SELECT pending FROM teacher_adjusted_earnings WHERE teacher_id='teacher'").first()).pending,0);
  assert.equal((await db.prepare("SELECT available FROM teacher_adjusted_earnings WHERE teacher_id='teacher'").first()).available,7200);
  assert.equal((await db.prepare('SELECT teacher_debit_satang FROM stripe_refund_teacher_adjustments').first()).teacher_debit_satang,8000);
  assert.equal((await db.prepare('SELECT pending_debit_satang FROM stripe_package_refund_adjustments').first()).pending_debit_satang,7200);
  assert.equal((await db.prepare("SELECT available FROM teacher_adjusted_payables WHERE teacher_id='teacher'").first()).available,0);
  const unrelated=await send({...event,id:'evt_http_shared_account',data:{object:{...event.data.object,
    metadata:{application:'another-application',payment_id:'payment'}}}});
  assert.equal(unrelated.status,200);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM wallet_ledger').first()).n,1);

  const mismatch=await send({...event,id:'evt_http_amount_mismatch',data:{object:{...event.data.object,amount_received:1}}});
  assert.equal(mismatch.status,500);
  assert.deepEqual(await mismatch.json(),{error:'processing_failed'});
  assert.deepEqual(await db.prepare("SELECT status,lease_expires_at FROM stripe_events WHERE id='evt_http_amount_mismatch'").first(),
    {status:'processing',lease_expires_at:0});
  const earnings=await runtime.dispatchFetch('http://localhost/earnings',{headers:{cookie:sessions.teacher}});
  assert.equal(earnings.status,200);
  const html=await earnings.text();
  assert.match(html,/รายได้สุทธิที่บันทึก/);
  assert.match(html,/โหมดทดสอบ Sandbox/);
  assert.doesNotMatch(html,/NaN/);
  const reconciliation=await runtime.dispatchFetch('http://localhost/admin/reconciliation',{headers:{cookie:sessions.admin}});
  assert.equal(reconciliation.status,200);
  assert.match(await reconciliation.text(),/Math/);
  await db.batch([
    db.prepare("INSERT INTO packages(id,teacher_id,course_id,title,sessions_total,price_satang) VALUES('http_tax_package','teacher','course','Tax Review Package',2,500000)"),
    db.prepare(`INSERT INTO parent_wallet_transactions(id,parent_id,kind,amount_satang,balance_after_satang,idempotency_key)
      VALUES('http_tax_credit','parent','credit',200000,200000,'http:tax:credit')`),
  ]);
  const taxPurchase=await createD1PackagePurchase(db,{packageId:'http_tax_package',parentId:'parent',studentId:'student',
    method:'stripe_checkout',useWallet:true,idempotencyKey:'http:tax:purchase:001'});
  assert.equal(taxPurchase.ok,true);
  const taxPayment=taxPurchase.paymentId;
  await db.prepare("UPDATE package_payment_records SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").bind(taxPayment).run();
  assert.equal((await send({...event,id:'evt_http_tax_paid',data:{object:{...event.data.object,
    id:'pi_httptax',latest_charge:'ch_httptax',amount_received:300000,
    metadata:{application:'tutorfinder',payment_kind:'package',payment_id:taxPayment}}}})).status,200);
  const refundApproval=await runtime.dispatchFetch(`http://localhost/api/admin/package-payments/${taxPayment}/refund`,{
    method:'POST',headers:{'content-type':'application/json',origin:'http://localhost',cookie:sessions.admin},
    body:JSON.stringify({totalRefundSatang:250000,note:'Local approved refund for tax review fixture',revokeRemainingSessions:true}),
  });
  assert.equal(refundApproval.status,202);
  const taxRequest=(await refundApproval.json()).requestId;
  assert.equal((await send({...event,id:'evt_http_tax_receipt',type:'refund.updated',data:{object:{
    id:'re_httptax',amount:150000,currency:'thb',payment_intent:'pi_httptax',status:'succeeded',
    metadata:{application:'tutorfinder',payment_kind:'package',payment_id:taxPayment,refund_request_id:taxRequest}}}})).status,200);
  const taxRefund={...event,id:'evt_http_tax_refund',type:'charge.refunded',data:{object:{
    id:'ch_httptax',payment_intent:'pi_httptax',amount_refunded:150000,currency:'thb'}}};
  assert.equal((await send(taxRefund)).status,200);
  const taxSnapshot=await db.prepare('SELECT * FROM stripe_package_retained_settlements WHERE payment_id=?').bind(taxPayment).first();
  assert.equal(taxSnapshot.tax_withheld_satang,6000);
  assert.equal((await send({...taxRefund,id:'evt_http_tax_extra',data:{object:{...taxRefund.data.object,amount_refunded:225000}}})).status,200);
  const reviewBody={decision:'correction_required',reference:'LOCAL-TAX-HTTP-001',note:'Synthetic review reference',idempotencyKey:'tax:http:review:001'};
  const review=(cookie,body=reviewBody,origin='http://localhost')=>runtime.dispatchFetch(`http://localhost/api/admin/package-payments/${taxPayment}/tax-review`,{
    method:'POST',headers:{'content-type':'application/json',origin,...(cookie?{cookie}:{})},body:JSON.stringify(body),
  });
  assert.equal((await review()).status,401);
  assert.equal((await review(sessions.parent)).status,403);
  assert.equal((await review(sessions.teacher)).status,403);
  assert.equal((await review(sessions.admin,reviewBody,'https://wrong.example.test')).status,403);
  assert.equal((await review(sessions.admin,{...reviewBody,reference:''})).status,400);
  const recorded=await review(sessions.admin);
  assert.equal(recorded.status,200);
  const recordedId=(await recorded.json()).id;
  const repeat=await review(sessions.admin);
  assert.equal(repeat.status,200);
  assert.equal((await repeat.json()).id,recordedId);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM financial_tax_reviews').first()).n,1);
  assert.equal((await db.prepare("SELECT resolved_at FROM stripe_package_financial_holds WHERE payment_id=? AND kind='refund'").bind(taxPayment).first()).resolved_at,null);
  const reviewedPage=await runtime.dispatchFetch('http://localhost/admin/payments',{headers:{cookie:sessions.admin}});
  assert.equal(reviewedPage.status,200);
  assert.match(await reviewedPage.text(),/LOCAL-TAX-HTTP-001/);
  assert.equal((await send({...taxRefund,id:'evt_http_tax_changed',data:{object:{...taxRefund.data.object,amount_refunded:250000}}})).status,200);
  assert.equal((await review(sessions.admin)).status,409);
  const stalePage=await runtime.dispatchFetch('http://localhost/admin/payments',{headers:{cookie:sessions.admin}});
  assert.equal(stalePage.status,200);
  assert.match(await stalePage.text(),/ยอดเงินเปลี่ยนหลังการตรวจ ต้องตรวจใหม่/);
  assert.deepEqual(await db.prepare('SELECT * FROM stripe_package_retained_settlements WHERE payment_id=?').bind(taxPayment).first(),taxSnapshot);
  console.log('Built Worker HTTP: signed webhook/invalid signatures, ownership/shared-account isolation, mock-confirm guard, booking+package paid/refund dedupe, adjusted earnings/holds, retry lease and earnings/admin HTML passed; no provider transactions');
} finally {
  await runtime.dispose();
}

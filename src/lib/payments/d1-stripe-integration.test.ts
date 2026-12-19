import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createD1Payment, getD1TeacherWallet, markD1Attendance,markD1PaymentPaid, type D1BookingDatabase } from '../bookings/d1-booking-payment';
import { createD1PackagePurchase,markD1PackagePaymentPaid } from '../d1-package-purchase';
import { processD1StripeEvent } from './d1-stripe-webhook';
import { queueD1StripeCancellationRefund } from './d1-stripe-refund-request';
import { executeD1StripeRefund, type RefundGateway, type RefundReceipt } from './d1-stripe-refund-executor';
import { resolveD1BookingDispute } from '../bookings/d1-dispute-resolution';
import { releaseD1PackageSessionEscrow } from '../d1-package-escrow';
import { queueD1StripePayout } from './d1-stripe-payout-queue';
import { executeD1StripeTransfer, type SettlementGateway } from './d1-stripe-transfer-executor';
import { executeD1StripeReversal, type ReversalGateway } from './d1-stripe-reversal-executor';
import { recordD1StripeDisputeMovements } from './d1-stripe-dispute-movements';
import { getD1PayoutSummary } from './d1-payouts';
import { reconcileD1RetainedCancellationLoss } from './d1-stripe-cancellation-loss';
import { getD1TeacherEarningsSummary } from './d1-teacher-earnings';
import { getD1AdminReconciliationData } from '../admin/d1-reconciliation';
import { dispatchD1StripeRefunds } from './d1-stripe-refund-worker';
import { runPaymentExpiry } from '../worker-scheduled';
import { createD1StripeCheckout, type CheckoutGateway } from './d1-stripe-checkout';
import { buildStripeCheckoutParams } from './stripe';
import { getD1AdminTaxReport, getD1TeacherTaxRecords } from '../tax/d1-records';
import {queueD1StripePackageRefund} from './d1-stripe-package-refund-request';
import {listD1PaymentReviews} from './d1-payment-review';
import {listD1PackageRefunds} from './d1-package-refund-list';
import {reconcileD1PackageRetainedLoss} from './d1-stripe-package-retained-loss';
import {getD1TeacherFunding} from './d1-teacher-funding';
import {recordD1TaxReview} from '../tax/d1-review';

function fixture(environment:'sandbox'|'live'='sandbox') {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  // payments/ -> lib/ -> src/ -> project root
  const migrations = new URL('../../../cloudflare/migrations/', import.meta.url);
  if(environment==='live') {
    const bootstrap=readFileSync(new URL('0087_financial_environment_boundary.sql',migrations),'utf8').split('CREATE TRIGGER')[0]
      .replace("VALUES(1,'sandbox')","VALUES(1,'live')");
    sqlite.exec(bootstrap);
  }
  for (const file of readdirSync(migrations).filter(f => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  sqlite.exec(`INSERT INTO accounts(id,email,display_name,role) VALUES
    ('teacher','teacher@example.test','Teacher','teacher'),('parent','parent@example.test','Parent','parent');
    UPDATE teacher_profiles SET is_active=1,is_approved=1 WHERE account_id='teacher';
    INSERT INTO courses(id,teacher_id,subject_id,title,level,format,price_satang,duration_minutes,is_active)
      VALUES('course','teacher','math','Math','primary','online',10000,60,1);
    INSERT INTO students(id,parent_id,name) VALUES('student','parent','Student');
    INSERT INTO bookings(id,course_id,teacher_id,parent_id,student_id,booking_date,start_time,end_time,total_price_satang)
      VALUES('booking','course','teacher','parent','student','2099-01-01','10:00','11:00',10000);
    INSERT INTO packages(id,teacher_id,course_id,title,sessions_total,price_satang)
      VALUES('package','teacher','course','Two lessons',2,18000);`);
  const db: D1BookingDatabase = {
    prepare(sql) { return { bind(...args) {
      return {
        async first() { return sqlite.prepare(sql).get(...args) || null; },
        async run() {
          const result = sqlite.prepare(sql).run(...args);
          return { success: true, meta: { changes: Number(result.changes) } };
        },
      };
    } }; },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  return { sqlite, db };
}

test('adjusted earnings and payable balance are zero before any funded payment', async () => {
  const f = fixture();
  try {
    assert.deepEqual(await getD1TeacherEarningsSummary(f.db,'teacher'),{
      pendingNetSatang:0,availableNetSatang:0,pendingSatang:0,availableEarningsSatang:0,totalRecordedSatang:0,
    });
    assert.equal((await getD1PayoutSummary(f.db,'teacher')).availableSatang,0);
    assert.deepEqual(await listD1PaymentReviews(f.db,'awaiting_review'),[]);
    assert.deepEqual(await listD1PackageRefunds(f.db),[]);
  } finally { f.sqlite.close(); }
});

test('database environment cannot be retagged and Live mock cash cannot be created or finalized',async()=>{
  const f=fixture('live');
  const previous=process.env.FINANCIAL_ENVIRONMENT,provider=process.env.PAYMENT_PROVIDER;
  process.env.FINANCIAL_ENVIRONMENT='live';process.env.PAYMENT_PROVIDER='mock';
  try {
    assert.equal(f.sqlite.prepare('SELECT environment FROM application_financial_environment').get()?.environment,'live');
    assert.throws(()=>f.sqlite.exec("UPDATE application_financial_environment SET environment='sandbox'"),/financial_environment_immutable/);
    assert.throws(()=>f.sqlite.exec('DELETE FROM application_financial_environment'),/financial_environment_required/);
    const blocked=await createD1Payment(f.db,{bookingId:'booking',parentId:'parent',method:'stripe_checkout',idempotencyKey:'live:blocked:payment'});
    assert.equal(blocked.ok,false);assert.equal(blocked.error,'live_payments_unavailable');
    const pkg=await createD1PackagePurchase(f.db,{packageId:'package',parentId:'parent',studentId:'student',method:'stripe_checkout',idempotencyKey:'live:blocked:package'});
    assert.equal(pkg.ok,false);assert.equal(pkg.error,'live_payments_unavailable');
    f.sqlite.exec(`INSERT INTO payments(id,booking_id,parent_id,teacher_id,amount_satang,platform_fee_satang,net_amount_satang,method,status,idempotency_key)
      VALUES('live_mock','booking','parent','teacher',10000,2000,8000,'stripe_checkout','pending','live:legacy:fixture');`);
    assert.equal((await markD1PaymentPaid(f.db,'live_mock','mock_forbidden')).ok,false);
    assert.equal(f.sqlite.prepare("SELECT status FROM payments WHERE id='live_mock'").get()?.status,'pending');
    assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM wallet_ledger').get()?.n,0);
    f.sqlite.exec(`INSERT INTO bookings(id,course_id,teacher_id,parent_id,student_id,booking_date,start_time,end_time,total_price_satang)
      VALUES('bank_booking','course','teacher','parent','student','2099-01-02','10:00','11:00',10000)`);
    const bank=await createD1Payment(f.db,{bookingId:'bank_booking',parentId:'parent',method:'bank_transfer',idempotencyKey:'live:bank:payment'});
    assert.equal(bank.ok,true);
    assert.equal((await markD1PaymentPaid(f.db,bank.payment!.id,'bank_verified_fixture')).ok,true);
    const bankPackage=await createD1PackagePurchase(f.db,{packageId:'package',parentId:'parent',studentId:'student',method:'bank_transfer',idempotencyKey:'live:bank:package'});
    assert.equal(bankPackage.ok,true);
    assert.equal((await markD1PackagePaymentPaid(f.db,bankPackage.paymentId!,'bank_package_verified_fixture')).ok,true);
  } finally {
    f.sqlite.close();if(previous===undefined) delete process.env.FINANCIAL_ENVIRONMENT;else process.env.FINANCIAL_ENVIRONMENT=previous;
    if(provider===undefined) delete process.env.PAYMENT_PROVIDER;else process.env.PAYMENT_PROVIDER=provider;
  }
});

test('Sandbox connection customer event verifies account once without financial side effects',async()=>{
  const f=fixture();let reads=0;
  const dependencies={async verifyConnection(id:string){reads++;assert.equal(id,'acct_sandbox');return id;}};
  const event={id:'evt_connection',type:'customer.created',livemode:false,data:{object:{id:'cus_connection',livemode:false,
    metadata:{application:'tutorfinder',purpose:'connection-check',probe_id:'connection-fixture-001',expected_account_id:'acct_sandbox'}}}};
  try {
    assert.equal((await processD1StripeEvent(f.db,event,dependencies)).ok,true);
    assert.deepEqual(await processD1StripeEvent(f.db,event,dependencies),{ok:true,duplicate:true});
    assert.equal(reads,1);
    assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_sandbox_connection_checks').get()?.n,1);
    assert.equal(f.sqlite.prepare('SELECT verified_account_id FROM stripe_sandbox_connection_checks').get()?.verified_account_id,'acct_sandbox');
    assert.throws(()=>f.sqlite.exec("UPDATE stripe_sandbox_connection_checks SET customer_id='cus_other'"),/immutable_stripe_connection_check/);
    await assert.rejects(processD1StripeEvent(f.db,{...event,id:'evt_live_connection',livemode:true,
      data:{object:{...event.data.object,livemode:true}}},dependencies),/invalid_stripe_connection_probe/);
    await assert.rejects(processD1StripeEvent(f.db,{...event,id:'evt_wrong_connection',data:{object:{...event.data.object,id:'cus_other',
      metadata:{...event.data.object.metadata,probe_id:'connection-fixture-002'}}}},
      {async verifyConnection(){return 'acct_other';}}),/account_mismatch/);
    await processD1StripeEvent(f.db,{...event,id:'evt_unrelated_customer',data:{object:{...event.data.object,
      metadata:{...event.data.object.metadata,application:'another-app'}}}},dependencies);
    assert.equal(reads,1);
    for(const table of ['payments','package_payment_records','stripe_refund_requests','stripe_transfer_allocations',
      'stripe_package_refund_requests','stripe_package_transfer_allocations']) {
      assert.equal(f.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n,0);
    }
  } finally {f.sqlite.close();}
});

test('scheduled expiry uses Stripe session deadline and retains cancelled provider references', async () => {
  for (const kind of ['booking','package'] as const) {
    const f=fixture();
    try {
      const now=Math.floor(Date.now()/1000);
      let id:string;
      if (kind==='booking') {
        const payment=await createD1Payment(f.db,{bookingId:'booking',parentId:'parent',method:'stripe_checkout',idempotencyKey:'expiry:booking:integration'});
        assert.equal(payment.ok,true);
        id=payment.payment!.id;
      } else {
        const purchase=await createD1PackagePurchase(f.db,{packageId:'package',parentId:'parent',studentId:'student',method:'stripe_checkout',idempotencyKey:'expiry:package:integration'});
        assert.equal(purchase.ok,true);
        id=purchase.paymentId!;
      }
      const table=kind==='booking'?'payments':'package_payment_records';
      f.sqlite.prepare(`UPDATE ${table} SET payment_provider='stripe',stripe_livemode=0,
        stripe_payment_intent_id='pi_expiry',created_at=?,stripe_checkout_expires_at=? WHERE id=?`)
        .run(now-2*86400,now+60,id);
      assert.equal(await runPaymentExpiry(f.db,now),0);
      assert.equal(f.sqlite.prepare(`SELECT status FROM ${table} WHERE id=?`).get(id)?.status,'pending');
      // An unknown provider deadline must be reconciled, never guessed from row age.
      f.sqlite.prepare(`UPDATE ${table} SET stripe_checkout_expires_at=NULL WHERE id=?`).run(id);
      assert.equal(await runPaymentExpiry(f.db,now),0);
      f.sqlite.prepare(`UPDATE ${table} SET stripe_checkout_expires_at=? WHERE id=?`).run(now,id);
      assert.equal(await runPaymentExpiry(f.db,now),1);
      assert.equal(f.sqlite.prepare(`SELECT status FROM ${table} WHERE id=?`).get(id)?.status,'cancelled');
      assert.equal(await runPaymentExpiry(f.db,now+10*86400),0);
      assert.equal(f.sqlite.prepare(`SELECT stripe_payment_intent_id FROM ${table} WHERE id=?`).get(id)?.stripe_payment_intent_id,'pi_expiry');
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM notifications').get()?.n,1);
      await processD1StripeEvent(f.db,{id:'evt_expiry_delayed_success',type:'payment_intent.succeeded',livemode:false,
        data:{object:{id:'pi_expiry',latest_charge:'ch_expiry',amount_received:kind==='booking'?10000:18000,currency:'thb',
          metadata:{application:'tutorfinder',payment_kind:kind,payment_id:id}}}});
      const refunds=kind==='booking'?'stripe_refund_requests':'stripe_package_refund_requests';
      assert.equal(f.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${refunds} WHERE payment_id=?`).get(id)?.n,1);
    } finally {f.sqlite.close();}
  }
});

test('Checkout timeout retry keeps parameters stable, retrieves known session and stops old unknown attempts', async () => {
  const previousKey=process.env.STRIPE_SECRET_KEY;
  process.env.STRIPE_SECRET_KEY='sk_test_local_checkout_fixture';
  try {
    for (const kind of ['booking','package'] as const) {
      const f=fixture();
      try {
        let id:string;
        if (kind==='booking') {
          const p=await createD1Payment(f.db,{bookingId:'booking',parentId:'parent',method:'stripe_checkout',idempotencyKey:'retry:booking:integration'});
          id=p.payment!.id;
        } else {
          const p=await createD1PackagePurchase(f.db,{packageId:'package',studentId:'student',parentId:'parent',method:'stripe_checkout',idempotencyKey:'retry:package:integration'});
          id=p.paymentId!;
        }
        const table=kind==='booking'?'payments':'package_payment_records';
        const ownerColumn=kind==='booking'?'booking_id':'purchase_id';
        const owner=String(f.sqlite.prepare(`SELECT ${ownerColumn} AS owner FROM ${table} WHERE id=?`).get(id)?.owner);
        const session={id:'cs_retry',livemode:false,amount_total:kind==='booking'?10000:18000,currency:'thb',
          metadata:{application:'tutorfinder',payment_id:id,payment_kind:kind,booking_id:owner},
          expires_at:Math.floor(Date.now()/1000)+86400,status:'open' as const,url:'https://checkout.example.test/local'};
        const requests:ReturnType<typeof buildStripeCheckoutParams>[]=[];
        let reads=0;
        const provider:CheckoutGateway={async create(input){
          requests.push(buildStripeCheckoutParams(input));
          if (requests.length===1) throw new Error('simulated_timeout');
          return session;
        },async retrieve(sessionId){reads++;assert.equal(sessionId,session.id);return session;}};
        const input={paymentId:id,parentId:'parent',appUrl:'https://example.test',kind};
        await assert.rejects(createD1StripeCheckout(f.db,{...input,parentId:'teacher'},provider),/payment_not_payable/);
        assert.equal(requests.length,0);
        await assert.rejects(createD1StripeCheckout(f.db,input,provider),/simulated_timeout/);
        assert.equal(f.sqlite.prepare(`SELECT payment_provider FROM ${table} WHERE id=?`).get(id)?.payment_provider,'stripe');
        await createD1StripeCheckout(f.db,input,provider);
        assert.deepEqual(requests[1],requests[0]);
        assert.equal(f.sqlite.prepare(`SELECT stripe_checkout_expires_at FROM ${table} WHERE id=?`).get(id)?.stripe_checkout_expires_at,session.expires_at);
        await createD1StripeCheckout(f.db,input,provider);
        assert.equal(reads,1);
        assert.equal(requests.length,2);
        f.sqlite.prepare(`UPDATE ${table} SET stripe_checkout_first_attempt_at=unixepoch()-82800 WHERE id=?`).run(id);
        await createD1StripeCheckout(f.db,input,provider);
        assert.equal(reads,2);
        f.sqlite.prepare(`UPDATE ${table} SET stripe_checkout_session_id=NULL WHERE id=?`).run(id);
        await assert.rejects(createD1StripeCheckout(f.db,input,provider),/stripe_checkout_reconciliation_required/);
        assert.equal(requests.length,2);
      } finally {f.sqlite.close();}
    }
  } finally {
    if(previousKey===undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY=previousKey;
  }
});

test('terminal Checkout closes unpaid booking/package atomically and never cancels a paid entitlement', async () => {
  for (const kind of ['booking','package'] as const) for (const paid of [false,true]) {
    const f=fixture();
    try {
      let id:string;
      if(kind==='booking') {
        const p=await createD1Payment(f.db,{bookingId:'booking',parentId:'parent',method:'stripe_checkout',idempotencyKey:'terminal:booking:integration'});
        id=p.payment!.id;
      } else {
        const p=await createD1PackagePurchase(f.db,{packageId:'package',studentId:'student',parentId:'parent',method:'stripe_checkout',idempotencyKey:'terminal:package:integration'});
        id=p.paymentId!;
      }
      const table=kind==='booking'?'payments':'package_payment_records';
      const ownerTable=kind==='booking'?'bookings':'package_purchases';
      f.sqlite.prepare(`UPDATE ${table} SET payment_provider='stripe',stripe_livemode=0,stripe_checkout_session_id='cs_terminal' WHERE id=?`).run(id);
      const object={id:'cs_terminal',payment_intent:'pi_terminal',currency:'thb',amount_total:kind==='booking'?10000:18000,
        payment_status:'paid',metadata:{application:'tutorfinder',payment_id:id,payment_kind:kind}};
      if(paid) await processD1StripeEvent(f.db,{id:'evt_terminal_paid',type:'checkout.session.completed',livemode:false,data:{object}});
      for (const [i,type] of ['checkout.session.expired','checkout.session.async_payment_failed'].entries()) {
        await processD1StripeEvent(f.db,{id:`evt_terminal_${i}`,type,livemode:false,data:{object}});
      }
      assert.equal(f.sqlite.prepare(`SELECT status FROM ${table} WHERE id=?`).get(id)?.status,paid?'paid':'cancelled');
      assert.equal(f.sqlite.prepare(`SELECT status FROM ${ownerTable}`).get()?.status,paid?(kind==='booking'?'confirmed':'active'):'cancelled');
    } finally {f.sqlite.close();}
  }
});

test('tax reports preserve mixed-source withholding history after a confirmed refund', async () => {
  const f=fixture();
  try {
    f.sqlite.exec(`UPDATE bookings SET total_price_satang=500000 WHERE id='booking';
      INSERT INTO parent_wallet_transactions(id,parent_id,kind,amount_satang,balance_after_satang,idempotency_key)
        VALUES('tax_credit','parent','credit',100000,100000,'tax:credit');`);
    const payment=await createD1Payment(f.db,{bookingId:'booking',parentId:'parent',method:'stripe_checkout',
      idempotencyKey:'tax:mixed:integration',useWallet:true});
    assert.ok(payment.payment);
    const id=payment.payment.id;
    f.sqlite.prepare("UPDATE payments SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").run(id);
    await processD1StripeEvent(f.db,{id:'evt_tax_paid',type:'payment_intent.succeeded',livemode:false,
      data:{object:{id:'pi_tax',latest_charge:'ch_tax',amount_received:400000,currency:'thb',
        metadata:{application:'tutorfinder',payment_id:id}}}});
    assert.equal((await markD1Attendance(f.db,{bookingId:'booking',teacherId:'teacher',sessionDate:'2099-01-01',status:'present'})).ok,true);
    const before=(await getD1TeacherTaxRecords(f.db,'teacher'))[0];
    assert.equal(before.amountSatang,500000);
    assert.equal(before.feeSatang,100000);
    assert.equal(before.netSatang,400000);
    assert.equal(before.taxSatang,12000);
    assert.equal(before.payoutSatang,388000);
    const date=new Date(before.withheldAtMs!);
    const period={year:date.getUTCFullYear(),month:date.getUTCMonth()};
    const adminBefore=(await getD1AdminTaxReport(f.db,period))[0];
    assert.equal(adminBefore.netSatang,before.netSatang);
    assert.equal(adminBefore.taxSatang,before.taxSatang);
    await processD1StripeEvent(f.db,{id:'evt_tax_refund',type:'charge.refunded',livemode:false,
      data:{object:{id:'ch_tax',payment_intent:'pi_tax',currency:'thb',amount_refunded:400000}}});
    assert.equal(f.sqlite.prepare('SELECT status FROM payments').get()?.status,'refunded');
    // Provider losses affect earnings, not the existing withholding evidence.
    assert.deepEqual((await getD1TeacherTaxRecords(f.db,'teacher'))[0],before);
    assert.deepEqual((await getD1AdminTaxReport(f.db,period))[0],adminBefore);
    assert.deepEqual(await getD1TeacherTaxRecords(f.db,'parent'),[]);
  } finally {f.sqlite.close();}
});

test('real SQLite booking fulfillment is idempotent across Checkout and PaymentIntent events', async () => {
  const f = fixture();
  try {
    const payment = await createD1Payment(f.db, { bookingId: 'booking', parentId: 'parent',
      method: 'stripe_checkout', idempotencyKey: 'integration:booking:001' });
    assert.equal(payment.ok, true);
    assert.ok(payment.payment);
    const id = payment.payment.id;
    f.sqlite.prepare("UPDATE payments SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").run(id);
    const metadata = { application: 'tutorfinder', payment_id: id, payment_kind: 'booking' };
    await processD1StripeEvent(f.db, { id: 'evt_checkout_real', type: 'checkout.session.completed', livemode: false,
      data: { object: { id: 'cs_booking', payment_intent: 'pi_booking', amount_total: 10000, currency: 'thb', payment_status: 'paid', metadata } } });
    await processD1StripeEvent(f.db, { id: 'evt_intent_real', type: 'payment_intent.succeeded', livemode: false,
      data: { object: { id: 'pi_booking', latest_charge: 'ch_booking', amount_received: 10000, currency: 'thb', metadata } } });
    assert.equal(f.sqlite.prepare("SELECT status FROM bookings WHERE id='booking'").get()?.status, 'confirmed');
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM wallet_ledger').get()?.count, 1);
    assert.equal(f.sqlite.prepare('SELECT sum(amount_satang) AS total FROM wallet_ledger').get()?.total, 8000);
    const refund = { id: 'evt_booking_refund', type: 'charge.refunded', livemode: false,
      data: { object: { id: 'ch_booking', payment_intent: 'pi_booking', amount_refunded: 5000, currency: 'thb' } } };
    await processD1StripeEvent(f.db, refund);
    await processD1StripeEvent(f.db, { ...refund, id: 'evt_booking_refund_again' });
    assert.equal(f.sqlite.prepare('SELECT teacher_debit_satang FROM stripe_refund_teacher_adjustments').get()?.teacher_debit_satang, 4000);
    assert.equal(f.sqlite.prepare("SELECT resolved_at FROM stripe_financial_holds WHERE kind='refund'").get()?.resolved_at, null);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM stripe_transfer_recoveries').get()?.count, 0);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM parent_wallet_transactions').get()?.count, 0);
    await processD1StripeEvent(f.db, { ...refund, id: 'evt_booking_refund_full',
      data: { object: { ...refund.data.object, amount_refunded: 10000 } } });
    assert.equal(f.sqlite.prepare('SELECT teacher_debit_satang FROM stripe_refund_teacher_adjustments').get()?.teacher_debit_satang, 8000);
    assert.equal(f.sqlite.prepare('SELECT status FROM payments').get()?.status, 'refunded');
    await processD1StripeEvent(f.db, { id: 'evt_intent_delayed_after_refund', type: 'payment_intent.succeeded', livemode: false,
      data: { object: { id: 'pi_booking', latest_charge: 'ch_booking', amount_received: 10000, currency: 'thb', metadata } } });
    assert.equal(f.sqlite.prepare('SELECT status FROM payments').get()?.status, 'refunded');
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM wallet_ledger').get()?.count, 1);
  } finally { f.sqlite.close(); }
});

test('real SQLite package stays pending before webhook and credits activate only once', async () => {
  const f = fixture();
  try {
    const purchase = await createD1PackagePurchase(f.db, { packageId: 'package', studentId: 'student', parentId: 'parent',
      method: 'stripe_checkout', idempotencyKey: 'integration:package:001' });
    assert.equal(purchase.ok, true);
    assert.ok(purchase.paymentId);
    const id = purchase.paymentId;
    assert.equal(f.sqlite.prepare('SELECT status FROM package_purchases WHERE id=?').get(purchase.purchaseId!)?.status, 'pending');
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM package_credit_ledger').get()?.count, 0);
    f.sqlite.prepare("UPDATE package_payment_records SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").run(id);
    const event = { id: 'evt_package_real', type: 'checkout.session.completed', livemode: false,
      data: { object: { id: 'cs_package', payment_intent: 'pi_package', amount_total: 18000, currency: 'thb', payment_status: 'paid',
        metadata: { application: 'tutorfinder', payment_id: id, payment_kind: 'package' } } } };
    await processD1StripeEvent(f.db, event);
    await processD1StripeEvent(f.db, { ...event, id: 'evt_package_other_delivery' });
    assert.equal(f.sqlite.prepare('SELECT status FROM package_purchases WHERE id=?').get(purchase.purchaseId!)?.status, 'active');
    assert.equal(f.sqlite.prepare("SELECT sum(sessions_delta) AS total FROM package_credit_ledger WHERE kind='purchase'").get()?.total, 2);
    assert.equal(f.sqlite.prepare("SELECT sold_count FROM packages WHERE id='package'").get()?.sold_count, 1);
    assert.equal((await getD1TeacherEarningsSummary(f.db,'teacher')).pendingSatang,14400);
    await processD1StripeEvent(f.db, { id: 'evt_package_refund_real', type: 'charge.refunded', livemode: false,
      data: { object: { id: 'ch_package', payment_intent: 'pi_package', amount_refunded: 9000, currency: 'thb' } } });
    assert.equal(f.sqlite.prepare('SELECT pending_debit_satang FROM stripe_package_refund_adjustments').get()?.pending_debit_satang, 7200);
    assert.equal((await getD1TeacherEarningsSummary(f.db,'teacher')).pendingSatang,7200);
    assert.equal(f.sqlite.prepare('SELECT available_debit_satang FROM stripe_package_refund_adjustments').get()?.available_debit_satang, 0);
    assert.throws(() => f.sqlite.prepare('UPDATE package_purchases SET sessions_remaining=1 WHERE id=?')
      .run(purchase.purchaseId!), /stripe_package_reconciliation_required/);
  } finally { f.sqlite.close(); }
});

test('unfulfillable package captures refund cash once without credits, wallet consumption or earnings', async () => {
  for (const failure of ['cancelled','wallet','coupon']) {
    const f = fixture();
    try {
      f.sqlite.exec(`INSERT INTO parent_wallet_transactions(id,parent_id,kind,amount_satang,balance_after_satang,idempotency_key)
        VALUES('credit','parent','credit',4000,4000,'test:credit');
        INSERT INTO coupons(id,code,kind,value) VALUES('coupon','SAVE','fixed',10);`);
      const purchase = await createD1PackagePurchase(f.db,{packageId:'package',studentId:'student',parentId:'parent',
        method:'stripe_checkout',idempotencyKey:'test:package:unfulfillable',useWallet:true,
        couponCode:failure==='coupon'?'SAVE':null});
      assert.equal(purchase.ok,true);
      const id = purchase.paymentId!;
      const amount = failure==='coupon'?13000:14000;
      f.sqlite.prepare("UPDATE package_payment_records SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").run(id);
      if (failure==='cancelled') f.sqlite.prepare("UPDATE package_payment_records SET status='cancelled' WHERE id=?").run(id);
      if (failure==='wallet') f.sqlite.exec(`INSERT INTO parent_wallet_transactions(id,parent_id,kind,amount_satang,balance_after_satang,idempotency_key)
        VALUES('spent_elsewhere','parent','spend',-4000,0,'test:spent');`);
      if (failure==='coupon') f.sqlite.exec("UPDATE coupons SET is_active=0 WHERE id='coupon'");
      const event = {id:'evt_package_capture_failed',type:'payment_intent.succeeded',livemode:false,
        data:{object:{id:'pi_packagefailed',latest_charge:'ch_package_failed',amount_received:amount,currency:'thb',
          metadata:{application:'tutorfinder',payment_kind:'package',payment_id:id}}}};
      await processD1StripeEvent(f.db,event);
      await processD1StripeEvent(f.db,{...event,id:'evt_package_capture_failed_duplicate'});
      assert.equal(f.sqlite.prepare('SELECT status FROM package_purchases').get()?.status,'cancelled');
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM package_credit_ledger').get()?.n,0);
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM package_escrow_ledger').get()?.n,0);
      assert.equal(f.sqlite.prepare("SELECT sold_count FROM packages WHERE id='package'").get()?.sold_count,0);
      assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM parent_wallet_transactions WHERE idempotency_key LIKE 'package-spend:%'").get()?.n,0);
      const request = f.sqlite.prepare('SELECT id,cash_amount_satang,wallet_amount_satang FROM stripe_package_refund_requests').get()!;
      assert.equal(request.cash_amount_satang,amount);
      assert.equal(request.wallet_amount_satang,0);
      let creates=0;
      const receipt:RefundReceipt={id:'re_packagefailed',amount,currency:'thb',status:'pending',payment_intent:'pi_packagefailed',
        metadata:{application:'tutorfinder',payment_kind:'package',refund_request_id:String(request.id),payment_id:id}};
      const provider:RefundGateway={mode:'test',async create(params){creates++;assert.equal(params.amount,amount);return receipt;},
        async retrieve(){throw new Error('Webhook must reconcile first');}};
      assert.deepEqual(await dispatchD1StripeRefunds(f.db,'true',{mode:()=> 'test',
        execute:(db,requestId,_provider,kind)=>executeD1StripeRefund(db,requestId,provider,kind)}),
        {succeeded:0,submitted:1,retrying:0});
      await assert.rejects(processD1StripeEvent(f.db,{id:'evt_package_wrong_refund_mode',type:'refund.updated',livemode:true,
        data:{object:{...receipt,status:'succeeded'}}}),/stripe_refund_response_mismatch/);
      await assert.rejects(processD1StripeEvent(f.db,{id:'evt_package_wrong_refund_amount',type:'refund.updated',livemode:false,
        data:{object:{...receipt,amount:amount-1,status:'succeeded'}}}),/stripe_refund_response_mismatch/);
      const chargeRefund = {id:'evt_package_capture_refunded',type:'charge.refunded',livemode:false,
        data:{object:{id:'ch_package_failed',payment_intent:'pi_packagefailed',amount_refunded:amount,currency:'thb'}}};
      if (failure==='wallet') {
        await processD1StripeEvent(f.db,chargeRefund);
        assert.equal(f.sqlite.prepare("SELECT resolved_at FROM stripe_package_financial_holds WHERE kind='refund'").get()?.resolved_at,null);
      }
      await processD1StripeEvent(f.db,{id:'evt_package_refund_receipt',type:'refund.updated',livemode:false,
        data:{object:{...receipt,status:'succeeded'}}});
      await processD1StripeEvent(f.db,chargeRefund);
      await executeD1StripeRefund(f.db,String(request.id),provider,'package');
      assert.equal(creates,1);
      assert.equal(f.sqlite.prepare('SELECT status FROM package_payment_records').get()?.status,'refunded');
      assert.equal(typeof f.sqlite.prepare("SELECT resolved_at FROM stripe_package_financial_holds WHERE kind='refund'").get()?.resolved_at,'number');
      assert.equal((await getD1TeacherEarningsSummary(f.db,'teacher')).totalRecordedSatang,0);
      assert.equal(f.sqlite.prepare('SELECT pending_debit_satang+available_debit_satang AS n FROM stripe_package_refund_adjustments').get()?.n,0);
      assert.throws(()=>f.sqlite.exec("UPDATE package_purchases SET status='active'"),/unfulfillable_package_capture/);
    } finally { f.sqlite.close(); }
  }
});

test('admin package refund revokes remaining credits and returns original sources only after confirmation', async () => {
  const f=fixture();
  try {
    f.sqlite.exec(`INSERT INTO accounts(id,email,display_name,role) VALUES('admin','admin@example.test','Admin','admin');
      INSERT INTO parent_wallet_transactions(id,parent_id,kind,amount_satang,balance_after_satang,idempotency_key)
        VALUES('package_credit','parent','credit',7200,7200,'package:credit');`);
    const purchase=await createD1PackagePurchase(f.db,{packageId:'package',studentId:'student',parentId:'parent',
      method:'stripe_checkout',useWallet:true,idempotencyKey:'admin:package:refund'});
    assert.ok(purchase.paymentId);
    const id=purchase.paymentId;
    f.sqlite.prepare("UPDATE package_payment_records SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").run(id);
    await processD1StripeEvent(f.db,{id:'evt_active_package',type:'payment_intent.succeeded',livemode:false,
      data:{object:{id:'pi_activepackage',latest_charge:'ch_activepackage',amount_received:10800,currency:'thb',
        metadata:{application:'tutorfinder',payment_kind:'package',payment_id:id}}}});
    const request={paymentId:id,actorId:'admin',totalRefundSatang:9000,note:'อนุมัติคืนครึ่งหนึ่งและยกเลิกสิทธิ์ที่เหลือ'};
    await assert.rejects(queueD1StripePackageRefund(f.db,{...request,actorId:'parent'}),/forbidden/);
    await assert.rejects(queueD1StripePackageRefund(f.db,{...request,totalRefundSatang:18001}),/invalid_refund_amount/);
    f.sqlite.prepare("UPDATE bookings SET package_purchase_id=?,status='confirmed' WHERE id='booking'").run(purchase.purchaseId!);
    await assert.rejects(queueD1StripePackageRefund(f.db,request),/package_refund_not_eligible/);
    f.sqlite.exec("UPDATE bookings SET package_purchase_id=NULL,status='pending' WHERE id='booking'");
    const queued=await queueD1StripePackageRefund(f.db,request);
    assert.equal((await queueD1StripePackageRefund(f.db,request)).duplicate,true);
    await assert.rejects(queueD1StripePackageRefund(f.db,{...request,totalRefundSatang:10000}),/stripe_refund_conflict/);
    assert.equal(f.sqlite.prepare('SELECT cash_amount_satang FROM stripe_package_refund_requests').get()?.cash_amount_satang,5400);
    assert.equal(f.sqlite.prepare('SELECT wallet_amount_satang FROM stripe_package_refund_authorizations').get()?.wallet_amount_satang,3600);
    assert.equal(f.sqlite.prepare('SELECT sessions_remaining FROM package_purchases').get()?.sessions_remaining,0);
    assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM package_credit_ledger WHERE kind='expire'").get()?.n,1);
    assert.equal(f.sqlite.prepare('SELECT sum(amount_satang) AS balance FROM parent_wallet_transactions').get()?.balance,0);
    assert.equal((await getD1PayoutSummary(f.db,'teacher')).availableSatang,0);
    assert.throws(()=>f.sqlite.exec("UPDATE stripe_package_refund_authorizations SET wallet_amount_satang=1"),/immutable_package_refund_authorization/);
    assert.equal((await listD1PackageRefunds(f.db))[0]?.requestStatus,'queued');
    let creates=0;
    const receipt:RefundReceipt={id:'re_activepackage',amount:5400,currency:'thb',status:'succeeded',payment_intent:'pi_activepackage',
      metadata:{application:'tutorfinder',payment_kind:'package',payment_id:id,refund_request_id:queued.requestId}};
    const provider:RefundGateway={mode:'test',async create(params){creates++;assert.equal(params.amount,5400);return receipt;},
      async retrieve(){throw new Error('Unexpected retrieval');}};
    await executeD1StripeRefund(f.db,queued.requestId,provider,'package');
    await executeD1StripeRefund(f.db,queued.requestId,provider,'package');
    assert.equal(creates,1);
    assert.equal(f.sqlite.prepare('SELECT sum(amount_satang) AS balance FROM parent_wallet_transactions').get()?.balance,3600);
    assert.equal(f.sqlite.prepare('SELECT status FROM package_purchases').get()?.status,'refunded');
    const refund={id:'evt_active_package_refund',type:'charge.refunded',livemode:false,
      data:{object:{id:'ch_activepackage',payment_intent:'pi_activepackage',amount_refunded:5400,currency:'thb'}}};
    await processD1StripeEvent(f.db,refund);
    await processD1StripeEvent(f.db,{...refund,id:'evt_active_package_refund_again'});
    const adjustment=f.sqlite.prepare('SELECT * FROM stripe_package_refund_adjustments').get();
    assert.equal(adjustment?.pending_debit_satang,4320);
    assert.equal(adjustment?.wallet_pending_debit_satang,2880);
    assert.equal((await getD1TeacherEarningsSummary(f.db,'teacher')).pendingSatang,0);
    assert.equal((await getD1TeacherEarningsSummary(f.db,'teacher')).availableEarningsSatang,7200);
    assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM parent_wallet_transactions WHERE kind=\'refund\'').get()?.n,1);
    assert.equal(typeof f.sqlite.prepare('SELECT resolved_at FROM stripe_package_refund_authorizations').get()?.resolved_at,'number');
    const retained=f.sqlite.prepare('SELECT * FROM stripe_package_retained_settlements').get();
    assert.equal(retained?.status,'released');
    assert.equal(typeof retained?.released_at,'number');
    assert.throws(()=>f.sqlite.exec("UPDATE stripe_package_retained_settlements SET status='prepared'"),/released_package_settlement_immutable/);
    assert.equal(retained?.retained_gross_satang,7200);
    assert.equal(retained?.pending_neutralization_satang,7200);
    assert.equal(retained?.cash_payout_cap_satang,4320);
    assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_package_retained_settlements').get()?.n,1);
    assert.throws(()=>f.sqlite.exec('UPDATE stripe_package_retained_settlements SET payout_amount_satang=1'),/immutable_package_retained_settlement/);
    await processD1StripeEvent(f.db,{...refund,id:'evt_active_package_extra_refund',
      data:{object:{...refund.data.object,amount_refunded:8100}}});
    assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_package_retained_candidates').get()?.n,0);
    assert.equal(f.sqlite.prepare('SELECT retained_gross_satang FROM stripe_package_retained_settlements').get()?.retained_gross_satang,7200);
    assert.equal(retained?.retained_cash_entitlement_satang,4320);
    assert.equal(retained?.residual_basis_ready,1);
    assert.equal(await reconcileD1PackageRetainedLoss(f.db,id),true);
    await reconcileD1PackageRetainedLoss(f.db,id);
    await reconcileD1PackageRetainedLoss(f.db,id);
    assert.equal(f.sqlite.prepare('SELECT refund_debit_satang FROM stripe_package_retained_loss_adjustments').get()?.refund_debit_satang,2160);
    assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_package_retained_loss_adjustments').get()?.n,1);
    assert.equal(f.sqlite.prepare('SELECT pending_debit_satang FROM stripe_package_refund_adjustments').get()?.pending_debit_satang,4320);
    const afterExtra=await getD1TeacherEarningsSummary(f.db,'teacher');
    assert.equal(afterExtra.pendingSatang,0);
    assert.equal(afterExtra.availableEarningsSatang,5040);
    assert.equal(f.sqlite.prepare('SELECT available_satang FROM stripe_package_source_balances').get()?.available_satang,2160);
    f.sqlite.exec("INSERT INTO stripe_events(id,type,status) VALUES('evt_package_retained_loss','charge.dispute.closed','processing')");
    await recordD1StripeDisputeMovements(f.db,{disputeId:'du_packageRetained',paymentId:id,kind:'package',
      eventId:'evt_package_retained_loss',movements:[{id:'txn_packageRetained',currency:'thb',amount:-5400,fee:0,net:-5400}]});
    await reconcileD1PackageRetainedLoss(f.db,id);
    const residual=f.sqlite.prepare('SELECT refund_debit_satang,dispute_debit_satang FROM stripe_package_retained_loss_adjustments').get();
    assert.equal(residual?.refund_debit_satang,2160);
    assert.equal(residual?.dispute_debit_satang,2160);
    assert.equal((await getD1TeacherEarningsSummary(f.db,'teacher')).availableEarningsSatang,2880);
    assert.equal(f.sqlite.prepare('SELECT available_satang FROM stripe_package_source_balances').get()?.available_satang,0);
  } finally {f.sqlite.close();}
});

test('full package refund releases holds only after independent cash and wallet proofs', async () => {
  for(const receiptFirst of [false,true]) {
    const f=fixture();
    try {
      f.sqlite.exec(`INSERT INTO accounts(id,email,display_name,role) VALUES('admin','admin@example.test','Admin','admin');
        INSERT INTO parent_wallet_transactions(id,parent_id,kind,amount_satang,balance_after_satang,idempotency_key)
          VALUES('full_credit','parent','credit',7200,7200,'full:credit');`);
      const purchase=await createD1PackagePurchase(f.db,{packageId:'package',parentId:'parent',studentId:'student',
        method:'stripe_checkout',useWallet:true,idempotencyKey:'full:package:refund'});
      const id=purchase.paymentId!;
      f.sqlite.prepare("UPDATE package_payment_records SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").run(id);
      await processD1StripeEvent(f.db,{id:'evt_full_package_paid',type:'payment_intent.succeeded',livemode:false,
        data:{object:{id:'pi_fullpackage',latest_charge:'ch_fullpackage',amount_received:10800,currency:'thb',
          metadata:{application:'tutorfinder',payment_kind:'package',payment_id:id}}}});
      const {requestId}=await queueD1StripePackageRefund(f.db,{paymentId:id,actorId:'admin',totalRefundSatang:18000,note:'คืนเต็มจำนวน'});
      const receipt={id:'evt_full_package_receipt',type:'refund.updated',livemode:false,data:{object:{
        id:'re_fullpackage',amount:10800,currency:'thb',payment_intent:'pi_fullpackage',status:'succeeded',
        metadata:{application:'tutorfinder',payment_kind:'package',payment_id:id,refund_request_id:requestId}}}};
      const charge={id:'evt_full_package_charge',type:'charge.refunded',livemode:false,data:{object:{
        id:'ch_fullpackage',payment_intent:'pi_fullpackage',currency:'thb',amount_refunded:10800}}};
      await processD1StripeEvent(f.db,receiptFirst?receipt:charge);
      assert.equal(f.sqlite.prepare('SELECT resolved_at FROM stripe_package_refund_authorizations').get()?.resolved_at,null);
      await processD1StripeEvent(f.db,receiptFirst?charge:receipt);
      assert.equal(typeof f.sqlite.prepare('SELECT resolved_at FROM stripe_package_refund_authorizations').get()?.resolved_at,'number');
      assert.equal(typeof f.sqlite.prepare("SELECT resolved_at FROM stripe_package_financial_holds WHERE kind='refund'").get()?.resolved_at,'number');
      assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_teacher_financial_blocks').get()?.n,0);
      assert.equal((await getD1TeacherEarningsSummary(f.db,'teacher')).pendingSatang,0);
      assert.equal(f.sqlite.prepare('SELECT sum(amount_satang) AS balance FROM parent_wallet_transactions').get()?.balance,7200);
      await processD1StripeEvent(f.db,{...charge,id:'evt_full_package_charge_duplicate'});
      assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_teacher_financial_blocks').get()?.n,0);
      assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM parent_wallet_transactions WHERE kind='refund'").get()?.n,1);
      f.sqlite.exec('UPDATE package_purchases SET tax_withheld_satang=1');
      assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_package_full_refund_candidates').get()?.n,0);
      f.sqlite.exec('UPDATE package_purchases SET tax_withheld_satang=0');
      assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_package_full_refund_candidates').get()?.n,1);
    } finally {f.sqlite.close();}
  }
});

test('retained package release records withholding once and admits only post-tax cash funding',async()=>{
  const f=fixture();
  const oldEnabled=process.env.STRIPE_CONNECT_ENABLED;
  const oldKey=process.env.STRIPE_SECRET_KEY;
  try {
    f.sqlite.exec(`INSERT INTO accounts(id,email,display_name,role) VALUES('admin','admin@example.test','Admin','admin');
      UPDATE packages SET price_satang=500000 WHERE id='package';
      INSERT INTO parent_wallet_transactions(id,parent_id,kind,amount_satang,balance_after_satang,idempotency_key)
        VALUES('tax_package_credit','parent','credit',200000,200000,'tax:package:credit');`);
    const purchase=await createD1PackagePurchase(f.db,{packageId:'package',parentId:'parent',studentId:'student',method:'stripe_checkout',
      useWallet:true,idempotencyKey:'retained:tax:package'});
    const id=purchase.paymentId!;
    f.sqlite.prepare("UPDATE package_payment_records SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").run(id);
    await processD1StripeEvent(f.db,{id:'evt_retained_tax_paid',type:'payment_intent.succeeded',livemode:false,data:{object:{
      id:'pi_retainedtax',latest_charge:'ch_retainedtax',amount_received:300000,currency:'thb',
      metadata:{application:'tutorfinder',payment_id:id,payment_kind:'package'}}}});
    const {requestId}=await queueD1StripePackageRefund(f.db,{paymentId:id,actorId:'admin',totalRefundSatang:250000,note:'อนุมัติคืนบางส่วน'});
    await processD1StripeEvent(f.db,{id:'evt_retained_tax_receipt',type:'refund.updated',livemode:false,data:{object:{
      id:'re_retainedtax',amount:150000,currency:'thb',payment_intent:'pi_retainedtax',status:'succeeded',
      metadata:{application:'tutorfinder',payment_kind:'package',payment_id:id,refund_request_id:requestId}}}});
    assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_package_retained_settlements').get()?.n,0);
    const charge={id:'evt_retained_tax_refund',type:'charge.refunded',livemode:false,data:{object:{
      id:'ch_retainedtax',payment_intent:'pi_retainedtax',amount_refunded:150000,currency:'thb'}}};
    await processD1StripeEvent(f.db,charge);
    const record=(await getD1TeacherTaxRecords(f.db,'teacher'))[0];
    assert.equal(record.netSatang,200000);
    assert.equal(record.taxSatang,6000);
    assert.equal(record.payoutSatang,194000);
    const date=new Date(record.withheldAtMs!);
    const report=await getD1AdminTaxReport(f.db,{year:date.getUTCFullYear(),month:date.getUTCMonth()});
    assert.equal(report.length,1);
    assert.equal(report[0].netSatang,record.netSatang);
    assert.equal(report[0].taxSatang,record.taxSatang);
    assert.equal(report[0].payoutSatang,record.payoutSatang);
    await processD1StripeEvent(f.db,{...charge,id:'evt_retained_tax_duplicate'});
    assert.deepEqual((await getD1TeacherTaxRecords(f.db,'teacher'))[0],record);
    assert.equal((await getD1TeacherEarningsSummary(f.db,'teacher')).pendingSatang,0);
    assert.equal((await getD1PayoutSummary(f.db,'teacher')).availableSatang,194000);
    assert.deepEqual(await getD1TeacherFunding(f.db,'teacher',false),{
      payableSatang:194000,cashBackedPayableSatang:116400,fundingGapSatang:77600,
    });
    assert.deepEqual(await getD1TeacherFunding(f.db,'teacher',true),{
      payableSatang:194000,cashBackedPayableSatang:0,fundingGapSatang:194000,
    });
    assert.equal(f.sqlite.prepare('SELECT available_satang FROM stripe_package_source_balances').get()?.available_satang,116400);
    f.sqlite.exec(`UPDATE teacher_profiles SET kyc_status='verified',stripe_connect_account_id='acct_retained' WHERE account_id='teacher';
      INSERT INTO payouts(id,teacher_id,amount_satang,bank_name,account_name,account_number)
        VALUES('retained_payout','teacher',116400,'Test bank','Teacher','0000000000');
      INSERT INTO teacher_payout_ledger(id,payout_id,teacher_id,amount_satang,kind)
        VALUES('retained_hold','retained_payout','teacher',116400,'hold');`);
    process.env.STRIPE_CONNECT_ENABLED='true';process.env.STRIPE_SECRET_KEY='sk_test_retained_fixture';
    const allocations=await queueD1StripePayout(f.db,'retained_payout','admin');
    assert.equal(allocations[0].amountSatang,116400);
    assert.equal(f.sqlite.prepare('SELECT available_satang FROM stripe_package_source_balances').get()?.available_satang,0);
    assert.equal((await getD1PayoutSummary(f.db,'teacher')).availableSatang,77600);
    assert.deepEqual(await getD1TeacherFunding(f.db,'teacher',false),{
      payableSatang:77600,cashBackedPayableSatang:0,fundingGapSatang:77600,
    });
    const beforeExtra=(await listD1PackageRefunds(f.db))[0];
    assert.equal(beforeExtra.taxWithheldSatang,6000);
    assert.equal(beforeExtra.taxReviewRequired,0);
    assert.equal(beforeExtra.reconciliationPending,0);
    await processD1StripeEvent(f.db,{...charge,id:'evt_retained_tax_extra_refund',
      data:{object:{...charge.data.object,amount_refunded:225000}}});
    const afterExtra=(await listD1PackageRefunds(f.db))[0];
    assert.equal(afterExtra.taxWithheldSatang,6000);
    assert.equal(afterExtra.taxReviewRequired,1);
    assert.equal(afterExtra.reconciliationPending,1);
    assert.deepEqual((await getD1TeacherTaxRecords(f.db,'teacher'))[0],record);
    const review={actorId:'admin',kind:'package' as const,paymentId:id,decision:'correction_required' as const,
      reference:'LOCAL-REVIEW-001',note:'Synthetic document review reference',idempotencyKey:'tax:review:package:001'};
    await assert.rejects(recordD1TaxReview(f.db,{...review,actorId:'parent'}),/forbidden/);
    const [firstReview,retryReview]=await Promise.all([recordD1TaxReview(f.db,review),recordD1TaxReview(f.db,review)]);
    assert.equal(firstReview.id,retryReview.id);
    assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM financial_tax_reviews').get()?.n,1);
    assert.throws(()=>f.sqlite.exec("UPDATE financial_tax_reviews SET reference='changed'"),/immutable_financial_tax_review/);
    await assert.rejects(recordD1TaxReview(f.db,{...review,reference:'different'}),/tax_review_conflict/);
    const reviewed=(await listD1PackageRefunds(f.db))[0];
    assert.equal(reviewed.taxReviewDecision,'correction_required');
    assert.equal(reviewed.taxReviewReference,review.reference);
    assert.equal(reviewed.taxReviewNote,review.note);
    assert.equal(reviewed.taxReviewCurrent,1);
    assert.equal(reviewed.reconciliationPending,1);
    assert.deepEqual((await getD1TeacherTaxRecords(f.db,'teacher'))[0],record);
    await processD1StripeEvent(f.db,{...charge,id:'evt_retained_tax_after_review',
      data:{object:{...charge.data.object,amount_refunded:250000}}});
    await assert.rejects(recordD1TaxReview(f.db,review),/tax_review_snapshot_changed/);
    assert.equal((await listD1PackageRefunds(f.db))[0].taxReviewCurrent,0);
    await recordD1TaxReview(f.db,{...review,decision:'evidence_recorded',reference:'LOCAL-EVIDENCE-002',idempotencyKey:'tax:review:package:002'});
    assert.equal((await listD1PackageRefunds(f.db))[0].taxReviewCurrent,1);
    assert.equal((await listD1PackageRefunds(f.db))[0].reconciliationPending,1);
    assert.deepEqual((await getD1TeacherTaxRecords(f.db,'teacher'))[0],record);
  } finally {
    f.sqlite.close();
    if(oldEnabled===undefined) delete process.env.STRIPE_CONNECT_ENABLED;else process.env.STRIPE_CONNECT_ENABLED=oldEnabled;
    if(oldKey===undefined) delete process.env.STRIPE_SECRET_KEY;else process.env.STRIPE_SECRET_KEY=oldKey;
  }
});

test('Stripe cancellation queues an original-source refund without immediate wallet credit', async () => {
  const f = fixture();
  try {
    f.sqlite.exec(`UPDATE bookings SET status='confirmed' WHERE id='booking';
      INSERT INTO payments(id,booking_id,parent_id,teacher_id,amount_satang,platform_fee_satang,net_amount_satang,
        method,status,idempotency_key,payment_provider,stripe_payment_intent_id,stripe_livemode)
      VALUES('payment','booking','parent','teacher',10000,2000,8000,'stripe_checkout','paid','cancel:integration:001','stripe','pi_cancel',0);
      UPDATE payments SET amount_satang=6000,platform_fee_satang=1200,net_amount_satang=4800,
        wallet_applied_satang=4000,wallet_payout_satang=3200 WHERE id='payment';
      INSERT INTO wallet_ledger(id,teacher_id,payment_id,kind,bucket,amount_satang)
        VALUES('hold','teacher','payment','escrow_hold','pending',8000);`);
    const request = { paymentId: 'payment', bookingId: 'booking', actorId: 'parent', actorRole: 'parent' as const,
      totalRefundSatang: 10000, note: null };
    await queueD1StripeCancellationRefund(f.db, request);
    await queueD1StripeCancellationRefund(f.db, request);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM stripe_refund_requests').get()?.count, 1);
    assert.equal(f.sqlite.prepare('SELECT cash_amount_satang FROM stripe_refund_requests').get()?.cash_amount_satang, 6000);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM parent_wallet_transactions').get()?.count, 0);
    assert.equal(f.sqlite.prepare("SELECT status FROM bookings WHERE id='booking'").get()?.status, 'cancelled');
    const requestId = String(f.sqlite.prepare('SELECT id FROM stripe_refund_requests').get()?.id);
    let created = 0;
    let retrieved = 0;
    const receipt: RefundReceipt = { id: 're_integration', amount: 6000, currency: 'thb', status: 'pending',
      payment_intent: 'pi_cancel', metadata: { application: 'tutorfinder', refund_request_id: requestId } };
    const provider: RefundGateway = { mode: 'test',
      async create(params) { created++; assert.equal(params.amount, 6000); return receipt; },
      async retrieve() { retrieved++; return { ...receipt, status: 'succeeded' }; },
    };
    await executeD1StripeRefund(f.db, requestId, provider);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM parent_wallet_transactions').get()?.count, 0);
    await executeD1StripeRefund(f.db, requestId, provider);
    await executeD1StripeRefund(f.db, requestId, provider);
    assert.equal(created, 1);
    assert.equal(retrieved, 1);
    assert.equal(f.sqlite.prepare('SELECT sum(amount_satang) AS total FROM parent_wallet_transactions').get()?.total, 4000);
    assert.equal(f.sqlite.prepare('SELECT teacher_debit_satang FROM stripe_wallet_refund_adjustments').get()?.teacher_debit_satang, 3200);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM stripe_wallet_refund_adjustments').get()?.count, 1);
    await processD1StripeEvent(f.db, { id: 'evt_cancel_charge_refund', type: 'charge.refunded', livemode: false,
      data: { object: { id: 'ch_cancel', payment_intent: 'pi_cancel', amount_refunded: 6000, currency: 'thb' } } });
    assert.deepEqual(await getD1TeacherWallet(f.db, 'teacher'), { pendingSatang: 0, availableSatang: 0 });
    assert.equal(typeof f.sqlite.prepare("SELECT resolved_at FROM stripe_financial_holds WHERE kind='refund'").get()?.resolved_at, 'number');
  } finally { f.sqlite.close(); }
});

test('late capture on cancelled booking refunds cash without spending wallet or funding teacher', async () => {
  const f = fixture();
  try {
    f.sqlite.exec(`UPDATE bookings SET status='cancelled' WHERE id='booking';
      INSERT INTO payments(id,booking_id,parent_id,teacher_id,amount_satang,platform_fee_satang,net_amount_satang,
        method,status,idempotency_key,payment_provider,stripe_livemode,wallet_applied_satang,wallet_payout_satang)
      VALUES('late_payment','booking','parent','teacher',6000,1200,4800,'stripe_checkout','cancelled',
        'late:integration:001','stripe',0,4000,3200);`);
    const event = { id: 'evt_late_capture', type: 'payment_intent.succeeded', livemode: false,
      data: { object: { id: 'pi_late', latest_charge: 'ch_late', amount_received: 6000, currency: 'thb',
        metadata: { application: 'tutorfinder', payment_id: 'late_payment', payment_kind: 'booking' } } } };
    await processD1StripeEvent(f.db, event);
    await processD1StripeEvent(f.db, { ...event, id: 'evt_late_duplicate' });
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM wallet_ledger').get()?.count, 0);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM parent_wallet_transactions').get()?.count, 0);
    const queued = f.sqlite.prepare('SELECT id,cash_amount_satang,wallet_amount_satang FROM stripe_refund_requests').get();
    assert.equal(queued?.cash_amount_satang, 6000);
    assert.equal(queued?.wallet_amount_satang, 0);
    const provider: RefundGateway = { mode: 'test', async create() {
      return { id: 're_late', amount: 6000, currency: 'thb', status: 'succeeded', payment_intent: 'pi_late',
        metadata: { application: 'tutorfinder', refund_request_id: String(queued?.id) } };
    }, async retrieve() { throw new Error('Unexpected retrieval'); } };
    await executeD1StripeRefund(f.db, String(queued?.id), provider);
    await processD1StripeEvent(f.db, { id: 'evt_late_refunded', type: 'charge.refunded', livemode: false,
      data: { object: { id: 'ch_late', payment_intent: 'pi_late', amount_refunded: 6000, currency: 'thb' } } });
    assert.equal(f.sqlite.prepare('SELECT status FROM payments').get()?.status, 'refunded');
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM wallet_ledger').get()?.count, 0);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM parent_wallet_transactions').get()?.count, 0);
    assert.equal(typeof f.sqlite.prepare("SELECT resolved_at FROM stripe_financial_holds WHERE kind='refund'").get()?.resolved_at, 'number');
  } finally { f.sqlite.close(); }
});

test('captured booking with depleted wallet queues cash-only refund and cannot fulfill on retry', async () => {
  const f = fixture();
  try {
    f.sqlite.exec(`INSERT INTO payments(id,booking_id,parent_id,teacher_id,amount_satang,platform_fee_satang,
      net_amount_satang,method,status,idempotency_key,payment_provider,stripe_livemode,
      wallet_applied_satang,wallet_payout_satang)
      VALUES('unfunded','booking','parent','teacher',6000,1200,4800,'stripe_checkout','pending',
        'unfunded:integration','stripe',0,4000,3200);`);
    const event = { id:'evt_unfunded',type:'payment_intent.succeeded',livemode:false,
      data:{object:{id:'pi_unfunded',latest_charge:'ch_unfunded',amount_received:6000,currency:'thb',
        metadata:{application:'tutorfinder',payment_id:'unfunded',payment_kind:'booking'}}}};
    await processD1StripeEvent(f.db,event);
    await processD1StripeEvent(f.db,{...event,id:'evt_unfunded_retry'});
    assert.equal(f.sqlite.prepare('SELECT status FROM payments').get()?.status,'failed');
    assert.equal(f.sqlite.prepare('SELECT status FROM bookings').get()?.status,'cancelled');
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM stripe_unfulfillable_captures').get()?.n,1);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM stripe_refund_requests').get()?.n,1);
    assert.equal(f.sqlite.prepare('SELECT cash_amount_satang FROM stripe_refund_requests').get()?.cash_amount_satang,6000);
    assert.equal(f.sqlite.prepare('SELECT wallet_amount_satang FROM stripe_refund_requests').get()?.wallet_amount_satang,0);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM wallet_ledger').get()?.n,0);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM parent_wallet_transactions').get()?.n,0);
  } finally { f.sqlite.close(); }
});

test('captured booking with expired or exhausted coupon refunds cash without consuming coupon', async () => {
  for (const invalidation of ['expires_at=unixepoch()-1','used_count=1','is_active=0']) {
    const f = fixture();
    try {
      f.sqlite.exec(`INSERT INTO coupons(id,code,kind,value,usage_limit) VALUES('coupon','SAVE','fixed',10,1);
        INSERT INTO payments(id,booking_id,parent_id,teacher_id,amount_satang,platform_fee_satang,
          net_amount_satang,method,status,idempotency_key,payment_provider,stripe_livemode,coupon_id,discount_amount_satang)
          VALUES('coupon_payment','booking','parent','teacher',9000,1800,7200,'stripe_checkout','pending',
            'coupon:integration','stripe',0,'coupon',1000);
        UPDATE coupons SET ${invalidation} WHERE id='coupon';`);
      const event = { id:'evt_coupon_capture',type:'payment_intent.succeeded',livemode:false,
        data:{object:{id:'pi_coupon',latest_charge:'ch_coupon',amount_received:9000,currency:'thb',
          metadata:{application:'tutorfinder',payment_id:'coupon_payment',payment_kind:'booking'}}}};
      await processD1StripeEvent(f.db,event);
      // Making the coupon eligible later must not reopen the cancelled booking.
      f.sqlite.exec("UPDATE coupons SET expires_at=NULL,used_count=0,is_active=1 WHERE id='coupon'");
      await processD1StripeEvent(f.db,{...event,id:'evt_coupon_retry'});
      assert.equal(f.sqlite.prepare('SELECT status FROM bookings').get()?.status,'cancelled');
      assert.equal(f.sqlite.prepare('SELECT cash_amount_satang FROM stripe_refund_requests').get()?.cash_amount_satang,9000);
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM stripe_refund_requests').get()?.n,1);
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM coupon_redemptions').get()?.n,0);
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM wallet_ledger').get()?.n,0);
    } finally { f.sqlite.close(); }
  }
});

test('admin dispute decision queues original-source refund and records actual refund only after confirmation', async () => {
  const f = fixture();
  try {
    f.sqlite.exec(`INSERT INTO accounts(id,email,display_name,role) VALUES('admin','admin@example.test','Admin','admin');
      UPDATE bookings SET status='confirmed',dispute_status='open' WHERE id='booking';
      INSERT INTO payments(id,booking_id,parent_id,teacher_id,amount_satang,platform_fee_satang,net_amount_satang,
        method,status,idempotency_key,payment_provider,stripe_payment_intent_id,stripe_livemode)
      VALUES('dispute_payment','booking','parent','teacher',10000,2000,8000,'stripe_checkout','paid',
        'dispute:integration:001','stripe','pi_dispute',0);`);
    const denied = await resolveD1BookingDispute(f.db, { bookingId: 'booking', adminId: 'parent', outcome: 'refund_half' });
    assert.equal(denied.ok, false);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM stripe_refund_requests').get()?.count, 0);
    const result = await resolveD1BookingDispute(f.db, { bookingId: 'booking', adminId: 'admin', outcome: 'refund_half' });
    assert.equal(result.ok, true);
    assert.equal(result.refundedSatang, 0);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM parent_wallet_ledger').get()?.count, 0);
    assert.equal(f.sqlite.prepare("SELECT dispute_refunded_kind FROM bookings WHERE id='booking'").get()?.dispute_refunded_kind, 'stripe_pending');
    const id = String(f.sqlite.prepare('SELECT id FROM stripe_refund_requests').get()?.id);
    await executeD1StripeRefund(f.db, id, { mode: 'test', async create() {
      return { id: 're_dispute', payment_intent: 'pi_dispute', currency: 'thb', amount: 5000, status: 'succeeded',
        metadata: { application: 'tutorfinder', refund_request_id: id } };
    }, async retrieve() { throw new Error('Unexpected read'); } });
    assert.equal(f.sqlite.prepare("SELECT dispute_refunded_amount_satang FROM bookings WHERE id='booking'").get()?.dispute_refunded_amount_satang, 5000);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM parent_wallet_transactions').get()?.count, 0);
  } finally { f.sqlite.close(); }
});

test('package completed lessons allocate only cash-funded earnings once with cumulative rounding', async () => {
  for(const approvedRefund of [0,9000,18000]) {
  const authorized=approvedRefund>0;
  const f = fixture();
  try {
    f.sqlite.exec(`INSERT INTO parent_wallet_transactions(id,parent_id,kind,amount_satang,balance_after_satang,idempotency_key)
      VALUES('credit','parent','credit',7200,7200,'funding-credit');`);
    const result = await createD1PackagePurchase(f.db, { packageId: 'package', studentId: 'student', parentId: 'parent',
      method: 'stripe_checkout', useWallet: true, idempotencyKey: 'package:funding:001' });
    assert.equal(result.ok, true);
    const paymentId = result.paymentId!;
    const purchaseId = result.purchaseId!;
    f.sqlite.prepare("UPDATE package_payment_records SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").run(paymentId);
    await processD1StripeEvent(f.db, { id: 'evt_funding_paid', type: 'payment_intent.succeeded', livemode: false,
      data: { object: { id: 'pi_packagefunding', latest_charge: 'ch_packagefunding', amount_received: 10800, currency: 'thb',
        metadata: { application: 'tutorfinder', payment_id: paymentId, payment_kind: 'package' } } } });
    f.sqlite.prepare("UPDATE package_purchases SET sessions_used=2,sessions_remaining=0,status='depleted' WHERE id=?").run(purchaseId);
    for (let n = 1; n <= 2; n++) {
      f.sqlite.prepare(`INSERT INTO bookings(id,course_id,teacher_id,parent_id,student_id,booking_date,start_time,end_time,
        total_price_satang,status,package_purchase_id,paid_with_credit)
        VALUES(?,'course','teacher','parent','student',?,'10:00','11:00',0,'completed',?,1)`)
        .run(`lesson${n}`, `2099-02-0${n}`, purchaseId);
      assert.equal((await releaseD1PackageSessionEscrow(f.db, `lesson${n}`, 'teacher')).ok, true);
      assert.equal((await releaseD1PackageSessionEscrow(f.db, `lesson${n}`, 'teacher')).duplicate, true);
    }
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM stripe_package_funding_ledger').get()?.count, 2);
    assert.equal(f.sqlite.prepare('SELECT sum(amount_satang) AS total FROM stripe_package_funding_ledger').get()?.total, 8640);
    assert.equal(f.sqlite.prepare('SELECT sum(amount_satang) AS total FROM package_escrow_ledger').get()?.total, 14400);
    assert.equal((await getD1TeacherEarningsSummary(f.db,'teacher')).availableEarningsSatang,14400);
    f.sqlite.exec(`INSERT INTO accounts(id,email,display_name,role) VALUES('admin','admin@example.test','Admin','admin');
      UPDATE teacher_profiles SET kyc_status='verified',stripe_connect_account_id='acct_teacher' WHERE account_id='teacher';
      INSERT INTO payouts(id,teacher_id,amount_satang,bank_name,account_name,account_number)
        VALUES('package_payout','teacher',8000,'Test bank','Test teacher','0000000000');
      INSERT INTO teacher_payout_ledger(id,payout_id,teacher_id,amount_satang,kind)
        VALUES('package_payout_hold','package_payout','teacher',8000,'hold');`);
    const oldEnabled = process.env.STRIPE_CONNECT_ENABLED;
    const oldKey = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_CONNECT_ENABLED = 'true';
    process.env.STRIPE_SECRET_KEY = 'sk_test_sqlite_fixture';
    try {
      const jobs = await queueD1StripePayout(f.db, 'package_payout', 'admin');
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0].kind, 'package');
      assert.equal(jobs[0].amountSatang, 8000);
      assert.deepEqual(await queueD1StripePayout(f.db, 'package_payout', 'admin'), jobs);
      let transfers = 0;
      const provider: SettlementGateway = { mode: 'test', async accountReady() { return true; },
        async createTransfer(request) {
          transfers++;
          assert.equal(request.params.source_transaction, 'ch_packagefunding');
          return { id: 'tr_packagefixture', amount: 8000, currency: 'thb', livemode: false,
            destination: 'acct_teacher', source_transaction: 'ch_packagefunding',
            metadata: { application: 'tutorfinder', allocation_id: jobs[0].id } };
        } };
      await executeD1StripeTransfer(f.db, jobs[0].id, provider, 'package');
      await executeD1StripeTransfer(f.db, jobs[0].id, provider, 'package');
      assert.equal(transfers, 1);
      f.sqlite.exec("UPDATE payouts SET status='paid' WHERE id='package_payout'");
      f.sqlite.exec(`INSERT INTO payouts(id,teacher_id,amount_satang,bank_name,account_name,account_number)
        VALUES('overfunded','teacher',1000,'Test bank','Test teacher','0000000000');`);
      await assert.rejects(queueD1StripePayout(f.db, 'overfunded', 'admin'), /insufficient_stripe_funded_balance/);
      if(authorized) {
        const {requestId}=await queueD1StripePackageRefund(f.db,{paymentId,actorId:'admin',totalRefundSatang:approvedRefund,note:'คืนตามยอดอนุมัติหลังจบคลาส'});
        await processD1StripeEvent(f.db,{id:'evt_settled_package_receipt',type:'refund.updated',livemode:false,data:{object:{
          id:'re_settledpackage',amount:approvedRefund*0.6,currency:'thb',status:'succeeded',payment_intent:'pi_packagefunding',
          metadata:{application:'tutorfinder',payment_kind:'package',payment_id:paymentId,refund_request_id:requestId}}}});
      }
      const refund = { id: 'evt_package_paid_refund', type: 'charge.refunded', livemode: false,
        data: { object: { id: 'ch_packagefunding', payment_intent: 'pi_packagefunding', amount_refunded: authorized?approvedRefund*0.6:10800, currency: 'thb' } } };
      await processD1StripeEvent(f.db, refund);
      await processD1StripeEvent(f.db, { ...refund, id: 'evt_package_paid_refund_duplicate' });
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM stripe_package_transfer_recoveries').get()?.count, 1);
      const recovery = f.sqlite.prepare('SELECT id,amount_satang FROM stripe_package_transfer_recoveries').get();
      const recoveryAmount=approvedRefund===9000?3680:8000;
      assert.equal(recovery?.amount_satang, recoveryAmount);
      if(authorized) assert.equal(f.sqlite.prepare('SELECT resolved_at FROM stripe_package_refund_authorizations').get()?.resolved_at,null);
      let reversals = 0;
      const reversalProvider: ReversalGateway = { mode: 'test', async reverse(request) {
        reversals++;
        return { id: 'trr_packagefixture', amount: recoveryAmount, currency: 'thb', transfer: 'tr_packagefixture',
          metadata: { application: 'tutorfinder', recovery_id: String(recovery?.id) } };
      } };
      await executeD1StripeReversal(f.db, String(recovery?.id), reversalProvider, 'package');
      await executeD1StripeReversal(f.db, String(recovery?.id), reversalProvider, 'package');
      assert.equal(reversals, 1);
      assert.equal(f.sqlite.prepare('SELECT status FROM stripe_package_transfer_recoveries').get()?.status, 'recovered');
      const earnings = await getD1TeacherEarningsSummary(f.db,'teacher');
      assert.equal(earnings.pendingSatang,0);
      assert.equal(earnings.availableEarningsSatang,authorized?14400-approvedRefund*0.8:5760);
      if(authorized) {
        assert.equal(typeof f.sqlite.prepare('SELECT resolved_at FROM stripe_package_refund_authorizations').get()?.resolved_at,'number');
        assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_teacher_financial_blocks').get()?.n,0);
        assert.equal((await getD1PayoutSummary(f.db,'teacher')).availableSatang,approvedRefund===9000?2880:0);
        if(approvedRefund===9000) {
          // A synthetic confirmed surplus reversal restores cash funding. Only
          // a new explicit admin payout request may consume it; no auto-transfer.
          f.sqlite.exec("INSERT INTO stripe_events(id,type,status) VALUES('evt_surplus_recovery','fixture','processed')");
          f.sqlite.prepare(`INSERT INTO stripe_package_transfer_recoveries(id,allocation_id,event_id,amount_satang)
            VALUES('surplus_recovery',?,'evt_surplus_recovery',1000)`).run(jobs[0].id);
          await executeD1StripeReversal(f.db,'surplus_recovery',{mode:'test',async reverse(){return {
            id:'trr_surplus',amount:1000,currency:'thb',transfer:'tr_packagefixture',
            metadata:{application:'tutorfinder',recovery_id:'surplus_recovery'},
          };}},'package');
          assert.equal(f.sqlite.prepare('SELECT available_satang FROM stripe_package_source_balances').get()?.available_satang,1000);
          assert.equal((await getD1PayoutSummary(f.db,'teacher')).availableSatang,3880);
          f.sqlite.exec(`INSERT INTO payouts(id,teacher_id,amount_satang,bank_name,account_name,account_number)
            VALUES('recycled','teacher',1000,'Test bank','Test teacher','0000000000');
            INSERT INTO teacher_payout_ledger(id,payout_id,teacher_id,amount_satang,kind)
              VALUES('recycled_hold','recycled','teacher',1000,'hold');`);
          const recycled=await queueD1StripePayout(f.db,'recycled','admin');
          assert.equal(recycled.length,1);
          assert.equal(recycled[0].amountSatang,1000);
          assert.equal(f.sqlite.prepare('SELECT available_satang FROM stripe_package_source_balances').get()?.available_satang,0);
          assert.equal((await getD1PayoutSummary(f.db,'teacher')).availableSatang,2880);
        }
        await processD1StripeEvent(f.db,{...refund,id:'evt_package_refund_after_recovery'});
        assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_teacher_financial_blocks').get()?.n,0);
        assert.equal((await getD1PayoutSummary(f.db,'teacher')).availableSatang,approvedRefund===9000?2880:0);
      }
    } finally {
      if (oldEnabled === undefined) delete process.env.STRIPE_CONNECT_ENABLED;
      else process.env.STRIPE_CONNECT_ENABLED = oldEnabled;
      if (oldKey === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = oldKey;
    }
  } finally { f.sqlite.close(); }
  }
});

test('provider dispute movement journal deduplicates loss and preserves reinstatement against old snapshots', async () => {
  const f = fixture();
  try {
    const payment = await createD1Payment(f.db, { bookingId: 'booking',parentId: 'parent',method: 'stripe_checkout',idempotencyKey: 'loss:integration:001' });
    assert.ok(payment.payment);
    f.sqlite.exec("INSERT INTO stripe_events(id,type,status) VALUES('evt_loss','charge.dispute.closed','processing')");
    const debit = { id: 'txn_loss',currency: 'thb',amount: -10000,fee: 500,net: -10500 };
    const input = { disputeId: 'du_loss',paymentId: payment.payment.id,kind: 'booking' as const,eventId: 'evt_loss',movements: [debit] };
    const lost = await recordD1StripeDisputeMovements(f.db, input);
    assert.equal(lost.principalLossSatang,10000);
    await recordD1StripeDisputeMovements(f.db, input);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM stripe_dispute_balance_movements').get()?.count,1);
    await recordD1StripeDisputeMovements(f.db,{ ...input,movements: [debit,{ id: 'txn_reinstate',currency: 'thb',amount: 10000,fee: 0,net: 10000 }] });
    const late = await recordD1StripeDisputeMovements(f.db,input);
    assert.equal(late.principalLossSatang,0);
    assert.equal(late.platformFeeLossSatang,500);
    await assert.rejects(recordD1StripeDisputeMovements(f.db,{ ...input,movements: [{ ...debit,amount: -20000,net: -20500 }] }),/ownership_mismatch/);
  } finally { f.sqlite.close(); }
});

test('lost dispute principal plus refund never deducts more than original teacher cash share', async () => {
  const f = fixture();
  try {
    const result = await createD1Payment(f.db,{ bookingId:'booking',parentId:'parent',method:'stripe_checkout',idempotencyKey:'disputeloss:integration:001' });
    assert.ok(result.payment);
    const id = result.payment.id;
    f.sqlite.prepare("UPDATE payments SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").run(id);
    await processD1StripeEvent(f.db,{ id:'evt_loss_paid',type:'payment_intent.succeeded',livemode:false,
      data:{ object:{ id:'pi_loss',latest_charge:'ch_loss',amount_received:10000,currency:'thb',metadata:{ application:'tutorfinder',payment_id:id } } } });
    const lost = { id:'evt_loss_closed',type:'charge.dispute.closed',livemode:false,created:100,
      data:{ object:{ id:'du_loss',charge:'ch_loss',payment_intent:'pi_loss',amount:10000,currency:'thb',status:'lost',
        balance_transactions:[{ id:'txn_principal',currency:'thb',amount:-10000,fee:500,net:-10500 }] } } };
    await processD1StripeEvent(f.db,lost);
    assert.equal(f.sqlite.prepare('SELECT pending_debit_satang FROM stripe_dispute_teacher_adjustments').get()?.pending_debit_satang,8000);
    assert.deepEqual(await getD1TeacherWallet(f.db,'teacher'),{ pendingSatang:0,availableSatang:0 });
    await processD1StripeEvent(f.db,{ id:'evt_loss_also_refund',type:'charge.refunded',livemode:false,
      data:{ object:{ id:'ch_loss',payment_intent:'pi_loss',amount_refunded:5000,currency:'thb' } } });
    assert.equal(f.sqlite.prepare('SELECT teacher_debit_satang FROM stripe_refund_teacher_adjustments').get()?.teacher_debit_satang,4000);
    assert.equal(f.sqlite.prepare('SELECT pending_debit_satang FROM stripe_dispute_teacher_adjustments').get()?.pending_debit_satang,4000);
    assert.deepEqual(await getD1TeacherWallet(f.db,'teacher'),{ pendingSatang:0,availableSatang:0 });
    await processD1StripeEvent(f.db,{ ...lost,id:'evt_loss_reinstated',type:'charge.dispute.funds_reinstated',created:200,
      data:{ object:{ ...lost.data.object,status:'won',balance_transactions:[...lost.data.object.balance_transactions,
        { id:'txn_restored',currency:'thb',amount:10000,fee:0,net:10000 }] } } });
    assert.equal(f.sqlite.prepare('SELECT pending_debit_satang FROM stripe_dispute_teacher_adjustments').get()?.pending_debit_satang,0);
    assert.deepEqual(await getD1TeacherWallet(f.db,'teacher'),{ pendingSatang:4000,availableSatang:0 });
  } finally { f.sqlite.close(); }
});

test('confirmed recovery and won dispute restore booking funding only for a new explicit payout request', async () => {
  const f = fixture();
  try {
    const payment = await createD1Payment(f.db,{ bookingId:'booking',parentId:'parent',method:'stripe_checkout',idempotencyKey:'restored:integration:001' });
    assert.ok(payment.payment);
    const id = payment.payment.id;
    f.sqlite.prepare("UPDATE payments SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").run(id);
    await processD1StripeEvent(f.db,{ id:'evt_restore_paid',type:'payment_intent.succeeded',livemode:false,
      data:{ object:{ id:'pi_restore',latest_charge:'ch_restore',amount_received:10000,currency:'thb',metadata:{ application:'tutorfinder',payment_id:id } } } });
    assert.equal((await markD1Attendance(f.db,{ bookingId:'booking',teacherId:'teacher',sessionDate:'2099-01-01',status:'present' })).ok,true);
    f.sqlite.exec(`UPDATE teacher_profiles SET stripe_connect_account_id='acct_teacher' WHERE account_id='teacher';
      INSERT INTO payouts(id,teacher_id,amount_satang,status,payment_provider,bank_name,account_name,account_number)
        VALUES('po_restore','teacher',8000,'processing','stripe','Test bank','Teacher','0000000000');
      INSERT INTO teacher_payout_ledger(id,payout_id,teacher_id,amount_satang,kind) VALUES('hold_restore','po_restore','teacher',8000,'hold');`);
    f.sqlite.prepare(`INSERT INTO stripe_transfer_allocations(id,payout_id,payment_id,account_id,charge_id,amount_satang,livemode)
      VALUES('alloc_restore','po_restore',?,'acct_teacher','ch_restore',8000,0)`).run(id);
    f.sqlite.exec("UPDATE stripe_transfer_allocations SET status='sent',transfer_id='tr_restore' WHERE id='alloc_restore'; UPDATE payouts SET status='paid' WHERE id='po_restore';");
    const debit = { id:'txn_restoreDebit',currency:'thb',amount:-10000,fee:500,net:-10500 };
    const dispute = { id:'evt_restore_lost',type:'charge.dispute.closed',livemode:false,created:100,
      data:{ object:{ id:'du_restore',charge:'ch_restore',payment_intent:'pi_restore',amount:10000,currency:'thb',status:'lost',balance_transactions:[debit] } } };
    await processD1StripeEvent(f.db,dispute);
    const recoveryId = String(f.sqlite.prepare('SELECT id FROM stripe_transfer_recoveries').get()?.id);
    await executeD1StripeReversal(f.db,recoveryId,{ mode:'test',async reverse() {
      return { id:'trr_restore',amount:8000,currency:'thb',transfer:'tr_restore',metadata:{ application:'tutorfinder',recovery_id:recoveryId } };
    } });
    await processD1StripeEvent(f.db,{ ...dispute,id:'evt_restore_won',type:'charge.dispute.funds_reinstated',created:200,
      data:{ object:{ ...dispute.data.object,status:'won',balance_transactions:[debit,
        { id:'txn_restoreCredit',currency:'thb',amount:10000,fee:0,net:10000 }] } } });
    assert.equal((await getD1PayoutSummary(f.db,'teacher')).availableSatang,8000);
    const report = await getD1AdminReconciliationData(f.db);
    assert.equal(report.wallets.find(w => w.teacherId==='teacher')?.availableBalance,80);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM stripe_transfer_allocations').get()?.count,1);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM stripe_transfer_recoveries').get()?.count,1);
    assert.equal(typeof f.sqlite.prepare("SELECT resolved_at FROM stripe_financial_holds WHERE kind='dispute'").get()?.resolved_at,'number');
    assert.equal(f.sqlite.prepare('SELECT available_satang FROM stripe_booking_source_balances').get()?.available_satang,8000);
    f.sqlite.exec(`INSERT INTO accounts(id,email,display_name,role) VALUES('admin','admin@example.test','Admin','admin');
      UPDATE teacher_profiles SET kyc_status='verified' WHERE account_id='teacher';
      INSERT INTO payouts(id,teacher_id,amount_satang,bank_name,account_name,account_number)
        VALUES('po_restored_new','teacher',8000,'Test bank','Teacher','0000000000');
      INSERT INTO teacher_payout_ledger(id,payout_id,teacher_id,amount_satang,kind)
        VALUES('hold_restored_new','po_restored_new','teacher',8000,'hold');`);
    const priorEnabled=process.env.STRIPE_CONNECT_ENABLED;
    const priorKey=process.env.STRIPE_SECRET_KEY;
    try {
      process.env.STRIPE_CONNECT_ENABLED='true';process.env.STRIPE_SECRET_KEY='sk_test_restored_fixture';
      const jobs=await queueD1StripePayout(f.db,'po_restored_new','admin');
      assert.equal(jobs.length,1);
      assert.equal(jobs[0].amountSatang,8000);
      assert.equal(f.sqlite.prepare('SELECT available_satang FROM stripe_booking_source_balances').get()?.available_satang,0);
      assert.deepEqual(await queueD1StripePayout(f.db,'po_restored_new','admin'),jobs);
      let creates=0;
      await executeD1StripeTransfer(f.db,jobs[0].id,{mode:'test',async accountReady(){return true;},async createTransfer(){
        creates++;
        return {id:'tr_restorednew',amount:8000,currency:'thb',livemode:false,destination:'acct_teacher',source_transaction:'ch_restore',
          metadata:{application:'tutorfinder',allocation_id:jobs[0].id}};
      }});
      assert.equal(creates,1);
      assert.equal((await getD1PayoutSummary(f.db,'teacher')).availableSatang,0);
      f.sqlite.exec(`INSERT INTO payouts(id,teacher_id,amount_satang,bank_name,account_name,account_number)
        VALUES('po_restored_over','teacher',1,'Test bank','Teacher','0000000000');`);
      await assert.rejects(queueD1StripePayout(f.db,'po_restored_over','admin'),/insufficient_stripe_funded_balance/);
      await processD1StripeEvent(f.db,{...dispute,id:'evt_restore_lost_again',created:300,data:{object:{...dispute.data.object,
        id:'du_restoreAgain',balance_transactions:[{id:'txn_restoreAgain',currency:'thb',amount:-10000,fee:0,net:-10000}]}}});
      assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM stripe_transfer_recoveries').get()?.n,2);
      assert.equal(f.sqlite.prepare("SELECT sum(amount_satang) AS n FROM stripe_transfer_recoveries WHERE status='queued'").get()?.n,8000);
    } finally {
      if(priorEnabled===undefined) delete process.env.STRIPE_CONNECT_ENABLED;else process.env.STRIPE_CONNECT_ENABLED=priorEnabled;
      if(priorKey===undefined) delete process.env.STRIPE_SECRET_KEY;else process.env.STRIPE_SECRET_KEY=priorKey;
    }
  } finally { f.sqlite.close(); }
});

test('partial cancellation freezes retained settlement only after provider refund proofs are complete', async () => {
  const f = fixture();
  try {
    const payment = await createD1Payment(f.db,{ bookingId:'booking',parentId:'parent',method:'stripe_checkout',idempotencyKey:'retain:integration:001' });
    assert.ok(payment.payment);
    const id = payment.payment.id;
    f.sqlite.prepare("UPDATE payments SET payment_provider='stripe',stripe_livemode=0 WHERE id=?").run(id);
    await processD1StripeEvent(f.db,{ id:'evt_retain_paid',type:'payment_intent.succeeded',livemode:false,
      data:{ object:{ id:'pi_retain',latest_charge:'ch_retain',amount_received:10000,currency:'thb',metadata:{application:'tutorfinder',payment_id:id} } } });
    await queueD1StripeCancellationRefund(f.db,{ paymentId:id,bookingId:'booking',actorId:'parent',actorRole:'parent',totalRefundSatang:5000,note:null });
    assert.equal(f.sqlite.prepare('SELECT count(*) AS count FROM stripe_cancellation_settlements').get()?.count,0);
    const requestId = String(f.sqlite.prepare('SELECT id FROM stripe_refund_requests').get()?.id);
    await executeD1StripeRefund(f.db,requestId,{ mode:'test',async create() {
      return { id:'re_retain',amount:5000,currency:'thb',status:'succeeded',payment_intent:'pi_retain',
        metadata:{application:'tutorfinder',refund_request_id:requestId} };
    },async retrieve() { throw new Error('Unexpected retrieval'); } });
    assert.equal(f.sqlite.prepare('SELECT count(*) AS count FROM stripe_cancellation_settlements').get()?.count,0);
    const refund = { id:'evt_retain_refunded',type:'charge.refunded',livemode:false,
      data:{ object:{ id:'ch_retain',payment_intent:'pi_retain',amount_refunded:5000,currency:'thb' } } };
    await processD1StripeEvent(f.db,refund);
    await processD1StripeEvent(f.db,{...refund,id:'evt_retain_refunded_again'});
    const retained = f.sqlite.prepare('SELECT * FROM stripe_cancellation_settlements').get();
    assert.equal(retained?.status,'released');
    assert.equal(retained?.retained_gross_satang,4000);
    assert.equal(retained?.payout_amount_satang,4000);
    assert.equal(retained?.cash_payout_cap_satang,4000);
    const taxRecord=(await getD1TeacherTaxRecords(f.db,'teacher'))[0];
    assert.equal(taxRecord.netSatang,4000);
    assert.equal(taxRecord.taxSatang,retained?.tax_withheld_satang);
    assert.equal(taxRecord.payoutSatang,retained?.payout_amount_satang);
    assert.equal(f.sqlite.prepare('SELECT count(*) AS count FROM stripe_cancellation_settlements').get()?.count,1);
    assert.throws(() => f.sqlite.exec('UPDATE stripe_cancellation_settlements SET payout_amount_satang=3999'),/immutable_cancellation_settlement/);
    assert.equal(typeof f.sqlite.prepare("SELECT resolved_at FROM stripe_financial_holds WHERE kind='refund'").get()?.resolved_at,'number');
    assert.equal(f.sqlite.prepare("SELECT count(*) AS count FROM wallet_ledger WHERE kind='escrow_release'").get()?.count,2);
    assert.deepEqual(await getD1TeacherWallet(f.db,'teacher'),{ pendingSatang:0,availableSatang:4000 });
    const report = await getD1AdminReconciliationData(f.db);
    assert.equal(report.wallets.find(w => w.teacherId==='teacher')?.pendingBalance,0);
    assert.equal(report.wallets.find(w => w.teacherId==='teacher')?.availableBalance,40);
    f.sqlite.exec(`UPDATE teacher_profiles SET stripe_connect_account_id='acct_retained' WHERE account_id='teacher';
      INSERT INTO payouts(id,teacher_id,amount_satang,status,payment_provider,bank_name,account_name,account_number)
        VALUES('po_retained','teacher',4000,'processing','stripe','Test bank','Teacher','0000000000');`);
    f.sqlite.prepare(`INSERT INTO stripe_transfer_allocations(id,payout_id,payment_id,account_id,charge_id,amount_satang,livemode)
      VALUES('alloc_retained','po_retained',?,'acct_retained','ch_retain',4000,0)`).run(id);
    assert.equal(f.sqlite.prepare('SELECT amount_satang FROM stripe_transfer_allocations').get()?.amount_satang,4000);
    // Additional confirmed cash loss uses the now released retained entitlement.
    f.sqlite.prepare('UPDATE payments SET refund_amount_satang=7500 WHERE id=?').run(id);
    await reconcileD1RetainedCancellationLoss(f.db,id);
    await reconcileD1RetainedCancellationLoss(f.db,id);
    assert.equal(f.sqlite.prepare('SELECT refund_debit_satang FROM stripe_cancellation_loss_adjustments').get()?.refund_debit_satang,2000);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS count FROM stripe_cancellation_loss_adjustments').get()?.count,1);
    assert.equal(f.sqlite.prepare('SELECT teacher_debit_satang FROM stripe_refund_teacher_adjustments').get()?.teacher_debit_satang,4000);
    assert.deepEqual(await getD1TeacherWallet(f.db,'teacher'),{ pendingSatang:0,availableSatang:2000 });
  } finally { f.sqlite.close(); }
});



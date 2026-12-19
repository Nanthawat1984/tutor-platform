import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { issueD1Session } from '../src/lib/auth/d1-session.ts';
import {reviewD1Teacher} from '../src/lib/catalog/review-teacher.ts';
import config from '../cloudflare.config.ts';

// Run from the repository root after pnpm run build:vinext.
const requireFromPlugin = createRequire(import.meta.resolve('@cloudflare/vite-plugin'));
const { Miniflare } = requireFromPlugin('miniflare');
const bundle = resolve('.cloudflare/output/v1/workers/default/bundle');
const modules = Object.fromEntries(readdirSync(bundle, { recursive: true })
  .filter((file) => file.endsWith('.js'))
  .map((file) => [file.replaceAll('\\', '/'), {
    type: 'esm',
    contents: readFileSync(join(bundle, file), 'utf8'),
  }]));

const { name, compatibilityDate, compatibilityFlags, env } = config.worker;
const runtime = new Miniflare({ workers: [{ config: {
  name,
  compatibilityDate,
  compatibilityFlags,
  env: { DB: env.DB, PRIVATE_FILES: env.PRIVATE_FILES },
  manifest: { mainModule: 'index.js', modules },
} }] });

try {
  const db = await runtime.getD1Database('DB');
  const files = await runtime.getR2Bucket('PRIVATE_FILES');
  for (const file of readdirSync('cloudflare/migrations').filter((name) => name.endsWith('.sql')).sort()) {
    const sql = readFileSync(join('cloudflare/migrations', file), 'utf8');
    const statements = sql.split(/;\s*(?=CREATE\b|ALTER\b|$)/i).map((part) => part.trim()).filter(Boolean);
    await db.batch(statements.map((part) => db.prepare(part)));
  }
  await db.batch([
    db.prepare("INSERT INTO accounts (id, email, display_name, role) VALUES ('admin', 'admin@example.test', 'Admin', 'admin')"),
    db.prepare("INSERT INTO accounts (id, email, display_name, role) VALUES ('teacher', 'teacher@example.test', 'Teacher', 'teacher')"),
    db.prepare("INSERT INTO accounts (id, email, display_name, role) VALUES ('parent', 'parent@example.test', 'Parent', 'parent')"),
    db.prepare("UPDATE teacher_profiles SET is_active=1,is_approved=1,kyc_status='verified',payout_bank_name='Bank',payout_account_name='Teacher',payout_account_number='1234567890' WHERE account_id='teacher'"),
    db.prepare("INSERT OR IGNORE INTO subjects (id, name, is_active) VALUES ('math', 'Math', 1)"),
    db.prepare("INSERT INTO courses (id, teacher_id, subject_id, title, level, format, price_satang, duration_minutes, is_active) VALUES ('course', 'teacher', 'math', 'Math', 'primary', 'online', 50000, 60, 1)"),
    db.prepare("INSERT INTO students (id, parent_id, name, level) VALUES ('student', 'parent', 'Student', 'primary')"),
    db.prepare("INSERT INTO packages (id, teacher_id, course_id, title, sessions_total, price_satang) VALUES ('pkg', 'teacher', 'course', 'Math Pack', 2, 80000)"),
    db.prepare("INSERT INTO packages (id, teacher_id, course_id, title, sessions_total, price_satang) VALUES ('seed_pkg', 'teacher', 'course', 'Existing Math Pack', 2, 80000)"),
    db.prepare("INSERT INTO package_purchases (id, package_id, parent_id, teacher_id, course_id, student_id, sessions_total, sessions_remaining, amount_satang, net_amount_satang, status) VALUES ('purchase', 'seed_pkg', 'parent', 'teacher', 'course', 'student', 2, 2, 80000, 64000, 'active')"),
    db.prepare("INSERT INTO schedules (id, course_id, teacher_id, day_of_week, start_time, end_time, start_date) VALUES ('schedule', 'course', 'teacher', CAST(strftime('%w', '2099-12-03') AS INTEGER), '16:00', '18:00', '2026-12-01')"),
    db.prepare("INSERT INTO teacher_review_documents (teacher_id, kind, object_key) VALUES ('teacher', 'id_card', 'kyc/id-card.pdf'), ('teacher', 'bank_book', 'kyc/bank-book.pdf')"),
  ]);
  await files.put('kyc/id-card.pdf', '%PDF-id-card');
  await files.put('kyc/bank-book.pdf', '%PDF-bank-book');

  const adminSession = await issueD1Session(db, 'admin');
  const teacherSession = await issueD1Session(db, 'teacher');
  const parentSession = await issueD1Session(db, 'parent');
  assert.ok(adminSession && teacherSession && parentSession);
  const cookie = '__session=' + adminSession.token;
  const listing = await runtime.dispatchFetch('http://localhost/admin/teachers', { headers: { cookie } });
  assert.equal(listing.status, 200);
  assert.match(await listing.text(), /Teacher/);

  const detail = await runtime.dispatchFetch('http://localhost/admin/teachers/teacher', { headers: { cookie } });
  assert.equal(detail.status, 200);
  const detailHtml = await detail.text();
  assert.match(detailHtml, /ดาวน์โหลดบัตรประชาชน/);
  assert.match(detailHtml, /name="version"/);
  assert.match(detailHtml, /name="decision"/);

  const document = await runtime.dispatchFetch('http://localhost/api/admin/teachers/teacher/documents/id-card', {
    headers: { cookie },
  });
  assert.equal(document.status, 200);
  assert.equal(document.headers.get('cache-control'), 'private, no-store');
  assert.equal(await document.text(), '%PDF-id-card');
  // Uploading review documents intentionally resets approval; use the same
  // reviewed-document guard as the admin workflow before attempting a booking.
  assert.equal(await reviewD1Teacher(db,'admin',{teacherId:'teacher',decision:'approved',note:'Local reviewed fixture'},
    {idCard:'kyc/id-card.pdf',bankBook:'kyc/bank-book.pdf'}),true);

  const bookingBody = JSON.stringify({
    courseId: 'course',
    studentId: 'student',
    bookingDate: '2099-12-03',
    startTime: '16:00',
    endTime: '17:00',
  });
  const bookingResponse = await runtime.dispatchFetch('http://localhost/api/bookings', {
    method: 'POST',
    body: bookingBody,
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost',
      cookie: '__session=' + parentSession.token,
    },
  });
  if (bookingResponse.status !== 201) throw new Error(await bookingResponse.text());
  const createdBooking = await bookingResponse.json();
  const paymentBody = JSON.stringify({ bookingId: createdBooking.booking.id, method: 'promptpay' });
  const paymentResponse = await runtime.dispatchFetch('http://localhost/api/payments/initiate', {
    method: 'POST',
    body: paymentBody,
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost',
      cookie: '__session=' + parentSession.token,
    },
  });
  if (paymentResponse.status !== 200) throw new Error(await paymentResponse.text());
  const payment = await paymentResponse.json();
  assert.equal(payment.amountSatang, 50000);
  const paymentPage = await runtime.dispatchFetch('http://localhost/bookings/' + createdBooking.booking.id + '/payment', {
    headers: { cookie: '__session=' + parentSession.token },
  });
  assert.equal(paymentPage.status, 200);
  const paymentHtml = await paymentPage.text();
  assert.match(paymentHtml, /ชำระเงิน/);
  assert.match(paymentHtml, /Math/);
  const confirmResponse = await runtime.dispatchFetch('http://localhost/api/payments/confirm', {
    method: 'POST',
    body: JSON.stringify({ paymentId: payment.paymentId }),
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost',
      cookie: '__session=' + parentSession.token,
    },
  });
  if (confirmResponse.status !== 200) throw new Error(await confirmResponse.text());
  assert.equal((await confirmResponse.json()).ok, true);
  const credits = await runtime.dispatchFetch('http://localhost/api/packages/credits', {
    headers: { cookie: '__session=' + parentSession.token },
  });
  assert.equal(credits.status, 200);
  assert.equal((await credits.json()).items[0].sessionsRemaining, 2);
  const creditBooking = await runtime.dispatchFetch('http://localhost/api/packages/credits', {
    method: 'POST',
    body: JSON.stringify({
      purchaseId: 'purchase',
      studentId: 'student',
      slot: { date: '2099-12-10', startTime: '17:00', endTime: '18:00' },
    }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(creditBooking.status, 200);
  const creditBookingData = await creditBooking.json();
  assert.equal(creditBookingData.remaining, 1);
  const notifications = await runtime.dispatchFetch('http://localhost/api/notifications', {
    headers: { cookie: '__session=' + parentSession.token },
  });
  assert.equal(notifications.status, 200);
  const notificationData = await notifications.json();
  assert.equal(notificationData.unreadCount >= 1, true);
  assert.equal(notificationData.items.some((item) => item.type === 'package'), true);
  const notificationId = notificationData.items.find((item) => item.type === 'package').id;
  const markNotification = await runtime.dispatchFetch('http://localhost/api/notifications', {
    method: 'POST',
    body: JSON.stringify({ action: 'read', id: notificationId }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(markNotification.status, 200);
  const creditAttendance = await runtime.dispatchFetch('http://localhost/api/attendance', {
    method: 'POST',
    body: JSON.stringify({ bookingId: creditBookingData.bookingId, sessionDate: '2099-12-10', status: 'present' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + teacherSession.token },
  });
  assert.equal(creditAttendance.status, 200);
  assert.equal((await db.prepare('SELECT released_sessions FROM package_purchases WHERE id = ?').bind('purchase').first()).released_sessions, 1);
  const payout = await runtime.dispatchFetch('http://localhost/api/payouts', {
    method: 'POST',
    body: JSON.stringify({ amountSatang: 1000 }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + teacherSession.token },
  });
  assert.equal(payout.status, 201);
  const payoutData = await payout.json();
  assert.ok(payoutData.payoutId);
  const payoutList = await runtime.dispatchFetch('http://localhost/api/payouts', {
    headers: { cookie: '__session=' + teacherSession.token },
  });
  assert.equal(payoutList.status, 200);
  assert.equal((await payoutList.json()).payouts.length >= 1, true);
  const withoutSlip=await runtime.dispatchFetch('http://localhost/api/admin/payouts/'+payoutData.payoutId+'/review',{
    method:'POST',body:JSON.stringify({decision:'approve'}),
    headers:{'Content-Type':'application/json',Origin:'http://localhost',cookie:'__session='+adminSession.token},
  });
  assert.equal(withoutSlip.status,409);
  const payoutSlipForm=new FormData();
  payoutSlipForm.set('payoutId',payoutData.payoutId);
  payoutSlipForm.set('file',new File(['%PDF-local-payout-fixture'],'fixture.pdf',{type:'application/pdf'}));
  const payoutSlipRequest=new Request('http://localhost',{method:'POST',body:payoutSlipForm});
  const attachSlip=await runtime.dispatchFetch('http://localhost/api/admin/payout-slip',{
    method:'POST',body:await payoutSlipRequest.arrayBuffer(),headers:{'Content-Type':payoutSlipRequest.headers.get('Content-Type'),Origin:'http://localhost',cookie:'__session='+adminSession.token},
  });
  assert.equal(attachSlip.status,201,await attachSlip.text());
  const payoutReview = await runtime.dispatchFetch('http://localhost/api/admin/payouts/' + payoutData.payoutId + '/review', {
    method: 'POST',
    body: JSON.stringify({ decision: 'approve', note: 'Admin paid' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + adminSession.token },
  });
  assert.equal(payoutReview.status, 200);
  assert.equal((await db.prepare('SELECT status FROM payouts WHERE id = ?').bind(payoutData.payoutId).first()).status, 'paid');
  const duplicatePayoutReview = await runtime.dispatchFetch('http://localhost/api/admin/payouts/' + payoutData.payoutId + '/review', {
    method: 'POST',
    body: JSON.stringify({ decision: 'approve' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + adminSession.token },
  });
  assert.equal(duplicatePayoutReview.status, 409);
  const packageSchema = await db.prepare('PRAGMA table_info(package_payments)').all();
  if (!packageSchema.results?.some((column) => column.name === 'purchase_id')) throw new Error('package_payments schema missing purchase_id: ' + JSON.stringify(packageSchema));
  const purchaseSchema = await db.prepare('PRAGMA table_info(package_purchases)').all();
  if (!purchaseSchema.results?.some((column) => column.name === 'payment_id')) throw new Error('package_purchases schema missing payment_id: ' + JSON.stringify(purchaseSchema));
  await db.prepare('SELECT id, purchase_id FROM package_payments WHERE idempotency_key = ?').bind('package-smoke-20261203').first();
  const packagePurchaseResponse = await runtime.dispatchFetch('http://localhost/api/packages/purchase', {
    method: 'POST',
    body: JSON.stringify({ packageId: 'pkg', studentId: 'student', method: 'promptpay', idempotencyKey: 'package-smoke-20261203' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  if (packagePurchaseResponse.status !== 200) throw new Error(await packagePurchaseResponse.text());
  const packagePurchase = await packagePurchaseResponse.json();
  const packageConfirm = await runtime.dispatchFetch('http://localhost/api/payments/confirm', {
    method: 'POST',
    body: JSON.stringify({ paymentId: packagePurchase.paymentId }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(packageConfirm.status, 200);
  assert.equal((await packageConfirm.json()).purchaseId, packagePurchase.purchaseId);
  const duplicateConfirm = await runtime.dispatchFetch('http://localhost/api/payments/confirm', {
    method: 'POST',
    body: JSON.stringify({ paymentId: payment.paymentId }),
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost',
      cookie: '__session=' + parentSession.token,
    },
  });
  assert.equal(duplicateConfirm.status, 200);
  assert.equal((await duplicateConfirm.json()).duplicate, true);
  const transferBooking = await runtime.dispatchFetch('http://localhost/api/bookings', {
    method: 'POST',
    body: JSON.stringify({ courseId: 'course', studentId: 'student', bookingDate: '2099-12-03', startTime: '17:00', endTime: '18:00' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(transferBooking.status, 201);
  const transferBookingData = await transferBooking.json();
  const transferPaymentResponse = await runtime.dispatchFetch('http://localhost/api/payments/initiate', {
    method: 'POST',
    body: JSON.stringify({ bookingId: transferBookingData.booking.id, method: 'bank_transfer' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(transferPaymentResponse.status, 200);
  const transferPayment = await transferPaymentResponse.json();
  assert.equal(transferPayment.bankDetails.accountName.length > 0, true);
  const slipForm = new FormData();
  slipForm.append('bookingId', transferBookingData.booking.id);
  slipForm.append('file', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'slip.png', { type: 'image/png' }));
  const slipRequest = new Request('http://localhost', { method: 'POST', body: slipForm });
  const slipBody = await slipRequest.arrayBuffer();
  const slipResponse = await runtime.dispatchFetch('http://localhost/api/payments/upload-slip', {
    method: 'POST',
    body: slipBody,
    headers: { 'Content-Type': slipRequest.headers.get('Content-Type'), Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  if (slipResponse.status !== 201) throw new Error(await slipResponse.text());
  const slip = await slipResponse.json();
  assert.match(slip.path, /payment-slips/);
  const transferConfirm = await runtime.dispatchFetch('http://localhost/api/payments/confirm', {
    method: 'POST',
    body: JSON.stringify({ paymentId: transferPayment.paymentId }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(transferConfirm.status, 202);
  assert.equal((await transferConfirm.json()).awaitingReview, true);
  const paymentReviewPage = await runtime.dispatchFetch('http://localhost/admin/payments?status=awaiting_review', {
    headers: { cookie: '__session=' + adminSession.token },
  });
  assert.equal(paymentReviewPage.status, 200);
  const paymentReviewHtml = await paymentReviewPage.text();
  assert.match(paymentReviewHtml, /เปิดสลิป/);
  assert.match(paymentReviewHtml, /awaiting_review/);
  const adminReview = await runtime.dispatchFetch('http://localhost/api/admin/payments/' + transferPayment.paymentId + '/review', {
    method: 'POST',
    body: JSON.stringify({ decision: 'approve', note: 'Slip verified' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + adminSession.token },
  });
  assert.equal(adminReview.status, 200, await adminReview.text());
  assert.equal((await db.prepare('SELECT status FROM payments WHERE id = ?').bind(transferPayment.paymentId).first()).status, 'paid');
  const futureBookingResponse = await runtime.dispatchFetch('http://localhost/api/bookings', {
    method: 'POST',
    body: JSON.stringify({ courseId: 'course', studentId: 'student', bookingDate: '2099-12-10', startTime: '16:00', endTime: '17:00' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(futureBookingResponse.status, 201);
  const futureBooking = await futureBookingResponse.json();
  const futurePaymentResponse = await runtime.dispatchFetch('http://localhost/api/payments/initiate', {
    method: 'POST',
    body: JSON.stringify({ bookingId: futureBooking.booking.id, method: 'promptpay' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  const futurePayment = await futurePaymentResponse.json();
  const futureConfirm = await runtime.dispatchFetch('http://localhost/api/payments/confirm', {
    method: 'POST',
    body: JSON.stringify({ paymentId: futurePayment.paymentId }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(futureConfirm.status, 200);
  const cancelResponse = await runtime.dispatchFetch('http://localhost/api/bookings/' + futureBooking.booking.id + '/cancel', {
    method: 'POST',
    body: JSON.stringify({ reason: 'ทดสอบยกเลิก' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(cancelResponse.status, 200);
  assert.equal((await cancelResponse.json()).refundedSatang, 50000);
  assert.equal((await db.prepare('SELECT status FROM payments WHERE id = ?').bind(futurePayment.paymentId).first()).status, 'refunded');
  const duplicateCancel = await runtime.dispatchFetch('http://localhost/api/bookings/' + futureBooking.booking.id + '/cancel', {
    method: 'POST',
    body: JSON.stringify({ reason: 'ซ้ำ' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(duplicateCancel.status, 409);
  const disputeResponse = await runtime.dispatchFetch('http://localhost/api/bookings/' + createdBooking.booking.id + '/dispute', {
    method: 'PUT',
    body: JSON.stringify({ reason: 'ไม่เห็นด้วยกับผลการเรียน', note: 'ทดสอบ dispute' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(disputeResponse.status, 200);
  const duplicateDispute = await runtime.dispatchFetch('http://localhost/api/bookings/' + createdBooking.booking.id + '/dispute', {
    method: 'PUT',
    body: JSON.stringify({ reason: 'ซ้ำ' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  assert.equal(duplicateDispute.status, 409);
  const disputePage = await runtime.dispatchFetch('http://localhost/admin/disputes', {
    headers: { cookie: '__session=' + adminSession.token },
  });
  assert.equal(disputePage.status, 200);
  const disputeHtml = await disputePage.text();
  assert.match(disputeHtml, /คืน 50%/);
  assert.match(disputeHtml, /ไม่คืนเงิน/);
  const resolveDispute = await runtime.dispatchFetch('http://localhost/api/admin/bookings/' + createdBooking.booking.id + '/dispute', {
    method: 'POST',
    body: JSON.stringify({ outcome: 'refund_half', note: 'Admin decision' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + adminSession.token },
  });
  assert.equal(resolveDispute.status, 200);
  assert.equal((await resolveDispute.json()).refundedSatang, 25000);
  assert.equal((await db.prepare('SELECT dispute_status FROM bookings WHERE id = ?').bind(createdBooking.booking.id).first()).dispute_status, 'resolved');
  const duplicateResolve = await runtime.dispatchFetch('http://localhost/api/admin/bookings/' + createdBooking.booking.id + '/dispute', {
    method: 'POST',
    body: JSON.stringify({ outcome: 'no_refund' }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + adminSession.token },
  });
  assert.equal(duplicateResolve.status, 409);
  const recurring = await runtime.dispatchFetch('http://localhost/api/bookings/recurring', {
    method: 'POST',
    body: JSON.stringify({ courseId: 'course', studentId: 'student', dates: [{ date: '2099-12-03', startTime: '16:00', endTime: '17:00' }] }),
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost', cookie: '__session=' + parentSession.token },
  });
  if (recurring.status !== 200) throw new Error(await recurring.text());
  const recurringData = await recurring.json();
  assert.deepEqual(recurringData.created, []);
  assert.equal(recurringData.skipped[0].reason, 'slot_unavailable');
  const bookingPage = await runtime.dispatchFetch('http://localhost/bookings/new?course_id=course', {
    headers: { cookie: '__session=' + parentSession.token },
  });
  assert.equal(bookingPage.status, 200);
  const bookingHtml = await bookingPage.text();
  assert.match(bookingHtml, /Math/);
  assert.match(bookingHtml, /Student/);
  assert.match(bookingHtml, /16:00/);
  const samePaymentResponse = await runtime.dispatchFetch('http://localhost/api/payments/initiate', {
    method: 'POST',
    body: paymentBody,
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost',
      cookie: '__session=' + parentSession.token,
    },
  });
  assert.equal(samePaymentResponse.status, 200);
  assert.equal((await samePaymentResponse.json()).paymentId, payment.paymentId);
  const wrongOrigin = await runtime.dispatchFetch('http://localhost/api/bookings', {
    method: 'POST',
    body: bookingBody,
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example', cookie: '__session=' + parentSession.token },
  });
  assert.equal(wrongOrigin.status, 403);

  const anonymous = await runtime.dispatchFetch('http://localhost/admin/teachers', { redirect: 'manual' });
  assert.equal(anonymous.status, 307);
  assert.match(anonymous.headers.get('location'), /^\/login/);
  const teacherAccess = await runtime.dispatchFetch('http://localhost/admin/teachers', {
    redirect: 'manual',
    headers: { cookie: '__session=' + teacherSession.token },
  });
  assert.equal(teacherAccess.status, 307);
  assert.match(teacherAccess.headers.get('location'), /dashboard/);
  console.log('Authenticated built Worker Admin review, private documents, booking API and idempotent payment API passed');
} finally {
  await runtime.dispose();
}


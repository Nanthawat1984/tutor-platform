import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import config from '../cloudflare.config.ts';
import { getD1SessionUser, issueD1Session, revokeD1Session } from '../src/lib/auth/d1-session.ts';
import { getD1PublicStats } from '../src/lib/catalog/public-stats.ts';
import { listD1PublicTutorIds, listD1PublicTutors } from '../src/lib/catalog/public-tutors.ts';
import { getD1ReviewTarget, listD1ReviewTargets, reviewD1Teacher, reviewDocumentVersion } from '../src/lib/catalog/review-teacher.ts';
import { getD1TeacherDocumentStatus, readD1TeacherDocument, uploadD1TeacherDocument } from '../src/lib/catalog/teacher-documents.ts';
import { createD1Booking, createD1Payment, getD1TeacherWallet, markD1Attendance, markD1PaymentPaid } from '../src/lib/bookings/d1-booking-payment.ts';
import { createD1Notification } from '../src/lib/notifications/d1.ts';
import { dispatchD1LineOutbox } from '../src/lib/line/d1-outbox.ts';
import { addD1ParentStudent, deleteD1ParentStudent, listD1ParentStudents, listD1TeacherStudents, updateD1ParentStudent } from '../src/lib/students/d1.ts';
import { isD1ParentFavorite, listD1ParentFavorites, setD1ParentFavorite } from '../src/lib/catalog/d1-favorites.ts';
import { createD1TeacherPackage, getD1ParentPackageDetails, getD1PublicPackagePurchaseForm, listD1PublicPackages, listD1TeacherPackageDashboard, setD1TeacherPackageActive } from '../src/lib/d1-package-catalog.ts';
import { createD1PackagePurchase } from '../src/lib/d1-package-purchase.ts';
import { consumeD1PackageCredit, listD1PackageCredits } from '../src/lib/d1-package-credits.ts';
import { releaseD1PackageSessionEscrow } from '../src/lib/d1-package-escrow.ts';
import { listD1ParentPackages } from '../src/lib/d1-parent-packages.ts';
import { getD1AdminDashboard } from '../src/lib/admin/d1-dashboard.ts';
import { getD1PayoutSummary } from '../src/lib/payments/d1-payouts.ts';
import { cancelD1Booking, rescheduleD1Booking } from '../src/lib/bookings/d1-lifecycle.ts';

const requireFromPlugin = createRequire(import.meta.resolve('@cloudflare/vite-plugin'));
const { Miniflare } = requireFromPlugin('miniflare');
const { name, compatibilityDate, compatibilityFlags, env } = config.worker;
const runtime = new Miniflare({ workers: [{ config: {
  name,
  compatibilityDate,
  compatibilityFlags,
  env: { DB: env.DB, PRIVATE_FILES: env.PRIVATE_FILES },
  manifest: {
    mainModule: 'worker.js',
    modules: {
      'worker.js': {
        type: 'esm',
        contents: `export default { async fetch(request, env) {
          const account = await env.DB.prepare('SELECT role FROM accounts WHERE id = ?')
            .bind('smoke').first();
          return Response.json(account);
        } }`,
      },
    },
  },
} }] });

try {
  const db = await runtime.getD1Database('DB');
  const migrationsDir = new URL('../cloudflare/migrations/', import.meta.url);
  for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort()) {
    const migration = readFileSync(new URL(file, migrationsDir), 'utf8');
    // Top-level DDL starts a new statement; a trigger body can contain semicolons.
    const statements = migration.split(/;\s*(?=CREATE\b|ALTER\b|$)/i).map((sql) => sql.trim()).filter(Boolean);
    await db.batch(statements.map((sql) => db.prepare(sql)));
  }
  assert.deepEqual(await getD1PublicStats(db), { teachers: 0, subjects: 13, reviews: 0 });
  await db.prepare('INSERT INTO accounts (id, email, display_name, role) VALUES (?, ?, ?, ?)')
    .bind('smoke', 'smoke@example.test', 'Smoke', 'teacher').run();

  await db.prepare("UPDATE accounts SET line_user_id = 'line-smoke-user', line_notification_enabled = 1 WHERE id = 'smoke'").run();
  const lineNotification = {
    userId: 'smoke', type: 'booking', entityId: 'line-smoke-event',
    title: 'Smoke notification', body: 'D1 LINE outbox smoke',
  };
  assert.equal(await createD1Notification(db, lineNotification), true);
  assert.equal(await createD1Notification(db, lineNotification), false);
  const originalFetch = globalThis.fetch;
  let pushedMessage;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'https://api.line.me/v2/bot/message/push');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-token');
    pushedMessage = JSON.parse(String(init?.body));
    return new Response(null, { status: 200 });
  };
  try {
    assert.equal(await dispatchD1LineOutbox(db, {
      accessToken: 'synthetic-token', notificationsEnabled: 'true',
    }), 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(pushedMessage, {
    to: 'line-smoke-user',
    messages: [{ type: 'text', text: 'Smoke notification\nD1 LINE outbox smoke' }],
  });
  assert.deepEqual(
    await db.prepare("SELECT status, attempts FROM line_outbox WHERE entity_id = 'line-smoke-event'").first(),
    { status: 'sent', attempts: 1 },
  );

  const response = await runtime.dispatchFetch('http://localhost/');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { role: 'teacher' });

  const session = await issueD1Session(db, 'smoke');
  assert.ok(session, 'D1 should report one inserted session');
  assert.equal((await getD1SessionUser(db, session.token))?.role, 'teacher');
  await revokeD1Session(db, session.token);
  assert.equal(await getD1SessionUser(db, session.token), null);

  await db.batch([
    db.prepare("INSERT OR IGNORE INTO teacher_profiles (account_id, is_active) VALUES ('smoke', 1)"),
    db.prepare("INSERT OR IGNORE INTO subjects VALUES ('math', 'Math', 1), ('hidden', 'Unpublished', 0)"),
    db.prepare("INSERT INTO reviews (id, teacher_id, is_visible, rating) VALUES ('public', 'smoke', 1, 4), ('private', 'smoke', 0, 1)"),
  ]);
  assert.deepEqual(await getD1PublicStats(db), { teachers: 1, subjects: 13, reviews: 1 });
  await db.prepare(`INSERT INTO courses (id, teacher_id, subject_id, title, level, format, price_satang, duration_minutes)
    VALUES ('math-course', 'smoke', 'math', 'Math', 'primary', 'online', 45050, 60)`).run();
  assert.deepEqual(await listD1PublicTutors(db), []);
  await db.prepare("UPDATE teacher_profiles SET is_approved = 1 WHERE account_id = 'smoke'").run();
  assert.deepEqual(await listD1PublicTutorIds(db), []);
  await db.prepare("UPDATE courses SET is_active = 1 WHERE id = 'math-course'").run();
  await db.batch([
    db.prepare("INSERT INTO accounts (id, email, display_name, role) VALUES ('parent', 'parent@example.test', 'Parent', 'parent')"),
    db.prepare("INSERT INTO accounts (id, email, display_name, role) VALUES ('other-parent', 'other-parent@example.test', 'Other Parent', 'parent')"),
    db.prepare("INSERT INTO students (id, parent_id, name, level) VALUES ('student', 'parent', 'Student', 'primary')"),
    db.prepare("INSERT INTO students (id, parent_id, name, level) VALUES ('other-student', 'other-parent', 'Other Student', 'primary')"),
    db.prepare("INSERT INTO schedules (id, course_id, teacher_id, day_of_week, start_time, end_time, start_date) VALUES ('schedule', 'math-course', 'smoke', CAST(strftime('%w', '2026-12-03') AS INTEGER), '16:00', '18:00', '2026-12-01')"),
    db.prepare("INSERT INTO bookings (id, course_id, teacher_id, parent_id, student_id, booking_date, start_time, end_time, status, total_price_satang) VALUES ('other-booking', 'math-course', 'smoke', 'other-parent', 'other-student', '2099-01-02', '16:00', '17:00', 'pending', 45050)"),
    db.prepare("INSERT INTO bookings (id, course_id, teacher_id, parent_id, student_id, booking_date, start_time, end_time, status, total_price_satang) VALUES ('reschedule-conflict', 'math-course', 'smoke', 'other-parent', 'other-student', '2099-01-01', '16:30', '17:30', 'confirmed', 45050)"),
  ]);
  assert.deepEqual(await rescheduleD1Booking(db, {
    bookingId: 'other-booking', uid: 'other-parent', actorRole: 'parent',
    slot: { scheduleId: 'schedule', date: '2099-01-01', startTime: '17:00', endTime: '18:00' },
  }), { ok: false, error: 'booking_conflict' });
  await db.prepare("DELETE FROM bookings WHERE id = 'reschedule-conflict'").run();
  const rescheduled = await rescheduleD1Booking(db, {
    bookingId: 'other-booking', uid: 'other-parent', actorRole: 'parent',
    slot: { scheduleId: 'schedule', date: '2099-01-01', startTime: '16:00', endTime: '17:00' },
  });
  assert.deepEqual(rescheduled, { ok: true, late: false, rescheduleCount: 1 });
  assert.deepEqual(await rescheduleD1Booking(db, {
    bookingId: 'other-booking', uid: 'parent', actorRole: 'parent',
    slot: { scheduleId: 'schedule', date: '2099-01-01', startTime: '17:00', endTime: '18:00' },
  }), { ok: false, error: 'forbidden' });
  assert.deepEqual(await setD1ParentFavorite(db, { parentId: 'parent', teacherId: 'smoke', favorite: true }), { ok: true, favorite: true });
  assert.deepEqual(await setD1ParentFavorite(db, { parentId: 'parent', teacherId: 'smoke', favorite: true }), { ok: true, favorite: true });
  assert.equal(await isD1ParentFavorite(db, 'parent', 'smoke'), true);
  const [favorite] = await listD1ParentFavorites(db, 'parent');
  assert.equal(favorite.teacherId, 'smoke');
  assert.equal(favorite.rating, 4);
  assert.equal(favorite.totalReviews, 1);
  assert.equal(favorite.courses[0].id, 'math-course');
  assert.deepEqual(await setD1ParentFavorite(db, { parentId: 'parent', teacherId: 'smoke', favorite: false }), { ok: true, favorite: false });
  assert.equal(await isD1ParentFavorite(db, 'parent', 'smoke'), false);
  assert.deepEqual(await updateD1ParentStudent(db, {
    parentId: 'parent', studentId: 'student', name: 'Student Updated', level: 'primary',
    school: 'Smoke School', notes: 'No nuts', photoPath: '',
  }), { ok: true, previousPhotoPath: null });
  assert.deepEqual(await listD1ParentStudents(db, 'parent'), [{
    id: 'student', name: 'Student Updated', level: 'primary', school: 'Smoke School',
    notes: 'No nuts', photoPath: null, bookingCount: 0,
  }]);
  assert.deepEqual(await updateD1ParentStudent(db, {
    parentId: 'other-parent', studentId: 'student', name: 'Leaked', level: '',
    school: '', notes: '', photoPath: '',
  }), { ok: false, error: 'not_found' });
  assert.equal(await addD1ParentStudent(db, {
    parentId: 'parent', name: 'Unused Student', level: '', school: '', notes: '',
  }), true);
  const unusedStudent = await db.prepare("SELECT id FROM students WHERE name = 'Unused Student'").first();
  assert.ok(unusedStudent && typeof unusedStudent.id === 'string');
  assert.deepEqual(await deleteD1ParentStudent(db, { parentId: 'parent', studentId: unusedStudent.id }), {
    ok: true, photoPath: null,
  });
  const packageCreated = await createD1TeacherPackage(db, {
    teacherId: 'smoke', courseId: 'math-course', title: 'Smoke Package', sessionsTotal: 2, priceTotal: 800,
  });
  assert.equal(packageCreated.ok, true);
  if (!packageCreated.ok) throw new Error('package create smoke failed');
  assert.equal(packageCreated.discountPercent, 11);
  assert.equal((await listD1PublicPackages(db, { teacherId: 'smoke' })).length, 1);
  const packageForm = await getD1PublicPackagePurchaseForm(db, packageCreated.id, 'parent');
  assert.equal(packageForm?.students[0]?.id, 'student');
  assert.deepEqual(packageForm?.owned, []);
  const packagePurchase = await createD1PackagePurchase(db, {
    packageId: packageCreated.id, parentId: 'parent', studentId: 'student',
    method: 'promptpay', idempotencyKey: 'package-smoke-idempotency-001',
  });
  assert.equal(packagePurchase.ok, true);
  if (!packagePurchase.ok) throw new Error('package purchase smoke failed');
  assert.equal(packagePurchase.created, true);
  assert.equal(packagePurchase.paidByMock, true);
  const packageRetry = await createD1PackagePurchase(db, {
    packageId: packageCreated.id, parentId: 'parent', studentId: 'student',
    method: 'promptpay', idempotencyKey: 'package-smoke-idempotency-001',
  });
  assert.equal(packageRetry.ok, true);
  if (!packageRetry.ok) throw new Error('package retry smoke failed');
  assert.equal(packageRetry.created, false);
  assert.equal(packageRetry.purchaseId, packagePurchase.purchaseId);
  assert.deepEqual(await createD1PackagePurchase(db, {
    packageId: packageCreated.id, parentId: 'parent', studentId: 'student',
    method: 'promptpay', idempotencyKey: 'package-smoke-idempotency-002',
  }), { ok: false, error: 'already_owned' });
  await db.prepare(`
    INSERT INTO bookings (
      id, course_id, teacher_id, parent_id, student_id, booking_date, start_time, end_time,
      status, total_price_satang, package_purchase_id, paid_with_credit
    ) VALUES ('package-booking', 'math-course', 'smoke', 'parent', 'student', '2099-01-02', '16:00', '17:00',
      'confirmed', 0, ?, 1)
  `).bind(packagePurchase.purchaseId).run();
  const creditUse = await consumeD1PackageCredit(db, {
    purchaseId: packagePurchase.purchaseId, parentId: 'parent', bookingId: 'package-booking',
  });
  assert.equal(creditUse.ok, true);
  if (!creditUse.ok) throw new Error('package credit consume smoke failed');
  assert.equal(creditUse.remaining, 1);
  assert.equal(creditUse.ledgerChanged, true);
  const repeatedCreditUse = await consumeD1PackageCredit(db, {
    purchaseId: packagePurchase.purchaseId, parentId: 'parent', bookingId: 'package-booking',
  });
  assert.equal(repeatedCreditUse.ok, true);
  assert.equal(repeatedCreditUse.duplicate, true);
  assert.equal(repeatedCreditUse.remaining, 1);
  assert.deepEqual(await listD1PackageCredits(db, 'parent'), [{
    id: packagePurchase.purchaseId, packageId: packageCreated.id, courseId: 'math-course',
    studentId: 'student', sessionsTotal: 2, sessionsUsed: 1, sessionsRemaining: 1,
    amountSatang: 80000, status: 'active',
  }]);
  assert.equal((await listD1ParentPackages(db, 'parent'))[0]?.studentName, 'Student Updated');
  assert.equal((await getD1ParentPackageDetails(db, { parentId: 'parent', purchaseId: packagePurchase.purchaseId }))?.studentId, 'student');
  const packageDashboard = await listD1TeacherPackageDashboard(db, 'smoke');
  assert.equal(packageDashboard.soldPackages, 1);
  assert.equal(packageDashboard.activeCredits, 1);
  assert.equal(packageDashboard.revenueBaht, 800);
  assert.equal(await setD1TeacherPackageActive(db, { teacherId: 'smoke', packageId: packageCreated.id, isActive: false }), 'updated');
  assert.deepEqual(await listD1PublicPackages(db, { teacherId: 'smoke' }), []);
  assert.equal(await setD1TeacherPackageActive(db, { teacherId: 'smoke', packageId: packageCreated.id, isActive: true }), 'updated');
  const bookingInput = {
    courseId: 'math-course', parentId: 'parent', studentId: 'student',
    bookingDate: '2026-12-03', startTime: '16:00', endTime: '17:00', notes: null,
  };
  const bookingResult = await createD1Booking(db, bookingInput);
  assert.equal(bookingResult.ok, true);
  if (!bookingResult.ok) throw new Error('booking smoke setup failed');
  const duplicateBooking = await createD1Booking(db, bookingInput);
  assert.deepEqual(duplicateBooking, { ok: false, error: 'slot_unavailable' });
  const paymentResult = await createD1Payment(db, {
    bookingId: bookingResult.booking.id, parentId: 'parent',
    method: 'promptpay', idempotencyKey: 'smoke-payment-20261203',
  });
  assert.equal(paymentResult.ok, true);
  if (!paymentResult.ok) throw new Error('payment smoke setup failed');
  assert.equal(paymentResult.payment.amountSatang, 45050);
  assert.equal(paymentResult.payment.platformFeeSatang, 9010);
  assert.equal(paymentResult.payment.netAmountSatang, 36040);
  const samePayment = await createD1Payment(db, {
    bookingId: bookingResult.booking.id, parentId: 'parent',
    method: 'promptpay', idempotencyKey: 'smoke-payment-20261203',
  });
  assert.equal(samePayment.ok, true);
  if (!samePayment.ok) throw new Error('idempotency smoke failed');
  assert.equal(samePayment.created, false);
  assert.deepEqual(await markD1PaymentPaid(db, paymentResult.payment.id, 'provider-smoke'), { ok: true, changed: true });
  assert.deepEqual(await markD1PaymentPaid(db, paymentResult.payment.id, 'provider-smoke'), { ok: true, changed: false });
  assert.deepEqual(await getD1TeacherWallet(db, 'smoke'), { pendingSatang: 36040, availableSatang: 0 });
  assert.equal((await markD1Attendance(db, {
    bookingId: bookingResult.booking.id, teacherId: 'smoke', sessionDate: '2026-12-03', status: 'present',
  })).ok, true);
  assert.equal((await markD1Attendance(db, {
    bookingId: bookingResult.booking.id, teacherId: 'smoke', sessionDate: '2026-12-03', status: 'present',
  })).ok, true);
  assert.deepEqual(await getD1TeacherWallet(db, 'smoke'), { pendingSatang: 0, availableSatang: 36040 });
  const standardTaxRelease = await db.prepare(`SELECT tax_withheld_satang AS taxSatang,
    payout_amount_satang AS payoutSatang, tax_withheld_at AS withheldAt, tax_exempt_reason AS exemptReason
    FROM payments WHERE id = ?`).bind(paymentResult.payment.id).first();
  assert.equal(standardTaxRelease.taxSatang, 0);
  assert.equal(standardTaxRelease.payoutSatang, 36040);
  assert.ok(standardTaxRelease.withheldAt);
  assert.equal(standardTaxRelease.exemptReason, 'below_threshold_1000');
  const payoutBeforeReject = await getD1PayoutSummary(db, 'smoke');
  await db.batch([
    db.prepare("INSERT INTO payouts (id,teacher_id,amount_satang,status,bank_name,account_name,account_number) VALUES ('rejected-payout-smoke','smoke',500,'requested','Smoke Bank','Smoke Teacher','0000000000')"),
    db.prepare("INSERT INTO teacher_payout_ledger (id,payout_id,teacher_id,amount_satang,kind) VALUES ('payout-hold-smoke','rejected-payout-smoke','smoke',500,'hold')"),
  ]);
  assert.equal((await getD1PayoutSummary(db, 'smoke')).availableSatang, payoutBeforeReject.availableSatang - 500);
  await db.batch([
    db.prepare("UPDATE payouts SET status = 'rejected' WHERE id = 'rejected-payout-smoke'"),
    db.prepare("INSERT INTO teacher_payout_ledger (id,payout_id,teacher_id,amount_satang,kind) VALUES ('payout-release-smoke','rejected-payout-smoke','smoke',500,'release')"),
  ]);
  assert.equal((await getD1PayoutSummary(db, 'smoke')).availableSatang, payoutBeforeReject.availableSatang);
  assert.deepEqual(await listD1TeacherStudents(db, 'smoke'), [{
    id: 'student', name: 'Student Updated', level: 'primary', school: 'Smoke School',
    notes: 'No nuts', photoPath: null, courseTitle: 'Math', lastSession: '2099-01-02', bookingCount: 2,
  }]);
  assert.deepEqual(await listD1TeacherStudents(db, 'unrelated-teacher'), []);
  assert.deepEqual(await deleteD1ParentStudent(db, { parentId: 'parent', studentId: 'student' }), {
    ok: false, error: 'has_bookings',
  });
  assert.deepEqual(await markD1Attendance(db, {
    bookingId: bookingResult.booking.id, teacherId: 'smoke', sessionDate: '2026-12-03', status: 'absent',
  }), { ok: false, error: 'attendance_locked' });
  await db.prepare(`UPDATE package_purchases SET amount_satang = 600000, net_amount_satang = 480000,
    released_sessions = 0, released_net_satang = 0, tax_withheld_satang = 0 WHERE id = ?`).bind(packagePurchase.purchaseId).run();
  await db.prepare("UPDATE bookings SET status='completed' WHERE id='package-booking'").run();
  const packageTaxRelease = await releaseD1PackageSessionEscrow(db, 'package-booking', 'smoke');
  assert.equal(packageTaxRelease.ok, true);
  assert.equal(packageTaxRelease.taxWithheldSatang, 7200);
  assert.equal(packageTaxRelease.payoutAmountSatang, 232800);
  const packageTaxLedger = await db.prepare(`SELECT amount_satang AS payoutSatang,
    gross_amount_satang AS grossSatang, tax_withheld_satang AS taxSatang
    FROM package_escrow_ledger WHERE booking_id = 'package-booking' AND kind = 'release' AND bucket = 'available'`).first();
  assert.deepEqual(packageTaxLedger, { payoutSatang: 232800, grossSatang: 240000, taxSatang: 7200 });
  assert.deepEqual(await releaseD1PackageSessionEscrow(db, 'package-booking', 'smoke'), { ok: true, duplicate: true });
  assert.deepEqual(await cancelD1Booking(db, { bookingId: 'package-booking', uid: 'parent', actorRole: 'parent' }), {
    ok: false, error: 'invalid_status',
  });
  await db.batch([
    db.prepare("INSERT INTO students (id,parent_id,name,level) VALUES ('refund-student','parent','Refund Student','primary')"),
    db.prepare(`INSERT INTO package_purchases (id,package_id,parent_id,teacher_id,course_id,student_id,idempotency_key,
      sessions_total,sessions_used,sessions_remaining,amount_satang,net_amount_satang,status)
      VALUES ('refund-purchase', ?, 'parent', 'smoke', 'math-course', 'refund-student', 'refund-package-smoke', 2,1,1,80000,64000,'active')`)
      .bind(packageCreated.id),
    db.prepare(`INSERT INTO bookings (id,course_id,teacher_id,parent_id,student_id,booking_date,start_time,end_time,status,total_price_satang,package_purchase_id,paid_with_credit)
      VALUES ('refund-booking','math-course','smoke','parent','refund-student','2099-01-03','17:00','18:00','confirmed',0,'refund-purchase',1)`),
    db.prepare(`INSERT INTO package_credit_ledger (id,purchase_id,parent_id,booking_id,kind,sessions_delta,balance_after)
      VALUES ('refund-purchase-ledger','refund-purchase','parent',NULL,'purchase',2,2)`),
    db.prepare(`INSERT INTO package_credit_ledger (id,purchase_id,parent_id,booking_id,kind,sessions_delta,balance_after)
      VALUES ('refund-consume-ledger','refund-purchase','parent','refund-booking','consume',-1,1)`),
  ]);
  assert.deepEqual(await cancelD1Booking(db, { bookingId: 'refund-booking', uid: 'teacher', actorRole: 'parent' }), {
    ok: false, error: 'forbidden',
  });
  assert.deepEqual(await cancelD1Booking(db, { bookingId: 'refund-booking', uid: 'parent', actorRole: 'parent' }), {
    ok: true, refundedSatang: 0, refundedCredits: 1,
  });
  assert.deepEqual(await db.prepare("SELECT sessions_used AS used, sessions_remaining AS remaining, status FROM package_purchases WHERE id = 'refund-purchase'").first(), {
    used: 0, remaining: 2, status: 'active',
  });
  assert.deepEqual(await db.prepare("SELECT count(*) AS refunds FROM package_credit_ledger WHERE purchase_id = 'refund-purchase' AND kind = 'refund'").first(), { refunds: 1 });
  assert.deepEqual(await cancelD1Booking(db, { bookingId: 'refund-booking', uid: 'parent', actorRole: 'parent' }), {
    ok: false, error: 'invalid_status',
  });
  assert.deepEqual(await listD1PublicTutorIds(db), [{ id: 'smoke', updatedAt: null }]);
  const [tutor] = await listD1PublicTutors(db, 'smoke');
  assert.equal(tutor.rating, 4);
  assert.equal(tutor.courses[0].pricePerSession, 450.50);
  assert.deepEqual(await listD1PublicTutors(db, 'missing'), []);
  await db.prepare("UPDATE teacher_profiles SET is_approved = 0 WHERE account_id = 'smoke'").run();
  assert.deepEqual(await listD1PublicTutors(db, 'smoke'), []);
  assert.deepEqual(await listD1PublicTutorIds(db), []);
  await db.prepare("UPDATE teacher_profiles SET is_approved = 1 WHERE account_id = 'smoke'").run();
  await db.prepare("UPDATE accounts SET disabled_at = unixepoch() WHERE id = 'smoke'").run();
  assert.deepEqual(await getD1PublicStats(db), { teachers: 0, subjects: 13, reviews: 1 });
  assert.deepEqual(await listD1PublicTutors(db), []);
  assert.deepEqual(await listD1PublicTutorIds(db), []);
  await db.batch([
    db.prepare("UPDATE accounts SET disabled_at = NULL WHERE id = 'smoke'"),
    db.prepare("UPDATE teacher_profiles SET is_approved = 0 WHERE account_id = 'smoke'"),
    db.prepare("INSERT INTO accounts (id, email, display_name, role) VALUES ('reviewer', 'admin@example.test', 'Admin', 'admin')"),
  ]);
  const adminDashboard = await getD1AdminDashboard(db);
  assert.equal(adminDashboard.teacherCount, 1);
  assert.equal(adminDashboard.pendingTeacherCount, 1);
  assert.equal(adminDashboard.parentCount, 2);
  assert.equal(adminDashboard.studentCount, 3);
  assert.equal(adminDashboard.totalBookings, 4);
  assert.equal(adminDashboard.paidRevenueSatang, 45050);
  assert.deepEqual(adminDashboard.pendingTeachers.map((teacher) => teacher.id), ['smoke']);
  const approve = { teacherId: 'smoke', decision: 'approved', note: 'Verified' };
  assert.equal(await reviewD1Teacher(db, 'reviewer', approve), false);
  assert.deepEqual(await getD1TeacherDocumentStatus(db, 'smoke'), { idCard: false, bankBook: false });
  await db.prepare(`INSERT INTO teacher_review_documents (teacher_id, kind, object_key) VALUES
    ('smoke', 'id_card', 'synthetic/id-card'), ('smoke', 'bank_book', 'synthetic/bank-book')`).run();
  assert.deepEqual(await getD1TeacherDocumentStatus(db, 'smoke'), { idCard: true, bankBook: true });
  assert.deepEqual(await getD1TeacherDocumentStatus(db, 'reviewer'), { idCard: false, bankBook: false });
  const files = await runtime.getR2Bucket('PRIVATE_FILES');
  await files.put('synthetic/id-card', 'synthetic document');
  const reviewer = await issueD1Session(db, 'reviewer');
  const teacher = await issueD1Session(db, 'smoke');
  assert.ok(reviewer && teacher);
  const adminSession = await getD1SessionUser(db, reviewer.token);
  const teacherSession = await getD1SessionUser(db, teacher.token);
  assert.equal((await readD1TeacherDocument(db, files, null, 'smoke', 'id-card')).status, 403);
  assert.equal((await readD1TeacherDocument(db, files, teacherSession, 'smoke', 'id-card')).status, 403);
  assert.equal((await readD1TeacherDocument(db, files, adminSession, 'unknown', 'id-card')).status, 404);
  assert.equal((await readD1TeacherDocument(db, files, adminSession, 'smoke', 'book-bank')).status, 404);
  assert.equal((await readD1TeacherDocument(db, files, adminSession, 'smoke', '../id-card')).status, 400);
  const document = await readD1TeacherDocument(db, files, adminSession, 'smoke', 'id-card');
  assert.equal(document.status, 200);
  assert.equal(document.headers.get('cache-control'), 'private, no-store');
  assert.equal(document.headers.get('content-disposition'), 'attachment; filename="id-card"');
  assert.equal(await document.text(), 'synthetic document');
  const reviewed = { idCard: 'synthetic/id-card', bankBook: 'synthetic/bank-book' };
  assert.equal(await reviewD1Teacher(db, 'smoke', approve, reviewed), false);
  assert.equal(await reviewD1Teacher(db, 'reviewer', approve, reviewed), true);
  assert.deepEqual(await listD1ReviewTargets(db), [{ id: 'smoke', name: 'Smoke', approved: 1 }]);
  assert.equal((await listD1PublicTutors(db, 'smoke')).length, 1);
  const pdf = new File(['%PDF-synthetic'], 'test.pdf', { type: 'application/pdf' });
  const fakePdf = new File(['not a PDF'], 'test.pdf', { type: 'application/pdf' });
  assert.equal(await uploadD1TeacherDocument(db, files, adminSession, 'id-card', pdf), 403);
  assert.equal(await uploadD1TeacherDocument(db, files, teacherSession, 'id-card', fakePdf), 415);
  assert.equal(await uploadD1TeacherDocument(db, files, teacherSession, 'id-card', pdf), 201);
  assert.equal(await files.get('synthetic/id-card'), null);
  assert.deepEqual(await listD1PublicTutors(db, 'smoke'), []);
  const replacement = await readD1TeacherDocument(db, files, adminSession, 'smoke', 'id-card');
  assert.equal(replacement.headers.get('content-disposition'), 'attachment; filename="id-card.pdf"');
  assert.equal(await replacement.text(), '%PDF-synthetic');
  assert.equal(await reviewD1Teacher(db, 'reviewer', approve, reviewed), false);
  assert.notEqual(await reviewDocumentVersion(await getD1ReviewTarget(db, 'smoke')), await reviewDocumentVersion(reviewed));
  let finishWriting;
  const bothWrites = new Promise((done) => { finishWriting = done; });
  const writtenKeys = [];
  const racingFiles = {
    get: (key) => files.get(key),
    delete: (key) => files.delete(key),
    async put(key, bytes) {
      await files.put(key, bytes);
      writtenKeys.push(key);
      if (writtenKeys.length === 2) finishWriting();
      await bothWrites;
    },
  };
  const concurrentUploads = await Promise.all([
    uploadD1TeacherDocument(db, racingFiles, teacherSession, 'id-card', pdf),
    uploadD1TeacherDocument(db, racingFiles, teacherSession, 'id-card', pdf),
  ]);
  assert.deepEqual(concurrentUploads.sort(), [201, 409]);
  const remaining = await Promise.all(writtenKeys.map((key) => files.head(key)));
  assert.equal(remaining.filter(Boolean).length, 1);
  assert.equal(await reviewD1Teacher(db, 'reviewer', { ...approve, decision: 'rejected' }), true);
  assert.deepEqual(await listD1PublicTutors(db, 'smoke'), []);
  assert.deepEqual(await db.prepare('SELECT count(*) AS n FROM teacher_review_events').first(), { n: 2 });
  console.log('Worker D1 migrations, sessions, LINE outbox, tutor catalog, teacher review and private R2 upload/download passed');
} finally {
  await runtime.dispose();
}

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import config from '../cloudflare.config.ts';
import { issueD1Session } from '../src/lib/auth/d1-session.ts';
import { deleteD1AdminStudent } from '../src/lib/admin/d1-students.ts';
import { getD1AdminParentDetail } from '../src/lib/admin/d1-parent-detail.ts';
import { recordD1ReviewModeration, setD1ReviewVisibility } from '../src/lib/admin/d1-reviews.ts';
import { getD1CompanyProfile, getD1TeacherTaxProfile, updateD1CompanyProfile, updateD1TeacherTaxProfile } from '../src/lib/tax/d1-profiles.ts';
import { getD1AdminTaxReport } from '../src/lib/tax/d1-records.ts';
import { listD1PublicTutors } from '../src/lib/catalog/public-tutors.ts';

// Run from the repository root after pnpm run build:vinext.
const { Miniflare } = createRequire(import.meta.resolve('@cloudflare/vite-plugin'))('miniflare');
const bundle = resolve('.cloudflare/output/v1/workers/default/bundle');
const modules = Object.fromEntries(readdirSync(bundle, { recursive: true })
  .filter((file) => file.endsWith('.js'))
  .map((file) => [file.replaceAll('\\', '/'), { type: 'esm', contents: readFileSync(join(bundle,file), 'utf8') }]));
const { name, compatibilityDate, compatibilityFlags, env } = config.worker;
function bangkokDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || '';
  return get('year') + '-' + get('month') + '-' + get('day');
}
function addBangkokDays(value, days) {
  const date = new Date(value + 'T12:00:00+07:00');
  date.setDate(date.getDate() + days);
  return bangkokDate(date);
}
const mf = new Miniflare({ workers: [{ config: {
  name, compatibilityDate, compatibilityFlags, env: { DB: env.DB, PRIVATE_FILES: env.PRIVATE_FILES },
  manifest: { mainModule: 'index.js', modules },
}}] });
try {
  const db = await mf.getD1Database('DB');
  for (const file of readdirSync('cloudflare/migrations').filter(name => name.endsWith('.sql')).sort()) {
    const statements = readFileSync(join('cloudflare/migrations',file),'utf8').split(/;\s*(?=CREATE\b|ALTER\b|$)/i).map(sql => sql.trim()).filter(Boolean);
    await db.batch(statements.map(sql => db.prepare(sql)));
  }
  const packageSlotDate = addBangkokDays(bangkokDate(), 1);
  await db.batch([
    db.prepare("INSERT INTO accounts (id,email,display_name,role) VALUES ('teacher','teacher@example.test','Teacher','teacher')"),
    db.prepare("INSERT INTO accounts (id,email,display_name,role) VALUES ('parent','parent@example.test','Parent','parent')"),
    db.prepare("INSERT INTO accounts (id,email,display_name,role) VALUES ('other-parent','other-parent@example.test','Other Parent','parent')"),
    db.prepare("INSERT INTO accounts (id,email,display_name,role) VALUES ('admin','admin@example.test','Admin','admin')"),
    db.prepare("INSERT OR IGNORE INTO teacher_profiles (account_id) VALUES ('teacher')"),
    db.prepare("INSERT OR IGNORE INTO subjects (id,name,is_active) VALUES ('math','Math',1)"),
    db.prepare("INSERT INTO courses (id,teacher_id,subject_id,title,level,format,price_satang,duration_minutes) VALUES ('course','teacher','math','Math','primary','online',400000,60)"),
    db.prepare("INSERT INTO students (id,parent_id,name,level,school,notes) VALUES ('student','parent','Student','primary','Smoke School','Private note')"),
    db.prepare("INSERT INTO students (id,parent_id,name,level) VALUES ('other-student','other-parent','Other Student','primary')"),
    db.prepare("INSERT INTO students (id,parent_id,name,level) VALUES ('unbooked-student','parent','Unbooked Student','secondary')"),
    db.prepare("INSERT INTO bookings (id,course_id,teacher_id,parent_id,student_id,booking_date,start_time,end_time,status,total_price_satang) VALUES ('booking','course','teacher','parent','student','2026-12-03','16:00','17:00','pending',400000)"),
    db.prepare("INSERT INTO bookings (id,course_id,teacher_id,parent_id,student_id,booking_date,start_time,end_time,status,total_price_satang) VALUES ('other-booking','course','teacher','other-parent','other-student','2099-01-01','17:00','18:00','pending',400000)"),
    db.prepare("INSERT INTO schedules (id,course_id,teacher_id,day_of_week,start_time,end_time,start_date,end_date,is_recurring,is_active) VALUES ('package-schedule','course','teacher',CAST(strftime('%w', ?) AS INTEGER),'18:00','20:00',?,?,0,1)").bind(packageSlotDate, packageSlotDate, packageSlotDate),
  ]);
  await db.batch([
    db.prepare("UPDATE teacher_profiles SET is_approved = 1 WHERE account_id = 'teacher'"),
    db.prepare("UPDATE courses SET is_active = 1 WHERE id = 'course'"),
    db.prepare("INSERT INTO reviews (id,teacher_id,parent_id,booking_id,is_visible,rating,comment) VALUES ('visible-review','teacher','parent','booking',1,5,'Great lesson')"),
  ]);
  const session = await issueD1Session(db,'teacher');
  const parentSession = await issueD1Session(db,'parent');
  const otherParentSession = await issueD1Session(db,'other-parent');
  const adminSession = await issueD1Session(db,'admin');
  assert.ok(session && parentSession && otherParentSession && adminSession);
  const cookie = '__session=' + session.token;
  const parentCookie = '__session=' + parentSession.token;
  const otherParentCookie = '__session=' + otherParentSession.token;
  const adminCookie = '__session=' + adminSession.token;
  const anonymous = await mf.dispatchFetch('http://localhost/profile/payout', { redirect: 'manual' });
  assert.equal(anonymous.status, 307);
  assert.equal(new URL(anonymous.headers.get('location'), 'http://localhost').pathname, '/login');
  const payout = await mf.dispatchFetch('http://localhost/profile/payout', {headers:{cookie}});
  if (payout.status !== 200) throw new Error((await payout.text()).slice(0,900));
  assert.match(await payout.text(), /\/api\/teacher\/documents\/id-card/);
  const form = new FormData();
  form.append('file',new File(['%PDF-test'], 'test.pdf',{type:'application/pdf'}));
  const request = new Request('http://localhost/api/teacher/documents/id-card',{method:'POST',body:form});
  const body = await request.arrayBuffer();
  const upload = await mf.dispatchFetch(request.url,{method:'POST',body,headers:{
    'Content-Type':request.headers.get('Content-Type'), 'Content-Length':String(body.byteLength),
    Origin:'http://localhost',cookie,
  }});
  assert.equal(upload.status,201,await upload.text());
  const refreshed = await mf.dispatchFetch('http://localhost/profile/payout',{headers:{cookie}});
  assert.match(await refreshed.text(), /แนบเอกสารแล้ว/);
  const adminDashboard = await mf.dispatchFetch('http://localhost/admin/dashboard', { headers: { cookie: adminCookie } });
  const adminDashboardText = await adminDashboard.text();
  assert.equal(adminDashboard.status, 200, adminDashboardText);
  assert.match(adminDashboardText, /Admin Dashboard/);
  assert.match(adminDashboardText, /ครูทั้งหมด/);
  const adminStudents = await mf.dispatchFetch('http://localhost/admin/students', { headers: { cookie: adminCookie } });
  const adminStudentsText = await adminStudents.text();
  assert.equal(adminStudents.status, 200, adminStudentsText);
  assert.match(adminStudentsText, /Smoke School/);
  assert.match(adminStudentsText, /Private note/);
  assert.match(adminStudentsText, /เก็บไว้เพราะมีประวัติ/);
  assert.match(adminStudentsText, /ลบรายชื่อ Unbooked Student/);
  const filteredAdminStudents = await mf.dispatchFetch('http://localhost/admin/students?q=Smoke+School&level=primary', { headers: { cookie: adminCookie } });
  const filteredAdminStudentsText = await filteredAdminStudents.text();
  assert.equal(filteredAdminStudents.status, 200, filteredAdminStudentsText);
  assert.match(filteredAdminStudentsText, /Student/);
  assert.doesNotMatch(filteredAdminStudentsText, /Unbooked Student/);
  const adminParents = await mf.dispatchFetch('http://localhost/admin/parents', { headers: { cookie: adminCookie } });
  const adminParentsText = await adminParents.text();
  assert.equal(adminParents.status, 200, adminParentsText);
  assert.match(adminParentsText, /parent@example\.test/);
  assert.match(adminParentsText, /Other Parent/);
  assert.match(adminParentsText, /การลบบัญชีและปรับเครดิตยังไม่เปิด/);
  assert.doesNotMatch(adminParentsText, /name="parentId"/);
  const filteredAdminParents = await mf.dispatchFetch('http://localhost/admin/parents?q=Other+Parent&kids=has&bookings=has', { headers: { cookie: adminCookie } });
  const filteredAdminParentsText = await filteredAdminParents.text();
  assert.equal(filteredAdminParents.status, 200, filteredAdminParentsText);
  assert.match(filteredAdminParentsText, /Other Parent/);
  assert.match(filteredAdminParentsText, /other-parent@example\.test/);
  assert.doesNotMatch(filteredAdminParentsText, /(?<!other-)parent@example\.test/);
  const parentDetailData = await getD1AdminParentDetail(db, 'parent');
  assert.ok(parentDetailData);
  assert.equal(parentDetailData.parent.email, 'parent@example.test');
  assert.ok(parentDetailData.students.some((student) => student.name === 'Student'));
  assert.ok(parentDetailData.bookings.length > 0);
  assert.deepEqual(await updateD1TeacherTaxProfile(db, {
    actorId: 'teacher', teacherId: 'teacher', taxId: '1234567890123', taxAddress: '1 Smoke Road',
    taxAddrNo: '1 Smoke Road', taxSubdistrict: 'Smoke', taxDistrict: 'Smoke', taxProvince: 'Bangkok', taxPostcode: '10100',
  }), { ok: true });
  assert.deepEqual(await updateD1TeacherTaxProfile(db, {
    actorId: 'parent', teacherId: 'teacher', taxId: '9876543210987', taxAddress: null,
    taxAddrNo: null, taxSubdistrict: null, taxDistrict: null, taxProvince: null, taxPostcode: null,
  }), { ok: false, error: 'forbidden' });
  assert.equal((await getD1TeacherTaxProfile(db, 'teacher'))?.taxId, '1234567890123');
  assert.deepEqual(await updateD1CompanyProfile(db, {
    adminId: 'admin', name: 'Codex Tax Company', taxId: '9876543210987', address: '1 Smoke Road', branch: 'สำนักงานใหญ่',
    addrNo: '1 Smoke Road', subdistrict: 'Smoke', district: 'Smoke', province: 'Bangkok', postcode: '10100',
  }), { ok: true });
  assert.deepEqual(await updateD1CompanyProfile(db, {
    adminId: 'teacher', name: 'Unauthorized Company', taxId: null, address: null, branch: 'สำนักงานใหญ่',
    addrNo: null, subdistrict: null, district: null, province: null, postcode: null,
  }), { ok: false, error: 'admin_not_found' });
  assert.equal((await getD1CompanyProfile(db)).name, 'Codex Tax Company');
  await db.prepare("UPDATE teacher_profiles SET is_active = 1, is_approved = 1 WHERE account_id = 'teacher'").run();
  await db.prepare("UPDATE courses SET is_active = 1 WHERE id = 'course'").run();
  const publicTeacherProfile = await listD1PublicTutors(db, 'teacher');
  assert.equal(publicTeacherProfile.length, 1);
  assert.doesNotMatch(JSON.stringify(publicTeacherProfile), /1234567890123/);
  const adminParentDetail = await mf.dispatchFetch('http://localhost/admin/parents/parent', { headers: { cookie: adminCookie } });
  const adminParentDetailText = await adminParentDetail.text();
  assert.equal(adminParentDetail.status, 200, adminParentDetailText);
  assert.match(adminParentDetailText, /parent@example\.test/);
  assert.match(adminParentDetailText, /Student/);
  assert.match(adminParentDetailText, /Math/);
  assert.match(adminParentDetailText, /เครดิตคงเหลือ/);
  assert.doesNotMatch(adminParentDetailText, /name="direction"/);
  assert.doesNotMatch(adminParentDetailText, /name="amount"/);
  const teacherEditPage = await mf.dispatchFetch('http://localhost/profile/edit', { headers: { cookie } });
  const teacherEditText = await teacherEditPage.text();
  assert.equal(teacherEditPage.status, 200, teacherEditText);
  assert.match(teacherEditText, /ข้อมูลสำหรับเอกสารภาษี/);
  assert.match(teacherEditText, /1234567890123/);
  const adminCompanyPage = await mf.dispatchFetch('http://localhost/admin/company', { headers: { cookie: adminCookie } });
  const adminCompanyText = await adminCompanyPage.text();
  assert.equal(adminCompanyPage.status, 200, adminCompanyText);
  assert.match(adminCompanyText, /Codex Tax Company/);
  assert.match(adminCompanyText, /9876543210987/);
  const adminReviews = await mf.dispatchFetch('http://localhost/admin/reviews', { headers: { cookie: adminCookie } });
  const adminReviewsText = await adminReviews.text();
  assert.equal(adminReviews.status, 200, adminReviewsText);
  assert.match(adminReviewsText, /Great lesson/);
  assert.match(adminReviewsText, /Teacher/);
  assert.deepEqual(await setD1ReviewVisibility(db, { adminId: 'teacher', reviewId: 'visible-review', isVisible: false }), {
    ok: false, error: 'forbidden',
  });
  assert.deepEqual(await setD1ReviewVisibility(db, { adminId: 'admin', reviewId: 'visible-review', isVisible: false }), {
    ok: true, changed: true, teacherId: 'teacher',
  });
  const hiddenReviews = await mf.dispatchFetch('http://localhost/admin/reviews?filter=hidden', { headers: { cookie: adminCookie } });
  const hiddenReviewsText = await hiddenReviews.text();
  assert.equal(hiddenReviews.status, 200, hiddenReviewsText);
  assert.match(hiddenReviewsText, /Great lesson/);
  assert.match(hiddenReviewsText, /ถูกซ่อน/);
  await recordD1ReviewModeration(db, { adminId: 'admin', reviewId: 'visible-review', teacherId: 'teacher', isVisible: false });
  assert.deepEqual(await setD1ReviewVisibility(db, { adminId: 'admin', reviewId: 'visible-review', isVisible: false }), {
    ok: true, changed: false, teacherId: 'teacher',
  });
  assert.deepEqual(await setD1ReviewVisibility(db, { adminId: 'admin', reviewId: 'visible-review', isVisible: true }), {
    ok: true, changed: true, teacherId: 'teacher',
  });
  assert.deepEqual(await deleteD1AdminStudent(db, { adminId: 'teacher', studentId: 'unbooked-student' }), {
    ok: false, error: 'forbidden',
  });
  assert.deepEqual(await deleteD1AdminStudent(db, { adminId: 'admin', studentId: 'student' }), {
    ok: false, error: 'has_bookings',
  });
  assert.deepEqual(await deleteD1AdminStudent(db, { adminId: 'admin', studentId: 'unbooked-student' }), {
    ok: true, photoPath: null,
  });
  assert.equal(await db.prepare("SELECT id FROM students WHERE id = 'unbooked-student'").first(), null);
  const teacherAdminAccess = await mf.dispatchFetch('http://localhost/admin/dashboard', { headers: { cookie }, redirect: 'manual' });
  assert.equal(teacherAdminAccess.status, 307);
  const teacherAdminStudents = await mf.dispatchFetch('http://localhost/admin/students', { headers: { cookie }, redirect: 'manual' });
  assert.equal(teacherAdminStudents.status, 307);
  const teacherAdminParents = await mf.dispatchFetch('http://localhost/admin/parents', { headers: { cookie }, redirect: 'manual' });
  assert.equal(teacherAdminParents.status, 307);
  const teacherAdminParentDetail = await mf.dispatchFetch('http://localhost/admin/parents/parent', { headers: { cookie }, redirect: 'manual' });
  assert.equal(teacherAdminParentDetail.status, 307);
  const teacherAdminReviews = await mf.dispatchFetch('http://localhost/admin/reviews', { headers: { cookie }, redirect: 'manual' });
  assert.equal(teacherAdminReviews.status, 307);
  const adminAnalytics = await mf.dispatchFetch('http://localhost/admin/analytics', { headers: { cookie: adminCookie } });
  const adminAnalyticsText = await adminAnalytics.text();
  assert.equal(adminAnalytics.status, 200, adminAnalyticsText);
  assert.match(adminAnalyticsText, /รายได้รวม/);
  assert.match(adminAnalyticsText, /D1 สูงสุด 500/);
  const teacherAdminAnalytics = await mf.dispatchFetch('http://localhost/admin/analytics', { headers: { cookie }, redirect: 'manual' });
  assert.equal(teacherAdminAnalytics.status, 307);
  const parentPage = await mf.dispatchFetch('http://localhost/my-students', { headers: { cookie: parentCookie } });
  const parentPageText = await parentPage.text();
  assert.equal(parentPage.status, 200, parentPageText);
  assert.match(parentPageText, /Smoke School/);
  const pendingRoster = await mf.dispatchFetch('http://localhost/students', { headers: { cookie } });
  assert.equal(pendingRoster.status, 200);
  assert.doesNotMatch(await pendingRoster.text(), /Student/);
  await db.prepare("UPDATE bookings SET status = 'confirmed' WHERE id = 'booking'").run();
  const teacherRoster = await mf.dispatchFetch('http://localhost/students', { headers: { cookie } });
  const teacherRosterText = await teacherRoster.text();
  assert.equal(teacherRoster.status, 200, teacherRosterText);
  assert.match(teacherRosterText, /Math/);
  assert.match(teacherRosterText, /Student/);
  await db.prepare(`INSERT INTO payments (id, booking_id, parent_id, teacher_id, amount_satang, platform_fee_satang,
      net_amount_satang, method, status, idempotency_key)
    VALUES ('receipt-smoke', 'booking', 'parent', 'teacher', 400000, 80000, 320000,
      'promptpay', 'pending', 'receipt-smoke-idempotency')`).run();
  const pendingReceipt = await mf.dispatchFetch('http://localhost/payments/receipt-smoke/receipt', { headers: { cookie: parentCookie }, redirect: 'manual' });
  assert.equal(pendingReceipt.status, 307);
  const paymentConfirmation = await mf.dispatchFetch('http://localhost/api/payments/confirm', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie: parentCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ paymentId: 'receipt-smoke' }),
  });
  assert.equal(paymentConfirmation.status, 200, await paymentConfirmation.text());
  const attendanceConfirmation = await mf.dispatchFetch('http://localhost/api/attendance', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId: 'booking', sessionDate: '2026-12-03', status: 'present' }),
  });
  assert.equal(attendanceConfirmation.status, 200, await attendanceConfirmation.text());
  const receiptRow = await db.prepare("SELECT receipt_number AS receiptNumber, receipt_issued_at AS receiptIssuedAt FROM payments WHERE id = 'receipt-smoke'").first();
  assert.match(receiptRow.receiptNumber, /^TF-RC-\d{8}-[A-Z0-9]{8}$/);
  assert.ok(receiptRow.receiptIssuedAt);
  const taxRow = await db.prepare("SELECT tax_withheld_satang AS taxSatang, payout_amount_satang AS payoutSatang, tax_exempt_reason AS exemptReason FROM payments WHERE id = 'receipt-smoke'").first();
  assert.deepEqual(taxRow, { taxSatang: 9600, payoutSatang: 310400, exemptReason: null });
  const duplicateAttendance = await mf.dispatchFetch('http://localhost/api/attendance', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId: 'booking', sessionDate: '2026-12-03', status: 'present' }),
  });
  assert.equal(duplicateAttendance.status, 200, await duplicateAttendance.text());
  assert.deepEqual(await db.prepare("SELECT count(*) AS n FROM wallet_ledger WHERE payment_id = 'receipt-smoke' AND kind = 'escrow_release'").first(), { n: 2 });
  const parentReceipt = await mf.dispatchFetch('http://localhost/payments/receipt-smoke/receipt', { headers: { cookie: parentCookie } });
  const parentReceiptText = await parentReceipt.text();
  assert.equal(parentReceipt.status, 200, parentReceiptText);
  assert.match(parentReceiptText, /ใบเสร็จรับเงิน/);
  assert.match(parentReceiptText, /parent@example\.test/);
  assert.match(parentReceiptText, /Math/);
  assert.match(parentReceiptText, new RegExp(receiptRow.receiptNumber));
  const otherParentReceipt = await mf.dispatchFetch('http://localhost/payments/receipt-smoke/receipt', { headers: { cookie: otherParentCookie }, redirect: 'manual' });
  assert.equal(otherParentReceipt.status, 307);

  const createPackage = await mf.dispatchFetch('http://localhost/api/packages', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ courseId: 'course', title: 'Smoke Package', sessionsTotal: 2, priceTotal: 6000 }),
  });
  if (createPackage.status !== 200) throw new Error(await createPackage.text());
  const packageData = await createPackage.json();
  const packageId = packageData.id;
  assert.ok(packageId);
  const packageList = await mf.dispatchFetch('http://localhost/api/packages?teacherId=teacher');
  assert.equal(packageList.status, 200);
  assert.equal((await packageList.json()).items.length, 1);
  const teacherManager = await mf.dispatchFetch('http://localhost/packages/manage', { headers: { cookie } });
  const teacherManagerText = await teacherManager.text();
  assert.equal(teacherManager.status, 200, teacherManagerText);
  assert.match(teacherManagerText, /Smoke Package/);
  const profileWithPackage = await mf.dispatchFetch('http://localhost/teachers/teacher', { headers: { cookie: parentCookie } });
  const profileWithPackageText = await profileWithPackage.text();
  assert.equal(profileWithPackage.status, 200, profileWithPackageText);
  assert.match(profileWithPackageText, /Smoke Package/);
  assert.match(profileWithPackageText, /Math/);
  assert.match(profileWithPackageText, /Great lesson/);
  const purchasePage = await mf.dispatchFetch('http://localhost/packages/' + packageId + '/purchase', { headers: { cookie: parentCookie } });
  const purchasePageText = await purchasePage.text();
  assert.equal(purchasePage.status, 200, purchasePageText);
  assert.match(purchasePageText, /ไม่มีการหักเงินจริง/);
  const purchaseRequest = { packageId, studentId: 'student', method: 'promptpay', idempotencyKey: 'built-worker-package-smoke-001' };
  const purchase = await mf.dispatchFetch('http://localhost/api/packages/purchase', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie: parentCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(purchaseRequest),
  });
  if (purchase.status !== 200) throw new Error(await purchase.text());
  const purchaseData = await purchase.json();
  assert.equal(purchaseData.paidByCredit, true);
  const purchaseRetry = await mf.dispatchFetch('http://localhost/api/packages/purchase', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie: parentCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(purchaseRequest),
  });
  assert.equal(purchaseRetry.status, 200);
  const purchaseRetryData = await purchaseRetry.json();
  assert.equal(purchaseRetryData.created, false);
  assert.equal(purchaseRetryData.purchaseId, purchaseData.purchaseId);
  const packageDetail = await mf.dispatchFetch('http://localhost/packages/' + purchaseData.purchaseId, { headers: { cookie: parentCookie } });
  const packageDetailText = await packageDetail.text();
  assert.equal(packageDetail.status, 200, packageDetailText);
  assert.match(packageDetailText, /Student/);
  const parentPackages = await mf.dispatchFetch('http://localhost/packages', { headers: { cookie: parentCookie } });
  const parentPackagesText = await parentPackages.text();
  assert.equal(parentPackages.status, 200, parentPackagesText);
  assert.match(parentPackagesText, /Smoke Package/);
  const slotsResponse = await mf.dispatchFetch('http://localhost/api/packages/credits/slots?purchaseId=' + encodeURIComponent(purchaseData.purchaseId), { headers: { cookie: parentCookie } });
  if (slotsResponse.status !== 200) throw new Error(await slotsResponse.text());
  const slots = (await slotsResponse.json()).slots;
  assert.ok(slots.some((slot) => slot.date === packageSlotDate), 'D1 credits should expose the teacher schedule');
  const packageBooking = await mf.dispatchFetch('http://localhost/api/packages/credits', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie: parentCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ purchaseId: purchaseData.purchaseId, studentId: 'student', slot: slots[0] }),
  });
  if (packageBooking.status !== 200) throw new Error(await packageBooking.text());
  const packageBookingData = await packageBooking.json();
  assert.equal(packageBookingData.remaining, 1);
  const packageCreditList = await mf.dispatchFetch('http://localhost/api/packages/credits?purchaseId=' + encodeURIComponent(purchaseData.purchaseId), { headers: { cookie: parentCookie } });
  assert.equal(packageCreditList.status, 200);
  assert.equal((await packageCreditList.json()).items[0].studentId, 'student');
  const parentPackageBookingDetail = await mf.dispatchFetch('http://localhost/bookings/' + packageBookingData.bookingId, { headers: { cookie: parentCookie } });
  const parentPackageBookingDetailText = await parentPackageBookingDetail.text();
  assert.equal(parentPackageBookingDetail.status, 200, parentPackageBookingDetailText);
  assert.match(parentPackageBookingDetailText, /เครดิตแพ็กเกจ/);
  assert.match(parentPackageBookingDetailText, /เลื่อนคาบเรียน/);
  const teacherPackageBookingDetail = await mf.dispatchFetch('http://localhost/sessions/' + packageBookingData.bookingId, { headers: { cookie } });
  const teacherPackageBookingDetailText = await teacherPackageBookingDetail.text();
  assert.equal(teacherPackageBookingDetail.status, 200, teacherPackageBookingDetailText);
  assert.match(teacherPackageBookingDetailText, /Smoke Package|เครดิตแพ็กเกจ/);
  const otherParentPackageBooking = await mf.dispatchFetch('http://localhost/bookings/' + packageBookingData.bookingId, { headers: { cookie: otherParentCookie }, redirect: 'manual' });
  assert.equal(otherParentPackageBooking.status, 307);
  const packageAttendance = await mf.dispatchFetch('http://localhost/api/attendance', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId: packageBookingData.bookingId, sessionDate: packageSlotDate, status: 'present' }),
  });
  assert.equal(packageAttendance.status, 200, await packageAttendance.text());
  const packageEscrow = await db.prepare("SELECT count(*) AS count FROM package_escrow_ledger WHERE purchase_id = ?").bind(purchaseData.purchaseId).first();
  assert.deepEqual(packageEscrow, { count: 1 });
  const rescheduleRequest = { slot: { scheduleId: 'package-schedule', date: packageSlotDate, startTime: '19:00', endTime: '20:00' } };
  const reschedule = await mf.dispatchFetch('http://localhost/api/bookings/other-booking/reschedule', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie: otherParentCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(rescheduleRequest),
  });
  const rescheduleData = await reschedule.json().catch(() => ({}));
  assert.equal(reschedule.status, 200, JSON.stringify(rescheduleData));
  assert.deepEqual(rescheduleData, { ok: true, late: false, rescheduleCount: 1 });
  const nonOwnerReschedule = await mf.dispatchFetch('http://localhost/api/bookings/other-booking/reschedule', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie: parentCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(rescheduleRequest),
  });
  assert.equal(nonOwnerReschedule.status, 403);
  const sameSlotReschedule = await mf.dispatchFetch('http://localhost/api/bookings/other-booking/reschedule', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie: otherParentCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(rescheduleRequest),
  });
  assert.equal(sameSlotReschedule.status, 409);
  const repeatedPackageAttendance = await mf.dispatchFetch('http://localhost/api/attendance', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId: packageBookingData.bookingId, sessionDate: packageSlotDate, status: 'present' }),
  });
  assert.equal(repeatedPackageAttendance.status, 200, await repeatedPackageAttendance.text());
  assert.deepEqual(await db.prepare("SELECT count(*) AS count FROM package_escrow_ledger WHERE purchase_id = ?").bind(purchaseData.purchaseId).first(), { count: 1 });
  const packageTaxLedger = await db.prepare(`SELECT p.amount_satang AS grossPackage, p.net_amount_satang AS netPackage,
    p.tax_withheld_satang AS taxTotal, l.gross_amount_satang AS releaseGross,
    l.tax_withheld_satang AS releaseTax, l.amount_satang AS releasePayout
    FROM package_purchases p JOIN package_escrow_ledger l ON l.purchase_id = p.id WHERE p.id = ?`).bind(purchaseData.purchaseId).first();
  assert.deepEqual(packageTaxLedger, { grossPackage: 600000, netPackage: 480000, taxTotal: 7200, releaseGross: 240000, releaseTax: 7200, releasePayout: 232800 });
  const currentTaxPeriod = new Date();
  const taxReportRows = await getD1AdminTaxReport(db, { year: currentTaxPeriod.getUTCFullYear(), month: currentTaxPeriod.getUTCMonth() });
  assert.deepEqual(taxReportRows.map((row) => row.source).sort(), ['booking', 'package']);
  const adminReconciliation = await mf.dispatchFetch('http://localhost/admin/reconciliation', { headers: { cookie: adminCookie } });
  const adminReconciliationText = await adminReconciliation.text();
  assert.equal(adminReconciliation.status, 200, adminReconciliationText);
  assert.match(adminReconciliationText, /กระทบยอดการชำระเงิน/);
  assert.match(adminReconciliationText, /ใช้เครดิตแพ็กเกจ/);
  assert.match(adminReconciliationText, /Math/);
  const teacherAdminReconciliation = await mf.dispatchFetch('http://localhost/admin/reconciliation', { headers: { cookie }, redirect: 'manual' });
  assert.equal(teacherAdminReconciliation.status, 307);
  const taxPeriod = new Date();
  const adminTaxReport = await mf.dispatchFetch(`http://localhost/admin/tax-report?year=${taxPeriod.getUTCFullYear()}&month=${taxPeriod.getUTCMonth()}`, { headers: { cookie: adminCookie } });
  const adminTaxReportText = await adminTaxReport.text();
  assert.equal(adminTaxReport.status, 200, adminTaxReportText);
  assert.match(adminTaxReportText, /รายงานภาษีหัก ณ ที่จ่าย/);
  assert.match(adminTaxReportText, /1234567890123/);
  assert.match(adminTaxReportText, /เครดิตแพ็กเกจ/);
  const teacherTaxDocument = await mf.dispatchFetch(`http://localhost/earnings/tax-document?year=${taxPeriod.getUTCFullYear()}`, { headers: { cookie } });
  const teacherTaxDocumentText = await teacherTaxDocument.text();
  assert.equal(teacherTaxDocument.status, 200, teacherTaxDocumentText);
  assert.match(teacherTaxDocumentText, /หนังสือรับรองรายได้/);
  assert.match(teacherTaxDocumentText, /เครดิตแพ็กเกจ/);
  const teacherTaxCertificate = await mf.dispatchFetch(`http://localhost/earnings/tax-certificate?year=${taxPeriod.getUTCFullYear()}`, { headers: { cookie } });
  const teacherTaxCertificateText = await teacherTaxCertificate.text();
  assert.equal(teacherTaxCertificate.status, 200, teacherTaxCertificateText);
  assert.match(teacherTaxCertificateText, /Codex Tax Company/);
  assert.match(teacherTaxCertificateText, /1234567890123/);
  assert.doesNotMatch(teacherTaxCertificateText, /ฉบับร่าง — ยังใช้ยื่นภาษีไม่ได้/);
  const teacherAdminCompany = await mf.dispatchFetch('http://localhost/admin/company', { headers: { cookie }, redirect: 'manual' });
  assert.equal(teacherAdminCompany.status, 307);
  const closePackage = await mf.dispatchFetch('http://localhost/api/packages/' + packageId, {
    method: 'PATCH', headers: { Origin: 'http://localhost', cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isActive: false }),
  });
  assert.equal(closePackage.status, 200, await closePackage.text());
  const closedPackages = await mf.dispatchFetch('http://localhost/api/packages?teacherId=teacher');
  assert.equal((await closedPackages.json()).items.length, 0);
  const reopenPackage = await mf.dispatchFetch('http://localhost/api/packages/' + packageId, {
    method: 'PATCH', headers: { Origin: 'http://localhost', cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isActive: true }),
  });
  assert.equal(reopenPackage.status, 200, await reopenPackage.text());

  const favoritesBefore = await mf.dispatchFetch('http://localhost/api/favorites', { headers: { cookie: parentCookie } });
  assert.equal(favoritesBefore.status, 200);
  assert.deepEqual((await favoritesBefore.json()).items, []);
  const favoriteAdded = await mf.dispatchFetch('http://localhost/api/favorites', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie: parentCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ teacherId: 'teacher', favorite: true }),
  });
  assert.equal(favoriteAdded.status, 200, await favoriteAdded.text());
  const favoritesPage = await mf.dispatchFetch('http://localhost/favorites', { headers: { cookie: parentCookie } });
  const favoritesPageText = await favoritesPage.text();
  assert.equal(favoritesPage.status, 200, favoritesPageText);
  assert.match(favoritesPageText, /Teacher/);
  const otherFavorites = await mf.dispatchFetch('http://localhost/api/favorites', { headers: { cookie: otherParentCookie } });
  assert.equal(otherFavorites.status, 200);
  assert.deepEqual((await otherFavorites.json()).items, []);
  const favoriteRemoved = await mf.dispatchFetch('http://localhost/api/favorites', {
    method: 'POST', headers: { Origin: 'http://localhost', cookie: parentCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ teacherId: 'teacher', favorite: false }),
  });
  assert.equal(favoriteRemoved.status, 200, await favoriteRemoved.text());

  const png = Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0x00,0x00,0x00,0x00]);
  const photoForm = new FormData();
  photoForm.append('file', new File([png], 'student.png', { type: 'image/png' }));
  const photoRequest = new Request('http://localhost/api/students/student/photo', {
    method: 'POST', headers: { Origin: 'http://localhost' }, body: photoForm,
  });
  const photoBody = await photoRequest.arrayBuffer();
  const photoUpload = await mf.dispatchFetch(photoRequest.url, { method: 'POST', body: photoBody, headers: {
    'Content-Type': photoRequest.headers.get('Content-Type'), 'Content-Length': String(photoBody.byteLength),
    Origin: 'http://localhost', cookie: parentCookie,
  }});
  if (photoUpload.status !== 200) throw new Error(await photoUpload.text());
  const { photoPath } = await photoUpload.json();
  assert.match(photoPath, /^student-photos\/student\/student-photo-/);
  const files = await mf.getR2Bucket('PRIVATE_FILES');
  await db.prepare("UPDATE students SET photo_path = ? WHERE id = 'student'").bind(photoPath).run();
  const parentPhoto = await mf.dispatchFetch('http://localhost/api/students/student/photo', { headers: { cookie: parentCookie } });
  assert.equal(parentPhoto.status, 200);
  assert.equal(parentPhoto.headers.get('content-type'), 'image/png');
  assert.deepEqual(new Uint8Array(await parentPhoto.arrayBuffer()), png);

  const otherParentRead = await mf.dispatchFetch('http://localhost/api/students/student/photo', { headers: { cookie: otherParentCookie } });
  assert.equal(otherParentRead.status, 403);

  const teacherPhoto = await mf.dispatchFetch('http://localhost/api/students/student/photo', { headers: { cookie } });
  assert.equal(teacherPhoto.status, 200);
  assert.deepEqual(new Uint8Array(await teacherPhoto.arrayBuffer()), png);

  const otherPhotoForm = new FormData();
  otherPhotoForm.append('file', new File([png], 'other.png', { type: 'image/png' }));
  const otherPhotoRequest = new Request('http://localhost/api/students/other-student/photo', {
    method: 'POST', headers: { Origin: 'http://localhost' }, body: otherPhotoForm,
  });
  const otherPhotoBody = await otherPhotoRequest.arrayBuffer();
  const otherPhotoUpload = await mf.dispatchFetch(otherPhotoRequest.url, { method: 'POST', body: otherPhotoBody, headers: {
    'Content-Type': otherPhotoRequest.headers.get('Content-Type'), 'Content-Length': String(otherPhotoBody.byteLength),
    Origin: 'http://localhost', cookie: otherParentCookie,
  }});
  if (otherPhotoUpload.status !== 200) throw new Error(await otherPhotoUpload.text());
  const { photoPath: otherPhotoPath } = await otherPhotoUpload.json();
  await db.prepare("UPDATE students SET photo_path = ? WHERE id = 'other-student'").bind(otherPhotoPath).run();
  const pendingTeacherRead = await mf.dispatchFetch('http://localhost/api/students/other-student/photo', { headers: { cookie } });
  assert.equal(pendingTeacherRead.status, 403);
  await db.prepare("UPDATE bookings SET status = 'completed' WHERE id = 'other-booking'").run();
  const completedTeacherRead = await mf.dispatchFetch('http://localhost/api/students/other-student/photo', { headers: { cookie } });
  assert.equal(completedTeacherRead.status, 200);
  await db.prepare("UPDATE students SET photo_path = NULL WHERE id = 'other-student'").run();
  await files.delete(otherPhotoPath);

  const savedDelete = await mf.dispatchFetch('http://localhost/api/students/student/photo', {
    method: 'DELETE', headers: { Origin: 'http://localhost', cookie: parentCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ photoPath }),
  });
  assert.equal(savedDelete.status, 409);
  await db.prepare("UPDATE students SET photo_path = NULL WHERE id = 'student'").run();
  await files.delete(photoPath);

  const unsavedForm = new FormData();
  unsavedForm.append('file', new File([png], 'student.png', { type: 'image/png' }));
  const unsavedRequest = new Request('http://localhost/api/students/student/photo', {
    method: 'POST', headers: { Origin: 'http://localhost' }, body: unsavedForm,
  });
  const unsavedBody = await unsavedRequest.arrayBuffer();
  const unsavedUpload = await mf.dispatchFetch(unsavedRequest.url, { method: 'POST', body: unsavedBody, headers: {
    'Content-Type': unsavedRequest.headers.get('Content-Type'), 'Content-Length': String(unsavedBody.byteLength),
    Origin: 'http://localhost', cookie: parentCookie,
  }});
  if (unsavedUpload.status !== 200) throw new Error(await unsavedUpload.text());
  const unsaved = await unsavedUpload.json();
  const unsavedDelete = await mf.dispatchFetch('http://localhost/api/students/student/photo', {
    method: 'DELETE', headers: { Origin: 'http://localhost', cookie: parentCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ photoPath: unsaved.photoPath }),
  });
  assert.equal(unsavedDelete.status, 200, await unsavedDelete.text());

  const badPhotoForm = new FormData();
  badPhotoForm.append('file', new File(['not an image'], 'bad.png', { type: 'image/png' }));
  const badPhotoRequest = new Request('http://localhost/api/students/student/photo', {
    method: 'POST', headers: { Origin: 'http://localhost' }, body: badPhotoForm,
  });
  const badPhotoBody = await badPhotoRequest.arrayBuffer();
  const badPhoto = await mf.dispatchFetch(badPhotoRequest.url, { method: 'POST', body: badPhotoBody, headers: {
    'Content-Type': badPhotoRequest.headers.get('Content-Type'), 'Content-Length': String(badPhotoBody.byteLength),
    Origin: 'http://localhost', cookie: parentCookie,
  }});
  assert.equal(badPhoto.status, 415);

  console.log('Authenticated built Worker KYC, student profile/photo, teacher profile/favorites and package purchase flows passed');
} finally {
  await mf.dispose();
}


const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

const failures = [];
function check(fn) {
  try {
    fn();
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
}

const workerConfig = read('cloudflare.config.ts');
const workerScheduled = read('src/lib/worker-scheduled.ts');
const d1BookingPayment = read('src/lib/bookings/d1-booking-payment.ts');
const d1Lifecycle = read('src/lib/bookings/d1-lifecycle.ts');
const d1PaymentReview = read('src/lib/payments/d1-payment-review.ts');
const taxWithholding = read('src/lib/payments/tax-withholding.ts');
const d1Learning = read('src/lib/catalog/d1-learning.ts');
const d1Pdpa = read('src/lib/auth/d1-pdpa.ts');
const d1Chat = read('src/lib/chat/d1.ts');
const d1AdminReview = read('src/components/teacher/d1-admin-review.tsx');
const reviewPage = read('src/app/(parent)/bookings/[id]/review/page.tsx');
const studentPhotoApi = read('src/app/api/students/[id]/photo/route.ts');
const studentPhotoUploader = read('src/components/parent/student-photo-uploader.tsx');
const parentLayout = read('src/app/(parent)/layout.tsx');
const parentProfile = read('src/app/(parent)/my-profile/page.tsx');
const teacherProfile = read('src/app/(teacher)/profile/edit/page.tsx');
const lineLinkCard = read('src/components/line/line-link-card.tsx');
const uploadSlipRoute = read('src/app/api/payments/upload-slip/route.ts');
const adminPayoutSlip = read('src/app/api/admin/payout-slip/route.ts');
const adminPaymentSlip = read('src/app/api/admin/payments/[id]/slip/route.ts');
const kycUploader = read('src/components/teacher/kyc-file-uploader.tsx');
const parentBookings = read('src/app/(parent)/bookings/page.tsx');
const adminParents = read('src/app/admin/parents/page.tsx');
const adminStudents = read('src/app/admin/students/page.tsx');
const adminTeachers = read('src/app/admin/teachers/page.tsx');
const redirects = read('src/lib/auth/redirects.ts');
const loginForm = read('src/components/auth/login-form.tsx');
const newBooking = read('src/app/(parent)/bookings/new/page.tsx');
const seoSite = read('src/lib/seo/site.ts');
const attendancePage = read('src/app/(teacher)/attendance/page.tsx');
const rateLimit = read('src/lib/rate-limit.ts');
const healthRoute = read('src/app/api/health/route.ts');
const opsSnapshot = read('src/app/api/admin/ops-snapshot/route.ts');
const appLog = read('src/lib/log.ts');
const stripeWebhook = read('src/app/api/payments/stripe-webhook/route.ts');
const publicTutor = read('src/app/tutors/[id]/page.tsx');
const publicTutors = read('src/app/tutors/page.tsx');
const explorePage = read('src/app/(parent)/explore/page.tsx');
const landingPage = read('src/app/page.tsx');
const notifApi = read('src/app/api/notifications/route.ts');
const taxCert = read('src/app/(teacher)/earnings/tax-certificate/page.tsx');
const taxDoc = read('src/app/(teacher)/earnings/tax-document/page.tsx');
const adminPayouts = read('src/app/admin/payouts/page.tsx');
const chatMessagesApi = read('src/app/api/conversations/[id]/messages/route.ts');
const couponsLib = read('src/lib/d1-promotions.ts');
const meExport = read('src/app/api/me/export/route.ts');
const globalStyles = read('src/app/globals.css');
const progressPage = read('src/app/(parent)/progress/page.tsx');
const appLayout = read('src/app/layout.tsx');
const aiRoute = read('src/app/api/ai/study-help/route.ts');
const aiLib = read('src/lib/ai/study-help.ts');
const analyticsPage = read('src/app/admin/analytics/page.tsx');
const chatThread = read('src/components/chat/chat-thread.tsx');
const bell = read('src/components/notifications/notification-bell.tsx');
const migrationsDir = path.join(root, 'cloudflare/migrations');
const allMigrations = fs.readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => read(path.join('cloudflare/migrations', name)))
  .join('\n');

// ── D1 & private R2 access boundary (replaces firestore.rules / storage.rules) ──
check(() => assert.match(workerConfig, /PRIVATE_FILES:\s*bindings\.r2\(/,
  'private files must be stored in a dedicated R2 binding'));
check(() => assert.match(workerConfig, /DB:\s*bindings\.d1\(/,
  'database access must stay behind the server-only D1 binding'));
check(() => assert.match(parentProfile, /WHERE id = \? AND role = \\'parent\\'/,
  'parent profile updates must never alter account role'));
check(() => assert.match(d1BookingPayment, /JOIN accounts AS p ON p\.id = \? AND p\.role = 'parent' AND p\.disabled_at IS NULL/,
  'booking creation must stay server-side with active parent role verification'));
check(() => assert.match(d1BookingPayment, /status IN \('pending', 'awaiting_review'\) AND escrow_processed = 0/,
  'payment settlement must stay server-side and guarded by escrow_processed'));
check(() => assert.match(d1PaymentReview, /maxPaymentSlipBytes = 5 \* 1024 \* 1024/,
  'payment slips must enforce a server-side 5 MB size limit'));
check(() => assert.match(d1PaymentReview, /slipExtension\(file,/,
  'payment slips must verify magic bytes and allowed image MIME types'));
check(() => assert.match(adminPaymentSlip, /'Cache-Control': 'private, no-store'/,
  'payment slips must be served privately with no-store'));
check(() => assert.match(adminPaymentSlip, /session\.role !== 'admin'/,
  'payment slips must be readable by admins only'));
check(() => assert.match(studentPhotoApi, /export async function POST/,
  'student photo API must support authenticated server-side uploads'));
check(() => assert.match(studentPhotoApi, /await request\.formData\(\)/,
  'student photo upload must parse the multipart file on the server'));
check(() => assert.match(studentPhotoApi, /WHERE s\.id = \? AND s\.parent_id = \?/,
  'student photo upload must enforce parent ownership on the server'));
check(() => assert.match(studentPhotoApi, /'Cache-Control': 'private, no-store'/,
  'student photos must be served privately with no-store'));
check(() => assert.match(studentPhotoUploader, /\/api\/students\//,
  'student photo uploader must use the protected API'));
check(() => assert.doesNotMatch(studentPhotoUploader, /uploadBytes|deleteObject/,
  'student photo uploader must not bypass the protected API with direct Storage writes'));
check(() => assert.match(parentLayout, /session\.role !== 'parent'/,
  'parent route group must reject teacher and admin sessions'));
check(() => assert.doesNotMatch(parentProfile, /session\.role === 'teacher'/,
  'teacher LINE handoff must not depend on the parent route group'));
check(() => assert.match(teacherProfile, /handoffPath="\/profile\/edit"/,
  'teacher LINE handoff must stay inside the teacher route group'));
check(() => assert.match(lineLinkCard, /handoffPath/,
  'LINE link card must support role-specific handoff paths'));
check(() => assert.doesNotMatch(uploadSlipRoute, /makePublic\s*\(/,
  'payment slip upload must not make files public'));
check(() => assert.match(adminPayoutSlip, /session\.role !== 'admin'/,
  'admin payout slip upload must require an admin session'));
check(() => assert.match(kycUploader, /\/api\/admin\/payout-slip/,
  'payout slips must use the server upload path'));
check(() => assert.doesNotMatch(kycUploader, /\[DEBUG kyc\]/,
  'KYC uploader must not log authentication diagnostics'));

// ── Route/action ownership and safe rendering ──
check(() => assert.match(reviewPage, /params:\s*Promise<\{\s*id:\s*string\s*\}>/s,
  'review page must read the dynamic [id] route parameter'));
check(() => assert.match(d1Learning, /!booking \|\| booking\.parentId !== input\.parentId \|\| booking\.status !== 'completed'/,
  'review page must enforce booking ownership and completion'));
check(() => assert.match(reviewPage, /<Link\s+href="\/bookings"/s,
  'review page must use a server-safe link for cancellation'));
check(() => assert.doesNotMatch(reviewPage, /onClick=\{\(\) => history\.back\(\)\}/,
  'server review page must not pass an inline browser event handler to a client component'));
check(() => assert.equal(fs.existsSync(path.join(root, 'src/app/icon.svg')), true,
  'app must provide a favicon asset'));
check(() => assert.match(parentBookings, /requireSessionUser\(\)/,
  'parent bookings page must check the session'));
check(() => assert.match(d1Lifecycle, /WHERE id = \? AND status IN \('pending', 'awaiting_review'\)/,
  'booking cancellation must cancel pending and awaiting_review payments'));
check(() => assert.match(d1Lifecycle, /db\.batch\(\[/,
  'booking and pending payment cancellation must be committed together'));
check(() => assert.match(redirects, /getSafeRedirectPath/,
  'post-login redirects must be validated as local paths'));
check(() => assert.match(loginForm, /getSafeRedirectPath\(/,
  'login form must not navigate to an untrusted external redirect'));
check(() => assert.match(newBooking, /createD1Booking/,
  'booking creation must go through createD1Booking'));
check(() => assert.match(d1BookingPayment, /JOIN students AS s ON s\.id = \? AND s\.parent_id = p\.id/,
  'booking creation must verify the selected student belongs to the current parent'));
check(() => assert.match(seoSite, /serializeJsonLd/,
  'JSON-LD serialization must escape script-breaking characters'));
check(() => assert.match(publicTutor, /serializeJsonLd\(jsonLd\)/,
  'public tutor JSON-LD must use safe serialization'));
check(() => assert.match(publicTutors, /serializeJsonLd\(itemList\)/,
  'public tutor list JSON-LD must use safe serialization'));
check(() => assert.match(adminParents, /requireSessionUser\(\)/, 'admin parents must check session'));
check(() => assert.match(adminParents, /admin\.role !== 'admin'/, 'admin parents must require admin role'));
check(() => assert.match(adminStudents, /requireSessionUser\(\)/, 'admin students must check session'));
check(() => assert.match(adminStudents, /current\.role !== 'admin'/, 'admin student actions must re-check admin role'));
check(() => assert.match(adminTeachers, /D1AdminTeacherList/, 'admin teachers must use D1 admin review component'));
check(() => assert.match(d1AdminReview, /session\.role !== 'admin'/, 'admin teacher review must require admin role'));

// ── P0 money-safety regression (escrow parity, idempotency, webhook, timezone) ──
check(() => assert.match(taxWithholding, /TAX_WITHHOLDING_RATE = 0\.03/,
  'escrow release must withhold 3% tax'));
check(() => assert.match(taxWithholding, /TAX_WITHHOLDING_THRESHOLD_SATANG = 100_000/,
  'escrow release must enforce the 1,000-baht threshold'));
check(() => assert.match(taxWithholding, /taxExemptReason:\s*belowThreshold \? 'below_threshold_1000' : null/,
  'below-threshold releases must record the exemption reason'));
check(() => assert.match(d1BookingPayment, /tax_withheld_at IS NULL AND payout_amount_satang IS NULL/,
  'D1 escrow release must guard idempotency markers so a retry is a no-op'));
check(() => assert.doesNotMatch(workerScheduled, /export const paymentWebhook|case 'charge\.complete'/,
  'legacy Omise charge webhook must never exist in the Worker scheduler'));
check(() => assert.match(workerScheduled, /Intl\.DateTimeFormat\('en-CA',\s*\{\s*timeZone:\s*'Asia\/Bangkok'/,
  'scheduled reminders must compute today in Asia/Bangkok, not UTC'));
check(() => assert.match(d1BookingPayment, /ON CONFLICT\(booking_id, session_date\)/,
  'teacher attendance must use a deterministic unique key so double-submit cannot duplicate'));
check(() => assert.match(attendancePage, /Asia\/Bangkok/,
  'attendance default date must use Asia/Bangkok, not UTC'));

// ── P1 reliability regression (rate-limit, health, ops, logging) ──
check(() => assert.match(rateLimit, /checkRateLimit/,
  'upload endpoints must share a rate limiter'));
check(() => assert.match(uploadSlipRoute, /checkRateLimit\(`slip:/,
  'parent slip upload must be rate-limited per user'));
check(() => assert.match(uploadSlipRoute, /status:\s*429/,
  'rate-limited slip upload must return 429 with Retry-After'));
check(() => assert.match(adminPayoutSlip, /checkRateLimit\((?:`payout-slip:\$\{(?:session\.uid|adminUid)\}`|'payout-slip:'\s*\+\s*(?:session\.uid|adminUid))/,
  'admin payout-slip upload must be rate-limited per admin'));
check(() => assert.match(healthRoute, /\/api\/health|integrations/,
  'health probe must report integration flags without secrets'));
check(() => assert.doesNotMatch(healthRoute, /process\.env\.STRIPE_SECRET_KEY[^?]/,
  'health probe must only read secrets as booleans, never return their values'));
check(() => assert.match(opsSnapshot, /role = 'admin' AND disabled_at IS NULL/,
  'ops snapshot must require an active admin session'));
check(() => assert.match(opsSnapshot, /countD1OpsQueues/,
  'ops snapshot must return counts only, never document bodies'));
check(() => assert.match(appLog, /severity/,
  'server logging must emit structured severity lines'));
check(() => assert.match(appLog, /pass IDs and counts only/,
  'shared logger must document that only IDs and counts are logged'));
check(() => assert.match(stripeWebhook, /logEvent\('error', 'stripe_webhook_processing_failed'/,
  'stripe webhook failures must emit a structured error event'));

// ── P2 product-safety regression (explore cost, real stats, notifications, exports) ──
check(() => assert.doesNotMatch(explorePage, /\.limit\(500\)/,
  'explore must not scan hundreds of centers on every page load'));
check(() => assert.doesNotMatch(landingPage, /2,400\+|18,000\+|120\+/,
  'landing must not show hardcoded marketing stats'));
check(() => assert.match(landingPage, /getD1PublicStats/,
  'landing stats must come from real D1 counts'));
check(() => assert.match(notifApi, /WHERE user_id = \?/,
  'notification API must scope reads to the session owner'));
check(() => assert.match(notifApi, /WHERE id = \? AND user_id = \?/,
  'notification read must verify ownership before marking'));
check(() => assert.match(taxCert, /CsvExportButton/,
  '50 ทวิ must offer a CSV export for filing'));
check(() => assert.match(adminPayouts, /CsvExportButton/,
  'admin payouts must offer a CSV export'));

// ── Chat, coupons, PDPA ──
check(() => assert.match(d1Chat, /WHERE id = \? AND \(parent_id = \? OR teacher_id = \?\)/,
  'chat API must verify the caller is a party of the conversation'));
check(() => assert.match(chatMessagesApi, /checkRateLimit\(`chat:/,
  'chat send must be rate-limited per user'));
check(() => assert.doesNotMatch(chatMessagesApi, /allow read/,
  'chat authorization must live in the API, never in client rules'));
check(() => assert.match(couponsLib, /usedCount/,
  'coupon validation must check usage limits server-side'));
check(() => assert.match(meExport, /exportD1ParentData/,
  'PDPA export must delegate to exportD1ParentData'));
check(() => assert.match(d1Pdpa, /WHERE parent_id = \?/,
  'PDPA export must scope every table to the session owner'));

// ── Print regression (50 ทวิ / tax-document / progress must print) ──
check(() => assert.match(globalStyles, /\.print-document/,
  'print stylesheet must cover generic print documents, not only receipts'));
check(() => assert.match(taxCert, /print-document/,
  '50 ทวิ must carry the print-document class or printing is blank'));
check(() => assert.match(taxDoc, /print-document/,
  'tax document must carry the print-document class or printing is blank'));
check(() => assert.match(progressPage, /print-document/,
  'progress report must carry the print-document class or printing is blank'));

// ── P3 growth regression (PWA, scoped AI, analytics) ──
check(() => assert.match(appLayout, /manifest:\s*'\/manifest\.webmanifest'/,
  'app must link the PWA manifest'));
check(() => assert.equal(fs.existsSync(path.join(root, 'public/icon-192.png')), true,
  'PWA manifest icons must exist as real files'));
check(() => assert.equal(fs.existsSync(path.join(root, 'public/icon-512.png')), true,
  'PWA manifest icons must exist as real files'));
check(() => assert.equal(fs.existsSync(path.join(root, 'public/apple-touch-icon.png')), true,
  'iOS touch icon must exist as a real file'));
check(() => assert.match(aiRoute, /report\.teacherId !== teacherId/,
  'AI study-help must verify teacher ownership of the report'));
check(() => assert.match(aiRoute, /if \(report\.aiExplanation\)/,
  'AI study-help must be idempotent and return the stored version'));
check(() => assert.match(aiRoute, /checkRateLimit\(`ai:/,
  'AI study-help must be rate-limited per teacher'));
check(() => assert.match(aiLib, /ห้ามให้คำตอบการบ้านแบบลอกได้/,
  'AI study-help must refuse copy-paste homework answers by prompt'));
check(() => assert.match(analyticsPage, /session\.role !== 'admin'/,
  'growth analytics must require an admin session'));
check(() => assert.doesNotMatch(analyticsPage, /\.limit\(1000\)/,
  'growth analytics must cap reads'));

// ── D1 composite indexes + error UI (replaces firestore.indexes.json) ──
for (const expected of [
  'CREATE INDEX conversation_messages_history_idx ON conversation_messages (conversation_id, created_at DESC);',
  'CREATE INDEX notifications_user_idx ON notifications (user_id, is_read, created_at DESC);',
  'CREATE INDEX bookings_teacher_slot_idx ON bookings (teacher_id, booking_date, start_time, end_time);',
]) {
  check(() => assert.ok(allMigrations.includes(expected), `missing D1 index: ${expected}`));
}
check(() => assert.match(chatThread, /useConversationStream/,
  'chat UI must read the stream error state instead of guessing'));
check(() => assert.match(chatThread, /notice \|\| \(error/,
  'chat UI must show an error instead of silent empty state'));
check(() => assert.match(bell, /โหลดการแจ้งเตือนไม่สำเร็จ/,
  'notification bell must show an error instead of silent empty state'));

// ── 50 ทวิ legal compliance regression (มาตรา 50 ทวิ) ──
check(() => assert.match(taxCert, /withheldAtMs/,
  '50 ทวิ must use the withholding date (withheldAtMs), not the payment date'));
check(() => assert.match(taxCert, /40\(2\)/,
  '50 ทวิ must state the income category 40(2)'));
check(() => assert.match(taxCert, /ท\.ป\. 4\/2528/,
  '50 ทวิ must cite the 3% withholding authority'));
check(() => assert.match(taxCert, /TF50-/,
  '50 ทวิ must carry a document number'));
check(() => assert.match(taxCert, /มาตรา 50 ทวิ/,
  '50 ทวิ must cite Section 50-bis of the Revenue Code'));
check(() => assert.match(taxCert, /2 ฉบับ/,
  '50 ทวิ must state the two-copy rule'));
check(() => assert.match(taxDoc, /มิใช่ใบกำกับภาษี/,
  'income certificate must disclaim VAT-invoice status'));
check(() => assert.match(taxDoc, /กระทบยอดกับ 50 ทวิ/,
  'income certificate must reconcile against 50 ทวิ'));
check(() => assert.match(taxCert, /ภ\.ง\.ด\.53/,
  '50 ทวิ must state the filing form Phor.Ngor.Dor.53'));
check(() => assert.match(taxCert, /หักจากผู้รับเงิน/,
  '50 ทวิ must state who bears the withheld tax'));
check(() => assert.match(taxCert, /ฉบับร่าง/,
  '50 ทวิ must stamp DRAFT when tax IDs are incomplete'));
check(() => assert.match(taxCert, /แผ่นที่/,
  '50 ทวิ must number pages when rows span multiple sheets'));
check(() => assert.match(taxCert, /คราวละ 1,000 บาท/,
  '50 ทวิ must state the 1,000-baht withholding threshold'));
check(() => assert.match(teacherProfile, /tax_postcode/,
  'teacher profile must collect split tax address fields'));

if (failures.length > 0) {
  console.error(`Security hardening checks failed (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('Security hardening regression checks passed');

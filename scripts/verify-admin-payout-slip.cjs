// Verify the D1/R2 teacher payout slip flow (admin uploads private R2 slip ->
// authenticated admin/owner reads via /api/payouts/{id}/slip -> manual approval
// requires slip evidence).
//
// Legacy Firebase checks (kyc-file-uploader.tsx, onIdTokenChanged, 7-day signed
// URLs) have been replaced with the actual Cloudflare D1/R2 invariants.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const exists = (relative) => fs.existsSync(path.join(root, relative));

const uploadRoute = read('src/app/api/admin/payout-slip/route.ts');
const d1Slips = read('src/lib/payments/d1-payout-slips.ts');
const slipRoutePath = 'src/app/api/payouts/[id]/slip/route.ts';
const reviewRoute = read('src/app/api/admin/payouts/[id]/review/route.ts');
const d1Payouts = read('src/lib/payments/d1-payouts.ts');
const reviewList = read('src/components/admin/d1-payout-review-list.tsx');
const adminPayouts = read('src/app/admin/payouts/page.tsx');
const teacherEarnings = read('src/app/(teacher)/earnings/page.tsx');
const taxReport = read('src/app/admin/tax-report/page.tsx');
const slipRule = read('src/lib/payout-slip.ts');
const middleware = read('src/middleware.ts');

// ── 1. Admin-only upload to private R2 (returns path, never signed URL) ─────
assert.match(uploadRoute, /getSessionUser\(\)/,
  'payout slip upload must require an authenticated session');
assert.match(uploadRoute, /session\.role !== 'admin'/,
  'payout slip upload must stay admin-only on the server');
assert.match(uploadRoute, /request\.headers\.get\('Origin'\) !== request\.nextUrl\.origin/,
  'payout slip upload must enforce same-origin requests');
assert.match(uploadRoute, /getPrivateFiles\(\)/,
  'payout slip upload must store files in the private R2 binding');
assert.match(uploadRoute, /uploadD1PayoutSlip\(/,
  'payout slip upload route must delegate to uploadD1PayoutSlip');
assert.match(uploadRoute, /checkRateLimit\('payout-slip:' \+ session\.uid/,
  'payout slip upload must be rate-limited per admin');
assert.match(uploadRoute, /return NextResponse\.json\(\{ ok: true, path: result\.path \}, \{ status: 201 \}\)/,
  'payout slip upload route must return the R2 private path without a signed URL');
assert.doesNotMatch(uploadRoute, /getSignedUrl|createSignedUrl|makePublic|slipURL/,
  'payout slip upload route must not generate signed or public URLs');

assert.match(d1Slips, /SELECT id FROM accounts WHERE id = \? AND role = 'admin' AND disabled_at IS NULL/,
  'uploadD1PayoutSlip must re-check active admin role in D1');
assert.match(d1Slips, /maxPayoutSlipBytes = 10 \* 1024 \* 1024/,
  'payout slip upload must enforce a 10 MB server-side size limit');
assert.match(d1Slips, /payoutFileType\(file\.type, fileBytes\)/,
  'payout slip upload must validate MIME type and file magic bytes');
assert.match(d1Slips, /'payout-slips\/' \+ payoutId \+ '\/'/,
  'R2 slip key must be scoped to its own payout id');
assert.match(d1Slips, /UPDATE payouts SET slip_object_key = \?, slip_content_type = \?, slip_file_name = \?, slip_uploaded_at = unixepoch\(\), updated_at = unixepoch\(\) WHERE id = \? AND status IN \('requested', 'processing'\)/,
  'slip metadata must only attach to requested/processing payouts in D1');
assert.match(d1Slips, /await files\.delete\(key\)/,
  'failed D1 updates must clean up the newly uploaded R2 object');
assert.match(d1Slips, /if \(payout\.previousKey\) await files\.delete\(payout\.previousKey\)/,
  'replacing a slip must clean up the previous R2 object');

// ── 2. Authenticated slip serving route scoped to admin or owner teacher ────
assert.ok(exists(slipRoutePath),
  'a route that serves payout slips on demand must exist');
const slipRoute = read(slipRoutePath);
assert.match(slipRoute, /getSessionUser\(\)/,
  'payout slip read route must require an authenticated session');
assert.match(slipRoute, /SELECT role FROM accounts WHERE id = \? AND disabled_at IS NULL/,
  'payout slip read route must re-check active account status and role in D1');
assert.match(slipRoute, /account\.role !== 'admin' && payout\.teacherId !== session\.uid/,
  'payout slips must be limited to active admins and the teacher who owns the payout');
assert.match(slipRoute, /!key\.startsWith\('payout-slips\/' \+ id \+ '\/'\)/,
  'served slip key must be scoped to its own payout id');
assert.match(slipRoute, /'Cache-Control': 'private, no-store'/,
  'payout slips must be served privately with no-store');
assert.match(slipRoute, /'X-Content-Type-Options': 'nosniff'/,
  'payout slips must set X-Content-Type-Options: nosniff');
assert.doesNotMatch(slipRoute, /7 \* 24 \* 60 \* 60 \* 1000/,
  'payout slips must not use 7-day signed URLs');
assert.doesNotMatch(slipRoute, /getSignedUrl|createSignedUrl|makePublic/,
  'payout slip read route must stream from private R2 instead of generating signed/public URLs');

// ── 3. UI & approval flow require slip evidence and never link expiring URLs ─
assert.match(reviewList, /fetch\('\/api\/admin\/payout-slip'/,
  'admin payout review list must upload slips via /api/admin/payout-slip');
assert.match(reviewList, /href=\{'\/api\/payouts\/' \+ encodeURIComponent\(item\.id\) \+ '\/slip'\}/,
  'admin payout review list must open slips through the authenticated route');
assert.doesNotMatch(reviewList, /slipURL/,
  'admin payout review list must not link a stored signed URL directly');
assert.doesNotMatch(adminPayouts, /slipURL/,
  'admin payouts page must not link a stored signed URL directly');
assert.doesNotMatch(teacherEarnings, /slipURL/,
  'teacher earnings page must not link a stored signed URL directly');
assert.match(reviewList, /disabled=\{busy === item\.id \|\| uploading === item\.id \|\| !item\.slipAvailable\}/,
  'admin manual approve button must stay disabled until a slip is available');
assert.doesNotMatch(reviewList, /กรุณาเข้าสู่ระบบด้วยบัญชีของครูเจ้าของโปรไฟล์/,
  'the teacher sign-in prompt must not leak into the admin payouts UI');
assert.doesNotMatch(adminPayouts, /กรุณาเข้าสู่ระบบด้วยบัญชีของครูเจ้าของโปรไฟล์/,
  'the teacher sign-in prompt must not leak into the admin payouts page');

assert.match(adminPayouts, /requireSessionUser\(\)/,
  'admin payouts page must require a verified session');
assert.match(adminPayouts, /session\.role !== 'admin'/,
  'admin payouts page must enforce admin role');
assert.match(adminPayouts, /D1PayoutReviewList/,
  'admin payouts page must render D1PayoutReviewList');
assert.match(adminPayouts, /slipAvailable: Number\(item\.slipAvailable\) === 1/,
  'admin payouts page must pass D1 slipAvailable state to the review list');

assert.match(reviewRoute, /session\.role !== 'admin'/,
  'payout review route must stay admin-only');
assert.match(reviewRoute, /request\.headers\.get\('Origin'\) !== request\.nextUrl\.origin/,
  'payout review route must enforce same-origin requests');
assert.match(reviewRoute, /reviewD1Payout\(/,
  'payout review route must delegate manual approvals to reviewD1Payout');

assert.match(d1Payouts, /SELECT id FROM accounts WHERE id = \? AND role = 'admin' AND disabled_at IS NULL/,
  'reviewD1Payout must re-check active admin role in D1');
assert.match(d1Payouts, /if \(!payout\.slipObjectKey\) return \{ ok: false, error: 'slip_required' as const \}/,
  'reviewD1Payout must require slip_object_key before marking a manual payout paid');
assert.match(d1Payouts, /'slipAvailable', CASE WHEN p\.slip_object_key IS NULL THEN 0 ELSE 1 END/,
  'listD1AdminPayouts must project slip availability from slip_object_key');

assert.match(slipRule, /if \(input\.useConnect\) return false/,
  'Stripe Connect transfers carry a transfer id, so no slip is required');
assert.doesNotMatch(slipRule, /slipURL/,
  'the slip rule must reason about the stored slip reference, not an expiring URL');

// ── 4. Admin teacher links must not point to parent-only /teachers/{id} ─────
assert.doesNotMatch(adminPayouts, /href=\{`\/teachers\//,
  'admin payouts must not link to the parent-only /teachers/{id} route');
assert.doesNotMatch(reviewList, /\/teachers\//,
  'admin payout review list must not link to the parent-only /teachers/{id} route');
assert.doesNotMatch(taxReport, /href=\{`\/teachers\//,
  'admin tax report must not link to the parent-only /teachers/{id} route');
assert.match(taxReport, /href=\{`\/admin\/teachers\/\$\{row\.teacherId\}`\}/,
  'admin tax report must link to the admin teacher record');

assert.doesNotMatch(middleware, /'\/teachers\/',/,
  "PROTECTED_ROUTES must not keep the '/teachers/' entry that pathname.startsWith(route + '/') can never match");

console.log('admin payout slip D1/R2 verify passed');

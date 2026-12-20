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

const types = read('src/types/firestore.ts');
const confirmRoute = read('src/app/api/payments/confirm/route.ts');
const d1PaymentReview = read('src/lib/payments/d1-payment-review.ts');
const adminReviewRoute = read('src/app/api/admin/payments/[id]/review/route.ts');
const paymentFlow = read('src/components/booking/payment-flow.tsx');
const badge = read('src/components/ui/badge.tsx');
const nav = read('src/components/layout/nav.tsx');
const adminPagePath = path.join(root, 'src/app/admin/payments/page.tsx');
const adminRoutePath = path.join(root, 'src/app/api/admin/payments/[id]/slip/route.ts');
const agentPath = path.join(root, 'src/lib/payments/slip-agent.ts');
const workerConfig = read('cloudflare.config.ts');
const envExample = read('.env.example');

check(() => assert.match(types, /PaymentStatus = .*awaiting_review/,
  'payments must model the awaiting_review state'));
check(() => assert.match(types, /slipPath\?: string/,
  'payments must persist the private slip path'));
check(() => assert.match(confirmRoute, /awaiting_review/,
  'bank transfer confirmation must enter awaiting_review'));
check(() => assert.match(confirmRoute, /slipObjectKey/,
  'bank transfer confirmation must require an uploaded private slip'));
check(() => assert.match(confirmRoute, /analyzePaymentSlip/,
  'bank transfer confirmation must run the slip agent pre-check'));

// No LLM-based slip auto-approval anywhere in either booking or package bank_transfer branches.
const bankBranches = [...confirmRoute.matchAll(/method === 'bank_transfer'\) \{([\s\S]*?)\n\s{2,4}\}/g)].map((m) => m[1]);
check(() => assert.ok(bankBranches.length >= 2,
  'confirm route must contain bank_transfer branches for both bookings and packages'));
for (const branch of bankBranches) {
  check(() => assert.doesNotMatch(branch, /markD1PaymentPaid|markD1PackagePaymentPaid|markPaymentPaid|status\s*[:=]\s*'paid'/,
    'a bank_transfer branch must never mark a payment paid itself'));
}

check(() => assert.equal(
  fs.existsSync(path.join(root, 'src/lib/payments/auto-approve.ts')),
  false,
  'the LLM-based slip auto-approve module must not be reintroduced',
));
for (const [label, content] of [
  ['confirm route', confirmRoute],
  ['d1-payment-review', d1PaymentReview],
  ['slip-agent', read('src/lib/payments/slip-agent.ts')],
  ['.env.example', envExample],
  ['cloudflare.config.ts', workerConfig],
]) {
  check(() => assert.doesNotMatch(content, /SLIP_AUTO_APPROVE/,
    `the slip auto-approve flag must not come back in ${label}`));
}

// Duplicate-slip advisory flag must stay wired for admin review.
check(() => assert.match(confirmRoute + '\n' + d1PaymentReview, /duplicateSlip|slip_hash|slipHash|isDuplicateSlip/,
  'bank transfer flow must still flag duplicate slips for the admin'));
check(() => assert.match(types, /duplicateSlip\?: boolean/,
  'payments must model the duplicate-slip advisory flag'));
check(() => assert.match(paymentFlow, /slipPath/,
  'parent payment flow must submit slipPath for review'));
check(() => assert.match(badge, /awaiting_review:\s*\{\s*label:\s*'รอตรวจสอบสลิป'/s,
  'payment badge must show awaiting review'));
check(() => assert.match(nav, /\/admin\/payments/,
  'admin navigation must expose payment review'));
check(() => assert.equal(fs.existsSync(adminPagePath), true, 'admin payment review page must exist'));
check(() => assert.equal(fs.existsSync(adminRoutePath), true, 'admin signed-slip route must exist'));
check(() => assert.equal(fs.existsSync(agentPath), true, 'slip agent module must exist'));

const adminPage = read('src/app/admin/payments/page.tsx');
const adminSlipRoute = read('src/app/api/admin/payments/[id]/slip/route.ts');
const slipAgent = read('src/lib/payments/slip-agent.ts');
check(() => assert.match(adminPage, /requireSessionUser\(\)/, 'admin payment review must require a session'));
check(() => assert.match(adminPage, /session\.role !== 'admin'/, 'admin payment review must enforce admin access'));
check(() => assert.match(adminReviewRoute, /session\.role !== 'admin'/, 'admin payment review API must enforce admin access'));
check(() => assert.match(adminReviewRoute, /request\.headers\.get\('Origin'\) !== request\.nextUrl\.origin/, 'admin payment review API must enforce same-origin'));
check(() => assert.match(d1PaymentReview, /role = 'admin' AND disabled_at IS NULL/, 'D1 payment review must re-check active admin role'));
check(() => assert.match(d1PaymentReview, /files\.head\(selected\.slipObjectKey\)/, 'D1 payment review must verify the slip exists in R2'));
check(() => assert.match(d1PaymentReview, /markD1PaymentPaid[\s\S]*status = 'failed'|status = 'failed'[\s\S]*markD1PaymentPaid/, 'admin must approve or reject payments through D1 server logic'));
check(() => assert.match(adminSlipRoute, /session\.role !== 'admin'/, 'payment slip viewing must enforce admin access'));
check(() => assert.match(slipAgent, /process\.env\.PAYMENT_SLIP_AGENT_ENABLED !== 'true'/, 'slip agent must fail closed unless explicitly enabled on server'));
check(() => assert.match(slipAgent, /process\.env\.OPENAI_API_KEY/, 'slip agent must read OPENAI_API_KEY only on the server'));
check(() => assert.doesNotMatch(workerConfig, /OPENAI_API_KEY:\s*bindings\.text/, 'OPENAI_API_KEY must never be committed as plaintext in cloudflare.config.ts'));

if (failures.length > 0) {
  console.error(`Bank transfer review checks failed (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('Bank transfer review regression checks passed');

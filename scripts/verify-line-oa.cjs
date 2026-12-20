const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const exists = (file) => fs.existsSync(path.join(root, file));

const migration = read('cloudflare/migrations/0026_line_d1.sql');
const link = read('src/app/api/line/link/route.ts');
const d1Outbox = read('src/lib/line/d1-outbox.ts');
const webhook = read('src/app/api/line/webhook/route.ts');
const health = read('src/app/api/health/route.ts');
const workerConfig = read('cloudflare.config.ts');
const envExample = read('.env.example');
const webLineTypes = read('src/types/line.ts');
const linkCard = read('src/components/line/line-link-card.tsx');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function workerConfigFlag(name) {
  const match = workerConfig.match(new RegExp(`${name}:\\s*bindings\\.text\\(["']([^"']+)["']\\)`));
  return match ? match[1] : null;
}

// Unset must stay fail-closed in D1 outbox and client config.
assert(d1Outbox.includes('if (!enabled || !accessToken) return 0'), 'LINE D1 outbox must default to disabled when unset or missing token');

// Server and browser read different variables, so if either is explicitly set in
// cloudflare.config.ts both must be declared with the exact same value.
const serverFlag = workerConfigFlag('LINE_NOTIFICATIONS_ENABLED');
const clientFlag = workerConfigFlag('NEXT_PUBLIC_LINE_NOTIFICATIONS_ENABLED');
if (serverFlag !== null || clientFlag !== null) {
  assert(serverFlag !== null, 'cloudflare.config.ts must declare LINE_NOTIFICATIONS_ENABLED when client flag is set');
  assert(clientFlag !== null, 'cloudflare.config.ts must declare NEXT_PUBLIC_LINE_NOTIFICATIONS_ENABLED when server flag is set');
  assert(
    serverFlag === clientFlag,
    `LINE flag tiers disagree (server=${serverFlag}, client=${clientFlag}) — change both together`,
  );
  assert(['true', 'false'].includes(serverFlag), `LINE flag must be "true" or "false", got "${serverFlag}"`);
}

assert(link.includes('verifyLineIdToken'), 'LIFF link route must verify LINE tokens');
assert(link.includes("request.headers.get('Origin') !== request.nextUrl.origin"), 'LIFF link route must enforce same-origin requests');
assert(link.includes('getSessionUser()'), 'LIFF link route must require an authenticated session');
assert(migration.includes('CREATE TABLE line_outbox') && migration.includes('UNIQUE (recipient_id, event_type, entity_id)'), 'D1 outbox schema must enforce deterministic deduplication');
assert(migration.includes('line_user_id') && migration.includes('line_notification_enabled') && migration.includes('accounts_line_user_unique'), 'D1 schema must model unique LINE identity and opt-in flag');
assert(d1Outbox.includes('ON CONFLICT(recipient_id, event_type, entity_id) DO NOTHING'), 'D1 outbox enqueue must be idempotent');
assert(d1Outbox.includes("a.disabled_at IS NULL AND a.line_notification_enabled = 1") && d1Outbox.includes('a.line_user_id = o.line_user_id'), 'D1 outbox dispatch must re-check active account and current LINE binding');
assert(d1Outbox.includes("redirect: 'error'") && d1Outbox.includes('AbortSignal.timeout'), 'D1 outbox push must bound timeout and disallow redirects');
assert(webhook.includes('validSignature(raw,') && webhook.includes('x-line-signature'), 'Webhook signature verification must be wired');
assert(!linkCard.includes('LINE_CHANNEL_ACCESS_TOKEN'), 'Client must not contain LINE access token');

// Retired Firebase LINE stubs must stay deleted.
assert(!exists('src/lib/line.ts'), 'Retired LINE stub src/lib/line.ts must stay deleted');
assert(!exists('src/lib/line-outbox.ts'), 'Retired Firestore outbox src/lib/line-outbox.ts must stay deleted');

// All server tiers must agree on what the feature flag means.
for (const value of ["'1'", "'true'", "'yes'", "'on'"]) {
  assert(d1Outbox.includes(value), `D1 outbox flag parsing must accept ${value}`);
  assert(link.includes(value), `LINE link flag parsing must accept ${value}`);
  assert(health.includes(value), `Health flag parsing must accept ${value}`);
}

// Every eventType the app emits must exist in the shared union.
assert(webLineTypes.includes('booking.rescheduled'), 'Shared event union must include booking.rescheduled');

assert(workerConfig.includes('LINE_LIFF_ID'), 'cloudflare.config.ts must declare LINE_LIFF_ID');
assert(envExample.includes('NEXT_PUBLIC_LINE_OFFICIAL_ACCOUNT_ID'), '.env.example must document the public OA id');
assert(!linkCard.includes('@966mqfzj'), 'Client must not hardcode the LINE Official Account id');
assert(!linkCard.includes('line.me/R/ti/p'), 'Client must build the add-friend link from config');

console.log('LINE OA integration checks passed');

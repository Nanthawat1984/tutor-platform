const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/app/api/line/webhook/route.ts'), 'utf8');
const setup = fs.readFileSync(path.join(root, 'scripts/setup-line-rich-menus.cjs'), 'utf8');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(source.includes('const raw = await request.arrayBuffer()'), 'Webhook must verify the raw request body');
assert(source.includes('x-line-signature'), 'Webhook must read the LINE signature header');
assert(source.includes('validSignature(raw,') && source.includes('expected.charCodeAt(index) ^ signature.charCodeAt(index)'), 'Webhook must verify the HMAC-SHA256 signature in constant time');
assert(source.includes("new Response('Invalid signature', { status: 401 })"), 'Webhook must reject invalid signatures');
assert(source.includes("event.type === 'follow'"), 'Webhook must handle follow onboarding');
assert(!source.includes('functions.config().line?.channel_token'), 'Webhook must not use the legacy direct token path');
assert(setup.includes('--dry-run'), 'Rich Menu setup must support dry-run');
assert(setup.includes("'Content-Type': 'image/jpeg'"), 'Rich Menu setup must upload JPEG assets (LINE caps rich menu images at 1MB)');
assert(setup.includes('.jpg'), 'Rich Menu setup must read the generated JPEG assets');
console.log('LINE webhook and Rich Menu checks passed');

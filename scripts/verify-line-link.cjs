const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const linkRoute = fs.readFileSync(path.join(root, 'src/app/api/line/link/route.ts'), 'utf8');
const unlinkRoute = fs.readFileSync(path.join(root, 'src/app/api/line/unlink/route.ts'), 'utf8');
const liffVerifier = fs.readFileSync(path.join(root, 'src/lib/line/liff.ts'), 'utf8');
const linkCard = fs.readFileSync(path.join(root, 'src/components/line/line-link-card.tsx'), 'utf8');
const teacherEditPage = fs.readFileSync(path.join(root, 'src/app/(teacher)/profile/edit/page.tsx'), 'utf8');
const parentProfilePage = fs.readFileSync(path.join(root, 'src/app/(parent)/my-profile/page.tsx'), 'utf8');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// D1 session auth + same-origin + role checks on link route
assert(linkRoute.includes('getSessionUser()'), 'LINE link route must verify D1 session auth');
assert(!linkRoute.includes('verifyIdToken'), 'LINE link route must not depend on legacy Firebase verifyIdToken');
assert(linkRoute.includes("request.headers.get('Origin') !== request.nextUrl.origin"), 'LINE link route must enforce same-origin requests');
assert(linkRoute.includes("session.role !== 'parent' && session.role !== 'teacher'"), 'LINE link route must restrict linking to parent and teacher roles');
assert(linkRoute.includes('checkRateLimit('), 'LINE link route must rate-limit link attempts');
assert(linkRoute.includes('verifyLineIdToken'), 'LINE link route must verify LINE ID token');
assert(linkRoute.includes('UPDATE accounts SET line_user_id = ?'), 'LINE link route must persist the verified line_user_id in D1');
assert(!linkRoute.includes('body.lineUserId'), 'LINE link route must not trust a client body.lineUserId');
assert(linkRoute.includes('line_account_already_linked'), 'LINE link route must reject LINE accounts already bound to another user');
assert(linkRoute.includes('line_account_changed'), 'LINE link route must invalidate pending outbox messages when the LINE binding changes');

// D1 unlink route clears line_user_id = NULL and invalidates queued messages
assert(unlinkRoute.includes('getSessionUser()'), 'LINE unlink route must verify D1 session auth');
assert(unlinkRoute.includes("request.headers.get('Origin') !== request.nextUrl.origin"), 'LINE unlink route must enforce same-origin requests');
assert(unlinkRoute.includes('line_user_id = NULL'), 'LINE unlink route must clear line_user_id to NULL in D1');
assert(unlinkRoute.includes('line_notification_enabled = 0'), 'LINE unlink route must disable LINE notifications on unlink');
assert(unlinkRoute.includes('line_unlinked'), 'LINE unlink route must invalidate pending outbox messages on unlink');
assert(!unlinkRoute.includes('FieldValue.delete()'), 'LINE unlink route must not depend on legacy Firestore FieldValue.delete()');

// LIFF ID token verification checks
assert(liffVerifier.includes('oauth2/v2.1/verify'), 'LIFF verifier must call the LINE verification endpoint');
assert(liffVerifier.includes('LINE_LOGIN_CHANNEL_ID'), 'LIFF verifier must use the LINE Login channel ID');
assert(liffVerifier.includes('payload.aud !== channelId'), 'LIFF verifier must enforce the configured channel audience');
assert(liffVerifier.includes("payload.iss !== 'https://access.line.me'"), 'LIFF verifier must enforce the LINE issuer');
assert(liffVerifier.includes('payload.exp <= now'), 'LIFF verifier must reject expired LINE ID tokens');

// Client card and role-specific handoff pages
assert(
  linkCard.includes('window.location.pathname')
    && linkCard.includes('handoffPath')
    && linkCard.includes('line_link=1'),
  'LIFF must initialize from the configured role-specific profile endpoint path',
);
assert(!linkCard.includes('waitForFirebaseUser') && !linkCard.includes('onAuthStateChanged'), 'LIFF link card must not depend on legacy Firebase auth restoration');
assert(!linkCard.includes('lineUserId'), 'LIFF link card must send only idToken, not a client lineUserId');
assert(!linkCard.includes('LINE_CHANNEL_ACCESS_TOKEN'), 'LIFF link card must not reference LINE_CHANNEL_ACCESS_TOKEN');
assert(teacherEditPage.includes('handoffPath="/profile/edit"') && teacherEditPage.includes('authMode="d1"'), 'Teacher LIFF handoff must render on /profile/edit in D1 mode');
assert(parentProfilePage.includes('LineLinkCard') && parentProfilePage.includes('authMode="d1"'), 'Parent LIFF handoff must render on /my-profile in D1 mode');

console.log('LINE link D1 checks passed');

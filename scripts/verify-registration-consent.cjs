const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function read(...parts) {
  const filePath = path.join(__dirname, '..', ...parts);
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
}

const registerPage = read('src', 'app', '(auth)', 'register', 'page.tsx');
const registerForm = read('src', 'components', 'auth', 'd1-register-form.tsx');
const passwordRoute = read('src', 'app', 'api', 'auth', 'password', 'route.ts');
const oauthCompleteRoute = read('src', 'app', 'api', 'auth', 'oauth', 'complete', 'route.ts');
const termsPage = read('src', 'app', 'terms', 'page.tsx');
const consentGate = read('src', 'components', 'legal', 'consent-gate.tsx');

assert.match(registerPage, /D1RegisterForm/);
assert.doesNotMatch(registerPage, /useFirebase/);

assert.match(registerForm, /ConsentGate/);
assert.match(registerForm, /consentAccepted/);
assert.match(registerForm, /registrationConsent/);
assert.match(registerForm, /RoleSelector/);

assert.match(passwordRoute, /consent_required/);
assert.match(passwordRoute, /TERMS_VERSION/);
assert.match(passwordRoute, /PRIVACY_VERSION/);

assert.match(oauthCompleteRoute, /consent_required/);
assert.match(oauthCompleteRoute, /TERMS_VERSION/);
assert.match(oauthCompleteRoute, /PRIVACY_VERSION/);

assert.match(termsPage, /ข้อตกลงผู้ใช้บริการ/);
assert.match(consentGate, /onScroll/);
assert.match(consentGate, /disabled=\{!hasReadToEnd/);

console.log('Registration consent check passed');

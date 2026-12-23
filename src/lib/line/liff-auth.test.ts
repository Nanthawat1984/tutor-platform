import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLiffRedirectUri,
  decideLiffSignInAction,
  getLiffIdToken,
  isLineIdTokenExpired,
  tryConsumeLiffRedirectToken,
  type LiffClientLike,
} from './liff-auth';

test('uses the LIFF ID token directly when already logged in regardless of browser environment', () => {
  assert.deepEqual(decideLiffSignInAction({ inLineWebview: true, liffLoggedIn: true }), {
    action: 'direct',
  });
  assert.deepEqual(decideLiffSignInAction({ inLineWebview: false, liffLoggedIn: true }), {
    action: 'direct',
  });
});

test('uses LINE login for both LINE webview and normal browsers when not logged in', () => {
  assert.deepEqual(decideLiffSignInAction({ inLineWebview: true, liffLoggedIn: false }), {
    action: 'login',
  });
  assert.deepEqual(decideLiffSignInAction({ inLineWebview: false, liffLoggedIn: false }), {
    action: 'login',
  });
});

test('buildLiffRedirectUri always starts with ${origin}/my-profile and encodes targetPath in liff.state', () => {
  assert.equal(
    buildLiffRedirectUri('https://tutorfinder.pilotai.space', '/my-profile'),
    'https://tutorfinder.pilotai.space/my-profile',
  );

  const loginRedirect = buildLiffRedirectUri(
    'https://tutorfinder.pilotai.space',
    '/login',
    { redirect: '/bookings' },
  );
  assert.ok(loginRedirect.startsWith('https://tutorfinder.pilotai.space/my-profile'));
  assert.equal(
    new URL(loginRedirect).searchParams.get('liff.state'),
    '/login?redirect=%2Fbookings',
  );

  const profileWithQuery = buildLiffRedirectUri(
    'https://tutorfinder.pilotai.space/',
    '/my-profile',
    { line_link: '1', return_to: '/my-bookings', empty: undefined },
  );
  assert.ok(profileWithQuery.startsWith('https://tutorfinder.pilotai.space/my-profile'));
  assert.equal(
    new URL(profileWithQuery).searchParams.get('liff.state'),
    '/my-profile?line_link=1&return_to=%2Fmy-bookings',
  );

  // Rejects external open-redirect paths
  assert.equal(
    buildLiffRedirectUri('https://tutorfinder.pilotai.space', 'https://evil.example/steal'),
    'https://tutorfinder.pilotai.space/my-profile',
  );
});

test('getLiffIdToken forwards redirectUri to liff.login when not logged in and returns token when logged in', async () => {
  const loginCalls: Array<{ redirectUri?: string } | undefined> = [];
  const loggedOutClient: LiffClientLike = {
    async init() {},
    isLoggedIn: () => false,
    login(config) {
      loginCalls.push(config);
    },
    getIDToken: () => null,
  };

  const redirectUri = 'https://tutorfinder.pilotai.space/my-profile?liff.state=%2Flogin';
  const pendingResult = await getLiffIdToken('2011204493-x3Zg7Ksl', {
    redirectUri,
    liffClient: loggedOutClient,
  });
  assert.equal(pendingResult, '');
  assert.deepEqual(loginCalls, [{ redirectUri }]);

  const loggedInClient: LiffClientLike = {
    async init() {},
    isLoggedIn: () => true,
    login() {
      throw new Error('should not call login when already logged in');
    },
    getIDToken: () => 'id-token-123',
  };

  const token = await getLiffIdToken('2011204493-x3Zg7Ksl', {
    redirectUri,
    liffClient: loggedInClient,
  });
  assert.equal(token, 'id-token-123');
});

test('tryConsumeLiffRedirectToken returns ID token when logged in and returns null without calling liff.login when not logged in', async () => {
  let loginCalled = false;
  const loggedInClient: LiffClientLike = {
    async init() {},
    isLoggedIn: () => true,
    login() {
      loginCalled = true;
    },
    getIDToken: () => 'consumed-token-456',
  };
  assert.equal(
    await tryConsumeLiffRedirectToken('2011204493-x3Zg7Ksl', { liffClient: loggedInClient }),
    'consumed-token-456',
  );
  assert.equal(loginCalled, false);

  const loggedOutClient: LiffClientLike = {
    async init() {},
    isLoggedIn: () => false,
    login() {
      loginCalled = true;
    },
    getIDToken: () => null,
  };
  assert.equal(
    await tryConsumeLiffRedirectToken('2011204493-x3Zg7Ksl', { liffClient: loggedOutClient }),
    null,
  );
  assert.equal(loginCalled, false);

  const failingInitClient: LiffClientLike = {
    async init() {
      throw new Error('code_verifier missing');
    },
    isLoggedIn: () => false,
    login() {
      loginCalled = true;
    },
    getIDToken: () => null,
  };
  assert.equal(
    await tryConsumeLiffRedirectToken('2011204493-x3Zg7Ksl', { liffClient: failingInitClient }),
    null,
  );
  assert.equal(loginCalled, false);
});

function makeJwtWithExp(exp: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'U_TEST', exp })).toString('base64url');
  return `${header}.${payload}.sig`;
}

test('getLiffIdToken logs out and re-triggers liff.login when cached JWT ID token is expired', async () => {
  const now = Math.floor(Date.now() / 1000);
  const expiredJwt = makeJwtWithExp(now - 60);
  const freshJwt = makeJwtWithExp(now + 1800);

  assert.equal(isLineIdTokenExpired(expiredJwt, now), true);
  assert.equal(isLineIdTokenExpired(freshJwt, now), false);

  const calls: string[] = [];
  const staleClient: LiffClientLike = {
    async init() {},
    isLoggedIn: () => true,
    logout() {
      calls.push('logout');
    },
    login(config) {
      calls.push(`login:${config?.redirectUri ?? ''}`);
    },
    getIDToken: () => expiredJwt,
  };

  const redirectUri = 'https://tutorfinder.pilotai.space/my-profile?liff.state=%2Fmy-profile%3Fline_link%3D1';
  const result = await getLiffIdToken('2011204493-x3Zg7Ksl', {
    redirectUri,
    liffClient: staleClient,
  });
  assert.equal(result, '');
  assert.deepEqual(calls, ['logout', `login:${redirectUri}`]);

  assert.equal(
    await tryConsumeLiffRedirectToken('2011204493-x3Zg7Ksl', { liffClient: staleClient }),
    null,
  );
});

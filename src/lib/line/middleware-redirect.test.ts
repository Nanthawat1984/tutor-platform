import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
import {
  buildLiffRedirectUri,
  decideLiffSignInAction,
  tryConsumeLiffRedirectToken,
  type LiffClientLike,
} from './liff-auth';

const loaderSource = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'next/server') {
    return nextResolve('next/server.js', context);
  }
  return nextResolve(specifier, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(loaderSource)}`);

const { NextRequest } = await import('next/server');
const { middleware } = await import('../../middleware');

test('LIFF auth decision & redirectUri acceptance: supports normal browsers, LINE webviews, and loop-free token consumption', async () => {
  // Normal browser and LINE in-app webview both run login when logged out and direct when logged in.
  assert.deepEqual(decideLiffSignInAction({ inLineWebview: false, liffLoggedIn: false }), { action: 'login' });
  assert.deepEqual(decideLiffSignInAction({ inLineWebview: true, liffLoggedIn: false }), { action: 'login' });
  assert.deepEqual(decideLiffSignInAction({ inLineWebview: false, liffLoggedIn: true }), { action: 'direct' });
  assert.deepEqual(decideLiffSignInAction({ inLineWebview: true, liffLoggedIn: true }), { action: 'direct' });

  // buildLiffRedirectUri stays anchored on ${origin}/my-profile and encodes targetPath + params safely.
  const linkRedirect = buildLiffRedirectUri('https://tutorfinder.pilotai.space', '/profile/edit', {
    line_link: '1',
    return_to: '/profile/edit',
  });
  assert.ok(linkRedirect.startsWith('https://tutorfinder.pilotai.space/my-profile'));
  assert.equal(
    new URL(linkRedirect).searchParams.get('liff.state'),
    '/profile/edit?line_link=1&return_to=%2Fprofile%2Fedit',
  );

  // tryConsumeLiffRedirectToken must never call liff.login() when logged out or on init error.
  let loginCalled = false;
  const loggedOutLiff: LiffClientLike = {
    async init() {},
    isLoggedIn: () => false,
    login() {
      loginCalled = true;
    },
    getIDToken: () => null,
  };
  assert.equal(
    await tryConsumeLiffRedirectToken('2011204493-x3Zg7Ksl', { liffClient: loggedOutLiff }),
    null,
  );
  assert.equal(loginCalled, false);

  const loggedInLiff: LiffClientLike = {
    async init() {},
    isLoggedIn: () => true,
    login() {
      loginCalled = true;
    },
    getIDToken: () => 'line-token-abc',
  };
  assert.equal(
    await tryConsumeLiffRedirectToken('2011204493-x3Zg7Ksl', { liffClient: loggedInLiff }),
    'line-token-abc',
  );
  assert.equal(loginCalled, false);
});

test('middleware forwards LINE OAuth callback params to liff.state target and strips liff.state without looping', () => {
  // Callback returning to /my-profile with liff.state pointing to /login?redirect=/bookings
  const callbackForLogin = new NextRequest(
    'https://tutorfinder.pilotai.space/my-profile?liff.state=%2Flogin%3Fredirect%3D%2Fbookings&code=auth-code-1&state=oauth-state-1&liffClientId=2011204493&liffRedirectUri=https%3A%2F%2Ftutorfinder.pilotai.space%2Fmy-profile&friendship_status_changed=false',
  );
  const res1 = middleware(callbackForLogin);
  assert.equal(res1.status, 307);
  const loc1 = new URL(res1.headers.get('location')!);
  assert.equal(loc1.pathname, '/login');
  assert.equal(loc1.searchParams.get('liff.state'), null);
  assert.equal(loc1.searchParams.get('redirect'), '/bookings');
  assert.equal(loc1.searchParams.get('code'), 'auth-code-1');
  assert.equal(loc1.searchParams.get('state'), 'oauth-state-1');
  assert.equal(loc1.searchParams.get('liffClientId'), '2011204493');
  assert.equal(loc1.searchParams.get('friendship_status_changed'), 'false');

  // Callback with liff.state=/my-profile strips liff.state once; authenticated follow-up does not redirect-loop.
  const samePathWithLiffState = new NextRequest(
    'https://tutorfinder.pilotai.space/my-profile?liff.state=%2Fmy-profile&code=auth-code-2&state=oauth-state-2',
    { headers: { cookie: '__session=valid-session-token' } },
  );
  const res2 = middleware(samePathWithLiffState);
  assert.equal(res2.status, 307);
  const loc2 = new URL(res2.headers.get('location')!);
  assert.equal(loc2.pathname, '/my-profile');
  assert.equal(loc2.searchParams.get('liff.state'), null);
  assert.equal(loc2.searchParams.get('code'), 'auth-code-2');
  assert.equal(loc2.searchParams.get('state'), 'oauth-state-2');

  // Subsequent request without liff.state passes straight through to the page handler.
  const strippedFollowUp = new NextRequest(loc2.href, {
    headers: { cookie: '__session=valid-session-token' },
  });
  const res3 = middleware(strippedFollowUp);
  assert.equal(res3.headers.get('x-middleware-next'), '1');
  assert.equal(res3.headers.get('location'), null);
});

test('middleware preserves LINE OAuth params when redirecting unauthenticated protected routes to /login', () => {
  const unauthedProtected = new NextRequest(
    'https://tutorfinder.pilotai.space/my-profile?code=auth-code-3&state=oauth-state-3&error=access_denied&error_description=User+cancelled',
  );
  const res = middleware(unauthedProtected);
  assert.equal(res.status, 307);
  const loc = new URL(res.headers.get('location')!);
  assert.equal(loc.pathname, '/login');
  assert.equal(loc.searchParams.get('redirect'), '/my-profile');
  assert.equal(loc.searchParams.get('code'), 'auth-code-3');
  assert.equal(loc.searchParams.get('state'), 'oauth-state-3');
  assert.equal(loc.searchParams.get('error'), 'access_denied');
  assert.equal(loc.searchParams.get('error_description'), 'User cancelled');

  // Unauthenticated protected route without LINE params redirects cleanly to /login?redirect=...
  const plainProtected = new NextRequest('https://tutorfinder.pilotai.space/my-profile');
  const plainRes = middleware(plainProtected);
  assert.equal(plainRes.status, 307);
  assert.equal(
    plainRes.headers.get('location'),
    'https://tutorfinder.pilotai.space/login?redirect=%2Fmy-profile',
  );

  // Public /login callback with LINE OAuth params passes through untouched.
  const loginCallback = new NextRequest(
    'https://tutorfinder.pilotai.space/login?redirect=%2Fbookings&code=auth-code-4&state=oauth-state-4',
  );
  const loginRes = middleware(loginCallback);
  assert.equal(loginRes.headers.get('x-middleware-next'), '1');
});

test('middleware honors safe non-auth Rich Menu liff.state redirects and blocks open redirects', () => {
  const richMenu = new NextRequest(
    'https://tutorfinder.pilotai.space/my-profile?liff.state=%2Fmy-bookings%3Ftab%3Dupcoming',
    { headers: { cookie: '__session=valid-session-token' } },
  );
  const res = middleware(richMenu);
  assert.equal(res.status, 307);
  assert.equal(res.headers.get('location'), 'https://tutorfinder.pilotai.space/my-bookings?tab=upcoming');

  const evil1 = new NextRequest(
    'https://tutorfinder.pilotai.space/my-profile?liff.state=https%3A%2F%2Fevil.example%2Fphish',
    { headers: { cookie: '__session=valid-session-token' } },
  );
  const evilRes1 = middleware(evil1);
  assert.equal(evilRes1.headers.get('x-middleware-next'), '1');

  const evil2 = new NextRequest(
    'https://tutorfinder.pilotai.space/my-profile?liff.state=%2F%2Fevil.example%2Fphish',
    { headers: { cookie: '__session=valid-session-token' } },
  );
  const evilRes2 = middleware(evil2);
  assert.equal(evilRes2.headers.get('x-middleware-next'), '1');
});

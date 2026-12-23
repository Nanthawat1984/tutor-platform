import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { D1SessionDatabase } from './d1-session';
import { GOOGLE_ISSUER, LINE_ISSUER, PENDING_OAUTH_COOKIE } from './d1-identities';
import { PRIVACY_VERSION, TERMS_VERSION } from '../legal/consent';

interface OAuthTestState {
  db: D1SessionDatabase | null;
  env: Record<string, string | undefined>;
  cookies: Record<string, string>;
}

declare global {
  var __oauthTestState: OAuthTestState | undefined;
}

const testState: OAuthTestState = {
  db: null,
  env: {},
  cookies: {},
};
globalThis.__oauthTestState = testState;

const loaderSource = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'next/server') {
    return nextResolve('next/server.js', context);
  }
  if (specifier === 'next/headers') {
    return { shortCircuit: true, url: 'oauth-test-mock:next-headers' };
  }
  if (specifier === 'cloudflare:workers') {
    return { shortCircuit: true, url: 'oauth-test-mock:cloudflare-workers' };
  }
  if (
    specifier === '@/lib/auth/session-db'
    || (specifier === './session-db' && context.parentURL?.includes('/src/lib/auth/'))
  ) {
    return { shortCircuit: true, url: 'oauth-test-mock:session-db' };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === 'oauth-test-mock:next-headers') {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        export async function cookies() {
          const store = globalThis.__oauthTestState?.cookies ?? {};
          return {
            get(name) {
              const value = store[name];
              return typeof value === 'string' ? { name, value } : undefined;
            },
          };
        }
      \`,
    };
  }
  if (url === 'oauth-test-mock:cloudflare-workers') {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        export const env = new Proxy({}, {
          get(_target, prop) {
            return globalThis.__oauthTestState?.env?.[String(prop)];
          },
        });
      \`,
    };
  }
  if (url === 'oauth-test-mock:session-db') {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        export function getSessionDatabase() {
          return globalThis.__oauthTestState?.db ?? null;
        }
        export function getPrivateFiles() {
          return null;
        }
      \`,
    };
  }
  return nextLoad(url, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(loaderSource)}`);

const { SESSION_COOKIE_NAME } = await import('./session');
const { NextRequest } = await import('next/server');
const googleRoute = await import('../../app/api/auth/google/route');
const oauthCompleteRoute = await import('../../app/api/auth/oauth/complete/route');
const passwordRoute = await import('../../app/api/auth/password/route');
const identitiesRoute = await import('../../app/api/auth/identities/route');
const lineAuthRoute = await import('../../app/api/line/auth/route');
const lineLinkRoute = await import('../../app/api/line/link/route');
const lineUnlinkRoute = await import('../../app/api/line/unlink/route');

const ORIGIN = 'https://tutorfinder.pilotai.space';

function createTestEnv(): Record<string, string | undefined> {
  return {
    AUTH_ORIGIN: ORIGIN,
    APP_URL: ORIGIN,
    GOOGLE_OAUTH_CLIENT_ID: 'google-client-id.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: 'google-client-secret',
    LINE_LOGIN_CHANNEL_ID: '2011204493',
    LINE_LIFF_ID: '2011204493-x3Zg7Ksl',
    LINE_NOTIFICATIONS_ENABLED: 'true',
    LINE_CHANNEL_ACCESS_TOKEN: 'line-channel-access-token',
  };
}

function createSqliteD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of [
    '0001_accounts.sql',
    '0002_catalog.sql',
    '0003_public_tutors.sql',
    '0017_password_credentials.sql',
    '0018_teacher_editor.sql',
    '0026_line_d1.sql',
    '0088_oauth_pending_registrations.sql',
  ]) {
    sqlite.exec(readFileSync(
      new URL(`../../../cloudflare/migrations/${file}`, import.meta.url),
      'utf8',
    ));
  }

  const db: D1SessionDatabase = {
    prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...values: (string | number | null)[]) {
          return {
            first: async () => statement.get(...values),
            run: async () => {
              const info = statement.run(...values);
              return {
                success: true,
                meta: { changes: Number(info.changes) },
              };
            },
          };
        },
      };
    },
  };

  return { sqlite, db };
}

async function withTestContext(fn: (ctx: { sqlite: DatabaseSync; db: D1SessionDatabase }) => Promise<void>) {
  const { sqlite, db } = createSqliteD1();
  const originalFetch = globalThis.fetch;
  testState.db = db;
  testState.env = createTestEnv();
  testState.cookies = {};
  try {
    await fn({ sqlite, db });
  } finally {
    globalThis.fetch = originalFetch;
    testState.db = null;
    testState.env = {};
    testState.cookies = {};
    sqlite.close();
  }
}

function mockGoogleFetch(userinfo: {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
}) {
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'google-access-token' });
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return Response.json(userinfo);
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
}

function mockLineVerifyFetch(verified: {
  sub: string;
  aud?: string;
  name?: string;
  email?: string;
}) {
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url === 'https://api.line.me/oauth2/v2.1/verify') {
      return Response.json({
        iss: LINE_ISSUER,
        sub: verified.sub,
        aud: verified.aud ?? '2011204493',
        exp: Math.floor(Date.now() / 1000) + 3600,
        ...(verified.name ? { name: verified.name } : {}),
        ...(verified.email ? { email: verified.email } : {}),
      });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
}

async function startGoogleFlow(pathAndQuery: string) {
  const res = await googleRoute.GET(new NextRequest(`${ORIGIN}${pathAndQuery}`));
  assert.equal(res.status, 307);
  const authUrl = new URL(res.headers.get('location')!);
  const stateCookie = res.cookies.get('__Host-tutorfinder-oauth')?.value;
  return { res, authUrl, stateCookie };
}

test('Google OAuth returns 503 when credentials are missing and auto-links verified existing accounts on login', async () => {
  await withTestContext(async ({ sqlite }) => {
    testState.env.GOOGLE_OAUTH_CLIENT_ID = '';
    const unavailable = await googleRoute.GET(new NextRequest(`${ORIGIN}/api/auth/google`));
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: 'google_sign_in_unavailable' });

    testState.env = createTestEnv();
    sqlite.exec(`
      INSERT INTO accounts (id, email, display_name, role)
      VALUES ('acc-existing', 'Parent@Example.test', 'Existing Parent', 'parent');
    `);

    const { authUrl, stateCookie } = await startGoogleFlow('/api/auth/google?returnTo=%2Fbookings');
    assert.equal(authUrl.origin, 'https://accounts.google.com');
    assert.equal(authUrl.searchParams.get('scope'), 'openid email profile');
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authUrl.searchParams.get('redirect_uri'), `${ORIGIN}/api/auth/google`);
    assert.ok(stateCookie);

    const state = authUrl.searchParams.get('state')!;
    mockGoogleFetch({
      sub: 'google-sub-existing',
      email: 'parent@example.test',
      email_verified: true,
      name: 'Google Name',
    });

    const callback = await googleRoute.GET(new NextRequest(
      `${ORIGIN}/api/auth/google?code=auth-code&state=${state}`,
      { headers: { cookie: `__Host-tutorfinder-oauth=${stateCookie}` } },
    ));
    assert.equal(callback.status, 307);
    assert.equal(callback.headers.get('location'), `${ORIGIN}/bookings`);
    const sessionToken = callback.cookies.get(SESSION_COOKIE_NAME)?.value;
    assert.ok(sessionToken);

    const linkedRow = sqlite.prepare('SELECT account_id FROM account_identities WHERE issuer = ? AND subject = ?')
      .get(GOOGLE_ISSUER, 'google-sub-existing') as { account_id: string } | undefined;
    assert.equal(linkedRow?.account_id, 'acc-existing');

    // One-provider-per-account conflict: a different Google sub with the same email must not replace the link.
    const secondStart = await startGoogleFlow('/api/auth/google');
    mockGoogleFetch({
      sub: 'google-sub-second',
      email: 'parent@example.test',
      email_verified: true,
      name: 'Attacker Google',
    });
    const conflictRes = await googleRoute.GET(new NextRequest(
      `${ORIGIN}/api/auth/google?code=auth-code-2&state=${secondStart.authUrl.searchParams.get('state')}`,
      { headers: { cookie: `__Host-tutorfinder-oauth=${secondStart.stateCookie}` } },
    ));
    assert.equal(conflictRes.status, 307);
    assert.equal(conflictRes.headers.get('location'), `${ORIGIN}/login?google=already_linked`);
  });
});
test('Google OAuth unlinked login transitions to /register?complete=google and enforces consent, role, and atomic completion', async () => {
  await withTestContext(async ({ sqlite }) => {
    // Direct intent=register rejects invalid role (admin) and missing consent fail-closed.
    const badRole = await googleRoute.GET(new NextRequest(`${ORIGIN}/api/auth/google?intent=register&role=admin&consent=1`));
    assert.equal(badRole.headers.get('location'), `${ORIGIN}/register?google=failed`);
    const noConsent = await googleRoute.GET(new NextRequest(`${ORIGIN}/api/auth/google?intent=register&role=teacher`));
    assert.equal(noConsent.headers.get('location'), `${ORIGIN}/register?google=failed`);

    // Unlinked login flow creates pending registration cookie without creating account yet.
    const { authUrl, stateCookie } = await startGoogleFlow('/api/auth/google');
    mockGoogleFetch({
      sub: 'google-sub-new-1',
      email: 'newteacher@example.test',
      email_verified: true,
      name: 'Kru Google',
    });
    const callback = await googleRoute.GET(new NextRequest(
      `${ORIGIN}/api/auth/google?code=code-new&state=${authUrl.searchParams.get('state')}`,
      { headers: { cookie: `__Host-tutorfinder-oauth=${stateCookie}` } },
    ));
    assert.equal(callback.status, 307);
    assert.equal(callback.headers.get('location'), `${ORIGIN}/register?complete=google`);
    const pendingToken = callback.cookies.get(PENDING_OAUTH_COOKIE)?.value;
    assert.ok(pendingToken);

    // GET /api/auth/oauth/complete peeks without consuming.
    const peekRes = await oauthCompleteRoute.GET(new NextRequest(
      `${ORIGIN}/api/auth/oauth/complete`,
      { headers: { cookie: `${PENDING_OAUTH_COOKIE}=${pendingToken}` } },
    ));
    assert.equal(peekRes.status, 200);
    assert.deepEqual(await peekRes.json(), {
      provider: 'google',
      email: 'newteacher@example.test',
      displayName: 'Kru Google',
    });

    // Stale consent is rejected 400 consent_required WITHOUT losing pending token.
    const staleConsent = await oauthCompleteRoute.POST(new NextRequest(
      `${ORIGIN}/api/auth/oauth/complete`,
      {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          cookie: `${PENDING_OAUTH_COOKIE}=${pendingToken}`,
        },
        body: JSON.stringify({
          role: 'teacher',
          displayName: 'Kru Google',
          consent: { termsVersion: 'outdated', privacyVersion: PRIVACY_VERSION },
        }),
      },
    ));
    assert.equal(staleConsent.status, 400);
    assert.deepEqual(await staleConsent.json(), { error: 'consent_required' });

    // Valid completion creates teacher account (+ teacher_profiles via trigger), sets session, consumes pending token.
    const completeRes = await oauthCompleteRoute.POST(new NextRequest(
      `${ORIGIN}/api/auth/oauth/complete`,
      {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          cookie: `${PENDING_OAUTH_COOKIE}=${pendingToken}`,
        },
        body: JSON.stringify({
          role: 'teacher',
          displayName: 'Kru Google',
          consent: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
        }),
      },
    ));
    assert.equal(completeRes.status, 200);
    assert.deepEqual(await completeRes.json(), {
      ok: true,
      role: 'teacher',
      redirectTo: '/profile/edit',
    });
    assert.ok(completeRes.cookies.get(SESSION_COOKIE_NAME)?.value);
    assert.equal(completeRes.cookies.get(PENDING_OAUTH_COOKIE)?.value, '');

    const profileRow = sqlite.prepare('SELECT a.id, a.role, tp.is_active FROM accounts a JOIN teacher_profiles tp ON tp.account_id = a.id WHERE a.email = ?')
      .get('newteacher@example.test') as { id: string; role: string; is_active: number } | undefined;
    assert.equal(profileRow?.role, 'teacher');
    assert.equal(profileRow?.is_active, 1);

    // Replaying consumed pending token returns 404.
    const replayRes = await oauthCompleteRoute.GET(new NextRequest(
      `${ORIGIN}/api/auth/oauth/complete`,
      { headers: { cookie: `${PENDING_OAUTH_COOKIE}=${pendingToken}` } },
    ));
    assert.equal(replayRes.status, 404);
  });
});

test('LINE OAuth login -> pending registration retry preservation -> synthetic email fallback & auto-sync', async () => {
  await withTestContext(async ({ sqlite }) => {
    sqlite.exec(`
      INSERT INTO accounts (id, email, display_name, role)
      VALUES ('acc-taken', 'taken@example.test', 'Taken User', 'parent');
    `);

    // 1) Unknown LINE user logs in -> receives needsRegistration + pending cookie.
    mockLineVerifyFetch({ sub: 'U_LINE_ACCEPT_1', name: 'Line Student' });
    const loginAttempt = await lineAuthRoute.POST(new NextRequest(`${ORIGIN}/api/line/auth`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'valid-line-id-token-1', mode: 'login' }),
    }));
    assert.equal(loginAttempt.status, 200);
    assert.deepEqual(await loginAttempt.json(), {
      ok: true,
      needsRegistration: true,
      redirectTo: '/register?complete=line',
    });
    const pendingToken = loginAttempt.cookies.get(PENDING_OAUTH_COOKIE)?.value;
    assert.ok(pendingToken);

    // 2) User submits an already-taken email on /register?complete=line -> 409 email_unavailable, token preserved!
    const dupEmailAttempt = await oauthCompleteRoute.POST(new NextRequest(
      `${ORIGIN}/api/auth/oauth/complete`,
      {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          cookie: `${PENDING_OAUTH_COOKIE}=${pendingToken}`,
        },
        body: JSON.stringify({
          role: 'parent',
          displayName: 'Line Student',
          email: 'taken@example.test',
          consent: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
        }),
      },
    ));
    assert.equal(dupEmailAttempt.status, 409);
    assert.deepEqual(await dupEmailAttempt.json(), { error: 'email_unavailable' });

    // Pending token is still intact for retry!
    const stillPending = await oauthCompleteRoute.GET(new NextRequest(
      `${ORIGIN}/api/auth/oauth/complete`,
      { headers: { cookie: `${PENDING_OAUTH_COOKIE}=${pendingToken}` } },
    ));
    assert.equal(stillPending.status, 200);

    // 3) Retry omitting email -> creates account with synthetic non-routable LINE email + notification flag.
    const retryComplete = await oauthCompleteRoute.POST(new NextRequest(
      `${ORIGIN}/api/auth/oauth/complete`,
      {
        method: 'POST',
        headers: {
          Origin: ORIGIN,
          'Content-Type': 'application/json',
          cookie: `${PENDING_OAUTH_COOKIE}=${pendingToken}`,
        },
        body: JSON.stringify({
          role: 'parent',
          displayName: 'Line Student',
          consent: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
        }),
      },
    ));
    assert.equal(retryComplete.status, 200);
    assert.deepEqual(await retryComplete.json(), {
      ok: true,
      role: 'parent',
      redirectTo: '/my-profile',
    });
    assert.ok(retryComplete.cookies.get(SESSION_COOKIE_NAME)?.value);

    const createdLine = sqlite.prepare(`
      SELECT email, line_user_id, line_notification_enabled FROM accounts WHERE line_user_id = ?
    `).get('U_LINE_ACCEPT_1') as {
      email: string;
      line_user_id: string;
      line_notification_enabled: number;
    };
    assert.equal(createdLine.email, 'line.u_line_accept_1@line.tutorfinder.invalid');
    assert.equal(createdLine.line_notification_enabled, 1);

    // 4) Subsequent LINE login honors safe redirectTo and rejects external redirects.
    const nextLogin = await lineAuthRoute.POST(new NextRequest(`${ORIGIN}/api/line/auth`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'valid-line-id-token-1', redirectTo: '/bookings' }),
    }));
    assert.equal(nextLogin.status, 200);
    assert.deepEqual(await nextLogin.json(), {
      ok: true,
      role: 'parent',
      redirectTo: '/bookings',
    });

    const evilRedirectLogin = await lineAuthRoute.POST(new NextRequest(`${ORIGIN}/api/line/auth`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'valid-line-id-token-1', redirectTo: 'https://evil.example/steal' }),
    }));
    assert.equal(evilRedirectLogin.status, 200);
    assert.deepEqual(await evilRedirectLogin.json(), {
      ok: true,
      role: 'parent',
      redirectTo: '/my-bookings',
    });
  });
});

test('Password registration enforces TERMS/PRIVACY consent and account linking enforces lockout protection across Google & LINE', async () => {
  await withTestContext(async ({ sqlite }) => {
    // Password registration rejects missing/stale consent and admin role.
    const stalePass = await passwordRoute.POST(new NextRequest(`${ORIGIN}/api/auth/password`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'register',
        email: 'pw@example.test',
        password: 'StrongPassword123',
        displayName: 'PW User',
        role: 'parent',
        consent: { termsVersion: 'old', privacyVersion: PRIVACY_VERSION },
      }),
    }));
    assert.equal(stalePass.status, 400);
    assert.deepEqual(await stalePass.json(), { error: 'consent_required' });

    const adminPass = await passwordRoute.POST(new NextRequest(`${ORIGIN}/api/auth/password`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'register',
        email: 'pw@example.test',
        password: 'StrongPassword123',
        displayName: 'PW User',
        role: 'admin',
        consent: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
      }),
    }));
    assert.equal(adminPass.status, 400);
    assert.deepEqual(await adminPass.json(), { error: 'invalid_role' });

    // Unauthenticated link attempts fail closed.
    const unauthGoogleLink = await googleRoute.GET(new NextRequest(`${ORIGIN}/api/auth/google?intent=link&returnTo=%2Fmy-profile`));
    assert.equal(unauthGoogleLink.status, 307);
    assert.equal(unauthGoogleLink.headers.get('location'), `${ORIGIN}/login`);
    assert.equal((await identitiesRoute.GET()).status, 401);

    // Register a Google-only account via intent=register&role=parent&consent=1.
    const { authUrl, stateCookie } = await startGoogleFlow('/api/auth/google?intent=register&role=parent&consent=1');
    mockGoogleFetch({
      sub: 'google-only-sub',
      email: 'googleonly@example.test',
      email_verified: true,
      name: 'Google Only',
    });
    const registered = await googleRoute.GET(new NextRequest(
      `${ORIGIN}/api/auth/google?code=code-g&state=${authUrl.searchParams.get('state')}`,
      { headers: { cookie: `__Host-tutorfinder-oauth=${stateCookie}` } },
    ));
    assert.equal(registered.headers.get('location'), `${ORIGIN}/my-profile`);
    const sessionToken = registered.cookies.get(SESSION_COOKIE_NAME)?.value!;
    assert.ok(sessionToken);
    testState.cookies[SESSION_COOKIE_NAME] = sessionToken;

    // Cannot unlink Google when it is the sole auth method.
    const blockedGoogleUnlink = await identitiesRoute.DELETE(new NextRequest(`${ORIGIN}/api/auth/identities`, {
      method: 'DELETE',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'google' }),
    }));
    assert.equal(blockedGoogleUnlink.status, 409);
    assert.deepEqual(await blockedGoogleUnlink.json(), { error: 'cannot_unlink_last_login_method' });

    // Link LINE to the same account -> now has Google + LINE.
    mockLineVerifyFetch({ sub: 'U_LINKED_PARENT', name: 'Linked Parent' });
    const lineLinked = await lineLinkRoute.POST(new NextRequest(`${ORIGIN}/api/line/link`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'line-link-token' }),
    }));
    assert.equal(lineLinked.status, 200);
    assert.equal((await lineLinked.json()).linked, true);

    const methodsAfterLink = await identitiesRoute.GET();
    assert.deepEqual(await methodsAfterLink.json(), {
      hasPassword: false,
      googleLinked: true,
      lineLinked: true,
      lineNotificationEnabled: true,
    });

    // Now Google can be unlinked because LINE remains.
    const googleUnlinked = await identitiesRoute.DELETE(new NextRequest(`${ORIGIN}/api/auth/identities`, {
      method: 'DELETE',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'google' }),
    }));
    assert.equal(googleUnlinked.status, 200);
    assert.deepEqual(await googleUnlinked.json(), { ok: true, googleLinked: false });

    // Now LINE is the sole remaining auth method -> unlink LINE must be blocked 409!
    const blockedLineUnlink = await lineUnlinkRoute.POST(new NextRequest(`${ORIGIN}/api/line/unlink`, {
      method: 'POST',
      headers: { Origin: ORIGIN },
    }));
    assert.equal(blockedLineUnlink.status, 409);
    assert.deepEqual(await blockedLineUnlink.json(), { error: 'cannot_unlink_last_login_method' });

    // Re-link Google via intent=link, then unlinking LINE succeeds and cleans both accounts & account_identities.
    const relinkStart = await startGoogleFlow('/api/auth/google?intent=link&returnTo=%2Fmy-profile');
    mockGoogleFetch({
      sub: 'google-relinked-sub',
      email: 'googleonly@example.test',
      email_verified: true,
    });
    const relinkRes = await googleRoute.GET(new NextRequest(
      `${ORIGIN}/api/auth/google?code=code-relink&state=${relinkStart.authUrl.searchParams.get('state')}`,
      { headers: { cookie: `__Host-tutorfinder-oauth=${relinkStart.stateCookie}` } },
    ));
    assert.equal(relinkRes.headers.get('location'), `${ORIGIN}/my-profile?google=linked`);

    const lineUnlinked = await lineUnlinkRoute.POST(new NextRequest(`${ORIGIN}/api/line/unlink`, {
      method: 'POST',
      headers: { Origin: ORIGIN },
    }));
    assert.equal(lineUnlinked.status, 200);
    assert.deepEqual(await lineUnlinked.json(), { linked: false });

    const remainingLineId = sqlite.prepare('SELECT line_user_id FROM accounts WHERE email = ?')
      .get('googleonly@example.test') as { line_user_id: string | null };
    assert.equal(remainingLineId.line_user_id, null);
    const lineIdentityCount = sqlite.prepare('SELECT COUNT(*) AS n FROM account_identities WHERE issuer = ?')
      .get(LINE_ISSUER) as { n: number };
    assert.equal(lineIdentityCount.n, 0);
  });
});

test('LINE direct register consent/duplicate checks, legacy line_user_id sync, and cross-account link conflicts', async () => {
  await withTestContext(async ({ sqlite }) => {
    sqlite.exec(`
      INSERT INTO accounts (id, email, display_name, role, line_user_id, line_notification_enabled)
      VALUES
        ('acc-legacy-line', 'legacy@example.test', 'Legacy Line', 'parent', 'U_LEGACY_ONLY', 1),
        ('acc-other', 'other@example.test', 'Other User', 'parent', NULL, 0);
      INSERT INTO account_identities (issuer, subject, account_id)
      VALUES ('${GOOGLE_ISSUER}', 'google-owned-by-other', 'acc-other');
    `);

    // 1) Legacy account with line_user_id (no account_identities row yet) logs in via LINE and syncs account_identities.
    mockLineVerifyFetch({ sub: 'U_LEGACY_ONLY', name: 'Legacy Line' });
    const legacyLogin = await lineAuthRoute.POST(new NextRequest(`${ORIGIN}/api/line/auth`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'legacy-line-token' }),
    }));
    assert.equal(legacyLogin.status, 200);
    assert.deepEqual(await legacyLogin.json(), {
      ok: true,
      role: 'parent',
      redirectTo: '/my-bookings',
    });
    const syncedIdentity = sqlite.prepare('SELECT account_id FROM account_identities WHERE issuer = ? AND subject = ?')
      .get(LINE_ISSUER, 'U_LEGACY_ONLY') as { account_id: string } | undefined;
    assert.equal(syncedIdentity?.account_id, 'acc-legacy-line');

    // 2) Direct LINE mode='register' enforces consent_required and email_unavailable.
    mockLineVerifyFetch({ sub: 'U_DIRECT_REG', name: 'Direct Reg', email: 'other@example.test' });
    const missingConsent = await lineAuthRoute.POST(new NextRequest(`${ORIGIN}/api/line/auth`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken: 'direct-reg-token',
        mode: 'register',
        role: 'parent',
        consent: { termsVersion: 'stale', privacyVersion: PRIVACY_VERSION },
      }),
    }));
    assert.equal(missingConsent.status, 400);
    assert.deepEqual(await missingConsent.json(), { error: 'consent_required' });

    const duplicateEmail = await lineAuthRoute.POST(new NextRequest(`${ORIGIN}/api/line/auth`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken: 'direct-reg-token',
        mode: 'register',
        role: 'parent',
        consent: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
      }),
    }));
    assert.equal(duplicateEmail.status, 409);
    assert.deepEqual(await duplicateEmail.json(), { error: 'email_unavailable' });

    // 3) Cross-account link conflicts: acc-legacy-line cannot steal Google sub or LINE sub owned by another account.
    const legacySession = legacyLogin.cookies.get(SESSION_COOKIE_NAME)?.value!;
    assert.ok(legacySession);
    testState.cookies[SESSION_COOKIE_NAME] = legacySession;

    const googleConflictStart = await startGoogleFlow('/api/auth/google?intent=link&returnTo=%2Fmy-profile');
    mockGoogleFetch({
      sub: 'google-owned-by-other',
      email: 'other@example.test',
      email_verified: true,
    });
    const googleConflict = await googleRoute.GET(new NextRequest(
      `${ORIGIN}/api/auth/google?code=code-conflict&state=${googleConflictStart.authUrl.searchParams.get('state')}`,
      { headers: { cookie: `__Host-tutorfinder-oauth=${googleConflictStart.stateCookie}` } },
    ));
    assert.equal(googleConflict.headers.get('location'), `${ORIGIN}/my-profile?google=already_linked`);

    // acc-other tries to link U_LEGACY_ONLY via /api/line/link -> 409 line_account_already_linked.
    mockLineVerifyFetch({ sub: 'U_DIRECT_REG', name: 'Direct Reg' });
    const otherLogin = await lineAuthRoute.POST(new NextRequest(`${ORIGIN}/api/line/auth`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken: 'direct-reg-token',
        mode: 'register',
        role: 'parent',
        email: 'fresh-line@example.test',
        consent: { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION },
      }),
    }));
    assert.equal(otherLogin.status, 200);
    testState.cookies[SESSION_COOKIE_NAME] = otherLogin.cookies.get(SESSION_COOKIE_NAME)?.value!;

    mockLineVerifyFetch({ sub: 'U_LEGACY_ONLY' });
    const lineConflict = await lineLinkRoute.POST(new NextRequest(`${ORIGIN}/api/line/link`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'legacy-line-token' }),
    }));
    assert.equal(lineConflict.status, 409);
    assert.deepEqual(await lineConflict.json(), { error: 'line_account_already_linked' });
  });
});

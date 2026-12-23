import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { D1SessionDatabase } from './d1-session';
import {
  GOOGLE_ISSUER,
  LINE_ISSUER,
  getAccountAuthMethods,
  isEmptySyntheticLineAccount,
  reclaimEmptySyntheticLineAccount,
} from './d1-identities';
import { getLiffStatePath } from '../line/liff-state';

interface Gate2TestState {
  db: D1SessionDatabase | null;
  env: Record<string, string | undefined>;
  cookies: Record<string, string>;
  yieldOnAuthCount: boolean;
}

declare global {
  var __gate2TestState: Gate2TestState | undefined;
}

const testState: Gate2TestState = {
  db: null,
  env: {},
  cookies: {},
  yieldOnAuthCount: false,
};
globalThis.__gate2TestState = testState;

const loaderSource = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'next/server') {
    return nextResolve('next/server.js', context);
  }
  if (specifier === 'next/headers') {
    return { shortCircuit: true, url: 'gate2-mock:next-headers' };
  }
  if (specifier === 'cloudflare:workers') {
    return { shortCircuit: true, url: 'gate2-mock:cloudflare-workers' };
  }
  if (
    specifier === '@/lib/auth/session-db'
    || (specifier === './session-db' && context.parentURL?.includes('/src/lib/auth/'))
  ) {
    return { shortCircuit: true, url: 'gate2-mock:session-db' };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === 'gate2-mock:next-headers') {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        export async function cookies() {
          const store = globalThis.__gate2TestState?.cookies ?? {};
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
  if (url === 'gate2-mock:cloudflare-workers') {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        export const env = new Proxy({}, {
          get(_target, prop) {
            return globalThis.__gate2TestState?.env?.[String(prop)];
          },
        });
      \`,
    };
  }
  if (url === 'gate2-mock:session-db') {
    return {
      format: 'module',
      shortCircuit: true,
      source: \`
        export function getSessionDatabase() {
          return globalThis.__gate2TestState?.db ?? null;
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
const { issueD1Session } = await import('./d1-session');
const { NextRequest } = await import('next/server');
const { middleware } = await import('../../middleware');
const identitiesRoute = await import('../../app/api/auth/identities/route');
const lineUnlinkRoute = await import('../../app/api/line/unlink/route');

const ORIGIN = 'https://tutorfinder.pilotai.space';

test('regression: liff.state with ASCII control characters must not open-redirect off-origin in middleware', () => {
  for (const payload of ['/\t/evil.com/steal', '/\x00/evil.com', '/\v/evil.com']) {
    assert.equal(getLiffStatePath(`?liff.state=${encodeURIComponent(payload)}`), null);

    const withAuth = middleware(
      new NextRequest(`${ORIGIN}/my-profile?liff.state=${encodeURIComponent(payload)}&code=abc&state=xyz`),
    );
    const withAuthLoc = withAuth.headers.get('location');
    if (withAuthLoc) {
      assert.equal(new URL(withAuthLoc, ORIGIN).origin, ORIGIN);
    }

    const noAuth = middleware(
      new NextRequest(`${ORIGIN}/my-profile?liff.state=${encodeURIComponent(payload)}`, {
        headers: { cookie: '__session=valid-session-token' },
      }),
    );
    const noAuthLoc = noAuth.headers.get('location');
    if (noAuthLoc) {
      assert.equal(new URL(noAuthLoc, ORIGIN).origin, ORIGIN);
    }
  }
});

test('regression: concurrent Google + LINE unlink requests must not leave an account with zero auth methods', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of [
    '0001_accounts.sql',
    '0017_password_credentials.sql',
    '0026_line_d1.sql',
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
            first: async () => {
              const row = statement.get(...values);
              if (testState.yieldOnAuthCount && sql.includes('hasPassword')) {
                await new Promise((resolve) => setTimeout(resolve, 20));
              }
              return row;
            },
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

  testState.db = db;
  testState.env = { AUTH_ORIGIN: ORIGIN, APP_URL: ORIGIN };
  testState.cookies = {};
  testState.yieldOnAuthCount = true;

  try {
    sqlite.exec(`
      INSERT INTO accounts (id, email, display_name, role, line_user_id)
      VALUES ('acc-race', 'race@example.test', 'Race User', 'parent', 'U_RACE_LOCKOUT');
      INSERT INTO account_identities (issuer, subject, account_id) VALUES
        ('${GOOGLE_ISSUER}', 'g-race-sub', 'acc-race'),
        ('${LINE_ISSUER}', 'U_RACE_LOCKOUT', 'acc-race');
    `);

    const session = await issueD1Session(db, 'acc-race');
    assert.ok(session);
    testState.cookies[SESSION_COOKIE_NAME] = session.token;

    const [googleRes, lineRes] = await Promise.all([
      identitiesRoute.DELETE(new NextRequest(`${ORIGIN}/api/auth/identities`, {
        method: 'DELETE',
        headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'google' }),
      })),
      lineUnlinkRoute.POST(new NextRequest(`${ORIGIN}/api/line/unlink`, {
        method: 'POST',
        headers: { Origin: ORIGIN },
      })),
    ]);

    const methodsAfter = await getAccountAuthMethods(db, 'acc-race');
    const remainingCount =
      (methodsAfter.hasPassword ? 1 : 0)
      + (methodsAfter.googleLinked ? 1 : 0)
      + (methodsAfter.lineLinked ? 1 : 0);

    assert.ok(
      remainingCount >= 1,
      `Expected at least 1 auth method to remain, got statuses [${googleRes.status}, ${lineRes.status}] and methods ${JSON.stringify(methodsAfter)}`,
    );
  } finally {
    testState.db = null;
    testState.env = {};
    testState.cookies = {};
    testState.yieldOnAuthCount = false;
    sqlite.close();
  }
});

test('regression: Cloudflare Workers fetch calls must not use redirect: "error"', () => {
  for (const relPath of [
    '../../app/api/auth/google/route.ts',
    '../line/d1-outbox.ts',
  ]) {
    const source = readFileSync(new URL(relPath, import.meta.url), 'utf8');
    assert.doesNotMatch(
      source,
      /redirect\s*:\s*['"]error['"]/,
      `${relPath} must use redirect: 'manual' (Workers rejects 'error' without fetch_redirect_error flag)`,
    );
  }
});

test('regression: empty synthetic LINE placeholder account can be reclaimed safely across full D1 schema, while non-empty or real-email accounts cannot', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  const migrationsDir = new URL('../../../cloudflare/migrations/', import.meta.url);
  const migrationFiles = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  for (const file of migrationFiles) {
    sqlite.exec(readFileSync(new URL(file, migrationsDir), 'utf8'));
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
              return { success: true, meta: { changes: Number(info.changes) } };
            },
          };
        },
      };
    },
  };

  try {
    sqlite.exec(`
      INSERT INTO accounts (id, email, display_name, role, line_user_id, line_notification_enabled) VALUES
        ('acc-empty-line', 'line.u111@line.tutorfinder.invalid', 'LINE Empty', 'parent', 'U_EMPTY_111', 1),
        ('acc-used-line', 'line.u222@line.tutorfinder.invalid', 'LINE Used', 'parent', 'U_USED_222', 1),
        ('acc-real-line', 'real@example.test', 'Real Email', 'parent', 'U_REAL_333', 1);
      INSERT INTO account_identities (issuer, subject, account_id) VALUES
        ('${LINE_ISSUER}', 'U_EMPTY_111', 'acc-empty-line'),
        ('${LINE_ISSUER}', 'U_USED_222', 'acc-used-line'),
        ('${LINE_ISSUER}', 'U_REAL_333', 'acc-real-line');
      INSERT INTO students (id, parent_id, name) VALUES ('stu-1', 'acc-used-line', 'Kid');
    `);

    assert.equal(await isEmptySyntheticLineAccount(db, 'acc-empty-line', 'parent'), true);
    assert.equal(await isEmptySyntheticLineAccount(db, 'acc-empty-line', 'teacher'), false);
    assert.equal(await isEmptySyntheticLineAccount(db, 'acc-used-line', 'parent'), false);
    assert.equal(await isEmptySyntheticLineAccount(db, 'acc-real-line', 'parent'), false);

    assert.deepEqual(
      await reclaimEmptySyntheticLineAccount(db, { fromAccountId: 'acc-used-line', expectedRole: 'parent' }),
      { ok: false },
    );
    assert.deepEqual(
      await reclaimEmptySyntheticLineAccount(db, { fromAccountId: 'acc-real-line', expectedRole: 'parent' }),
      { ok: false },
    );
    assert.deepEqual(
      await reclaimEmptySyntheticLineAccount(db, { fromAccountId: 'acc-empty-line', expectedRole: 'parent' }),
      { ok: true },
    );

    const remaining = sqlite.prepare('SELECT id FROM accounts WHERE id = ?').get('acc-empty-line');
    assert.equal(remaining, undefined);
  } finally {
    sqlite.close();
  }
});

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { getD1SessionUser, issueD1Session, revokeD1Session } from './d1-session';

test('D1 sessions honor expiry and the current account role and status', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync(
      new URL('../../../cloudflare/migrations/0001_accounts.sql', import.meta.url),
      'utf8',
    ));
    sqlite.exec(`INSERT INTO accounts (id, email, display_name, role)
      VALUES ('user', 'parent@example.test', 'Parent', 'parent')`);

    const token = Buffer.alloc(32, 5).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    sqlite.prepare(`INSERT INTO account_sessions (token_hash, account_id, created_at, expires_at)
      VALUES (?, 'user', 100, 200)`).run(hash);

    const db = {
      prepare(sql: string) {
        const statement = sqlite.prepare(sql);
        return {
          bind(...values: (string | number | null)[]) {
            return {
              first: async () => statement.get(...values),
              run: async () => ({
                success: true,
                meta: { changes: Number(statement.run(...values).changes) },
              }),
            };
          },
        };
      },
    };

    assert.deepEqual(await getD1SessionUser(db, token, 199), {
      uid: 'user', email: 'parent@example.test', displayName: 'Parent', role: 'parent',
    });
    assert.equal(await getD1SessionUser(db, token, 200), null);
    assert.equal(await getD1SessionUser(db, 'invalid', 150), null);
    assert.equal(await getD1SessionUser(db, Buffer.alloc(32).toString('base64url'), 150), null);

    assert.equal(await issueD1Session(db, 'missing', 150), null);
    const issued = await issueD1Session(db, 'user', 150);
    assert.ok(issued);
    assert.equal(issued.expiresAt, 150 + 7 * 24 * 60 * 60);
    assert.equal((await getD1SessionUser(db, issued.token, 150))?.uid, 'user');
    await revokeD1Session(db, issued.token);
    await revokeD1Session(db, issued.token);
    assert.equal(await getD1SessionUser(db, issued.token, 150), null);
    assert.equal((await getD1SessionUser(db, token, 150))?.uid, 'user');

    sqlite.exec("UPDATE accounts SET role = 'teacher' WHERE id = 'user'");
    assert.equal((await getD1SessionUser(db, token, 150))?.role, 'teacher');
    sqlite.exec("UPDATE accounts SET disabled_at = 150 WHERE id = 'user'");
    assert.equal(await issueD1Session(db, 'user', 150), null);
    assert.equal(await getD1SessionUser(db, token, 150), null);
  } finally {
    sqlite.close();
  }
});

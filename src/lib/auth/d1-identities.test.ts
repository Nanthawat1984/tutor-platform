import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { D1SessionDatabase } from './d1-session';
import {
  buildSyntheticLineEmail,
  consumePendingOAuthRegistration,
  countRemainingAuthMethods,
  createOAuthAccount,
  createPendingOAuthRegistration,
  findAccountByIdentity,
  findAndLinkAccountByVerifiedEmail,
  getAccountAuthMethods,
  GOOGLE_ISSUER,
  LINE_ISSUER,
  linkAccountIdentity,
  peekPendingOAuthRegistration,
  sanitizeDisplayName,
  unlinkAccountIdentity,
  unlinkLineAccount,
} from './d1-identities';
import { getSafeRedirectPath } from './redirects';

function createTestDatabase() {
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

test('sanitizeDisplayName trims, caps at 120 chars, and uses safe fallbacks', () => {
  assert.equal(sanitizeDisplayName('  Alice  ', 'alice'), 'Alice');
  assert.equal(sanitizeDisplayName('a'.repeat(150), 'fallback').length, 120);
  assert.equal(sanitizeDisplayName('   ', '  bob  '), 'bob');
  assert.equal(sanitizeDisplayName('', ''), 'ผู้ใช้งาน TutorFinder');
});

test('findAccountByIdentity and findAndLinkAccountByVerifiedEmail enforce verified-email and conflict rules', async () => {
  const { sqlite, db } = createTestDatabase();
  try {
    sqlite.exec(`
      INSERT INTO accounts (id, email, display_name, role, disabled_at)
      VALUES
        ('acc-active', 'parent@example.test', 'Parent', 'parent', NULL),
        ('acc-disabled', 'disabled@example.test', 'Disabled', 'parent', 100),
        ('acc-other', 'other@example.test', 'Other', 'parent', NULL);
    `);
    sqlite.exec(`
      INSERT INTO account_identities (issuer, subject, account_id)
      VALUES ('${GOOGLE_ISSUER}', 'sub-taken', 'acc-other');
    `);

    assert.equal(await findAccountByIdentity(db, GOOGLE_ISSUER, 'sub-missing'), null);
    assert.deepEqual(await findAccountByIdentity(db, GOOGLE_ISSUER, 'sub-taken'), {
      id: 'acc-other',
      role: 'parent',
      disabledAt: null,
    });

    // Not found
    assert.deepEqual(await findAndLinkAccountByVerifiedEmail(db, {
      issuer: GOOGLE_ISSUER,
      subject: 'sub-new',
      email: 'nobody@example.test',
    }), { ok: false, error: 'not_found' });

    // Disabled account must never auto-link
    assert.deepEqual(await findAndLinkAccountByVerifiedEmail(db, {
      issuer: GOOGLE_ISSUER,
      subject: 'sub-disabled',
      email: 'disabled@example.test',
    }), { ok: false, error: 'account_disabled' });
    assert.equal(await findAccountByIdentity(db, GOOGLE_ISSUER, 'sub-disabled'), null);

    // Identity already bound to another account must never reassign
    assert.deepEqual(await findAndLinkAccountByVerifiedEmail(db, {
      issuer: GOOGLE_ISSUER,
      subject: 'sub-taken',
      email: 'parent@example.test',
    }), { ok: false, error: 'already_linked' });

    // Concurrent verified-email auto-link succeeds case-insensitively
    const [r1, r2] = await Promise.all([
      findAndLinkAccountByVerifiedEmail(db, {
        issuer: GOOGLE_ISSUER,
        subject: 'sub-parent',
        email: 'PARENT@EXAMPLE.TEST',
      }),
      findAndLinkAccountByVerifiedEmail(db, {
        issuer: GOOGLE_ISSUER,
        subject: 'sub-parent',
        email: 'parent@example.test',
      }),
    ]);
    assert.deepEqual(r1, { ok: true, account: { id: 'acc-active', role: 'parent' } });
    assert.deepEqual(r2, { ok: true, account: { id: 'acc-active', role: 'parent' } });

    // Same account cannot link a second subject for the same provider
    assert.deepEqual(await findAndLinkAccountByVerifiedEmail(db, {
      issuer: GOOGLE_ISSUER,
      subject: 'sub-parent-second',
      email: 'parent@example.test',
    }), { ok: false, error: 'account_already_has_provider' });
  } finally {
    sqlite.close();
  }
});

test('createOAuthAccount creates parent/teacher accounts and handles LINE synthetic emails', async () => {
  const { sqlite, db } = createTestDatabase();
  try {
    // Teacher creation triggers 0018_teacher_editor.sql teacher_profiles insert
    const teacher = await createOAuthAccount(db, {
      issuer: GOOGLE_ISSUER,
      subject: 'google-teacher-1',
      email: 'Teacher@Example.test',
      displayName: 'Kru Som',
      role: 'teacher',
    });
    assert.equal(teacher.ok, true);
    if (!teacher.ok) throw new Error('expected teacher creation');
    assert.equal(teacher.role, 'teacher');

    const teacherProfile = sqlite.prepare('SELECT account_id, is_active, is_approved FROM teacher_profiles WHERE account_id = ?')
      .get(teacher.accountId) as { account_id: string; is_active: number; is_approved: number };
    assert.deepEqual({ ...teacherProfile }, {
      account_id: teacher.accountId,
      is_active: 1,
      is_approved: 0,
    });

    // Duplicate email rejected
    assert.deepEqual(await createOAuthAccount(db, {
      issuer: GOOGLE_ISSUER,
      subject: 'google-other-2',
      email: 'teacher@example.test',
      displayName: 'Other',
      role: 'parent',
    }), { ok: false, error: 'email_unavailable' });

    // Duplicate identity rejected
    assert.deepEqual(await createOAuthAccount(db, {
      issuer: GOOGLE_ISSUER,
      subject: 'google-teacher-1',
      email: 'different@example.test',
      displayName: 'Dup',
      role: 'parent',
    }), { ok: false, error: 'already_linked' });

    // LINE account with omitted email uses synthetic unique email
    const lineParent = await createOAuthAccount(db, {
      issuer: LINE_ISSUER,
      subject: 'U1234567890ABCDEF',
      email: null,
      displayName: '  ',
      role: 'parent',
      lineUserId: 'U1234567890ABCDEF',
      lineNotificationsEnabled: true,
      now: 1700000000,
    });
    assert.equal(lineParent.ok, true);
    if (!lineParent.ok) throw new Error('expected LINE parent creation');

    const lineRow = sqlite.prepare(`
      SELECT email, display_name, line_user_id, line_notification_enabled, line_linked_at
      FROM accounts WHERE id = ?
    `).get(lineParent.accountId) as {
      email: string;
      display_name: string;
      line_user_id: string;
      line_notification_enabled: number;
      line_linked_at: number;
    };
    assert.equal(lineRow.email, buildSyntheticLineEmail('U1234567890ABCDEF'));
    assert.equal(lineRow.email, 'line.u1234567890abcdef@line.tutorfinder.invalid');
    assert.equal(lineRow.line_user_id, 'U1234567890ABCDEF');
    assert.equal(lineRow.line_notification_enabled, 1);
    assert.equal(lineRow.line_linked_at, 1700000000);
    assert.ok(lineRow.display_name.length >= 1);

    // Google without email fails invalid_input
    assert.deepEqual(await createOAuthAccount(db, {
      issuer: GOOGLE_ISSUER,
      subject: 'google-no-email',
      email: null,
      displayName: 'No Email',
      role: 'parent',
    }), { ok: false, error: 'invalid_input' });
  } finally {
    sqlite.close();
  }
});

test('linkAccountIdentity, unlinkAccountIdentity, countRemainingAuthMethods, and getAccountAuthMethods enforce lockout protection', async () => {
  const { sqlite, db } = createTestDatabase();
  try {
    sqlite.exec(`
      INSERT INTO accounts (id, email, display_name, role, line_user_id, line_notification_enabled)
      VALUES
        ('u-google-only', 'gonly@example.test', 'Google Only', 'parent', NULL, 0),
        ('u-multi', 'multi@example.test', 'Multi', 'parent', 'U_MULTI', 1);
    `);
    sqlite.exec(`
      INSERT INTO account_identities (issuer, subject, account_id)
      VALUES
        ('${GOOGLE_ISSUER}', 'g-1', 'u-google-only'),
        ('${GOOGLE_ISSUER}', 'g-2', 'u-multi'),
        ('${LINE_ISSUER}', 'U_MULTI', 'u-multi');
    `);
    sqlite.exec(`
      INSERT INTO account_credentials (account_id, password_hash, password_salt, iterations)
      VALUES ('u-multi', '${'a'.repeat(64)}', '${'b'.repeat(43)}', 100000);
    `);

    // Cannot unlink last login method
    assert.equal(await countRemainingAuthMethods(db, 'u-google-only', GOOGLE_ISSUER), 0);
    assert.deepEqual(await unlinkAccountIdentity(db, {
      accountId: 'u-google-only',
      issuer: GOOGLE_ISSUER,
    }), { ok: false, error: 'cannot_unlink_last_login_method' });

    // Multi-factor counts LINE once even when both line_user_id and account_identities exist
    assert.equal(await countRemainingAuthMethods(db, 'u-multi'), 3);
    assert.equal(await countRemainingAuthMethods(db, 'u-multi', LINE_ISSUER), 2);
    assert.equal(await countRemainingAuthMethods(db, 'u-multi', GOOGLE_ISSUER), 2);

    assert.deepEqual(await getAccountAuthMethods(db, 'u-multi'), {
      hasPassword: true,
      googleLinked: true,
      lineLinked: true,
      lineNotificationEnabled: true,
    });

    // Unlink Google succeeds when other methods remain
    assert.deepEqual(await unlinkAccountIdentity(db, {
      accountId: 'u-multi',
      issuer: GOOGLE_ISSUER,
    }), { ok: true });
    assert.deepEqual(await unlinkAccountIdentity(db, {
      accountId: 'u-multi',
      issuer: GOOGLE_ISSUER,
    }), { ok: false, error: 'not_linked' });

    assert.deepEqual(await getAccountAuthMethods(db, 'u-multi'), {
      hasPassword: true,
      googleLinked: false,
      lineLinked: true,
      lineNotificationEnabled: true,
    });

    // Link new Google identity back
    assert.deepEqual(await linkAccountIdentity(db, {
      accountId: 'u-multi',
      issuer: GOOGLE_ISSUER,
      subject: 'g-1', // owned by u-google-only
    }), { ok: false, error: 'already_linked' });
    assert.deepEqual(await linkAccountIdentity(db, {
      accountId: 'u-multi',
      issuer: GOOGLE_ISSUER,
      subject: 'g-2-new',
    }), { ok: true });
    assert.deepEqual(await linkAccountIdentity(db, {
      accountId: 'u-multi',
      issuer: GOOGLE_ISSUER,
      subject: 'g-2-other',
    }), { ok: false, error: 'account_already_has_provider' });
  } finally {
    sqlite.close();
  }
});

test('pending OAuth registrations hash tokens, purge expired rows, peek, and consume atomically', async () => {
  const { sqlite, db } = createTestDatabase();
  try {
    const expired = await createPendingOAuthRegistration(db, {
      issuer: GOOGLE_ISSUER,
      subject: 'sub-old',
      email: 'old@example.test',
      emailVerified: true,
      displayName: 'Old User',
      now: 1000,
    });
    assert.equal(expired.expiresAt, 1600);

    // Raw token must never be stored in D1; only SHA-256 hex digest is stored
    const expectedHash = createHash('sha256').update(expired.token).digest('hex');
    const storedRow = sqlite.prepare('SELECT token_hash FROM oauth_pending_registrations').get() as { token_hash: string };
    assert.equal(storedRow.token_hash, expectedHash);

    // Expired peek returns null
    assert.equal(await peekPendingOAuthRegistration(db, expired.token, 1600), null);

    // Creating a new registration at now=1600 purges expired rows
    const fresh = await createPendingOAuthRegistration(db, {
      issuer: LINE_ISSUER,
      subject: 'U_FRESH',
      email: null,
      emailVerified: false,
      displayName: 'Line Fresh',
      now: 1600,
    });
    const countAfterPurge = sqlite.prepare('SELECT COUNT(*) AS n FROM oauth_pending_registrations').get() as { n: number };
    assert.equal(countAfterPurge.n, 1);

    // Peek does not consume
    const peeked = await peekPendingOAuthRegistration(db, fresh.token, 1700);
    assert.deepEqual(peeked, {
      issuer: LINE_ISSUER,
      subject: 'U_FRESH',
      email: null,
      emailVerified: false,
      displayName: 'Line Fresh',
    });

    // Atomic single-use consume
    const [c1, c2] = await Promise.all([
      consumePendingOAuthRegistration(db, fresh.token, 1700),
      consumePendingOAuthRegistration(db, fresh.token, 1700),
    ]);
    const successes = [c1, c2].filter(Boolean);
    assert.equal(successes.length, 1);
    assert.deepEqual(successes[0], peeked);
    assert.equal(await peekPendingOAuthRegistration(db, fresh.token, 1700), null);
  } finally {
    sqlite.close();
  }
});

test('unlinkLineAccount enforces atomic lockout protection and cleans identities/outbox', async () => {
  const { sqlite, db } = createTestDatabase();
  try {
    sqlite.exec(`
      INSERT INTO accounts (id, email, display_name, role, line_user_id, line_notification_enabled)
      VALUES
        ('u-line-only', 'lineonly@example.test', 'Line Only', 'parent', 'U_ONLY', 1),
        ('u-race', 'race@example.test', 'Race', 'parent', 'U_RACE', 1);
      INSERT INTO account_identities (issuer, subject, account_id) VALUES
        ('${LINE_ISSUER}', 'U_ONLY', 'u-line-only'),
        ('${GOOGLE_ISSUER}', 'g-race', 'u-race'),
        ('${LINE_ISSUER}', 'U_RACE', 'u-race');
      INSERT INTO line_outbox (id, recipient_id, line_user_id, event_type, entity_id, messages_json, status)
      VALUES ('ob-1', 'u-race', 'U_RACE', 'booking', 'b-1', '["msg"]', 'pending');
    `);

    // Sole LINE account cannot unlink
    assert.deepEqual(await unlinkLineAccount(db, 'u-line-only'), {
      ok: false,
      error: 'cannot_unlink_last_login_method',
    });

    // Concurrent Google + LINE unlink must leave at least 1 auth method
    const [googleRes, lineRes] = await Promise.all([
      unlinkAccountIdentity(db, { accountId: 'u-race', issuer: GOOGLE_ISSUER }),
      unlinkLineAccount(db, 'u-race'),
    ]);
    assert.equal([googleRes.ok, lineRes.ok].filter(Boolean).length, 1);

    const methods = await getAccountAuthMethods(db, 'u-race');
    assert.equal((methods.googleLinked ? 1 : 0) + (methods.lineLinked ? 1 : 0), 1);

    if (lineRes.ok) {
      const outbox = sqlite.prepare("SELECT status, last_error FROM line_outbox WHERE id = 'ob-1'")
        .get() as { status: string; last_error: string };
      assert.deepEqual({ ...outbox }, { status: 'skipped', last_error: 'line_unlinked' });
      assert.deepEqual(await unlinkLineAccount(db, 'u-race'), {
        ok: true,
        alreadyUnlinked: true,
        lineUserId: null,
      });
    }
  } finally {
    sqlite.close();
  }
});

test('getSafeRedirectPath rejects backslashes, control characters, and protocol-relative URLs', () => {
  assert.equal(getSafeRedirectPath('/\\evil.com', '/login'), '/login');
  assert.equal(getSafeRedirectPath('/\t/evil.com', '/login'), '/login');
  assert.equal(getSafeRedirectPath('/\x00/evil.com', '/login'), '/login');
  assert.equal(getSafeRedirectPath('//evil.com', '/login'), '/login');
  assert.equal(getSafeRedirectPath('/my-bookings?tab=upcoming#list', '/login'), '/my-bookings?tab=upcoming#list');
});

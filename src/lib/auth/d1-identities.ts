import { z } from 'zod';
import type { D1SessionDatabase } from './d1-session';

export const GOOGLE_ISSUER = 'https://accounts.google.com';
export const LINE_ISSUER = 'https://access.line.me';
export const PENDING_OAUTH_COOKIE = '__Host-tutorfinder-pending-oauth';
export const PENDING_OAUTH_TTL_SECONDS = 600;

const DEFAULT_DISPLAY_NAME = 'ผู้ใช้งาน TutorFinder';
const pendingTokenPattern = /^[A-Za-z0-9_-]{43}$/;
const emailSchema = z.string().trim().email().max(254).transform((value) => value.toLowerCase());
const accountIdentityRowSchema = z.object({
  id: z.string().min(1),
  role: z.enum(['parent', 'teacher', 'admin']),
  disabledAt: z.number().int().nullable(),
});
const pendingRowSchema = z.object({
  issuer: z.string().min(1),
  subject: z.string().min(1),
  email: z.string().nullable(),
  emailVerified: z.union([z.literal(0), z.literal(1)]),
  displayName: z.string().nullable(),
});

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function sanitizeDisplayName(
  raw: string | null | undefined,
  fallback?: string | null,
): string {
  const cleaned = typeof raw === 'string' ? raw.trim().slice(0, 120).trim() : '';
  if (cleaned.length > 0) return cleaned;
  const fallbackCleaned = typeof fallback === 'string' ? fallback.trim().slice(0, 120).trim() : '';
  if (fallbackCleaned.length > 0) return fallbackCleaned;
  return DEFAULT_DISPLAY_NAME;
}

export async function hashPendingToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function buildPendingCookie(token: string, maxAge = PENDING_OAUTH_TTL_SECONDS) {
  return {
    name: PENDING_OAUTH_COOKIE,
    value: token,
    httpOnly: true,
    secure: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge,
  };
}

export function buildSyntheticLineEmail(subject: string): string {
  const safeLocal = subject.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/^-+|-+$/g, '') || 'user';
  const prefix = 'line.';
  const domain = '@line.tutorfinder.invalid';
  const maxLocalLength = 254 - prefix.length - domain.length;
  return `${prefix}${safeLocal.slice(0, maxLocalLength)}${domain}`;
}

export function isSyntheticLineEmail(email: string | null | undefined): boolean {
  if (typeof email !== 'string') return false;
  return /^line\.[^@\s]+@line\.tutorfinder\.invalid$/i.test(email.trim());
}

export async function findAccountByIdentity(
  db: D1SessionDatabase,
  issuer: string,
  subject: string,
): Promise<{ id: string; role: 'parent' | 'teacher' | 'admin'; disabledAt: number | null } | null> {
  const cleanIssuer = issuer.trim();
  const cleanSubject = subject.trim();
  if (!cleanIssuer || !cleanSubject) return null;

  const row = await db.prepare(`
    SELECT a.id, a.role, a.disabled_at AS disabledAt
    FROM account_identities AS i
    JOIN accounts AS a ON a.id = i.account_id
    WHERE i.issuer = ? AND i.subject = ?
    LIMIT 1
  `).bind(cleanIssuer, cleanSubject).first();

  const parsed = accountIdentityRowSchema.safeParse(row);
  return parsed.success ? parsed.data : null;
}

export async function linkAccountIdentity(
  db: D1SessionDatabase,
  input: { accountId: string; issuer: string; subject: string },
): Promise<
  | { ok: true }
  | { ok: false; error: 'already_linked' | 'account_already_has_provider' | 'link_failed' }
> {
  const accountId = input.accountId.trim();
  const issuer = input.issuer.trim();
  const subject = input.subject.trim();
  if (!accountId || !issuer || !subject) {
    return { ok: false, error: 'link_failed' };
  }

  const activeAccount = await db.prepare(`
    SELECT id FROM accounts WHERE id = ? AND disabled_at IS NULL LIMIT 1
  `).bind(accountId).first() as { id?: string } | null;
  if (!activeAccount?.id) {
    return { ok: false, error: 'link_failed' };
  }

  const existingIdentity = await db.prepare(`
    SELECT account_id AS accountId
    FROM account_identities
    WHERE issuer = ? AND subject = ?
    LIMIT 1
  `).bind(issuer, subject).first() as { accountId?: string } | null;
  if (existingIdentity?.accountId) {
    if (existingIdentity.accountId === accountId) {
      return { ok: true };
    }
    return { ok: false, error: 'already_linked' };
  }

  const existingProvider = await db.prepare(`
    SELECT subject
    FROM account_identities
    WHERE issuer = ? AND account_id = ?
    LIMIT 1
  `).bind(issuer, accountId).first() as { subject?: string } | null;
  if (existingProvider?.subject && existingProvider.subject !== subject) {
    return { ok: false, error: 'account_already_has_provider' };
  }

  const insert = await db.prepare(`
    INSERT OR IGNORE INTO account_identities (issuer, subject, account_id)
    VALUES (?, ?, ?)
  `).bind(issuer, subject, accountId).run();
  if (!insert.success) {
    return { ok: false, error: 'link_failed' };
  }

  const owner = await db.prepare(`
    SELECT account_id AS accountId
    FROM account_identities
    WHERE issuer = ? AND subject = ?
    LIMIT 1
  `).bind(issuer, subject).first() as { accountId?: string } | null;
  if (owner?.accountId === accountId) {
    return { ok: true };
  }
  if (owner?.accountId && owner.accountId !== accountId) {
    return { ok: false, error: 'already_linked' };
  }
  return { ok: false, error: 'link_failed' };
}

export async function findAndLinkAccountByVerifiedEmail(
  db: D1SessionDatabase,
  input: { issuer: string; subject: string; email: string },
): Promise<
  | { ok: true; account: { id: string; role: 'parent' | 'teacher' | 'admin' } }
  | { ok: false; error: 'not_found' | 'account_disabled' | 'already_linked' | 'account_already_has_provider' }
> {
  const parsedEmail = emailSchema.safeParse(input.email);
  const issuer = input.issuer.trim();
  const subject = input.subject.trim();
  if (!parsedEmail.success || !issuer || !subject) {
    return { ok: false, error: 'not_found' };
  }

  const row = await db.prepare(`
    SELECT id, role, disabled_at AS disabledAt
    FROM accounts
    WHERE email = ?
    LIMIT 1
  `).bind(parsedEmail.data).first();

  const account = accountIdentityRowSchema.safeParse(row);
  if (!account.success) {
    return { ok: false, error: 'not_found' };
  }
  if (account.data.disabledAt !== null) {
    return { ok: false, error: 'account_disabled' };
  }

  const linked = await linkAccountIdentity(db, {
    accountId: account.data.id,
    issuer,
    subject,
  });
  if (!linked.ok) {
    if (linked.error === 'already_linked' || linked.error === 'account_already_has_provider') {
      return { ok: false, error: linked.error };
    }
    return { ok: false, error: 'not_found' };
  }

  return {
    ok: true,
    account: { id: account.data.id, role: account.data.role },
  };
}

export async function createOAuthAccount(
  db: D1SessionDatabase,
  input: {
    issuer: string;
    subject: string;
    email?: string | null;
    displayName: string;
    role: 'parent' | 'teacher';
    lineUserId?: string | null;
    lineNotificationsEnabled?: boolean;
    now?: number;
  },
): Promise<
  | { ok: true; accountId: string; role: 'parent' | 'teacher' }
  | { ok: false; error: 'invalid_input' | 'email_unavailable' | 'already_linked' | 'account_create_failed' }
> {
  const issuer = input.issuer.trim();
  const subject = input.subject.trim();
  if (!issuer || !subject || (input.role !== 'parent' && input.role !== 'teacher')) {
    return { ok: false, error: 'invalid_input' };
  }

  const rawEmail = typeof input.email === 'string' ? input.email.trim() : '';
  let resolvedEmail: string;
  if (rawEmail.length > 0) {
    const parsedEmail = emailSchema.safeParse(rawEmail);
    if (!parsedEmail.success) {
      return { ok: false, error: 'invalid_input' };
    }
    resolvedEmail = parsedEmail.data;
  } else if (issuer === LINE_ISSUER) {
    resolvedEmail = buildSyntheticLineEmail(subject);
  } else {
    return { ok: false, error: 'invalid_input' };
  }

  const lineUserId = input.lineUserId === undefined
    ? (issuer === LINE_ISSUER ? subject : null)
    : (input.lineUserId?.trim() || null);

  const existingIdentity = await db.prepare(`
    SELECT account_id AS accountId
    FROM account_identities
    WHERE issuer = ? AND subject = ?
    LIMIT 1
  `).bind(issuer, subject).first() as { accountId?: string } | null;
  if (existingIdentity?.accountId) {
    return { ok: false, error: 'already_linked' };
  }

  if (lineUserId) {
    const existingLine = await db.prepare(`
      SELECT id FROM accounts WHERE line_user_id = ? LIMIT 1
    `).bind(lineUserId).first() as { id?: string } | null;
    if (existingLine?.id) {
      return { ok: false, error: 'already_linked' };
    }
  }

  const existingEmail = await db.prepare(`
    SELECT id FROM accounts WHERE email = ? LIMIT 1
  `).bind(resolvedEmail).first() as { id?: string } | null;
  if (existingEmail?.id) {
    return { ok: false, error: 'email_unavailable' };
  }

  const accountId = crypto.randomUUID();
  const displayName = sanitizeDisplayName(input.displayName, resolvedEmail.split('@')[0]);
  const now = input.now ?? Math.floor(Date.now() / 1000);

  try {
    const insert = lineUserId
      ? await db.prepare(`
          INSERT INTO accounts (
            id, email, display_name, role,
            line_user_id, line_notification_enabled, line_linked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `).bind(
          accountId,
          resolvedEmail,
          displayName,
          input.role,
          lineUserId,
          input.lineNotificationsEnabled ? 1 : 0,
          now,
        ).run()
      : await db.prepare(`
          INSERT INTO accounts (id, email, display_name, role)
          VALUES (?, ?, ?, ?)
        `).bind(accountId, resolvedEmail, displayName, input.role).run();

    if (!insert.success) {
      return { ok: false, error: 'account_create_failed' };
    }
  } catch {
    const racedEmail = await db.prepare(`
      SELECT id FROM accounts WHERE email = ? LIMIT 1
    `).bind(resolvedEmail).first() as { id?: string } | null;
    if (racedEmail?.id) {
      return { ok: false, error: 'email_unavailable' };
    }
    if (lineUserId) {
      const racedLine = await db.prepare(`
        SELECT id FROM accounts WHERE line_user_id = ? LIMIT 1
      `).bind(lineUserId).first() as { id?: string } | null;
      if (racedLine?.id) {
        return { ok: false, error: 'already_linked' };
      }
    }
    return { ok: false, error: 'account_create_failed' };
  }

  // Confirm the account row itself because 0018_teacher_editor.sql triggers a
  // teacher_profiles insert that can alter D1's aggregate meta.changes count.
  const created = await db.prepare(`
    SELECT id FROM accounts WHERE id = ? AND email = ? LIMIT 1
  `).bind(accountId, resolvedEmail).first() as { id?: string } | null;
  if (!created?.id) {
    return { ok: false, error: 'account_create_failed' };
  }

  const linked = await linkAccountIdentity(db, {
    accountId,
    issuer,
    subject,
  });
  if (!linked.ok) {
    await db.prepare('DELETE FROM accounts WHERE id = ?').bind(accountId).run().catch(() => undefined);
    return {
      ok: false,
      error: linked.error === 'already_linked' ? 'already_linked' : 'account_create_failed',
    };
  }

  return { ok: true, accountId, role: input.role };
}

export async function countRemainingAuthMethods(
  db: D1SessionDatabase,
  accountId: string,
  excludingIssuer?: string,
): Promise<number> {
  const cleanAccountId = accountId.trim();
  if (!cleanAccountId) return 0;
  const excluded = excludingIssuer?.trim() || null;

  const row = await db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM account_credentials WHERE account_id = a.id) AS hasPassword,
      (SELECT COUNT(*) FROM account_identities
        WHERE account_id = a.id AND issuer != ? AND (? IS NULL OR issuer != ?)) AS nonLineIdentities,
      CASE
        WHEN ? = ? THEN 0
        WHEN a.line_user_id IS NOT NULL OR EXISTS (
          SELECT 1 FROM account_identities WHERE account_id = a.id AND issuer = ?
        ) THEN 1
        ELSE 0
      END AS hasLine
    FROM accounts AS a
    WHERE a.id = ? AND a.disabled_at IS NULL
    LIMIT 1
  `).bind(
    LINE_ISSUER,
    excluded,
    excluded,
    excluded,
    LINE_ISSUER,
    LINE_ISSUER,
    cleanAccountId,
  ).first() as {
    hasPassword?: number;
    nonLineIdentities?: number;
    hasLine?: number;
  } | null;

  if (!row) return 0;
  return Number(row.hasPassword ?? 0) + Number(row.nonLineIdentities ?? 0) + Number(row.hasLine ?? 0);
}

export async function unlinkAccountIdentity(
  db: D1SessionDatabase,
  input: { accountId: string; issuer: string },
): Promise<{ ok: true } | { ok: false; error: 'cannot_unlink_last_login_method' | 'not_linked' }> {
  const accountId = input.accountId.trim();
  const issuer = input.issuer.trim();
  if (!accountId || !issuer) {
    return { ok: false, error: 'not_linked' };
  }

  const deleted = await db.prepare(`
    DELETE FROM account_identities
    WHERE account_id = ? AND issuer = ?
      AND (
        EXISTS (SELECT 1 FROM account_credentials c WHERE c.account_id = ?)
        OR (? != ? AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = ? AND a.line_user_id IS NOT NULL))
        OR EXISTS (
          SELECT 1 FROM account_identities o
          WHERE o.account_id = ?
            AND o.issuer != ?
            AND (
              o.issuer != ?
              OR EXISTS (SELECT 1 FROM accounts a WHERE a.id = ? AND a.line_user_id IS NOT NULL)
            )
        )
      )
  `).bind(
    accountId,
    issuer,
    accountId,
    issuer,
    LINE_ISSUER,
    accountId,
    accountId,
    issuer,
    LINE_ISSUER,
    accountId,
  ).run();

  if (deleted.success && Number(deleted.meta?.changes ?? 0) >= 1) {
    return { ok: true };
  }

  const stillLinked = await db.prepare(`
    SELECT 1 AS linked
    FROM account_identities
    WHERE account_id = ? AND issuer = ?
    LIMIT 1
  `).bind(accountId, issuer).first() as { linked?: number } | null;

  return {
    ok: false,
    error: stillLinked?.linked ? 'cannot_unlink_last_login_method' : 'not_linked',
  };
}

export async function unlinkLineAccount(
  db: D1SessionDatabase,
  accountId: string,
): Promise<
  | { ok: true; alreadyUnlinked: boolean; lineUserId: string | null }
  | { ok: false; error: 'cannot_unlink_last_login_method' }
> {
  const cleanAccountId = accountId.trim();
  if (!cleanAccountId) {
    return { ok: true, alreadyUnlinked: true, lineUserId: null };
  }

  const before = await db.prepare(`
    SELECT line_user_id AS lineUserId
    FROM accounts
    WHERE id = ?
    LIMIT 1
  `).bind(cleanAccountId).first() as { lineUserId?: string | null } | null;
  const oldLineUserId = typeof before?.lineUserId === 'string' && before.lineUserId.length > 0
    ? before.lineUserId
    : null;

  const updated = await db.prepare(`
    UPDATE accounts
    SET line_user_id = NULL, line_notification_enabled = 0, line_linked_at = NULL
    WHERE id = ?
      AND line_user_id IS NOT NULL
      AND (
        EXISTS (SELECT 1 FROM account_credentials c WHERE c.account_id = ?)
        OR EXISTS (SELECT 1 FROM account_identities o WHERE o.account_id = ? AND o.issuer != ?)
      )
  `).bind(cleanAccountId, cleanAccountId, cleanAccountId, LINE_ISSUER).run();

  if (Number(updated.meta?.changes ?? 0) === 0) {
    const after = await db.prepare(`
      SELECT line_user_id AS lineUserId
      FROM accounts
      WHERE id = ?
      LIMIT 1
    `).bind(cleanAccountId).first() as { lineUserId?: string | null } | null;
    if (after?.lineUserId) {
      return { ok: false, error: 'cannot_unlink_last_login_method' };
    }
    return { ok: true, alreadyUnlinked: true, lineUserId: null };
  }

  await db.prepare(`
    DELETE FROM account_identities
    WHERE account_id = ? AND issuer = ?
  `).bind(cleanAccountId, LINE_ISSUER).run();

  if (oldLineUserId) {
    const now = Math.floor(Date.now() / 1000);
    await db.prepare(`
      UPDATE line_outbox
      SET status = 'skipped', messages_json = '[]', last_error = 'line_unlinked',
        next_attempt_at = NULL, updated_at = ?
      WHERE (line_user_id = ? OR recipient_id = ?) AND status IN ('pending', 'processing')
    `).bind(now, oldLineUserId, cleanAccountId).run();
  }

  return { ok: true, alreadyUnlinked: false, lineUserId: oldLineUserId };
}

export async function getAccountAuthMethods(
  db: D1SessionDatabase,
  accountId: string,
): Promise<{
  hasPassword: boolean;
  googleLinked: boolean;
  lineLinked: boolean;
  lineNotificationEnabled: boolean;
}> {
  const cleanAccountId = accountId.trim();
  if (!cleanAccountId) {
    return {
      hasPassword: false,
      googleLinked: false,
      lineLinked: false,
      lineNotificationEnabled: false,
    };
  }

  const row = await db.prepare(`
    SELECT
      EXISTS(SELECT 1 FROM account_credentials WHERE account_id = a.id) AS hasPassword,
      EXISTS(SELECT 1 FROM account_identities WHERE account_id = a.id AND issuer = ?) AS googleLinked,
      (
        a.line_user_id IS NOT NULL
        OR EXISTS(SELECT 1 FROM account_identities WHERE account_id = a.id AND issuer = ?)
      ) AS lineLinked,
      a.line_notification_enabled AS lineNotificationEnabled
    FROM accounts AS a
    WHERE a.id = ? AND a.disabled_at IS NULL
    LIMIT 1
  `).bind(GOOGLE_ISSUER, LINE_ISSUER, cleanAccountId).first() as {
    hasPassword?: number;
    googleLinked?: number;
    lineLinked?: number;
    lineNotificationEnabled?: number;
  } | null;

  if (!row) {
    return {
      hasPassword: false,
      googleLinked: false,
      lineLinked: false,
      lineNotificationEnabled: false,
    };
  }

  return {
    hasPassword: Boolean(row.hasPassword),
    googleLinked: Boolean(row.googleLinked),
    lineLinked: Boolean(row.lineLinked),
    lineNotificationEnabled: Boolean(row.lineNotificationEnabled),
  };
}

export async function createPendingOAuthRegistration(
  db: D1SessionDatabase,
  input: {
    issuer: string;
    subject: string;
    email?: string | null;
    emailVerified?: boolean;
    displayName?: string | null;
    now?: number;
  },
): Promise<{ token: string; expiresAt: number }> {
  const issuer = input.issuer.trim();
  const subject = input.subject.trim();
  if (!issuer || !subject) {
    throw new Error('Invalid pending OAuth registration identity');
  }

  const now = input.now ?? Math.floor(Date.now() / 1000);
  const expiresAt = now + PENDING_OAUTH_TTL_SECONDS;
  const token = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await hashPendingToken(token);
  const email = typeof input.email === 'string' && input.email.trim().length > 0
    ? input.email.trim().toLowerCase()
    : null;
  const emailVerified = input.emailVerified ? 1 : 0;
  const displayName = typeof input.displayName === 'string' && input.displayName.trim().length > 0
    ? input.displayName.trim().slice(0, 120)
    : null;

  await db.prepare('DELETE FROM oauth_pending_registrations WHERE expires_at <= ?')
    .bind(now).run();

  const inserted = await db.prepare(`
    INSERT INTO oauth_pending_registrations (
      token_hash, issuer, subject, email, email_verified, display_name, expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(tokenHash, issuer, subject, email, emailVerified, displayName, expiresAt, now).run();
  if (!inserted.success) {
    throw new Error('Pending OAuth registration could not be created');
  }

  return { token, expiresAt };
}

export async function peekPendingOAuthRegistration(
  db: D1SessionDatabase,
  token: string,
  now = Math.floor(Date.now() / 1000),
): Promise<{
  issuer: string;
  subject: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
} | null> {
  if (!pendingTokenPattern.test(token)) return null;

  const row = await db.prepare(`
    SELECT
      issuer,
      subject,
      email,
      email_verified AS emailVerified,
      display_name AS displayName
    FROM oauth_pending_registrations
    WHERE token_hash = ? AND expires_at > ?
    LIMIT 1
  `).bind(await hashPendingToken(token), now).first();

  const parsed = pendingRowSchema.safeParse(row);
  if (!parsed.success) return null;

  return {
    issuer: parsed.data.issuer,
    subject: parsed.data.subject,
    email: parsed.data.email,
    emailVerified: parsed.data.emailVerified === 1,
    displayName: parsed.data.displayName,
  };
}

export async function consumePendingOAuthRegistration(
  db: D1SessionDatabase,
  token: string,
  now = Math.floor(Date.now() / 1000),
): Promise<{
  issuer: string;
  subject: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string | null;
} | null> {
  if (!pendingTokenPattern.test(token)) return null;

  const pending = await peekPendingOAuthRegistration(db, token, now);
  if (!pending) return null;

  const deleted = await db.prepare(`
    DELETE FROM oauth_pending_registrations
    WHERE token_hash = ? AND expires_at > ?
  `).bind(await hashPendingToken(token), now).run();
  if (!deleted.success || deleted.meta.changes !== 1) {
    return null;
  }

  return pending;
}

async function tableExists(db: D1SessionDatabase, tableName: string): Promise<boolean> {
  const row = await db.prepare(`
    SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1
  `).bind(tableName).first() as { present?: number } | null;
  return Boolean(row?.present);
}

/**
 * ตรวจว่าบัญชีที่ผูก LINE เดิมอยู่เป็น "บัญชีว่างที่สร้างจากการลองเข้าสู่ระบบด้วย LINE"
 * (อีเมลสังเคราะห์ @line.tutorfinder.invalid, ไม่มีรหัสผ่าน/Google, ไม่มีข้อมูลการเรียน/การจอง/โปรไฟล์ครู)
 * เพื่อปลดล็อกกรณีผู้ใช้ลองเข้าด้วย LINE ก่อนแล้วจึงเข้าด้วย Google ภายหลัง
 */
export async function isEmptySyntheticLineAccount(
  db: D1SessionDatabase,
  accountId: string,
  expectedRole: 'parent' | 'teacher',
): Promise<boolean> {
  const cleanId = accountId.trim();
  if (!cleanId) return false;

  const account = await db.prepare(`
    SELECT id, email, role, disabled_at AS disabledAt
    FROM accounts
    WHERE id = ?
    LIMIT 1
  `).bind(cleanId).first() as {
    id?: string;
    email?: string;
    role?: string;
    disabledAt?: number | null;
  } | null;

  if (
    !account?.id
    || account.disabledAt !== null
    || account.role !== expectedRole
    || !isSyntheticLineEmail(account.email)
  ) {
    return false;
  }

  const methods = await db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM account_credentials WHERE account_id = ?) AS credentialsCount,
      (SELECT COUNT(*) FROM account_identities WHERE account_id = ? AND issuer != ?) AS otherIdentityCount
  `).bind(cleanId, cleanId, LINE_ISSUER).first() as {
    credentialsCount?: number;
    otherIdentityCount?: number;
  } | null;

  if (Number(methods?.credentialsCount ?? 0) > 0 || Number(methods?.otherIdentityCount ?? 0) > 0) {
    return false;
  }

  // ตรวจตาราง ON DELETE CASCADE และตารางธุรกิจหลักเพื่อไม่ให้สูญเสียข้อมูลใด ๆ
  const ownershipChecks: Array<{ table: string; sql: string; binds: string[] }> = [
    { table: 'students', sql: 'SELECT 1 AS hit FROM students WHERE parent_id = ? LIMIT 1', binds: [cleanId] },
    { table: 'bookings', sql: 'SELECT 1 AS hit FROM bookings WHERE parent_id = ? OR teacher_id = ? LIMIT 1', binds: [cleanId, cleanId] },
    { table: 'payments', sql: 'SELECT 1 AS hit FROM payments WHERE parent_id = ? OR teacher_id = ? LIMIT 1', binds: [cleanId, cleanId] },
    { table: 'package_purchases', sql: 'SELECT 1 AS hit FROM package_purchases WHERE parent_id = ? LIMIT 1', binds: [cleanId] },
    { table: 'reviews', sql: 'SELECT 1 AS hit FROM reviews WHERE parent_id = ? OR teacher_id = ? LIMIT 1', binds: [cleanId, cleanId] },
    { table: 'conversations', sql: 'SELECT 1 AS hit FROM conversations WHERE parent_id = ? OR teacher_id = ? LIMIT 1', binds: [cleanId, cleanId] },
    { table: 'parent_favorites', sql: 'SELECT 1 AS hit FROM parent_favorites WHERE parent_id = ? LIMIT 1', binds: [cleanId] },
    { table: 'teacher_locations', sql: 'SELECT 1 AS hit FROM teacher_locations WHERE teacher_id = ? LIMIT 1', binds: [cleanId] },
    { table: 'teacher_tax_profiles', sql: 'SELECT 1 AS hit FROM teacher_tax_profiles WHERE teacher_id = ? LIMIT 1', binds: [cleanId] },
    { table: 'courses', sql: 'SELECT 1 AS hit FROM courses WHERE teacher_id = ? LIMIT 1', binds: [cleanId] },
    { table: 'referrals', sql: 'SELECT 1 AS hit FROM referrals WHERE referrer_id = ? OR referred_uid = ? LIMIT 1', binds: [cleanId, cleanId] },
    { table: 'notifications', sql: 'SELECT 1 AS hit FROM notifications WHERE user_id = ? LIMIT 1', binds: [cleanId] },
    { table: 'line_outbox', sql: 'SELECT 1 AS hit FROM line_outbox WHERE recipient_id = ? LIMIT 1', binds: [cleanId] },
  ];

  for (const check of ownershipChecks) {
    if (!(await tableExists(db, check.table))) continue;
    const row = await db.prepare(check.sql).bind(...check.binds).first() as { hit?: number } | null;
    if (row?.hit) return false;
  }

  if (expectedRole === 'teacher' && (await tableExists(db, 'teacher_profiles'))) {
    const teacherProfile = await db.prepare(`
      SELECT bio, education, photo_url AS photoUrl, kyc_status AS kycStatus,
        payout_account_number AS payoutAccountNumber,
        stripe_connect_account_id AS stripeConnectAccountId,
        is_approved AS isApproved
      FROM teacher_profiles
      WHERE account_id = ?
      LIMIT 1
    `).bind(cleanId).first() as {
      bio?: string | null;
      education?: string | null;
      photoUrl?: string | null;
      kycStatus?: string | null;
      payoutAccountNumber?: string | null;
      stripeConnectAccountId?: string | null;
      isApproved?: number | null;
    } | null;

    if (
      teacherProfile
      && (
        Boolean(teacherProfile.bio)
        || Boolean(teacherProfile.education)
        || Boolean(teacherProfile.photoUrl)
        || (teacherProfile.kycStatus && teacherProfile.kycStatus !== 'none')
        || Boolean(teacherProfile.payoutAccountNumber)
        || Boolean(teacherProfile.stripeConnectAccountId)
        || teacherProfile.isApproved === 1
      )
    ) {
      return false;
    }
  }

  return true;
}

/**
 * ลบบัญชีว่างสังเคราะห์ของ LINE เดิมเพื่อให้ผู้ใช้นำ LINE userId เดียวกันมาผูกกับบัญชีหลักได้
 * อาศัยทั้งการตรวจเงื่อนไขและการป้องกันระดับ Foreign Key (ON DELETE RESTRICT) ของ SQLite
 */
export async function reclaimEmptySyntheticLineAccount(
  db: D1SessionDatabase,
  input: { fromAccountId: string; expectedRole: 'parent' | 'teacher' },
): Promise<{ ok: true } | { ok: false }> {
  const cleanId = input.fromAccountId.trim();
  const eligible = await isEmptySyntheticLineAccount(db, cleanId, input.expectedRole);
  if (!eligible) return { ok: false };

  try {
    const deleted = await db.prepare(`
      DELETE FROM accounts
      WHERE id = ?
        AND role = ?
        AND disabled_at IS NULL
        AND lower(email) LIKE 'line.%@line.tutorfinder.invalid'
        AND NOT EXISTS (SELECT 1 FROM account_credentials WHERE account_id = accounts.id)
        AND NOT EXISTS (SELECT 1 FROM account_identities WHERE account_id = accounts.id AND issuer != ?)
    `).bind(cleanId, input.expectedRole, LINE_ISSUER).run();

    if (deleted.success && Number(deleted.meta?.changes ?? 0) >= 1) {
      const stillExists = await db.prepare('SELECT 1 AS hit FROM accounts WHERE id = ? LIMIT 1')
        .bind(cleanId).first() as { hit?: number } | null;
      if (!stillExists?.hit) {
        return { ok: true };
      }
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

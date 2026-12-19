import { z } from 'zod';
import type { D1SessionDatabase } from './d1-session';
import { issueD1Session } from './d1-session';

const iterations = 100_000;
const password = z.string().min(8).max(128);
const email = z.string().trim().email().max(254).transform((value) => value.toLowerCase());

function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function derive(value: string, salt: Uint8Array, count: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(value), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: count, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}

export async function createD1PasswordAccount(
  db: D1SessionDatabase,
  input: { email: string; password: string; displayName: string; role: 'parent' | 'teacher' | 'admin' },
) {
  const parsedEmail = email.safeParse(input.email);
  const parsedPassword = password.safeParse(input.password);
  const name = input.displayName.trim().slice(0, 120);
  if (!parsedEmail.success || !parsedPassword.success || !name) return { ok: false, error: 'invalid_input' as const };
  if (input.role === 'admin') return { ok: false, error: 'invalid_role' as const };
  const existing = await db.prepare('SELECT id FROM accounts WHERE email = ?').bind(parsedEmail.data).first();
  if (existing) return { ok: false, error: 'email_unavailable' as const };
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const hash = await derive(parsedPassword.data, salt, iterations);
  const accountId = crypto.randomUUID();
  const result = await db.prepare('INSERT INTO accounts (id, email, display_name, role) VALUES (?, ?, ?, ?)')
    .bind(accountId, parsedEmail.data, name, input.role).run();
  // D1 may report the trigger's last change in `meta.changes` when the teacher
  // profile trigger runs. Confirm the account row itself instead of relying on
  // that aggregate count.
  if (!result.success) return { ok: false, error: 'account_create_failed' as const };
  const created = await db.prepare('SELECT id FROM accounts WHERE id = ? AND email = ?').bind(accountId, parsedEmail.data).first();
  if (!created) return { ok: false, error: 'account_create_failed' as const };
  await db.prepare('INSERT INTO account_credentials (account_id, password_hash, password_salt, iterations) VALUES (?, ?, ?, ?)')
    .bind(accountId, hex(hash), base64Url(salt), iterations).run();
  return { ok: true, accountId };
}

export async function signInD1Password(
  db: D1SessionDatabase,
  input: { email: string; password: string; now?: number },
) {
  const parsedEmail = email.safeParse(input.email);
  const parsedPassword = password.safeParse(input.password);
  if (!parsedEmail.success || !parsedPassword.success) return { ok: false, error: 'invalid_credentials' as const };
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const row = await db.prepare('SELECT a.id, a.role, c.password_hash AS passwordHash, c.password_salt AS passwordSalt, c.iterations, c.failed_attempts AS failedAttempts, c.locked_until AS lockedUntil FROM accounts AS a JOIN account_credentials AS c ON c.account_id = a.id WHERE a.email = ? AND a.disabled_at IS NULL')
    .bind(parsedEmail.data).first() as { id?: string; role?: 'parent' | 'teacher' | 'admin'; passwordHash?: string; passwordSalt?: string; iterations?: number; failedAttempts?: number; lockedUntil?: number | null } | null;
  if (!row?.id || !row.passwordHash || !row.passwordSalt || !row.iterations) return { ok: false, error: 'invalid_credentials' as const };
  if (row.lockedUntil && row.lockedUntil > now) return { ok: false, error: 'invalid_credentials' as const };
  const saltText = row.passwordSalt.replaceAll('-', '+').replaceAll('_', '/');
  const salt = Uint8Array.from(atob(saltText + '='.repeat((4 - saltText.length % 4) % 4)), (char) => char.charCodeAt(0));
  const valid = hex(await derive(parsedPassword.data, salt, row.iterations)) === row.passwordHash;
  if (!valid) {
    const failed = (row.failedAttempts || 0) + 1;
    const lock = failed >= 5 ? now + 15 * 60 : null;
    await db.prepare('UPDATE account_credentials SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE account_id = ?')
      .bind(lock ? 0 : failed, lock, now, row.id).run();
    return { ok: false, error: 'invalid_credentials' as const };
  }
  await db.prepare('UPDATE account_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = ? WHERE account_id = ?')
    .bind(now, row.id).run();
  const session = await issueD1Session(db, row.id, now);
  return session ? { ok: true, session, role: row.role } : { ok: false, error: 'session_failed' as const };
}

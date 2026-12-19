import { z } from 'zod';
import type { SessionUser } from './session';

type D1BoundStatement = {
  first(): Promise<unknown>;
  run(): Promise<{ success: boolean; meta: { changes: number } }>;
};

type SessionDatabase = {
  prepare(sql: string): {
    bind(...values: (string | number | null)[]): D1BoundStatement;
  };
};
export type D1SessionDatabase = SessionDatabase;

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const sessionLifetime = 7 * 24 * 60 * 60;

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Call only after the server has authenticated the account's identity.
export async function issueD1Session(
  db: D1SessionDatabase,
  accountId: string,
  now = Math.floor(Date.now() / 1000),
): Promise<{ token: string; expiresAt: number } | null> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const expiresAt = now + sessionLifetime;
  const result = await db.prepare(`
    INSERT INTO account_sessions (token_hash, account_id, expires_at, created_at)
    SELECT ?, id, ?, ? FROM accounts WHERE id = ? AND disabled_at IS NULL
  `).bind(await hashToken(token), expiresAt, now, accountId).run();
  if (!result.success) throw new Error('Session could not be created');
  return result.meta.changes === 1 ? { token, expiresAt } : null;
}

export async function revokeD1Session(db: D1SessionDatabase, token: string): Promise<void> {
  if (!tokenPattern.test(token)) return;
  const result = await db.prepare('DELETE FROM account_sessions WHERE token_hash = ?')
    .bind(await hashToken(token)).run();
  if (!result.success) throw new Error('Session could not be revoked');
}

const sessionAccount = z.object({
  uid: z.string().min(1),
  email: z.string().min(1),
  displayName: z.string().min(1),
  role: z.enum(['parent', 'teacher', 'admin']),
});

export async function getD1SessionUser(
  db: SessionDatabase,
  token: string,
  now = Math.floor(Date.now() / 1000),
): Promise<SessionUser | null> {
  // An opaque, base64url-encoded 256-bit token is used as the session credential.
  if (!tokenPattern.test(token)) return null;

  const row = await db.prepare(`
    SELECT a.id AS uid, a.email, a.display_name AS displayName, a.role
    FROM account_sessions AS s
    JOIN accounts AS a ON a.id = s.account_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND a.disabled_at IS NULL
  `).bind(await hashToken(token), now).first();

  const account = sessionAccount.safeParse(row);
  return account.success ? account.data : null;
}

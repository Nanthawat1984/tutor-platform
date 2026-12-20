import { redirect } from 'next/navigation';
import { getSessionDatabase } from './session-db';
import { requireSessionUser, type SessionUser } from './session';
import { getRoleHomePath } from './role-routes';

type AppRole = SessionUser['role'];

export async function requireRole(allowed: AppRole[]) {
  const session = await requireSessionUser();
  const db = getSessionDatabase();
  if (!db) redirect('/login');

  const row = await db
    .prepare('SELECT role FROM accounts WHERE id = ? AND disabled_at IS NULL')
    .bind(session.uid)
    .first() as { role?: unknown } | null;
  const role = row?.role === 'parent' || row?.role === 'teacher' || row?.role === 'admin'
    ? row.role
    : undefined;
  if (!role || !allowed.includes(role)) {
    redirect(getRoleHomePath(role));
  }

  return { session, db, role };
}

export async function requireAdmin() {
  return requireRole(['admin']);
}

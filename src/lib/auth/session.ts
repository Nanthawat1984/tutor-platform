// Server-side session helpers
// Reads the __session cookie and resolves the D1 account session.

import { cookies } from 'next/headers';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1SessionUser } from './d1-session';

const SESSION_COOKIE_NAME = '__session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 7; // 7 days

export interface SessionUser {
  uid: string;
  email: string;
  displayName: string;
  role: 'teacher' | 'parent' | 'admin';
  photoURL?: string;
}

/**
 * Read the session cookie and decode the user from D1.
 * Returns null if D1 is unavailable or no valid session exists.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!token) return null;

    const sessionDatabase = getSessionDatabase();
    if (!sessionDatabase) return null;

    return await getD1SessionUser(sessionDatabase, token);
  } catch {
    return null;
  }
}

/**
 * Get the session user, redirect to /login if not authenticated.
 */
export async function requireSessionUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) {
    const { redirect } = await import('next/navigation');
    redirect('/login');
    // redirect() throws — this line is never reached
    throw new Error('unreachable');
  }
  return user;
}

/**
 * Get the session user UID, redirect to /login if not authenticated.
 */
export async function requireUserId(): Promise<string> {
  const user = await requireSessionUser();
  return user.uid;
}

export { SESSION_COOKIE_NAME, SESSION_MAX_AGE };

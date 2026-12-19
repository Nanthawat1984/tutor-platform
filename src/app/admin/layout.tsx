import { redirect } from 'next/navigation';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getRoleHomePath } from '@/lib/auth/role-routes';
import { COLLECTIONS } from '@/types/firestore';
import type { Metadata } from 'next';
import FinancialEnvironmentBanner from '@/components/payments/financial-environment-banner';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * Admin section guard.
 *
 * Middleware only checks that a user is logged in (cookie present). This layout
 * additionally verifies the current account's role on the server.
 * Non-admins are redirected to their own home page.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSessionUser();
  if (getSessionDatabase()) {
    if (session.role !== 'admin') redirect(getRoleHomePath(session.role));
    return <><FinancialEnvironmentBanner/>{children}</>;
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const db = getServerDb();
  if (!db) return redirect('/login');

  const userDoc = await db.collection(COLLECTIONS.USERS).doc(session.uid).get();
  const role = userDoc.exists ? (userDoc.data() as { role?: string } | undefined)?.role : undefined;

  if (role !== 'admin') {
    // Not an admin → send them to their own dashboard
    redirect(role === 'teacher' ? '/dashboard' : '/my-bookings');
  }

  return <>{children}</>;
}

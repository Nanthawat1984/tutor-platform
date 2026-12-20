import { redirect } from 'next/navigation';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getRoleHomePath } from '@/lib/auth/role-routes';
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
  if (!getSessionDatabase()) redirect('/login');
  if (session.role !== 'admin') redirect(getRoleHomePath(session.role));
  return <><FinancialEnvironmentBanner/>{children}</>;
}

import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getRoleHomePath } from '@/lib/auth/role-routes';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import FinancialEnvironmentBanner from '@/components/payments/financial-environment-banner';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function TeacherLayout({ children }: { children: React.ReactNode }) {
  if (!getSessionDatabase()) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect(getRoleHomePath(session.role));
  return <><FinancialEnvironmentBanner/>{children}</>;
}

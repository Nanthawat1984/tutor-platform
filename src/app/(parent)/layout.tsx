import { requireRole } from '@/lib/auth/guards';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getRoleHomePath } from '@/lib/auth/role-routes';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import FinancialEnvironmentBanner from '@/components/payments/financial-environment-banner';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function ParentLayout({ children }: { children: React.ReactNode }) {
  if (getSessionDatabase()) {
    const session = await requireSessionUser();
    if (session.role !== 'parent') redirect(getRoleHomePath(session.role));
  } else {
    await requireRole(['parent']);
  }
  return <><FinancialEnvironmentBanner/>{children}</>;
}

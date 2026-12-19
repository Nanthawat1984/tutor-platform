import { ShieldCheck } from 'lucide-react';
import { DashboardLayout, EmptyState } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';

export function D1AdminPlaceholder({ title, description }: { title: string; description: string }) {
  return (
    <DashboardLayout title={title} navItems={ADMIN_NAV_ITEMS} role="admin" userName="แอดมิน">
      <EmptyState icon={<ShieldCheck className="h-7 w-7" />} title="พร้อมใช้งานบน Cloudflare D1" description={description} action={{ label: 'กลับแดชบอร์ด', href: '/admin/dashboard' }} />
    </DashboardLayout>
  );
}

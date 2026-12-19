import { Construction } from 'lucide-react';
import { DashboardLayout, EmptyState } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS, TEACHER_NAV_ITEMS } from '@/components/layout/nav';

export function D1FeaturePlaceholder({
  title,
  role,
  description,
}: {
  title: string;
  role: 'parent' | 'teacher';
  description: string;
}) {
  return (
    <DashboardLayout title={title} navItems={role === 'teacher' ? TEACHER_NAV_ITEMS : PARENT_NAV_ITEMS} role={role} userName={role === 'teacher' ? 'คุณครู' : 'ผู้ปกครอง'}>
      <EmptyState icon={<Construction className="h-7 w-7" />} title="กำลังย้ายฟังก์ชันนี้ไป Cloudflare D1" description={description} action={{ label: 'กลับหน้าหลัก', href: role === 'teacher' ? '/dashboard' : '/my-bookings' }} />
    </DashboardLayout>
  );
}

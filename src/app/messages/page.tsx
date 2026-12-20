import { redirect } from 'next/navigation';
import { PARENT_NAV_ITEMS, TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { DashboardLayout } from '@/components/layout/dashboard';
import ConversationList from '@/components/chat/conversation-list';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1Conversations } from '@/lib/chat/d1';

// ห้องสนทนาทั้งหมด — หน้าเดียวใช้ได้ทั้งครูและผู้ปกครอง
// (ต้องอยู่ที่ src/app/messages ไม่ใช่ใน route group เพราะสองฝั่งใช้ URL เดียวกัน)
export default async function MessagesPage() {
  const authenticated = await requireSessionUser();
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  if (authenticated.role !== 'teacher' && authenticated.role !== 'parent') redirect('/dashboard');
  const role = authenticated.role;
  const items = await listD1Conversations(d1, authenticated.uid);
  return (
    <DashboardLayout
      title="ข้อความ"
      navItems={role === 'teacher' ? TEACHER_NAV_ITEMS : PARENT_NAV_ITEMS}
      role={role}
      userName={authenticated.displayName || (role === 'teacher' ? 'คุณครู' : 'ผู้ปกครอง')}
    >
      <div className="mx-auto max-w-3xl">
        <div className="mb-4">
          <h2 className="text-lg font-bold text-slate-900">สนทนากับ{role === 'teacher' ? 'ผู้ปกครอง' : 'ครู'}</h2>
          <p className="mt-0.5 text-xs text-slate-500">ข้อความตัวอักษรบน Cloudflare D1</p>
        </div>
        <ConversationList initial={items} viewerUid={authenticated.uid} dataSource="d1" />
      </div>
    </DashboardLayout>
  );
}

export const metadata = {
  title: 'ข้อความ',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

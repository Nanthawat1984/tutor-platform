import { redirect } from 'next/navigation';
import { PARENT_NAV_ITEMS, TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { DashboardLayout, EmptyState } from '@/components/layout/dashboard';
import ConversationList from '@/components/chat/conversation-list';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { listD1Conversations } from '@/lib/chat/d1';

// ห้องสนทนาทั้งหมด — หน้าเดียวใช้ได้ทั้งครูและผู้ปกครอง
// (ต้องอยู่ที่ src/app/messages ไม่ใช่ใน route group เพราะสองฝั่งใช้ URL เดียวกัน)
export default async function MessagesPage() {
  const authenticated = await requireSessionUser();
  const d1 = getSessionDatabase();
  if (d1) {
    if (authenticated.role !== 'teacher' && authenticated.role !== 'parent') redirect('/dashboard');
    const role = authenticated.role;
    const items = await listD1Conversations(d1, authenticated.uid);
    return <DashboardLayout title="ข้อความ" navItems={role === 'teacher' ? TEACHER_NAV_ITEMS : PARENT_NAV_ITEMS} role={role} userName={authenticated.displayName || (role === 'teacher' ? 'คุณครู' : 'ผู้ปกครอง')}><div className="mx-auto max-w-3xl"><div className="mb-4"><h2 className="text-lg font-bold text-slate-900">สนทนากับ{role === 'teacher' ? 'ผู้ปกครอง' : 'ครู'}</h2><p className="mt-0.5 text-xs text-slate-500">ข้อความตัวอักษรบน Cloudflare D1</p></div><ConversationList initial={items} viewerUid={authenticated.uid} dataSource="d1" /></div></DashboardLayout>;
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { requireRole } = await import('@/lib/auth/guards');
  const { CONVERSATIONS_COLLECTION } = await import('@/types/chat');
  const { toSummary } = await import('@/lib/chat/conversations');
  const db = getServerDb();
  if (!db) return redirect('/login');
  const { session, role } = await requireRole(['teacher', 'parent']);

  let items: ReturnType<typeof toSummary>[] = [];
  try {
    const snap = await db.collection(CONVERSATIONS_COLLECTION)
      .where('participantIds', 'array-contains', session.uid)
      .orderBy('lastMessageAt', 'desc')
      .limit(50)
      .get();
    items = snap.docs.map((d: any) => toSummary({ id: d.id, ...d.data() } as any, session.uid));
  } catch {
    // composite index ยังไม่พร้อม — ฝั่ง client จะเติมข้อมูลให้เองเมื่อสตรีมพร้อม
    items = [];
  }

  return (
    <DashboardLayout
      title="ข้อความ"
      navItems={role === 'teacher' ? TEACHER_NAV_ITEMS : PARENT_NAV_ITEMS}
      role={role}
      userName={session.displayName || (role === 'teacher' ? 'คุณครู' : 'ผู้ปกครอง')}
    >
      <div className="mx-auto max-w-3xl">
        <div className="mb-4">
          <h2 className="text-lg font-bold text-slate-900">สนทนากับ{role === 'teacher' ? 'ผู้ปกครอง' : 'ครู'}</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {role === 'teacher'
              ? 'คุยกับผู้ปกครองได้ตลอดเวลา ไม่ต้องรอให้มีการจอง'
              : 'สอบถามครูได้ตลอดเวลา — ก่อนจอง ระหว่างเรียน หรือหลังเรียนจบ'}
          </p>
        </div>

        <ConversationList initial={items} viewerUid={session.uid} />
      </div>
    </DashboardLayout>
  );
}

export const metadata = {
  title: 'ข้อความ',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

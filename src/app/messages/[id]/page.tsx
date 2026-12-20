import { notFound, redirect } from 'next/navigation';
import { PARENT_NAV_ITEMS, TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { DashboardLayout } from '@/components/layout/dashboard';
import type { ChatRole } from '@/types/chat';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1Conversation, listD1Messages } from '@/lib/chat/d1';
import D1ChatThread from '@/components/chat/d1-chat-thread';

export default async function ConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher' && session.role !== 'parent') redirect('/dashboard');
  const conversation = await getD1Conversation(d1, id, session.uid);
  if (!conversation) return notFound();
  const initialMessages = await listD1Messages(d1, id, session.uid, undefined, 200) || [];
  const teacherSide = conversation.teacherId === session.uid;
  const otherName = teacherSide ? conversation.parentName : conversation.teacherName;
  const otherPhotoURL = teacherSide ? conversation.parentPhotoURL : conversation.teacherPhotoURL;
  const otherRole = teacherSide ? 'parent' : 'teacher';
  const bookingHref = conversation.bookingId && session.role === 'parent' ? `/bookings/${conversation.bookingId}` : null;
  return (
    <DashboardLayout
      title="ข้อความ"
      navItems={session.role === 'teacher' ? TEACHER_NAV_ITEMS : PARENT_NAV_ITEMS}
      role={session.role}
      userName={session.displayName || (session.role === 'teacher' ? 'คุณครู' : 'ผู้ปกครอง')}
    >
      <div className="mx-auto max-w-3xl">
        <D1ChatThread
          conversationId={id}
          viewerUid={session.uid}
          viewerRole={session.role as ChatRole}
          otherName={otherName}
          otherPhotoURL={otherPhotoURL}
          otherRole={otherRole}
          contextLabel={conversation.contextLabel}
          backHref="/messages"
          bookingHref={bookingHref}
          initialMessages={initialMessages}
        />
      </div>
    </DashboardLayout>
  );
}

export const metadata = {
  title: 'สนทนา',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

import { notFound, redirect } from 'next/navigation';
import { PARENT_NAV_ITEMS, TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { DashboardLayout } from '@/components/layout/dashboard';
import ChatThread from '@/components/chat/chat-thread';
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
  if (d1) {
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
    return <DashboardLayout title="ข้อความ" navItems={session.role === 'teacher' ? TEACHER_NAV_ITEMS : PARENT_NAV_ITEMS} role={session.role} userName={session.displayName || (session.role === 'teacher' ? 'คุณครู' : 'ผู้ปกครอง')}><div className="mx-auto max-w-3xl"><D1ChatThread conversationId={id} viewerUid={session.uid} viewerRole={session.role as ChatRole} otherName={otherName} otherPhotoURL={otherPhotoURL} otherRole={otherRole} contextLabel={conversation.contextLabel} backHref="/messages" bookingHref={bookingHref} initialMessages={initialMessages} /></div></DashboardLayout>;
  }

  const { getServerDb } = await import('@/lib/firebase/server');
  const { requireRole } = await import('@/lib/auth/guards');
  const { getConversation, messagesRef, otherParty } = await import('@/lib/chat/conversations');
  const { toChatMessage } = await import('@/lib/chat/serialize');
  const db = getServerDb();
  if (!db) return redirect('/login');
  const { session, role } = await requireRole(['teacher', 'parent']);
  const conversation = await getConversation(db, id);
  if (!conversation) return notFound();
  // เข้าห้องคนอื่นไม่ได้ — ไม่บอกว่ามีห้องนี้อยู่จริงหรือไม่
  if (conversation.parentId !== session.uid && conversation.teacherId !== session.uid) {
    return notFound();
  }

  const other = otherParty(conversation, session.uid);
  const bookingHref = conversation.bookingId && role === 'parent' ? `/bookings/${conversation.bookingId}` : null;

  // ประวัติจาก SSR — ห้องคุยต้องเห็นข้อความทันที แม้ฝั่ง client ยังฟื้น auth ไม่เสร็จ
  const historySnap = await messagesRef(db, id)
    .orderBy('createdAt', 'desc')
    .limit(100)
    .get();
  const initialMessages = historySnap.docs
    .map((d: any) => toChatMessage(d.id, id, d.data()))
    .reverse();

  return (
    <DashboardLayout
      title="ข้อความ"
      navItems={role === 'teacher' ? TEACHER_NAV_ITEMS : PARENT_NAV_ITEMS}
      role={role}
      userName={session.displayName || (role === 'teacher' ? 'คุณครู' : 'ผู้ปกครอง')}
    >
      <div className="mx-auto max-w-3xl">
        <ChatThread
          conversationId={conversation.id}
          viewerUid={session.uid}
          viewerRole={role as ChatRole}
          otherId={other.otherId}
          otherName={other.otherName}
          otherPhotoURL={other.otherPhotoURL}
          otherRole={other.otherRole}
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

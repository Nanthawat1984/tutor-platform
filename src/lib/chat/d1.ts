import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import { createD1Notification } from '@/lib/notifications/d1';
import { conversationIdFor, type ChatMessage, type ConversationSummary } from '@/types/chat';

type D1Result = { success: boolean; meta: { changes: number } };
type D1Statement = { first(): Promise<unknown>; run(): Promise<D1Result> };
export type D1ChatDatabase = Pick<D1SessionDatabase, 'prepare'>;

const clientMsgIdPattern = /^[A-Za-z0-9_-]{8,64}$/;
const textInput = z.object({
  conversationId: z.string().min(1).max(128),
  senderId: z.string().min(1).max(128),
  clientMsgId: z.string().regex(clientMsgIdPattern),
  text: z.string().trim().min(1).max(1000),
});
const audioInput = z.object({
  conversationId: z.string().min(1).max(128),
  senderId: z.string().min(1).max(128),
  clientMsgId: z.string().regex(clientMsgIdPattern),
  audio: z.object({
    path: z.string().regex(/^chat-audio\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.(webm|m4a|ogg)$/),
    ext: z.enum(['webm', 'm4a', 'ogg']),
    durationMs: z.number().int().min(1).max(300_000),
    size: z.number().int().min(1).max(5 * 1024 * 1024),
    peaks: z.array(z.number().min(0).max(1)).max(48),
  }),
});

type ConversationRow = {
  id: string;
  parentId: string;
  teacherId: string;
  bookingId: string | null;
  contextLabel: string | null;
  parentName: string;
  teacherName: string;
  parentPhotoURL: string | null;
  teacherPhotoURL: string | null;
  lastMessageType: 'text' | 'audio';
  lastMessageText: string;
  lastMessageAt: number | null;
  lastSenderId: string | null;
  unreadParent: number;
  unreadTeacher: number;
};

function summary(row: ConversationRow, viewerId: string): ConversationSummary {
  const teacherSide = row.teacherId === viewerId;
  return {
    id: row.id,
    parentId: row.parentId,
    teacherId: row.teacherId,
    otherId: teacherSide ? row.parentId : row.teacherId,
    otherName: teacherSide ? row.parentName : row.teacherName,
    otherPhotoURL: teacherSide ? row.parentPhotoURL : row.teacherPhotoURL,
    otherRole: teacherSide ? 'parent' : 'teacher',
    contextLabel: row.contextLabel,
    bookingId: row.bookingId,
    lastMessageText: row.lastMessageText,
    lastMessageType: row.lastMessageType,
    lastMessageAt: row.lastMessageAt ? row.lastMessageAt * 1000 : null,
    lastSenderId: row.lastSenderId,
    unread: teacherSide ? row.unreadTeacher : row.unreadParent,
  };
}

function parseConversation(value: unknown): ConversationRow | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || typeof row.parentId !== 'string' || typeof row.teacherId !== 'string') return null;
  return {
    id: row.id,
    parentId: row.parentId,
    teacherId: row.teacherId,
    bookingId: typeof row.bookingId === 'string' ? row.bookingId : null,
    contextLabel: typeof row.contextLabel === 'string' ? row.contextLabel : null,
    parentName: typeof row.parentName === 'string' ? row.parentName : 'ผู้ปกครอง',
    teacherName: typeof row.teacherName === 'string' ? row.teacherName : 'คุณครู',
    parentPhotoURL: typeof row.parentPhotoURL === 'string' ? row.parentPhotoURL : null,
    teacherPhotoURL: typeof row.teacherPhotoURL === 'string' ? row.teacherPhotoURL : null,
    lastMessageType: row.lastMessageType === 'audio' ? 'audio' : 'text',
    lastMessageText: typeof row.lastMessageText === 'string' ? row.lastMessageText : '',
    lastMessageAt: typeof row.lastMessageAt === 'number' ? row.lastMessageAt : null,
    lastSenderId: typeof row.lastSenderId === 'string' ? row.lastSenderId : null,
    unreadParent: Number(row.unreadParent) || 0,
    unreadTeacher: Number(row.unreadTeacher) || 0,
  };
}

export async function getD1Conversation(db: D1ChatDatabase, conversationId: string, viewerId: string) {
  const row = parseConversation(await db.prepare(`
    SELECT id, parent_id AS parentId, teacher_id AS teacherId, booking_id AS bookingId,
      context_label AS contextLabel, parent_name AS parentName, teacher_name AS teacherName,
      parent_photo_url AS parentPhotoURL, teacher_photo_url AS teacherPhotoURL,
      last_message_type AS lastMessageType, last_message_text AS lastMessageText,
      last_message_at AS lastMessageAt, last_sender_id AS lastSenderId,
      unread_parent AS unreadParent, unread_teacher AS unreadTeacher
    FROM conversations WHERE id = ? AND (parent_id = ? OR teacher_id = ?)
  `).bind(conversationId, viewerId, viewerId).first());
  return row;
}

export async function listD1Conversations(db: D1ChatDatabase, viewerId: string) {
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', id, 'parentId', parent_id, 'teacherId', teacher_id, 'bookingId', booking_id,
      'contextLabel', context_label, 'parentName', parent_name, 'teacherName', teacher_name,
      'parentPhotoURL', parent_photo_url, 'teacherPhotoURL', teacher_photo_url,
      'lastMessageType', last_message_type, 'lastMessageText', last_message_text,
      'lastMessageAt', last_message_at, 'lastSenderId', last_sender_id,
      'unreadParent', unread_parent, 'unreadTeacher', unread_teacher
    )) AS payload
    FROM (SELECT * FROM conversations WHERE parent_id = ? OR teacher_id = ? ORDER BY updated_at DESC LIMIT 50)
  `).bind(viewerId, viewerId).first() as { payload?: string } | null;
  const raw = JSON.parse(row?.payload || '[]') as unknown[];
  return raw.map(parseConversation).filter((item): item is ConversationRow => Boolean(item)).map((item) => summary(item, viewerId));
}

export async function getOrCreateD1Conversation(db: D1ChatDatabase, input: { parentId: string; teacherId: string; bookingId?: string | null; contextLabel?: string | null }) {
  const id = conversationIdFor(input.parentId, input.teacherId);
  const result = await db.prepare(`
    INSERT INTO conversations (
      id, parent_id, teacher_id, booking_id, context_label, parent_name, teacher_name,
      parent_photo_url, teacher_photo_url
    )
    SELECT ?, parent.id, teacher.id, ?, ?, parent.display_name, teacher.display_name,
      NULL, NULL
    FROM accounts AS parent CROSS JOIN accounts AS teacher
    WHERE parent.id = ? AND parent.role = 'parent' AND parent.disabled_at IS NULL
      AND teacher.id = ? AND teacher.role = 'teacher' AND teacher.disabled_at IS NULL
    ON CONFLICT(parent_id, teacher_id) DO UPDATE SET
      booking_id = coalesce(excluded.booking_id, conversations.booking_id),
      context_label = coalesce(excluded.context_label, conversations.context_label),
      updated_at = unixepoch()
  `).bind(id, input.bookingId || null, input.contextLabel || null, input.parentId, input.teacherId).run();
  if (!result.success) return null;
  // A pre-existing row may have been created with a legacy/non-deterministic
  // id. Resolve the actual row after the unique pair upsert instead of
  // assuming the proposed id won the conflict.
  const row = await db.prepare('SELECT id FROM conversations WHERE parent_id = ? AND teacher_id = ?')
    .bind(input.parentId, input.teacherId).first() as { id?: string } | null;
  return row?.id ? getD1Conversation(db, row.id, input.parentId) : null;
}

export async function listD1Messages(db: D1ChatDatabase, conversationId: string, viewerId: string, beforeMs?: number, limit = 50) {
  const conversation = await getD1Conversation(db, conversationId, viewerId);
  if (!conversation) return null;
  const safeLimit = Math.min(Math.max(Math.floor(limit) || 50, 1), 200);
  const beforeSeconds = Number.isFinite(beforeMs) && (beforeMs || 0) > 0 ? Math.floor((beforeMs || 0) / 1000) : 2147483647;
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', id, 'conversationId', conversation_id, 'senderId', sender_id, 'senderRole', sender_role,
      'type', type, 'text', text, 'audioJson', audio_json, 'clientMsgId', client_msg_id, 'createdAt', created_at
    )) AS payload
    FROM (SELECT * FROM conversation_messages WHERE conversation_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?)
  `).bind(conversationId, beforeSeconds, safeLimit).first() as { payload?: string } | null;
  const raw = row?.payload ? JSON.parse(row.payload) as Array<Record<string, unknown>> : [];
  return raw.reverse().map(toD1ChatMessage);
}

function toD1ChatMessage(row: Record<string, unknown>): ChatMessage {
  let audio: ChatMessage['audio'] = null;
  if (typeof row.audioJson === 'string') {
    try { audio = JSON.parse(row.audioJson) as ChatMessage['audio']; } catch { audio = null; }
  }
  if (audio) audio = { ...audio, url: `/api/conversations/${encodeURIComponent(String(row.conversationId))}/audio?messageId=${encodeURIComponent(String(row.id))}` };
  return {
    id: String(row.id), conversationId: String(row.conversationId), senderId: String(row.senderId),
    senderRole: row.senderRole === 'teacher' ? 'teacher' : 'parent', type: row.type === 'audio' ? 'audio' : 'text',
    text: String(row.text || ''), audio, clientMsgId: String(row.clientMsgId || row.id), createdAt: Number(row.createdAt || 0) * 1000,
  };
}

async function persistD1Message(db: D1ChatDatabase, value: { conversationId: string; senderId: string; clientMsgId: string; text: string; type: 'text' | 'audio'; audioJson: string | null }) {
  const conversation = await getD1Conversation(db, value.conversationId, value.senderId);
  if (!conversation) return { ok: false, error: 'forbidden' as const };
  const existing = await db.prepare(`SELECT id, conversation_id AS conversationId, sender_id AS senderId, sender_role AS senderRole, type, text, audio_json AS audioJson, client_msg_id AS clientMsgId, created_at AS createdAt FROM conversation_messages WHERE conversation_id = ? AND client_msg_id = ?`).bind(value.conversationId, value.clientMsgId).first() as Record<string, unknown> | null;
  if (existing) return { ok: true as const, created: false, message: toD1ChatMessage(existing) };
  const senderRole = conversation.teacherId === value.senderId ? 'teacher' : 'parent';
  const messageId = crypto.randomUUID();
  const inserted = await db.prepare(`
    INSERT INTO conversation_messages (id, conversation_id, sender_id, sender_role, type, text, audio_json, client_msg_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(messageId, value.conversationId, value.senderId, senderRole, value.type, value.text, value.audioJson, value.clientMsgId).run();
  if (!inserted.success) return { ok: false, error: 'send_failed' as const };
  const preview = value.type === 'audio' ? '🎤 ข้อความเสียง' : value.text.slice(0, 120);
  await db.prepare(`
    UPDATE conversations SET last_message_type = ?, last_message_text = ?, last_message_at = unixepoch(),
      last_sender_id = ?, updated_at = unixepoch(),
      unread_parent = unread_parent + CASE WHEN ? = 'teacher' THEN 1 ELSE 0 END,
      unread_teacher = unread_teacher + CASE WHEN ? = 'parent' THEN 1 ELSE 0 END
    WHERE id = ?
  `).bind(value.type, preview, value.senderId, senderRole, senderRole, value.conversationId).run();
  const otherId = senderRole === 'teacher' ? conversation.parentId : conversation.teacherId;
  await createD1Notification(db, { userId: otherId, type: 'chat', entityId: `message:${value.conversationId}:${value.clientMsgId}`, title: senderRole === 'teacher' ? 'ข้อความใหม่จากคุณครู' : 'ข้อความใหม่จากผู้ปกครอง', body: preview, data: { conversationId: value.conversationId, messageId } });
  const message = await db.prepare(`SELECT id, conversation_id AS conversationId, sender_id AS senderId, sender_role AS senderRole, type, text, audio_json AS audioJson, client_msg_id AS clientMsgId, created_at AS createdAt FROM conversation_messages WHERE id = ?`).bind(messageId).first() as Record<string, unknown>;
  return { ok: true as const, created: true, message: toD1ChatMessage(message) };
}

export async function sendD1TextMessage(db: D1ChatDatabase, input: unknown) {
  const parsed = textInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  return persistD1Message(db, { ...parsed.data, type: 'text', audioJson: null });
}

export async function sendD1AudioMessage(db: D1ChatDatabase, input: unknown) {
  const parsed = audioInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  return persistD1Message(db, { conversationId: parsed.data.conversationId, senderId: parsed.data.senderId, clientMsgId: parsed.data.clientMsgId, text: '', type: 'audio', audioJson: JSON.stringify(parsed.data.audio) });
}

export async function markD1ConversationRead(db: D1ChatDatabase, conversationId: string, viewerId: string) {
  const conversation = await getD1Conversation(db, conversationId, viewerId);
  if (!conversation) return { ok: false };
  const field = conversation.teacherId === viewerId ? 'unread_teacher' : 'unread_parent';
  const result = await db.prepare(`UPDATE conversations SET ${field} = 0 WHERE id = ?`).bind(conversationId).run();
  return { ok: result.success };
}

export async function updateD1Presence(db: D1ChatDatabase, input: { conversationId: string; userId: string; typing: boolean; markRead?: boolean }) {
  const conversation = await getD1Conversation(db, input.conversationId, input.userId);
  if (!conversation) return { ok: false as const, error: 'forbidden' as const };
  const result = await db.prepare(`
    INSERT INTO conversation_presence (conversation_id, user_id, typing, last_seen_at, last_read_at)
    VALUES (?, ?, ?, unixepoch(), CASE WHEN ? = 1 THEN unixepoch() ELSE NULL END)
    ON CONFLICT(conversation_id, user_id) DO UPDATE SET
      typing = excluded.typing,
      last_seen_at = excluded.last_seen_at,
      last_read_at = CASE WHEN excluded.last_read_at IS NOT NULL THEN excluded.last_read_at ELSE conversation_presence.last_read_at END
  `).bind(input.conversationId, input.userId, input.typing ? 1 : 0, input.markRead ? 1 : 0).run();
  return result.success ? { ok: true as const } : { ok: false as const, error: 'save_failed' as const };
}

export async function getD1Presence(db: D1ChatDatabase, conversationId: string, viewerId: string) {
  const conversation = await getD1Conversation(db, conversationId, viewerId);
  if (!conversation) return null;
  const otherId = conversation.teacherId === viewerId ? conversation.parentId : conversation.teacherId;
  const row = await db.prepare(`SELECT typing, last_seen_at AS lastSeenAt, last_read_at AS lastReadAt FROM conversation_presence WHERE conversation_id = ? AND user_id = ?`).bind(conversationId, otherId).first() as { typing?: number; lastSeenAt?: number; lastReadAt?: number | null } | null;
  const now = Math.floor(Date.now() / 1000);
  return { online: Boolean(row?.lastSeenAt && now - row.lastSeenAt <= 70), typing: Boolean(row?.typing && row?.lastSeenAt && now - row.lastSeenAt <= 70), lastSeenAt: row?.lastSeenAt ? row.lastSeenAt * 1000 : null, lastReadAt: row?.lastReadAt ? row.lastReadAt * 1000 : null };
}

'use client';

// Chat hooks — API-backed helpers for D1 conversations.
// Realtime Firestore subscriptions were retired when migrating to Cloudflare D1.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type ChatAudioExtension,
  type ChatMessage,
  type ChatMessageType,
} from '@/types/chat';

const TYPING_IDLE_MS = 3_000;

export function sortMessages(items: ChatMessage[]): ChatMessage[] {
  return [...items].sort((a, b) => (a.createdAt - b.createdAt) || a.id.localeCompare(b.id));
}

/** Firebase Auth is retired; return ready state without client SDK calls. */
export function useAuthReady(): { uid: string | null; ready: boolean } {
  return { uid: null, ready: true };
}

export interface ChatStreamState {
  messages: ChatMessage[];
  loading: boolean;
  error: string | null;
  /** เครือื่อยื่นใน Firestore → true = ข้อมูลอาจไม่ครบ */
  offline: boolean;
}

/** ฟังข้อความใหม่แบบสด ๆ — ข้อความเก่ากว่าหน้าต่างสุดท้ายโหลดเพิ่มด้วย useOlderMessages
 *
 * initialMessages มาจาก SSR — ถ้า client auth ยังฟื้นไม่ทัน (หรือฟังสตรีมไม่ได้)
 * ผู้ใช้ยังเห็นประวัติทั้งหมด ไม่ใช่หน้าว่างเปล่า
 */
export function useConversationStream(
  conversationId: string,
  _uid: string | null,
  initialMessages: ChatMessage[] = [],
): ChatStreamState {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);

  useEffect(() => {
    setMessages(initialMessages);
  }, [conversationId]); // eslint-disable-line react-hooks/exhaustive-deps

  return { messages, loading: false, error: null, offline: false };
}

export interface OlderMessagesState {
  older: ChatMessage[];
  hasMore: boolean;
  loading: boolean;
  loadOlder: () => void;
}

/** โหลดข้อความย้อนหลังทีละหน้า (เก่ากว่า beforeMs) */
export function useOlderMessages(conversationId: string, beforeMs: number | null): OlderMessagesState {
  const [older, setOlder] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const inFlight = useRef(false);

  const loadOlder = useCallback(async () => {
    if (inFlight.current || !beforeMs) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/conversations/${encodeURIComponent(conversationId)}/messages?before=${beforeMs}`,
        { cache: 'no-store' },
      );
      if (!res.ok) return;
      const data = await res.json();
      const items: ChatMessage[] = Array.isArray(data.items) ? data.items : [];
      setOlder((prev) => sortMessages([...items, ...prev]));
      setHasMore(Boolean(data.hasMore));
    } catch {
      // ออฟไลน์ — กดโหลดซ้ำได้
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [conversationId, beforeMs]);

  return { older, hasMore, loading, loadOlder };
}

export interface PresenceState {
  otherTyping: boolean;
  otherOnline: boolean;
  otherLastSeenAt: number | null;
  otherLastReadAt: number | null;
}

const EMPTY_PRESENCE: PresenceState = {
  otherTyping: false,
  otherOnline: false,
  otherLastSeenAt: null,
  otherLastReadAt: null,
};

/**
 * presence ของทั้งสองฝั่ง — heartbeat เพื่อขึ้นสถานะ "ออนไลน์" และส่งสัญญาณ
 * "กำลังพิมพ์" แบบสองทาง พร้อมทำเครื่องหมายว่าอ่านถึงข้อความไหนแล้ว
 */
export function usePresence(
  _conversationId: string,
  _uid: string | null,
  _otherId: string | null,
  _options: { typing: boolean; latestMessageAt: number | null; latestFromOther: boolean },
): PresenceState {
  return EMPTY_PRESENCE;
}

export interface SendResult {
  ok: boolean;
  error?: string;
}

export interface SendPayload {
  clientMsgId: string;
  type: ChatMessageType;
  text?: string;
  audio?: {
    ext: ChatAudioExtension;
    url: string;
    durationMs: number;
    size: number;
    peaks: number[];
  };
}

export async function sendChatMessage(conversationId: string, payload: SendPayload): Promise<SendResult> {
  try {
    const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) return { ok: true };
    const data = await res.json().catch(() => ({}));
    return { ok: false, error: data.error || 'send_failed' };
  } catch {
    return { ok: false, error: 'offline' };
  }
}

export function newClientMsgId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** ตัวเลขข้อความค้างรวมบนเมนู — Firestore listener ถูกปิดใช้งานหลังย้ายไป D1 */
export function useUnreadTotal(_uid: string | null): { total: number; loading: boolean } {
  return { total: 0, loading: false };
}

/** เปิดห้องคุยกับครู (ฝั่งผู้ปกครอง) — เรียกซ้ำได้โดยได้ id เดิม */
export async function openConversationWithTeacher(
  teacherId: string,
  bookingId?: string,
): Promise<{ id: string | null; error?: string }> {
  return openConversation({ teacherId, bookingId });
}

/** เปิดห้องคุยกับผู้ปกครอง (ฝั่งครู) — ได้เฉพาะผู้ปกครองที่เคยจองกับครูคนนี้ */
export async function openConversationWithParent(
  parentId: string,
  bookingId?: string,
): Promise<{ id: string | null; error?: string }> {
  return openConversation({ parentId, bookingId });
}

async function openConversation(
  body: { teacherId?: string; parentId?: string; bookingId?: string },
): Promise<{ id: string | null; error?: string }> {
  try {
    const res = await fetch('/api/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { id: null, error: data.error || 'open_failed' };
    return { id: data.conversation?.id ?? null };
  } catch {
    return { id: null, error: 'offline' };
  }
}

export function useTypingSignal(enabled: boolean) {
  const [typing, setTyping] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const signal = useCallback(() => {
    setTyping(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setTyping(false), TYPING_IDLE_MS);
  }, []);

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setTyping(false);
  }, []);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    if (!enabled) stop();
  }, [enabled, stop]);

  return { typing, signal, stop };
}

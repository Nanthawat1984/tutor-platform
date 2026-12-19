'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import MessageBubble from '@/components/chat/message-bubble';
import AudioRecorder, { type RecordedClip } from '@/components/chat/audio-recorder';
import type { ChatMessage, ChatRole } from '@/types/chat';
import { getInitials } from '@/lib/utils';

export default function D1ChatThread({
  conversationId, viewerUid, viewerRole, otherName, otherPhotoURL, otherRole, contextLabel, backHref, bookingHref, initialMessages,
}: {
  conversationId: string; viewerUid: string; viewerRole: ChatRole; otherName: string; otherPhotoURL: string | null;
  otherRole: ChatRole; contextLabel: string | null; backHref: string; bookingHref?: string | null; initialMessages: ChatMessage[];
}) {
  const [messages, setMessages] = useState(initialMessages);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [presence, setPresence] = useState<{ online: boolean; typing: boolean }>({ online: false, typing: false });
  const typingRef = useRef(false);

  useEffect(() => {
    fetch(`/api/conversations/${encodeURIComponent(conversationId)}/read`, { method: 'POST' }).catch(() => undefined);
  }, [conversationId]);

  useEffect(() => {
    const heartbeat = () => fetch(`/api/conversations/${encodeURIComponent(conversationId)}/presence`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ typing: typingRef.current, markRead: true }) }).catch(() => undefined);
    void heartbeat();
    const timer = window.setInterval(heartbeat, 30_000);
    return () => { window.clearInterval(timer); void fetch(`/api/conversations/${encodeURIComponent(conversationId)}/presence`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ typing: false }) }).catch(() => undefined); };
  }, [conversationId]);

  useEffect(() => {
    let active = true;
    const loadPresence = async () => {
      const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/presence`, { cache: 'no-store' });
      if (!response.ok || !active) return;
      const result = await response.json().catch(() => ({}));
      if (result.presence) setPresence({ online: Boolean(result.presence.online), typing: Boolean(result.presence.typing) });
    };
    void loadPresence();
    const timer = window.setInterval(() => void loadPresence(), 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [conversationId]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages?limit=200`, { cache: 'no-store' });
      if (!response.ok || !active) return;
      const result = await response.json().catch(() => ({}));
      if (Array.isArray(result.items)) setMessages(result.items as ChatMessage[]);
    };
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [conversationId]);

  const lastOwn = useMemo(() => [...messages].reverse().find((message) => message.senderId === viewerUid), [messages, viewerUid]);
  async function sendText() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true); setError('');
    const clientMsgId = crypto.randomUUID().replaceAll('-', '');
    const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientMsgId, type: 'text', text }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) setError(result.error || 'ส่งข้อความไม่สำเร็จ');
    else if (result.message) { setMessages((current) => [...current, result.message as ChatMessage]); setDraft(''); }
    setSending(false);
  }

  async function sendAudio(clip: RecordedClip) {
    if (sending) return;
    setSending(true); setError('');
    const clientMsgId = crypto.randomUUID().replaceAll('-', '');
    const form = new FormData();
    form.append('file', clip.blob, `${clientMsgId}.${clip.extension}`);
    form.append('clientMsgId', clientMsgId);
    form.append('ext', clip.extension);
    form.append('durationMs', String(clip.durationMs));
    form.append('peaks', JSON.stringify(clip.peaks));
    const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/audio`, { method: 'POST', body: form });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) setError(result.error || 'ส่งเสียงไม่สำเร็จ');
    else if (result.message) setMessages((current) => [...current, result.message as ChatMessage]);
    setSending(false);
  }

  return <div className="flex min-h-[30rem] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><header className="flex items-center gap-3 border-b border-slate-100 px-3 py-2.5 sm:px-4"><Link href={backHref} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 sm:hidden"><ArrowLeft className="h-5 w-5" /></Link><div className="shrink-0">{otherPhotoURL ? <img src={otherPhotoURL} alt="" className="h-10 w-10 rounded-full object-cover" /> : <span className="flex h-10 w-10 items-center justify-center rounded-full bg-pink-100 text-sm font-bold text-pink-600">{getInitials(otherName)}</span>}</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-bold text-slate-900">{otherName}</p><p className="truncate text-[11px] text-slate-500">{presence.typing ? 'กำลังพิมพ์…' : presence.online ? 'ออนไลน์' : (otherRole === 'teacher' ? 'คุณครู' : 'ผู้ปกครอง')}</p></div>{contextLabel && <span className="hidden max-w-[40%] truncate rounded-full bg-slate-100 px-2.5 py-1 text-[11px] text-slate-600 md:block">{contextLabel}</span>}{bookingHref && <Link href={bookingHref} className="shrink-0 rounded-lg border border-pink-200 px-2.5 py-1 text-[11px] font-semibold text-pink-600">ดูการจอง</Link>}</header><div className="flex-1 overflow-y-auto bg-slate-50 px-3 py-4 sm:px-5"><div className="space-y-1">{messages.map((message, index) => <MessageBubble key={message.id} message={message} mine={message.senderId === viewerUid} status="sent" readByOther={message.id === lastOwn?.id} showTail={!messages[index + 1] || messages[index + 1].senderId !== message.senderId} />)}</div>{messages.length === 0 && <p className="py-12 text-center text-sm text-slate-500">ยังไม่มีข้อความ — เริ่มคุยกันได้เลย</p>}</div>{error && <p className="border-t border-rose-100 bg-rose-50 px-4 py-1.5 text-xs font-semibold text-rose-700">{error}</p>}<div className="border-t border-slate-100 bg-white p-2.5 sm:p-3"><div className="flex items-end gap-2"><AudioRecorder disabled={sending} sending={sending} onSend={sendAudio} /><textarea value={draft} onChange={(event) => { setDraft(event.target.value.slice(0, 1000)); if (!typingRef.current) { typingRef.current = true; void fetch(`/api/conversations/${encodeURIComponent(conversationId)}/presence`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ typing: true }) }); } }} onBlur={() => { typingRef.current = false; void fetch(`/api/conversations/${encodeURIComponent(conversationId)}/presence`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ typing: false }) }); }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendText(); } }} rows={1} maxLength={1000} placeholder={`พิมพ์ข้อความถึง${otherRole === 'teacher' ? 'คุณครู' : 'ผู้ปกครอง'}…`} className="max-h-32 min-h-[44px] w-full resize-none rounded-2xl border border-slate-200 px-3.5 py-2.5 text-sm focus:border-pink-400 focus:outline-none" /><Button type="button" onClick={() => void sendText()} disabled={sending || !draft.trim()} className="h-11 w-11 shrink-0 p-0" aria-label="ส่งข้อความ">{sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}</Button></div></div></div>;
}

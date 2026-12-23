'use client';

import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { Toast } from '@/components/ui/toast';

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: number | null;
}

// Bell + dropdown polling /api/notifications. Reuses the existing notifications
// collection (written by triggers + payment logic) — no new data model.
export default function NotificationBell({ roleHref = '/notifications' }: { roleHref?: string }) {
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; variant: 'success' | 'error' } | null>(null);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 3000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function refresh() {
    try {
      const res = await fetch('/api/notifications?limit=8', { cache: 'no-store' });
      if (!res.ok) {
        setFailed(true);
        return;
      }
      setFailed(false);
      const data = await res.json();
      setUnread(Number(data.unreadCount) || 0);
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch {
      setFailed(true);
    }
  }

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 60_000);
    return () => clearInterval(timer);
  }, []);

  async function markAll() {
    let saved = false;
    try {
      const response = await fetch('/api/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'readAll' }),
      });
      saved = response.ok;
    } catch {
      saved = false;
    }
    setUnread(0);
    setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setFeedback(saved
      ? { message: 'อ่านการแจ้งเตือนทั้งหมดแล้ว', variant: 'success' }
      : { message: 'อัปเดตในหน้านี้แล้ว แต่บันทึกกลับระบบไม่สำเร็จ', variant: 'error' });
  }

  return (
    <div className="relative">
      <button
        onClick={() => { setOpen((v) => !v); if (!open) refresh(); }}
        className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white/85 text-slate-600 shadow-sm transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
        aria-label={unread > 0 ? `การแจ้งเตือน (${unread} ยังไม่อ่าน)` : 'การแจ้งเตือน'}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <section id="notification-popover" role="dialog" aria-labelledby="notification-popover-title" className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white/95 p-2 shadow-elevated backdrop-blur-xl">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-2 py-2">
              <p id="notification-popover-title" className="text-sm font-bold text-slate-900">การแจ้งเตือน</p>
              {unread > 0 && (
                <button onClick={markAll} className="min-h-8 rounded-lg px-2 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-50 hover:underline">
                  อ่านทั้งหมด
                </button>
              )}
            </div>
            {failed ? (
              <p className="px-2 py-6 text-center text-xs font-semibold text-amber-700">
                โหลดการแจ้งเตือนไม่สำเร็จ — กดปุ่มกระดิ่งเพื่อลองใหม่
              </p>
            ) : items.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-slate-400">ยังไม่มีการแจ้งเตือน</p>
            ) : (
              <ul className="max-h-80 overflow-y-auto">
                {items.map((n) => (
                  <li key={n.id} className={`rounded-xl px-3 py-2.5 ${n.isRead ? '' : 'bg-blue-50/70'}`}>
                    <p className="text-xs font-bold text-slate-800">{n.title}</p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{n.body}</p>
                  </li>
                ))}
              </ul>
            )}
            {feedback && <Toast message={feedback.message} variant={feedback.variant} className="mx-1 mt-2" />}
            <a href={roleHref} className="mt-1 block rounded-xl px-3 py-2 text-center text-xs font-bold text-blue-700 transition-colors hover:bg-blue-50">
              ดูทั้งหมด →
            </a>
          </section>
        </>
      )}
    </div>
  );
}

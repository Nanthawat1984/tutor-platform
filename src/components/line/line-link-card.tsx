'use client';

import { useCallback, useEffect, useState } from 'react';
import liff from '@line/liff';
import type { User } from 'firebase/auth';
import { getLineClientConfig } from '@/lib/line/config';
import { Button } from '@/components/ui/button';

interface LineLinkCardProps {
  initialLinked: boolean;
  initialEnabled?: boolean;
  handoffPath?: string;
  authMode?: 'firebase' | 'd1';
  liffIdOverride?: string;
}

async function waitForFirebaseUser(): Promise<User | null> {
  const [{ onAuthStateChanged }, { getFirebaseAuth }] = await Promise.all([
    import('firebase/auth'),
    import('@/lib/firebase/client'),
  ]);
  const auth = getFirebaseAuth();
  if (auth.currentUser) return Promise.resolve(auth.currentUser);

  return new Promise((resolve) => {
    let settled = false;
    let unsubscribe = () => {};
    let timeoutId: number | null = null;
    const finish = (user: User | null) => {
      if (settled) return;
      settled = true;
      unsubscribe();
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      resolve(user);
    };
    unsubscribe = onAuthStateChanged(auth, (user) => {
      if (user) finish(user);
    });
    if (settled) {
      unsubscribe();
    } else {
      timeoutId = window.setTimeout(() => finish(auth.currentUser), 5000);
    }
  });
}

export function LineLinkCard({
  initialLinked,
  initialEnabled = true,
  handoffPath = '/my-profile',
  authMode = 'firebase',
  liffIdOverride,
}: LineLinkCardProps) {
  const [linked, setLinked] = useState(initialLinked);
  const [enabled, setEnabled] = useState(initialEnabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const config = getLineClientConfig();
  const liffId = liffIdOverride?.trim() || config.liffId;
  const autoLink = typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('line_link') === '1';
  // ผู้ใช้เชื่อมบัญชีแล้วแต่ระบบยังไม่ส่งข้อความ ต้องบอกตรง ๆ ไม่ใช่ปล่อยให้รอเงียบ ๆ
  const linkable = Boolean(liffId) && (authMode === 'd1' || config.notificationsEnabled);

  const finishAndReturn = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const returnTo = params.get('return_to');
    if (returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//')) {
      window.location.assign(returnTo);
      return;
    }

    params.delete('line_link');
    params.delete('return_to');
    const query = params.toString();
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
  }, []);

  const linkLine = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      if (!liffId) throw new Error('ยังไม่ได้ตั้งค่า LIFF ID');

      if (!window.location.pathname.startsWith(handoffPath)) {
        const returnTo = `${window.location.pathname}${window.location.search}`;
        window.location.assign(`${handoffPath}?line_link=1&return_to=${encodeURIComponent(returnTo)}`);
        return;
      }

      await liff.init({ liffId });
      if (!liff.isLoggedIn()) {
        liff.login();
        return;
      }

      const idToken = liff.getIDToken();
      if (!idToken) {
        throw new Error('ไม่พบการเข้าสู่ระบบ LINE กรุณาลองกดเชื่อมต่ออีกครั้ง');
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authMode === 'firebase') {
        const firebaseUser = await waitForFirebaseUser();
        const firebaseToken = await firebaseUser?.getIdToken();
        if (!firebaseToken) {
          throw new Error('กรุณาเปิด TutorPlatform ใน Chrome หรือ Safari และเข้าสู่ระบบก่อนเชื่อม LINE');
        }
        headers.Authorization = `Bearer ${firebaseToken}`;
      }

      const response = await fetch('/api/line/link', {
        method: 'POST',
        headers,
        body: JSON.stringify({ idToken }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        if (payload.error === 'line_account_already_linked') throw new Error('LINE บัญชีนี้ถูกผูกกับผู้ใช้อื่นแล้ว');
        if (payload.error === 'line_not_configured') throw new Error('ระบบ LINE Login ยังตั้งค่าไม่ครบ');
        throw new Error('เชื่อมต่อ LINE ไม่สำเร็จ');
      }
      const result = await response.json().catch(() => ({})) as { notificationsEnabled?: boolean };
      setLinked(true);
      setEnabled(typeof result.notificationsEnabled === 'boolean' ? result.notificationsEnabled : true);
      finishAndReturn();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      setError(message || 'เชื่อมต่อ LINE ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setBusy(false);
    }
  }, [authMode, finishAndReturn, handoffPath, liffId]);

  useEffect(() => {
    if (autoLink && !initialLinked && linkable) void linkLine();
  }, [autoLink, initialLinked, linkable, linkLine]);

  async function unlinkLine() {
    setBusy(true);
    setError('');
    try {
      const headers: Record<string, string> = {};
      if (authMode === 'firebase') {
        const { getFirebaseAuth } = await import('@/lib/firebase/client');
        const firebaseToken = await getFirebaseAuth().currentUser?.getIdToken();
        if (!firebaseToken) {
          throw new Error('กรุณาเปิด TutorPlatform ใน Chrome หรือ Safari และเข้าสู่ระบบก่อนดำเนินการ');
        }
        headers.Authorization = `Bearer ${firebaseToken}`;
      }
      const response = await fetch('/api/line/unlink', {
        method: 'POST',
        headers,
      });
      if (!response.ok) throw new Error('ยกเลิกการเชื่อมต่อ LINE ไม่สำเร็จ');
      setLinked(false);
      setEnabled(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'ยกเลิกการเชื่อมต่อ LINE ไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-pink-100 bg-gradient-to-br from-pink-50 via-white to-violet-50 p-5 shadow-card">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-base font-bold text-slate-900">แจ้งเตือนผ่าน LINE OA 💖</p>
          <p className="mt-1 text-sm text-slate-600">
            {!linkable
              ? 'ระบบแจ้งเตือนผ่าน LINE กำลังจะเปิดให้ใช้งาน — ตอนนี้ข่าวสารสำคัญยังส่งในแอปให้อยู่'
              : linked && enabled
                ? 'เชื่อมต่อแล้ว พร้อมรับข่าวสารสำคัญ'
                : authMode === 'd1' && !config.notificationsEnabled
                  ? 'ผูกบัญชี LINE ได้แล้ว; การส่งข้อความจะเปิดเมื่อกำหนดค่าช่องทาง OA ครบ'
                : 'เชื่อมต่อเพื่อรับแจ้งเตือนการเรียนและค่าเรียน'}
          </p>
        </div>
        <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-pink-600 ring-1 ring-pink-100">
          {!linkable ? 'ยังไม่เปิดใช้' : linked ? (enabled ? 'เชื่อมแล้ว' : 'ปิดแจ้งเตือน') : 'ยังไม่เชื่อม'}
        </span>
      </div>
      {config.addFriendUrl && (
        <a
          href={config.addFriendUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-block text-xs font-semibold text-pink-600 underline"
        >
          เพิ่มเพื่อน OA {config.officialAccountId} ก่อนเชื่อมบัญชี
        </a>
      )}

      {/* สิทธิประโยชน์ที่ได้รับเมื่อเชื่อม LINE */}
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-600 sm:grid-cols-4">
        <div className="rounded-lg bg-white/80 p-2 border border-pink-100/60">
          <span className="font-semibold text-slate-800">⏰ เตือนก่อนเรียน</span>
          <p className="text-[11px] text-slate-500 mt-0.5">แจ้งเตือน 30 นาทีก่อนเริ่ม</p>
        </div>
        <div className="rounded-lg bg-white/80 p-2 border border-pink-100/60">
          <span className="font-semibold text-slate-800">📋 เช็คชื่อทันที</span>
          <p className="text-[11px] text-slate-500 mt-0.5">รู้ผลเข้าเรียนแบบ Real-time</p>
        </div>
        <div className="rounded-lg bg-white/80 p-2 border border-pink-100/60">
          <span className="font-semibold text-slate-800">📝 สมุดพกการเรียน</span>
          <p className="text-[11px] text-slate-500 mt-0.5">รับสรุปผลและรายงานครู</p>
        </div>
        <div className="rounded-lg bg-white/80 p-2 border border-pink-100/60">
          <span className="font-semibold text-slate-800">💳 บิลและใบเสร็จ</span>
          <p className="text-[11px] text-slate-500 mt-0.5">ยืนยันเงินเข้า/ออกชัดเจน</p>
        </div>
      </div>

      {error && <p className="mt-3 text-sm font-semibold text-rose-600" role="alert">{error}</p>}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        {!linked ? (
          <Button type="button" onClick={linkLine} disabled={busy || !linkable}>
            {busy ? 'กำลังเชื่อมต่อ…' : 'เชื่อมต่อ LINE'}
          </Button>
        ) : (
          <Button type="button" variant="outline" onClick={unlinkLine} disabled={busy}>
            {busy ? 'กำลังดำเนินการ…' : 'ยกเลิกการเชื่อมต่อ'}
          </Button>
        )}
      </div>
    </div>
  );
}

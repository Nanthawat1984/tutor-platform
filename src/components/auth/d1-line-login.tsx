'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { getLiffIdToken } from '@/lib/line/liff-auth';

const LINE_ERRORS: Record<string, string> = {
  line_not_linked: 'บัญชี LINE นี้ยังไม่ได้เชื่อมกับ TutorFinder กรุณาเข้าสู่ระบบด้วยอีเมลก่อน',
  invalid_line_token: 'ยืนยันบัญชี LINE ไม่สำเร็จ กรุณาลองอีกครั้ง',
  line_verification_failed: 'เชื่อมต่อ LINE ไม่สำเร็จ กรุณาลองอีกครั้ง',
  line_role_not_allowed: 'บัญชีนี้ยังไม่สามารถเข้าสู่ระบบด้วย LINE ได้',
};

export function D1LineLogin({ liffId }: { liffId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signIn() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const idToken = await getLiffIdToken(liffId);
      if (!idToken) return;
      const response = await fetch('/api/line/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
      const data = await response.json().catch(() => ({})) as { redirectTo?: string; error?: string };
      if (!response.ok || !data.redirectTo) {
        setError(LINE_ERRORS[data.error || ''] || 'เข้าสู่ระบบด้วย LINE ไม่สำเร็จ');
        return;
      }
      router.replace(data.redirectTo);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'เข้าสู่ระบบด้วย LINE ไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      <Button type="button" variant="outline" className="w-full" disabled={busy} onClick={() => void signIn()}>
        {busy ? 'กำลังเชื่อมต่อ LINE…' : 'เข้าสู่ระบบด้วย LINE (ในแอป LINE)'}
      </Button>
      {error && <p role="alert" className="mt-2 text-center text-xs text-rose-700">{error}</p>}
    </div>
  );
}

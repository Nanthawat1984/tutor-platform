'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  buildLiffRedirectUri,
  getLiffIdToken,
  tryConsumeLiffRedirectToken,
} from '@/lib/line/liff-auth';
import { hasLineAuthResponse } from '@/lib/line/liff-state';

const LINE_AUTH_RESPONSE_KEYS = [
  'code',
  'state',
  'error',
  'error_description',
  'liffClientId',
  'liffRedirectUri',
  'friendship_status_changed',
  'id_token',
  'access_token',
  'liff.state',
] as const;

const LINE_ERRORS: Record<string, string> = {
  account_disabled: 'บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อทีมงาน',
  line_not_linked: 'บัญชี LINE นี้ยังไม่ได้เชื่อมกับ TutorFinder กรุณาเข้าสู่ระบบด้วยวิธีอื่นก่อน',
  invalid_line_token: 'ยืนยันบัญชี LINE ไม่สำเร็จ กรุณาลองอีกครั้ง',
  line_verification_failed: 'เชื่อมต่อ LINE ไม่สำเร็จ กรุณาลองอีกครั้ง',
  line_not_configured: 'ระบบ LINE Login ยังตั้งค่าไม่ครบ',
  line_role_not_allowed: 'บัญชีนี้ไม่สามารถเข้าสู่ระบบด้วย LINE ได้',
  rate_limited: 'ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่',
};

function stripLineAuthParams() {
  const url = new URL(window.location.href);
  for (const key of LINE_AUTH_RESPONSE_KEYS) {
    url.searchParams.delete(key);
  }
  const rawHash = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash;
  if (rawHash && rawHash.includes('=')) {
    const hashParams = new URLSearchParams(rawHash);
    let changed = false;
    for (const key of LINE_AUTH_RESPONSE_KEYS) {
      if (hashParams.has(key)) {
        hashParams.delete(key);
        changed = true;
      }
    }
    if (changed) {
      const nextHash = hashParams.toString();
      url.hash = nextHash ? `#${nextHash}` : '';
    }
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState(null, '', next);
}

function LineBrandIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.252 1.058.577.121.301.079.773.038 1.077l-.171 1.027c-.053.301-.241 1.186.511.648 3.047-2.013 4.384-3.323 6.6-5.651 1.212-1.254 2.023-2.5 2.023-5.186z" />
    </svg>
  );
}

export function D1LineLogin({
  liffId,
  redirectTo,
}: {
  liffId: string;
  redirectTo?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const handledRedirectRef = useRef(false);

  async function exchangeToken(idToken: string) {
    const response = await fetch('/api/line/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken,
        ...(redirectTo ? { redirectTo } : {}),
      }),
    });
    const data = await response.json().catch(() => ({})) as {
      redirectTo?: string;
      error?: string;
    };
    if (!response.ok || !data.redirectTo) {
      setError(LINE_ERRORS[data.error || ''] || 'เข้าสู่ระบบด้วย LINE ไม่สำเร็จ');
      return;
    }
    router.replace(data.redirectTo);
    router.refresh();
  }

  useEffect(() => {
    if (handledRedirectRef.current) return;
    if (!liffId) return;
    if (!hasLineAuthResponse(window.location.search, window.location.hash)) return;

    handledRedirectRef.current = true;
    const urlError = new URLSearchParams(window.location.search).get('error');

    let cancelled = false;
    setBusy(true);
    setError('');

    (async () => {
      try {
        const idToken = await tryConsumeLiffRedirectToken(liffId);
        stripLineAuthParams();
        if (cancelled) return;

        if (!idToken) {
          setError(
            urlError === 'access_denied'
              ? 'ยกเลิกการเข้าสู่ระบบด้วย LINE แล้ว'
              : 'ไม่สามารถยืนยันการเข้าสู่ระบบด้วย LINE ได้ กรุณาลองอีกครั้ง',
          );
          return;
        }
        await exchangeToken(idToken);
      } catch (cause) {
        stripLineAuthParams();
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : 'เข้าสู่ระบบด้วย LINE ไม่สำเร็จ');
        }
      } finally {
        if (!cancelled) {
          setBusy(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liffId]);

  async function signIn() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const targetRedirectUri = buildLiffRedirectUri(
        window.location.origin,
        '/login',
        redirectTo ? { redirect: redirectTo } : undefined,
      );
      const idToken = await getLiffIdToken(liffId, { redirectUri: targetRedirectUri });
      if (!idToken) return;
      await exchangeToken(idToken);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'เข้าสู่ระบบด้วย LINE ไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3">
      <Button
        type="button"
        variant="outline"
        className="w-full min-h-[48px] border-[#06C755]/30 bg-[#06C755] text-white hover:bg-[#05b54c] hover:border-[#05b54c] hover:text-white"
        disabled={busy}
        onClick={() => void signIn()}
      >
        {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <LineBrandIcon />}
        {busy ? 'กำลังเชื่อมต่อ LINE...' : 'เข้าสู่ระบบด้วย LINE'}
      </Button>
      {error && (
        <p role="alert" className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-center text-xs font-semibold text-rose-700">
          {error}
        </p>
      )}
    </div>
  );
}

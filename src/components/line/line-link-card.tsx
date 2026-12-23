'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import liff from '@line/liff';
import { BookOpen, CheckSquare, Clock, Heart, Receipt } from 'lucide-react';
import { getSafeRedirectPath } from '@/lib/auth/redirects';
import { getLineClientConfig } from '@/lib/line/config';
import { buildLiffRedirectUri, isLineIdTokenExpired } from '@/lib/line/liff-auth';
import { hasLineAuthResponse } from '@/lib/line/liff-state';
import { Button } from '@/components/ui/button';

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

interface LineLinkCardProps {
  initialLinked: boolean;
  initialEnabled?: boolean;
  handoffPath?: string;
  authMode?: 'firebase' | 'd1';
  liffIdOverride?: string;
  notificationsConfigured?: boolean;
  returnTo?: string;
  onLinkChange?: (linked: boolean) => void;
}

function sanitizeReturnTo(raw: string | null | undefined): string {
  if (!raw || /[\\\u0000-\u001f\u007f]/.test(raw)) return '';
  return getSafeRedirectPath(raw, '');
}

function stripLineParams(url: URL) {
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
}

export function LineLinkCard({
  initialLinked,
  initialEnabled = true,
  handoffPath = '/my-profile',
  authMode = 'firebase',
  liffIdOverride,
  notificationsConfigured,
  returnTo,
  onLinkChange,
}: LineLinkCardProps) {
  const [linked, setLinked] = useState(initialLinked);
  const [enabled, setEnabled] = useState(initialEnabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [canReclaimEmptyLine, setCanReclaimEmptyLine] = useState(false);
  const pendingReclaimTokenRef = useRef<string | null>(null);
  const autoHandledRef = useRef(false);

  const config = getLineClientConfig();
  const liffId = liffIdOverride?.trim() || config.liffId;
  const oaNotificationsEnabled = typeof notificationsConfigured === 'boolean'
    ? notificationsConfigured
    : config.notificationsEnabled;
  // ผู้ใช้เชื่อมบัญชีแล้วแต่ระบบยังไม่ส่งข้อความ ต้องบอกตรง ๆ ไม่ใช่ปล่อยให้รอเงียบ ๆ
  const linkable = Boolean(liffId) && (authMode === 'd1' || oaNotificationsEnabled);

  const clearUrlParams = useCallback(() => {
    const url = new URL(window.location.href);
    stripLineParams(url);
    url.searchParams.delete('line_link');
    url.searchParams.delete('return_to');
    const query = url.searchParams.toString();
    window.history.replaceState(
      null,
      '',
      `${url.pathname}${query ? `?${query}` : ''}${url.hash}`,
    );
  }, []);

  const finishAndReturn = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const safeTarget = sanitizeReturnTo(params.get('return_to') || returnTo);
    if (safeTarget && safeTarget !== window.location.pathname) {
      window.location.assign(safeTarget);
      return;
    }
    clearUrlParams();
  }, [clearUrlParams, returnTo]);

  const linkLine = useCallback(async (options?: { reclaimEmptyLineAccount?: boolean }) => {
    const reclaimEmptyLineAccount = options?.reclaimEmptyLineAccount === true;
    setBusy(true);
    setError('');
    if (!reclaimEmptyLineAccount) {
      setCanReclaimEmptyLine(false);
    }
    try {
      if (!liffId) throw new Error('ยังไม่ได้ตั้งค่า LIFF ID');

      if (!window.location.pathname.startsWith(handoffPath)) {
        const currentReturnTo = `${window.location.pathname}${window.location.search}`;
        window.location.assign(`${handoffPath}?line_link=1&return_to=${encodeURIComponent(currentReturnTo)}`);
        return;
      }

      const searchParams = new URLSearchParams(window.location.search);
      const oauthError = searchParams.get('error');
      const hasAuthResponse = hasLineAuthResponse(window.location.search, window.location.hash);
      const safeReturnTo = sanitizeReturnTo(searchParams.get('return_to') || returnTo);
      const redirectUri = buildLiffRedirectUri(window.location.origin, handoffPath, {
        line_link: '1',
        ...(safeReturnTo ? { return_to: safeReturnTo } : {}),
      });

      if (oauthError) {
        clearUrlParams();
        throw new Error(
          oauthError === 'access_denied'
            ? 'ยกเลิกการเชื่อมต่อ LINE แล้ว'
            : 'เชื่อมต่อ LINE ไม่สำเร็จ กรุณาลองอีกครั้ง',
        );
      }

      let idToken = reclaimEmptyLineAccount ? pendingReclaimTokenRef.current : null;
      if (!idToken || isLineIdTokenExpired(idToken)) {
        await liff.init({ liffId });
        if (!liff.isLoggedIn()) {
          if (hasAuthResponse) {
            clearUrlParams();
            throw new Error('ไม่สามารถยืนยันการเชื่อมต่อ LINE ได้ กรุณาลองกดเชื่อมต่ออีกครั้ง');
          }
          liff.login({ redirectUri });
          return;
        }

        idToken = liff.getIDToken();
        if (!idToken || isLineIdTokenExpired(idToken)) {
          if (hasAuthResponse) {
            clearUrlParams();
            throw new Error('โทเค็น LINE หมดอายุแล้ว กรุณาลองกดเชื่อมต่ออีกครั้ง');
          }
          liff.logout();
          liff.login({ redirectUri });
          return;
        }
      }

      const response = await fetch('/api/line/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idToken,
          ...(reclaimEmptyLineAccount ? { reclaimEmptyLineAccount: true } : {}),
        }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as {
          error?: string;
          transferable?: boolean;
        };
        if (payload.error === 'invalid_line_token' && !hasAuthResponse) {
          pendingReclaimTokenRef.current = null;
          setCanReclaimEmptyLine(false);
          liff.logout();
          liff.login({ redirectUri });
          return;
        }
        if (hasAuthResponse) clearUrlParams();
        if (payload.error === 'line_account_already_linked' && payload.transferable) {
          pendingReclaimTokenRef.current = idToken;
          setCanReclaimEmptyLine(true);
          throw new Error(
            'บัญชี LINE นี้เคยสร้างบัญชีว่างแยกไว้ (ยังไม่มีข้อมูลการเรียนหรือการจอง) — กดปุ่ม "ย้ายการเชื่อมต่อ LINE มาที่บัญชีนี้" ด้านล่างเพื่อเชื่อมและเปิดรับแจ้งเตือนได้ทันที',
          );
        }
        pendingReclaimTokenRef.current = null;
        setCanReclaimEmptyLine(false);
        if (payload.error === 'line_account_already_linked') throw new Error('LINE บัญชีนี้ถูกผูกกับผู้ใช้อื่นแล้ว');
        if (payload.error === 'line_not_configured') throw new Error('ระบบ LINE Login ยังตั้งค่าไม่ครบ');
        if (payload.error === 'account_already_has_provider') throw new Error('บัญชีนี้เชื่อม LINE ไว้อีกบัญชีหนึ่งแล้ว');
        if (payload.error === 'invalid_line_token') throw new Error('เซสชัน LINE หมดอายุ กรุณากดเชื่อมต่อ LINE อีกครั้ง');
        throw new Error('เชื่อมต่อ LINE ไม่สำเร็จ');
      }
      const result = await response.json().catch(() => ({})) as { notificationsEnabled?: boolean };
      pendingReclaimTokenRef.current = null;
      setCanReclaimEmptyLine(false);
      setLinked(true);
      setEnabled(typeof result.notificationsEnabled === 'boolean' ? result.notificationsEnabled : oaNotificationsEnabled);
      onLinkChange?.(true);
      window.dispatchEvent(new CustomEvent('tutorfinder:line-link-change', { detail: { linked: true } }));
      finishAndReturn();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      setError(message || 'เชื่อมต่อ LINE ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setBusy(false);
    }
  }, [clearUrlParams, finishAndReturn, handoffPath, liffId, oaNotificationsEnabled, onLinkChange, returnTo]);

  useEffect(() => {
    if (autoHandledRef.current) return;
    if (typeof window === 'undefined') return;
    const autoLink = new URLSearchParams(window.location.search).get('line_link') === '1';
    const hasAuthResponse = hasLineAuthResponse(window.location.search, window.location.hash);
    if ((autoLink || hasAuthResponse) && !linked && linkable) {
      autoHandledRef.current = true;
      void linkLine();
    }
  }, [linkLine, linkable, linked]);

  async function unlinkLine() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/line/unlink', {
        method: 'POST',
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        if (payload.error === 'cannot_unlink_last_login_method') {
          throw new Error('ไม่สามารถยกเลิกการเชื่อม LINE ได้ เนื่องจากเป็นวิธีเข้าสู่ระบบวิธีเดียวของคุณ กรุณาผูก Google หรือตั้งรหัสผ่านก่อน');
        }
        throw new Error('ยกเลิกการเชื่อมต่อ LINE ไม่สำเร็จ');
      }
      setLinked(false);
      setEnabled(false);
      onLinkChange?.(false);
      window.dispatchEvent(new CustomEvent('tutorfinder:line-link-change', { detail: { linked: false } }));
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
          <p className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Heart className="h-4 w-4 text-pink-500" />
            แจ้งเตือนและการเข้าสู่ระบบผ่าน LINE OA
          </p>
          <p className="mt-1 text-sm text-slate-600">
            {!linkable
              ? 'ระบบแจ้งเตือนผ่าน LINE กำลังจะเปิดให้ใช้งาน — ตอนนี้ข่าวสารสำคัญยังส่งในแอปให้อยู่'
              : linked && enabled
                ? 'เชื่อมต่อแล้ว พร้อมรับข่าวสารสำคัญ'
                : authMode === 'd1' && !oaNotificationsEnabled
                  ? 'ผูกบัญชี LINE ได้แล้ว; การส่งข้อความจะเปิดเมื่อกำหนดค่าช่องทาง OA ครบ'
                  : linked
                    ? 'ผูกบัญชี LINE แล้ว แต่ปิดการแจ้งเตือนอยู่'
                    : 'เชื่อมต่อเพื่อรับแจ้งเตือนการเรียนและค่าเรียน'}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-white px-3 py-1 text-xs font-bold text-pink-600 ring-1 ring-pink-100">
          {!linkable ? 'ยังไม่เปิดใช้' : linked ? (enabled ? 'เชื่อมแล้ว' : 'เชื่อมแล้ว (ปิดแจ้งเตือน)') : 'ยังไม่เชื่อม'}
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
        <div className="rounded-lg border border-pink-100/60 bg-white/80 p-2">
          <span className="flex items-center gap-1 font-semibold text-slate-800">
            <Clock className="h-3.5 w-3.5 text-pink-500" />
            เตือนก่อนเรียน
          </span>
          <p className="mt-0.5 text-[11px] text-slate-500">แจ้งเตือน 30 นาทีก่อนเริ่ม</p>
        </div>
        <div className="rounded-lg border border-pink-100/60 bg-white/80 p-2">
          <span className="flex items-center gap-1 font-semibold text-slate-800">
            <CheckSquare className="h-3.5 w-3.5 text-emerald-500" />
            เช็คชื่อทันที
          </span>
          <p className="mt-0.5 text-[11px] text-slate-500">รู้ผลเข้าเรียนแบบ Real-time</p>
        </div>
        <div className="rounded-lg border border-pink-100/60 bg-white/80 p-2">
          <span className="flex items-center gap-1 font-semibold text-slate-800">
            <BookOpen className="h-3.5 w-3.5 text-sky-500" />
            สมุดพกการเรียน
          </span>
          <p className="mt-0.5 text-[11px] text-slate-500">รับสรุปผลและรายงานครู</p>
        </div>
        <div className="rounded-lg border border-pink-100/60 bg-white/80 p-2">
          <span className="flex items-center gap-1 font-semibold text-slate-800">
            <Receipt className="h-3.5 w-3.5 text-violet-500" />
            บิลและใบเสร็จ
          </span>
          <p className="mt-0.5 text-[11px] text-slate-500">ยืนยันเงินเข้า/ออกชัดเจน</p>
        </div>
      </div>

      {error && <p className="mt-3 text-sm font-semibold text-rose-600" role="alert">{error}</p>}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        {!linked ? (
          <>
            <Button type="button" onClick={() => void linkLine()} disabled={busy || !linkable}>
              {busy ? 'กำลังเชื่อมต่อ...' : 'เชื่อมต่อ LINE'}
            </Button>
            {canReclaimEmptyLine && (
              <Button
                type="button"
                variant="outline"
                onClick={() => void linkLine({ reclaimEmptyLineAccount: true })}
                disabled={busy || !linkable}
              >
                {busy ? 'กำลังย้ายการเชื่อมต่อ...' : 'ย้ายการเชื่อมต่อ LINE มาที่บัญชีนี้'}
              </Button>
            )}
          </>
        ) : (
          <Button type="button" variant="outline" onClick={unlinkLine} disabled={busy}>
            {busy ? 'กำลังดำเนินการ...' : 'ยกเลิกการเชื่อมต่อ'}
          </Button>
        )}
      </div>
    </div>
  );
}

'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Link2, ShieldCheck, Unlink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LineLinkCard } from '@/components/line/line-link-card';

export interface AccountAuthMethodsState {
  hasPassword: boolean;
  googleLinked: boolean;
  lineLinked: boolean;
  lineNotificationEnabled: boolean;
}

interface AccountLinkingPanelProps {
  initialMethods: AccountAuthMethodsState;
  googleEnabled: boolean;
  notificationsConfigured: boolean;
  liffId?: string;
  returnTo: string;
  googleStatus?: string;
  children?: ReactNode;
}

const GOOGLE_BANNER_MESSAGES: Record<string, { type: 'success' | 'error'; text: string }> = {
  linked: { type: 'success', text: 'เชื่อมต่อบัญชี Google เรียบร้อยแล้ว' },
  already_linked: { type: 'error', text: 'บัญชี Google นี้ถูกเชื่อมกับบัญชีอื่นอยู่แล้ว หรือบัญชีของคุณเชื่อม Google อื่นไว้แล้ว' },
  failed: { type: 'error', text: 'เชื่อมต่อบัญชี Google ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' },
};

function GoogleIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
    </svg>
  );
}

export function AccountLinkingPanel({
  initialMethods,
  googleEnabled,
  notificationsConfigured,
  liffId,
  returnTo,
  googleStatus,
  children,
}: AccountLinkingPanelProps) {
  const [methods, setMethods] = useState<AccountAuthMethodsState>(initialMethods);
  const [busyGoogle, setBusyGoogle] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(() => (
    googleStatus ? (GOOGLE_BANNER_MESSAGES[googleStatus] || GOOGLE_BANNER_MESSAGES.failed) : null
  ));

  const refreshMethods = useCallback(async () => {
    try {
      const response = await fetch('/api/auth/identities', {
        method: 'GET',
        cache: 'no-store',
      });
      if (!response.ok) return;
      const data = await response.json() as Partial<AccountAuthMethodsState>;
      setMethods((prev) => ({
        hasPassword: typeof data.hasPassword === 'boolean' ? data.hasPassword : prev.hasPassword,
        googleLinked: typeof data.googleLinked === 'boolean' ? data.googleLinked : prev.googleLinked,
        lineLinked: typeof data.lineLinked === 'boolean' ? data.lineLinked : prev.lineLinked,
        lineNotificationEnabled: typeof data.lineNotificationEnabled === 'boolean'
          ? data.lineNotificationEnabled
          : prev.lineNotificationEnabled,
      }));
    } catch {
      // Keep existing local state if refresh fails transiently.
    }
  }, []);

  useEffect(() => {
    if (googleStatus && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('google')) {
        url.searchParams.delete('google');
        const query = url.searchParams.toString();
        window.history.replaceState(null, '', `${url.pathname}${query ? `?${query}` : ''}${url.hash}`);
      }
    }
  }, [googleStatus]);

  useEffect(() => {
    function handleLineLinkChange() {
      void refreshMethods();
    }
    window.addEventListener('tutorfinder:line-link-change', handleLineLinkChange);
    return () => {
      window.removeEventListener('tutorfinder:line-link-change', handleLineLinkChange);
    };
  }, [refreshMethods]);

  async function unlinkGoogle() {
    if (busyGoogle) return;
    setBusyGoogle(true);
    setError('');
    setBanner(null);
    try {
      const response = await fetch('/api/auth/identities', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'google' }),
      });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        if (response.status === 409 || payload.error === 'cannot_unlink_last_login_method') {
          setError('ไม่สามารถยกเลิกการเชื่อม Google ได้ เนื่องจากเป็นวิธีเข้าสู่ระบบวิธีเดียวของคุณ กรุณาเชื่อม LINE หรือตั้งรหัสผ่านก่อน');
        } else if (payload.error === 'not_linked') {
          setMethods((prev) => ({ ...prev, googleLinked: false }));
        } else {
          setError('ยกเลิกการเชื่อมต่อ Google ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
        }
        return;
      }
      setBanner({ type: 'success', text: 'ยกเลิกการเชื่อมบัญชี Google แล้ว' });
      await refreshMethods();
    } catch {
      setError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setBusyGoogle(false);
    }
  }

  const methodCount = (methods.hasPassword ? 1 : 0) + (methods.googleLinked ? 1 : 0) + (methods.lineLinked ? 1 : 0);
  const googleLinkHref = `/api/auth/google?intent=link&returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-pink-100 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <ShieldCheck className="h-5 w-5 text-pink-600" />
              วิธีเข้าสู่ระบบและการผูกบัญชี
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              เชื่อมบัญชี Google หรือ LINE เพื่อสลับวิธีเข้าสู่ระบบได้อย่างปลอดภัย
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
            <KeyRound className="h-3.5 w-3.5 text-slate-500" />
            {methods.hasPassword ? 'ตั้งรหัสผ่านแล้ว' : 'ยังไม่ได้ตั้งรหัสผ่าน'}
          </span>
        </div>

        {banner && (
          <div
            role="status"
            className={`mt-4 flex items-start gap-2 rounded-xl border px-4 py-3 text-sm font-semibold ${
              banner.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {banner.type === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            )}
            <span>{banner.text}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-4 flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white">
              <GoogleIcon />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">บัญชี Google</p>
              <p className="text-xs text-slate-500">
                {methods.googleLinked
                  ? 'เชื่อมบัญชี Google แล้ว สามารถใช้เข้าสู่ระบบได้ทันที'
                  : googleEnabled
                    ? 'ยังไม่ได้เชื่อมบัญชี Google'
                    : 'ระบบ Google Sign-In ยังไม่เปิดใช้งาน'}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {methods.googleLinked ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busyGoogle}
                isLoading={busyGoogle}
                onClick={() => void unlinkGoogle()}
              >
                <Unlink className="h-3.5 w-3.5" />
                ยกเลิกการเชื่อม Google
              </Button>
            ) : googleEnabled ? (
              <a
                href={googleLinkHref}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border-2 border-pink-200 bg-white px-3.5 text-xs font-semibold text-pink-600 transition-colors hover:border-pink-300 hover:bg-pink-50"
              >
                <Link2 className="h-3.5 w-3.5" />
                เชื่อมต่อ Google
              </a>
            ) : (
              <span className="rounded-lg bg-slate-200/70 px-3 py-1.5 text-xs font-semibold text-slate-500">
                ยังไม่พร้อมใช้งาน
              </span>
            )}
          </div>
        </div>

        {methodCount <= 1 && (
          <p className="mt-3 text-xs text-slate-500">
            ขณะนี้คุณมีวิธีเข้าสู่ระบบเพียง 1 วิธี หากต้องการยกเลิกการเชื่อมต่อวิธีใดวิธีหนึ่ง กรุณาผูกบัญชีอื่นเพิ่มก่อน
          </p>
        )}
      </div>

      {children ?? (
        <LineLinkCard
          authMode="d1"
          liffIdOverride={liffId}
          initialLinked={methods.lineLinked}
          initialEnabled={methods.lineNotificationEnabled}
          handoffPath={returnTo}
          notificationsConfigured={notificationsConfigured}
          onLinkChange={() => {
            void refreshMethods();
          }}
        />
      )}
    </div>
  );
}

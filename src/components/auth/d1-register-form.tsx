'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, GraduationCap, Loader2, Sparkles } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ConsentGate } from '@/components/legal/consent-gate';
import { RoleSelector, type SelectableRole } from '@/components/auth/role-selector';
import { getPostRegistrationPath } from '@/lib/auth/redirects';
import { PRIVACY_VERSION, TERMS_VERSION, type RegistrationConsent } from '@/lib/legal/consent';
import {
  buildLiffRedirectUri,
  getLiffIdToken,
  tryConsumeLiffRedirectToken,
} from '@/lib/line/liff-auth';
import { hasLineAuthResponse } from '@/lib/line/liff-state';

const PENDING_LINE_REGISTER_KEY = 'tutorfinder:pending-line-register';
const PENDING_LINE_TTL_MS = 10 * 60_000;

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

const GOOGLE_REGISTER_ERRORS: Record<string, string> = {
  already_linked: 'บัญชี Google หรืออีเมลนี้ถูกใช้สมัครไว้แล้ว กรุณาเข้าสู่ระบบด้วยบัญชีเดิม',
  disabled: 'บัญชีผู้ใช้นี้ถูกระงับการใช้งาน กรุณาติดต่อทีมงาน',
  failed: 'สมัครสมาชิกด้วย Google ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
};

interface PendingLineRegisterState {
  role: SelectableRole;
  consent: RegistrationConsent;
  startedAt: number;
}

interface PendingOAuthProfile {
  provider: 'google' | 'line';
  email: string | null;
  displayName: string | null;
}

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
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

function readPendingLineRegister(): PendingLineRegisterState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_LINE_REGISTER_KEY);
    window.sessionStorage.removeItem(PENDING_LINE_REGISTER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingLineRegisterState>;
    if (parsed.role !== 'parent' && parsed.role !== 'teacher') return null;
    if (typeof parsed.startedAt !== 'number' || Date.now() - parsed.startedAt > PENDING_LINE_TTL_MS) {
      return null;
    }
    if (
      !parsed.consent
      || parsed.consent.termsVersion !== TERMS_VERSION
      || parsed.consent.privacyVersion !== PRIVACY_VERSION
    ) {
      return null;
    }
    return {
      role: parsed.role,
      consent: parsed.consent,
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
}

function savePendingLineRegister(state: PendingLineRegisterState) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(PENDING_LINE_REGISTER_KEY, JSON.stringify(state));
  } catch {
    // Storage may be unavailable; fallback flow transitions via /register?complete=line.
  }
}

function clearPendingLineRegister() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(PENDING_LINE_REGISTER_KEY);
  } catch {
    // Ignore storage cleanup errors.
  }
}

function GoogleIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
    </svg>
  );
}

function LineBrandIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.252 1.058.577.121.301.079.773.038 1.077l-.171 1.027c-.053.301-.241 1.186.511.648 3.047-2.013 4.384-3.323 6.6-5.651 1.212-1.254 2.023-2.5 2.023-5.186z" />
    </svg>
  );
}

export function D1RegisterForm({
  liffId,
  googleEnabled,
  initialComplete,
  initialGoogleStatus,
}: {
  liffId: string;
  googleEnabled: boolean;
  initialComplete?: 'google' | 'line';
  initialGoogleStatus?: string;
}) {
  const router = useRouter();
  const [role, setRole] = useState<SelectableRole>('parent');
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [pendingMethod, setPendingMethod] = useState<'email' | 'google' | 'line' | 'complete' | null>(null);
  const [error, setError] = useState<string | null>(() => (
    initialGoogleStatus ? (GOOGLE_REGISTER_ERRORS[initialGoogleStatus] || GOOGLE_REGISTER_ERRORS.failed) : null
  ));
  const [duplicateEmailNotice, setDuplicateEmailNotice] = useState(false);

  const [completeProvider, setCompleteProvider] = useState<'google' | 'line' | undefined>(initialComplete);
  const [loadingPending, setLoadingPending] = useState(Boolean(initialComplete));
  const [pendingOAuth, setPendingOAuth] = useState<PendingOAuthProfile | null>(null);
  const [completeDisplayName, setCompleteDisplayName] = useState('');
  const [completeEmail, setCompleteEmail] = useState('');

  const handledLineRedirectRef = useRef(false);

  const registrationConsent: RegistrationConsent | null = consentAccepted
    ? { termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION }
    : null;

  async function submitLineAuth(payload: {
    idToken: string;
    mode: 'login' | 'register';
    role?: SelectableRole;
    consent?: RegistrationConsent;
  }) {
    const response = await fetch('/api/line/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({})) as {
      ok?: boolean;
      needsRegistration?: boolean;
      redirectTo?: string;
      error?: string;
    };

    if (!response.ok) {
      if (data.error === 'email_unavailable') {
        setDuplicateEmailNotice(true);
        setError('อีเมลจาก LINE นี้ถูกใช้สมัครสมาชิกไว้แล้ว กรุณาเข้าสู่ระบบด้วยอีเมลหรือ Google แล้วผูกบัญชี LINE ในหน้าโปรไฟล์แทน');
        return;
      }
      if (data.error === 'already_linked') {
        setError('บัญชี LINE นี้ถูกผูกกับผู้ใช้รายอื่นแล้ว กรุณาเข้าสู่ระบบด้วยบัญชีเดิม');
        return;
      }
      if (data.error === 'consent_required') {
        setError('กรุณาอ่านและยอมรับข้อตกลงผู้ใช้บริการก่อนสมัคร');
        return;
      }
      if (data.error === 'account_disabled') {
        setError('บัญชีผู้ใช้นี้ถูกระงับการใช้งาน กรุณาติดต่อทีมงาน');
        return;
      }
      setError('สมัครสมาชิกด้วย LINE ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
      return;
    }

    if (data.needsRegistration || data.redirectTo === '/register?complete=line') {
      setCompleteProvider('line');
      setLoadingPending(true);
      router.replace('/register?complete=line');
      return;
    }

    if (data.redirectTo) {
      router.replace(data.redirectTo);
      router.refresh();
    }
  }

  useEffect(() => {
    if (handledLineRedirectRef.current) return;
    if (!liffId) return;
    if (!hasLineAuthResponse(window.location.search, window.location.hash)) return;

    handledLineRedirectRef.current = true;
    const urlError = new URLSearchParams(window.location.search).get('error');

    let cancelled = false;
    setPendingMethod('line');
    setError(null);
    setDuplicateEmailNotice(false);

    (async () => {
      try {
        const idToken = await tryConsumeLiffRedirectToken(liffId);
        stripLineAuthParams();
        const pendingLineRegister = readPendingLineRegister();
        if (cancelled) return;

        if (!idToken) {
          setError(
            urlError === 'access_denied'
              ? 'ยกเลิกการสมัครด้วย LINE แล้ว'
              : 'ไม่สามารถยืนยันบัญชี LINE ได้ กรุณาลองใหม่อีกครั้ง',
          );
          return;
        }

        if (pendingLineRegister) {
          await submitLineAuth({
            idToken,
            mode: 'register',
            role: pendingLineRegister.role,
            consent: pendingLineRegister.consent,
          });
        } else {
          await submitLineAuth({
            idToken,
            mode: 'login',
          });
        }
      } catch (cause) {
        stripLineAuthParams();
        readPendingLineRegister();
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : 'สมัครสมาชิกด้วย LINE ไม่สำเร็จ');
        }
      } finally {
        if (!cancelled) {
          setPendingMethod(null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liffId]);

  useEffect(() => {
    if (!completeProvider) return;

    let cancelled = false;
    setLoadingPending(true);
    setError(null);
    setDuplicateEmailNotice(false);

    (async () => {
      try {
        const response = await fetch('/api/auth/oauth/complete', {
          method: 'GET',
          cache: 'no-store',
        });
        if (!response.ok) {
          if (!cancelled) {
            setPendingOAuth(null);
            setError('ข้อมูลการสมัครที่ค้างไว้หมดอายุหรือไม่พบ กรุณาเริ่มสมัครสมาชิกใหม่อีกครั้ง');
          }
          return;
        }
        const data = await response.json() as PendingOAuthProfile;
        if (!cancelled) {
          setPendingOAuth(data);
          setCompleteDisplayName(data.displayName?.trim() || '');
          setCompleteEmail(data.email?.trim() || '');
        }
      } catch {
        if (!cancelled) {
          setPendingOAuth(null);
          setError('ไม่สามารถโหลดข้อมูลการสมัครได้ กรุณาลองใหม่อีกครั้ง');
        }
      } finally {
        if (!cancelled) {
          setLoadingPending(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [completeProvider]);

  async function handleEmailRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!registrationConsent) {
      setError('กรุณาอ่านและยอมรับข้อตกลงก่อนสมัคร');
      return;
    }

    setError(null);
    setDuplicateEmailNotice(false);
    setPendingMethod('email');

    try {
      const formData = new FormData(event.currentTarget);
      const displayName = String(formData.get('full_name') || '').trim();
      const email = String(formData.get('email') || '').trim();
      const password = String(formData.get('password') || '');

      const response = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'register',
          email,
          password,
          displayName,
          role,
          consent: registrationConsent,
        }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string };

      if (!response.ok) {
        if (response.status === 409 || result.error === 'email_unavailable') {
          setDuplicateEmailNotice(true);
          setError('อีเมลนี้ถูกใช้สมัครไว้แล้ว กรุณาเข้าสู่ระบบด้วยอีเมลเดิม');
        } else if (result.error === 'consent_required') {
          setError('กรุณาอ่านและยอมรับข้อตกลงผู้ใช้บริการและนโยบายความเป็นส่วนตัวก่อนสมัคร');
        } else if (response.status === 429 || result.error === 'rate_limited') {
          setError('มีการทำรายการหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่');
        } else {
          setError('สมัครสมาชิกไม่สำเร็จ กรุณาตรวจสอบข้อมูลและลองใหม่อีกครั้ง');
        }
        return;
      }

      router.replace(getPostRegistrationPath(role));
      router.refresh();
    } catch {
      setError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setPendingMethod(null);
    }
  }

  function handleGoogleRegister() {
    if (!registrationConsent) {
      setError('กรุณาอ่านและยอมรับข้อตกลงก่อนสมัคร');
      return;
    }
    setError(null);
    setDuplicateEmailNotice(false);
    setPendingMethod('google');
    window.location.assign(`/api/auth/google?intent=register&role=${role}&consent=1`);
  }

  async function handleLineRegister() {
    if (!registrationConsent) {
      setError('กรุณาอ่านและยอมรับข้อตกลงก่อนสมัคร');
      return;
    }
    if (!liffId) {
      setError('ระบบ LINE Login ยังตั้งค่าไม่ครบ');
      return;
    }

    setError(null);
    setDuplicateEmailNotice(false);
    setPendingMethod('line');

    savePendingLineRegister({
      role,
      consent: registrationConsent,
      startedAt: Date.now(),
    });

    try {
      const redirectUri = buildLiffRedirectUri(window.location.origin, '/register');
      const idToken = await getLiffIdToken(liffId, { redirectUri });
      if (!idToken) return;

      clearPendingLineRegister();
      await submitLineAuth({
        idToken,
        mode: 'register',
        role,
        consent: registrationConsent,
      });
    } catch (cause) {
      clearPendingLineRegister();
      setError(cause instanceof Error ? cause.message : 'สมัครสมาชิกด้วย LINE ไม่สำเร็จ');
    } finally {
      setPendingMethod(null);
    }
  }

  async function handleOAuthComplete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingOAuth) return;
    if (!registrationConsent) {
      setError('กรุณาอ่านและยอมรับข้อตกลงก่อนสมัคร');
      return;
    }

    setError(null);
    setDuplicateEmailNotice(false);
    setPendingMethod('complete');

    try {
      const response = await fetch('/api/auth/oauth/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role,
          displayName: completeDisplayName.trim(),
          ...(pendingOAuth.provider === 'line' && completeEmail.trim()
            ? { email: completeEmail.trim() }
            : {}),
          consent: registrationConsent,
        }),
      });
      const data = await response.json().catch(() => ({})) as {
        ok?: boolean;
        redirectTo?: string;
        error?: string;
      };

      if (!response.ok || !data.redirectTo) {
        if (response.status === 409 && data.error === 'email_unavailable') {
          setDuplicateEmailNotice(true);
          setError('อีเมลนี้มีบัญชีอยู่แล้วในระบบ กรุณาเข้าสู่ระบบด้วยอีเมลหรือ Google แล้วเชื่อมบัญชี LINE ในหน้าโปรไฟล์แทน');
          return;
        }
        if (response.status === 409 && data.error === 'already_linked') {
          setDuplicateEmailNotice(true);
          setError('บัญชีนี้ถูกเชื่อมกับผู้ใช้อื่นแล้ว กรุณาเข้าสู่ระบบด้วยบัญชีเดิม');
          return;
        }
        if (response.status === 404 || data.error === 'pending_registration_not_found') {
          setPendingOAuth(null);
          setError('เซสชันการสมัครหมดอายุแล้ว กรุณาเริ่มสมัครสมาชิกใหม่อีกครั้ง');
          return;
        }
        if (data.error === 'consent_required') {
          setError('กรุณาอ่านและยอมรับข้อตกลงผู้ใช้บริการก่อนสมัคร');
          return;
        }
        if (data.error === 'invalid_display_name') {
          setError('กรุณากรอกชื่อที่แสดงให้ถูกต้อง (1-120 ตัวอักษร)');
          return;
        }
        if (data.error === 'invalid_email') {
          setError('รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง');
          return;
        }
        setError('สร้างบัญชีไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
        return;
      }

      router.replace(data.redirectTo);
      router.refresh();
    } catch {
      setError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setPendingMethod(null);
    }
  }

  function resetToStandardRegister() {
    setCompleteProvider(undefined);
    setPendingOAuth(null);
    setError(null);
    setDuplicateEmailNotice(false);
    router.replace('/register');
  }

  const isPending = pendingMethod !== null;

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10 sm:px-6">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 -right-32 h-96 w-96 rounded-full bg-blue-200/35 blur-3xl" />
        <div className="absolute bottom-0 -left-20 h-72 w-72 rounded-full bg-violet-200/30 blur-3xl" />
      </div>

      <div className="relative w-full max-w-lg animate-scaleIn">
        <div className="mb-8 text-center">
          <Link href="/" className="inline-flex items-center gap-2.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-edu-gradient shadow-button">
              <GraduationCap className="h-6 w-6 text-white" />
            </div>
            <span className="font-display text-2xl font-bold tracking-tight text-slate-900">TutorFinder</span>
          </Link>
          <h1 className="mt-5 font-display text-2xl font-extrabold text-slate-900">
            {completeProvider ? 'ยืนยันข้อมูลเพื่อสร้างบัญชี' : 'สร้างบัญชีใหม่'}
          </h1>
          <p className="mt-2 text-sm text-slate-500">เริ่มใช้งานฟรี ไม่มีค่าสมัคร</p>
        </div>

        {completeProvider ? (
          <div className="form-card space-y-5 p-6 sm:p-8">
            {loadingPending ? (
              <div className="flex flex-col items-center justify-center gap-3 py-10 text-sm text-slate-500">
                <Loader2 className="h-6 w-6 animate-spin text-pink-500" />
                <span>กำลังโหลดข้อมูลบัญชี...</span>
              </div>
            ) : !pendingOAuth ? (
              <div className="space-y-4">
                {error && (
                  <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}
                <Button type="button" onClick={resetToStandardRegister} className="w-full">
                  กลับไปหน้าสมัครสมาชิก
                </Button>
              </div>
            ) : (
              <form onSubmit={handleOAuthComplete} className="space-y-5">
                <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
                  <div className="flex items-center gap-2 text-sm font-bold text-emerald-800">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    <span>
                      ยืนยันตัวตนด้วย {pendingOAuth.provider === 'google' ? 'Google' : 'LINE'} แล้ว
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={resetToStandardRegister}
                    className="text-xs font-semibold text-slate-600 underline hover:text-pink-600"
                  >
                    เปลี่ยนวิธีสมัคร
                  </button>
                </div>

                {error && (
                  <div role="alert" className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{error}</span>
                    </div>
                    {duplicateEmailNotice && (
                      <p className="text-xs font-normal text-rose-700">
                        มีบัญชีอยู่แล้ว?{' '}
                        <Link href="/login" className="font-bold underline">
                          ไปหน้าเข้าสู่ระบบเพื่อผูกบัญชีในหน้าโปรไฟล์
                        </Link>
                      </p>
                    )}
                  </div>
                )}

                <RoleSelector value={role} onChange={setRole} disabled={isPending} />

                <Input
                  label="ชื่อที่แสดง"
                  name="displayName"
                  value={completeDisplayName}
                  onChange={(event) => setCompleteDisplayName(event.target.value)}
                  required
                  maxLength={120}
                  disabled={isPending}
                  placeholder="ชื่อ นามสกุล"
                />

                {pendingOAuth.provider === 'google' ? (
                  <div>
                    <p className="mb-1.5 text-sm font-semibold text-slate-700">อีเมลจาก Google</p>
                    <div className="flex min-h-[44px] items-center rounded-xl border border-pink-100 bg-slate-50 px-4 text-sm text-slate-600">
                      {pendingOAuth.email}
                    </div>
                  </div>
                ) : (
                  <Input
                    label="อีเมล (ไม่บังคับ)"
                    name="email"
                    type="email"
                    value={completeEmail}
                    onChange={(event) => setCompleteEmail(event.target.value)}
                    disabled={isPending}
                    placeholder="you@example.com"
                    helperText="หาก LINE ไม่ได้ส่งอีเมล สามารถเว้นว่างได้ หรือกรอกอีเมลใหม่ที่ยังไม่เคยสมัคร"
                  />
                )}

                <ConsentGate
                  accepted={consentAccepted}
                  onAcceptedChange={setConsentAccepted}
                  disabled={isPending}
                />

                <Button
                  type="submit"
                  size="lg"
                  className="w-full"
                  isLoading={pendingMethod === 'complete'}
                  disabled={isPending || !consentAccepted}
                >
                  <Sparkles className="h-4 w-4" />
                  ยืนยันการสมัครสมาชิก
                </Button>
              </form>
            )}
          </div>
        ) : (
          <form onSubmit={handleEmailRegister} className="form-card space-y-5 p-6 sm:p-8">
            {error && (
              <div role="alert" className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
                {duplicateEmailNotice && (
                  <p className="text-xs font-normal text-rose-700">
                    <Link href="/login" className="font-bold underline">
                      เข้าสู่ระบบด้วยบัญชีเดิม
                    </Link>{' '}
                    แล้วเชื่อมบัญชีเพิ่มในหน้าโปรไฟล์ได้ทันที
                  </p>
                )}
              </div>
            )}

            <RoleSelector value={role} onChange={setRole} disabled={isPending} />

            <p className="-mt-2 text-xs leading-relaxed text-slate-400">
              เลือกบทบาทนี้สำหรับการสร้างบัญชีใหม่เท่านั้น หากมีบัญชีอยู่แล้วระบบจะใช้สิทธิ์จากบัญชีเดิม
            </p>

            <ConsentGate
              accepted={consentAccepted}
              onAcceptedChange={setConsentAccepted}
              disabled={isPending}
            />

            {(googleEnabled || Boolean(liffId)) && (
              <div className="space-y-2.5">
                {googleEnabled && (
                  <button
                    type="button"
                    disabled={isPending || !consentAccepted}
                    onClick={handleGoogleRegister}
                    className="relative flex min-h-[48px] w-full items-center justify-center gap-3 rounded-2xl border-2 border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-sm transition-all hover:-translate-y-0.5 hover:bg-slate-50 hover:shadow-card disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {pendingMethod === 'google' ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <GoogleIcon />
                    )}
                    สมัครด้วย Google
                  </button>
                )}

                {liffId && (
                  <button
                    type="button"
                    disabled={isPending || !consentAccepted}
                    onClick={() => void handleLineRegister()}
                    className="relative flex min-h-[48px] w-full items-center justify-center gap-3 rounded-2xl bg-[#06C755] px-4 py-3 text-sm font-semibold text-white shadow-sm transition-all hover:-translate-y-0.5 hover:bg-[#05b54c] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {pendingMethod === 'line' ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <LineBrandIcon />
                    )}
                    สมัครด้วย LINE
                  </button>
                )}
              </div>
            )}

            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-gradient-to-r from-transparent via-pink-200 to-transparent" />
              <span className="text-xs font-bold text-slate-400">หรือสมัครด้วยอีเมล</span>
              <div className="h-px flex-1 bg-gradient-to-r from-transparent via-pink-200 to-transparent" />
            </div>

            <Input
              label="ชื่อ-นามสกุล"
              name="full_name"
              required
              maxLength={120}
              disabled={isPending}
              placeholder="ชื่อ นามสกุล"
            />
            <Input
              label="อีเมล"
              name="email"
              type="email"
              required
              autoComplete="email"
              disabled={isPending}
              placeholder="you@example.com"
            />
            <Input
              label="รหัสผ่าน (อย่างน้อย 8 ตัวอักษร)"
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              disabled={isPending}
              placeholder="อย่างน้อย 8 ตัวอักษร"
              helperText="ควรมีตัวอักษรพิมพ์ใหญ่ ตัวเลข และอักขระพิเศษ"
            />

            <Button
              type="submit"
              size="lg"
              className="w-full"
              isLoading={pendingMethod === 'email'}
              disabled={isPending || !consentAccepted}
            >
              <Sparkles className="h-4 w-4" />
              สร้างบัญชีฟรี
            </Button>

            <p className="text-center text-sm text-slate-600">
              มีบัญชีอยู่แล้ว?{' '}
              <Link href="/login" className="font-bold text-pink-600 hover:underline">
                เข้าสู่ระบบ
              </Link>
            </p>

            <p className="text-center text-xs leading-relaxed text-slate-400">
              สมัครสมาชิกได้เมื่ออ่านและยอมรับข้อตกลงครบถ้วนแล้วเท่านั้น
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

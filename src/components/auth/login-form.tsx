'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Mail } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { AuthProvider, useAuth } from '@/hooks/useFirebase';
import { ProfileSetupPanel } from '@/components/auth/profile-setup-panel';
import { getPreferredGoogleSignInMethod, isMobile, shouldFallbackToGoogleRedirect } from '@/lib/auth/google';
import { isLineWebview } from '@/lib/line/liff-client';
import { consumePendingProfileSetup, getPostLoginPath, getPostRegistrationPath, getSafeRedirectPath } from '@/lib/auth/redirects';
import { classifyPasswordResetError } from '@/lib/auth/password-reset';
import { normalizeLoginIdentifier } from '@/lib/auth/admin-login';

function getErrorCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

function getAuthErrorMessage(error: unknown) {
  const errorCode = getErrorCode(error);
  if (errorCode) {
    if (errorCode.startsWith('auth/requests-from-referer-')) {
      return 'โดเมนนี้ยังไม่ได้รับอนุญาตใน Firebase API Key กรุณาเพิ่ม tutorfinder.pilotai.space ใน HTTP referrers แล้วลองใหม่';
    }
    if (errorCode === 'auth/popup-closed-by-user') return 'คุณปิดหน้าต่าง Google ก่อนเข้าสู่ระบบ';
    if (errorCode === 'auth/popup-blocked') return 'เบราว์เซอร์บล็อกหน้าต่าง Google กรุณาอนุญาต popup แล้วลองอีกครั้ง';
    if (errorCode === 'auth/account-exists-with-different-credential') return 'อีเมลนี้เคยสมัครด้วยวิธีอื่นแล้ว กรุณาเข้าสู่ระบบด้วยวิธีเดิม';
    if (errorCode === 'auth/invalid-email') return 'กรุณากรอกอีเมลหรือ ID ผู้ดูแลระบบให้ถูกต้อง';
    if (errorCode === 'auth/invalid-credential' || errorCode === 'auth/wrong-password') return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
    if (errorCode === 'auth/user-not-found') return 'ไม่พบบัญชีผู้ใช้นี้';
  }
  if (error instanceof Error) {
    if (error.message === 'consent_required') return 'กรุณาอ่านและยอมรับข้อตกลงก่อนดำเนินการต่อ';
    if (error.message === 'line_not_linked') return 'บัญชี LINE นี้ยังไม่ได้เชื่อมกับ TutorPlatform — เปิดแอปใน Chrome/Safari เข้าสู่ระบบแล้วกดเชื่อมต่อ LINE ในหน้าโปรไฟล์ก่อน';
    if (error.message === 'line_signin_failed' || error.message === 'line_verification_failed') return 'เข้าสู่ระบบด้วย LINE ไม่สำเร็จ กรุณาลองอีกครั้ง';
    if (error.message === 'ยังไม่ได้ตั้งค่า LIFF ID' || error.message === 'LIFF ใช้ได้เฉพาะในเบราว์เซอร์ของ LINE') return error.message;
    if (error.message === 'profile-read-failed') return 'อ่านข้อมูลผู้ใช้ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
    if (error.message === 'profile-create-failed') return 'สร้างโปรไฟล์ผู้ใช้ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
    if (error.message === 'not_signed_in') return 'เซสชันหมดอายุแล้ว กรุณาเข้าสู่ระบบใหม่อีกครั้ง';
    if (error.name === 'GooglePopupTimeoutError') return error.message;
  }
  return 'เข้าสู่ระบบไม่สำเร็จ กรุณาลองอีกครั้ง';
}

/* Google SVG Icon */
function GoogleIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
    </svg>
  );
}

function LoginFormFields() {
  const router = useRouter();
  const { user, signIn, signInWithLine, signInWithGoogle, signInWithGoogleRedirect, sendPasswordReset, userProfile, loading, needsProfileSetup } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [pendingMethod, setPendingMethod] = useState<'email' | 'google' | 'line' | 'reset' | null>(null);
  const [inLineWebview, setInLineWebview] = useState(false);
  const [showResetForm, setShowResetForm] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetStatus, setResetStatus] = useState<'idle' | 'sent' | 'invalid_email' | 'rate_limited' | 'failed'>('idle');

  // Get redirect parameter from URL (set by middleware when accessing protected routes)
  const searchParams = useSearchParams();
  const redirectTo = getSafeRedirectPath(searchParams?.get('redirect'));

  // ในเบราว์เซอร์ของ LINE Google popup ถูกบล็อก — ซ่อนปุ่ม Google แล้วเสนอ LINE แทน
  useEffect(() => {
    setInLineWebview(isLineWebview());
  }, []);

  // เดิมทีเปิดจาก Rich Menu/LIFF แล้ว session หมดอายุจะโดนดีดมาหน้านี้แล้วต้องกดใหม่เอง
  // → เข้าสู่ระบบด้วย LINE ให้เอง เพื่อให้ทุกเมนูใน LINE OA ใช้งานต่อเนื่องไม่สะดุด
  // (กัน loop: ถ้าเพิ่งพยายามไปไม่นาน ให้ผู้ใช้กดเองแทน)
  const autoLineSignInRef = useRef(false);
  useEffect(() => {
    if (!inLineWebview || autoLineSignInRef.current) return;
    if (loading || user) return;
    autoLineSignInRef.current = true;
    const lastAttempt = Number(window.sessionStorage.getItem('lineAutoSignInAt') || 0);
    if (Date.now() - lastAttempt < 30_000) return;
    window.sessionStorage.setItem('lineAutoSignInAt', String(Date.now()));
    // ไม่ตั้ง pendingMethod — หลัง sign-in สำเร็จ effect ด้านบนต้อง redirect ต่อได้เอง
    signInWithLine().catch((autoSignInError) => {
      setError(getAuthErrorMessage(autoSignInError));
    });
  }, [inLineWebview, loading, user, signInWithLine]);

  useEffect(() => {
    if (pendingMethod) return;
    // ล็อกอิน Firebase ผ่านแล้วแต่ไม่มีโปรไฟล์ — ต้องให้ผู้ใช้กรอกข้อมูลก่อน
    // ไม่ redirect ทิ้ง ไม่งั้นผู้ใช้จะถูกดีดกลับ /login วนไม่จบ
    if (needsProfileSetup) return;
    // Once we have a profile, go to the role-based destination.
    if (userProfile) {
      const destination = consumePendingProfileSetup()
        ? getPostRegistrationPath(userProfile.role)
        : redirectTo || getPostLoginPath(userProfile.role);
      router.replace(destination);
      return;
    }
    // Signed in (e.g. after Google redirect) but profile not loaded yet —
    // wait briefly for the profile to arrive, then fall back to a safe path
    // so the user is never stuck on /login.
    if (user && !loading) {
      const t = setTimeout(() => {
        router.replace(redirectTo || '/my-bookings');
      }, 1500);
      return () => clearTimeout(t);
    }
  }, [pendingMethod, redirectTo, router, user, userProfile, loading, needsProfileSetup]);

  async function handleEmailLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPendingMethod('email');

    try {
      const formData = new FormData(event.currentTarget);
      const email = normalizeLoginIdentifier(String(formData.get('email') || ''));
      const password = String(formData.get('password') || '');
      const profile = await signIn(email, password);
      // profile = null → ยังไม่มีโปรไฟล์ใน Firestore ให้หน้าจอกรอกข้อมูลต่อ
      if (!profile) return;
      const destination = redirectTo || getPostLoginPath(profile.role);
      router.push(destination);
      router.refresh();
    } catch (loginError) {
      setError(getAuthErrorMessage(loginError));
    } finally {
      setPendingMethod(null);
    }
  }

  async function handleLineLogin() {
    setError(null);
    setPendingMethod('line');

    try {
      const profile = await signInWithLine();
      // กำลังพาไปหน้า login ของ LINE — หน้าจะถูก reload กลับมาเอง
      if (!profile) return;
      const destination = redirectTo || getPostLoginPath(profile.role);
      router.push(destination);
      router.refresh();
    } catch (loginError) {
      setError(getAuthErrorMessage(loginError));
    } finally {
      setPendingMethod(null);
    }
  }

  async function handleGoogleLogin() {
    setError(null);
    setPendingMethod('google');

    try {
      if (getPreferredGoogleSignInMethod() === 'redirect') {
        await signInWithGoogleRedirect();
        return;
      }

      const profile = await signInWithGoogle();
      // profile = null → ผู้ใช้ยังไม่เคยยอมรับข้อตกลง ให้หน้าจอกรอกข้อมูลต่อ
      if (!profile) return;
      const destination = redirectTo || getPostLoginPath(profile.role);
      router.push(destination);
      router.refresh();
    } catch (loginError) {
      // บนมือถือไม่ fallback เป็น redirect เพราะ App Hosting ไม่มี reserved
      // /__/auth callback; ให้แสดง popup-blocked message แทนการวนกลับ Login
      if (!isMobile() && getPreferredGoogleSignInMethod() !== 'redirect' && shouldFallbackToGoogleRedirect(loginError)) {
        try {
          await signInWithGoogleRedirect();
        } catch (redirectError) {
          setError(getAuthErrorMessage(redirectError));
        }
        return;
      }
      setError(getAuthErrorMessage(loginError));
    } finally {
      setPendingMethod(null);
    }
  }

  async function handlePasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setResetStatus('idle');
    setPendingMethod('reset');

    const formData = new FormData(event.currentTarget);
    const email = String(formData.get('reset_email') || '').trim();
    setResetEmail(email);

    try {
      await sendPasswordReset(email);
      setResetStatus('sent');
    } catch (resetError) {
      setResetStatus(classifyPasswordResetError(resetError));
    } finally {
      setPendingMethod(null);
    }
  }

  const isPending = pendingMethod !== null;

  return (
    <div className="space-y-4">
      {/* ยืนยันตัวตนผ่านแล้วแต่ไม่มีโปรไฟล์ — ซ่อนฟอร์มล็อกอินไม่ให้สับสน */}
      {needsProfileSetup ? (
        <ProfileSetupPanel />
      ) : (
        <>
      <form onSubmit={handleEmailLogin} className="form-card p-7 space-y-5">
      {/* Error */}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
          ⚠ {error}
        </div>
      )}

      {/* LINE Sign-in — เฉพาะในเบราว์เซอร์ในแอป LINE ที่ Google popup ใช้ไม่ได้ */}
      {inLineWebview && (
        <button
          type="button"
          disabled={isPending}
          onClick={handleLineLogin}
          className="relative flex min-h-[48px] w-full items-center justify-center gap-3 rounded-xl bg-[#06C755] px-4 py-3 text-sm font-bold text-white shadow-sm transition-all hover:brightness-105 hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pendingMethod === 'line' ? (
            <svg className="h-5 w-5 animate-spin" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
            </svg>
          ) : (
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.252 1.058.577.121.301.079.773.038 1.077l-.171 1.027c-.053.301-.241 1.186.511.648 3.047-2.013 4.384-3.323 6.6-5.651 1.212-1.254 2.023-2.5 2.023-5.186z" />
            </svg>
          )}
          เข้าสู่ระบบด้วย LINE
        </button>
      )}

      {/* Google Button */}
      <button
        type="button"
        disabled={isPending || inLineWebview}
        onClick={handleGoogleLogin}
        className="relative flex min-h-[48px] w-full items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-sm transition-all hover:bg-slate-50 hover:-translate-y-0.5 hover:shadow-card disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pendingMethod === 'google' ? (
          <svg className="h-5 w-5 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
          </svg>
        ) : (
          <GoogleIcon />
        )}
        เข้าสู่ระบบด้วย Google
      </button>

      {inLineWebview && (
        <p className="text-center text-xs text-slate-500">
          เปิดจาก LINE อยู่ — Google เข้าสู่ระบบไม่ได้ในหน้าต่างนี้ ใช้ปุ่ม LINE ด้านบน หรือเปิดลิงก์ใน Chrome/Safari
        </p>
      )}

      {/* Divider */}
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-pink-200 to-transparent" />
        <span className="text-xs font-bold text-slate-400">หรือ</span>
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-pink-200 to-transparent" />
      </div>

      {/* Email + Password */}
        <Input
          type="text"
          name="email"
          label="อีเมล หรือ ID ผู้ดูแลระบบ"
          required
          placeholder="you@example.com หรือ Superadmin"
          autoComplete="username"
        />
      <Input
        type="password"
        name="password"
        label="รหัสผ่าน"
        required
        placeholder="••••••••"
        autoComplete="current-password"
      />

      {/* Forgot password */}
      <div className="text-right">
        <button
          type="button"
          className="text-xs font-semibold text-pink-500 hover:underline"
          onClick={() => {
            setShowResetForm(true);
            setResetStatus('idle');
          }}
        >
          ลืมรหัสผ่าน?
        </button>
      </div>

      {/* Submit */}
      <Button
        type="submit"
        size="lg"
        className="w-full"
        isLoading={pendingMethod === 'email'}
        disabled={isPending}
      >
        <Mail className="h-4 w-4" />
        เข้าสู่ระบบ
      </Button>

      {/* Register link */}
      <p className="text-center text-sm text-slate-600">
        ยังไม่มีบัญชี?{' '}
        <Link href="/register" className="font-bold text-pink-600 hover:underline">
          สมัครใช้งาน
        </Link>
      </p>
      </form>

      {showResetForm && (
        <form onSubmit={handlePasswordReset} className="form-card p-7 space-y-5">
          <div>
            <h2 className="font-display text-lg font-extrabold text-slate-900">ตั้งรหัสผ่านใหม่</h2>
            <p className="mt-1 text-sm text-slate-500">กรอกอีเมลที่ใช้สมัคร แล้วเราจะส่งลิงก์ให้ทางอีเมล</p>
          </div>

          {resetStatus === 'sent' && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">
              หากอีเมลนี้มีบัญชีในระบบ เราจะส่งลิงก์ตั้งรหัสผ่านใหม่ให้ กรุณาตรวจสอบกล่องจดหมายและโฟลเดอร์สแปม
            </div>
          )}
          {resetStatus === 'invalid_email' && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
              กรุณาตรวจสอบรูปแบบอีเมลแล้วลองใหม่
            </div>
          )}
          {resetStatus === 'rate_limited' && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
              มีการขอรีเซ็ตรหัสผ่านหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่
            </div>
          )}
          {resetStatus === 'failed' && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
              ไม่สามารถส่งอีเมลได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง
            </div>
          )}

          <Input
            type="email"
            name="reset_email"
            label="อีเมล"
            value={resetEmail}
            onChange={(event) => setResetEmail(event.target.value)}
            required
            autoComplete="email"
            placeholder="you@example.com"
          />
          <Button
            type="submit"
            size="lg"
            className="w-full"
            isLoading={pendingMethod === 'reset'}
            disabled={isPending}
          >
            ส่งลิงก์ตั้งรหัสผ่านใหม่
          </Button>
          <button
            type="button"
            className="w-full text-center text-sm font-semibold text-slate-500 hover:text-pink-600"
            onClick={() => {
              setShowResetForm(false);
              setResetStatus('idle');
            }}
          >
            กลับเข้าสู่ระบบ
          </button>
        </form>
      )}
        </>
      )}
    </div>
  );
}

export function LoginForm() {
  return (
    <AuthProvider>
      <LoginFormFields />
    </AuthProvider>
  );
}

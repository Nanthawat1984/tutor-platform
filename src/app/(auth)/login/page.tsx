import { Suspense } from 'react';
import { LoginForm } from '@/components/auth/login-form';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getSafeRedirectPath } from '@/lib/auth/redirects';
import { D1PasswordLogin } from '@/components/auth/d1-password-login';
import { D1LineLogin } from '@/components/auth/d1-line-login';
import { BookOpen, CheckCircle2, GraduationCap, Sparkles, Star, Users } from 'lucide-react';

// force-dynamic — กันหน้า login ค้างที่ fallback "Loading..."
export const dynamic = 'force-dynamic';

const FEATURES = [
  { icon: Users, text: 'ครูพิเศษกว่า 2,400 คน' },
  { icon: BookOpen, text: 'มากกว่า 120 วิชา' },
  { icon: Star, text: 'ความพึงพอใจ 95%' },
];

const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  unlinked: 'บัญชี Google นี้ยังไม่ได้เชื่อมกับ TutorFinder กรุณาสมัครสมาชิกหรือเข้าสู่ระบบด้วยวิธีอื่น',
  already_linked: 'บัญชี Google นี้ถูกเชื่อมกับบัญชีอื่นอยู่แล้ว กรุณาใช้อีเมลเดิมเข้าสู่ระบบ',
  disabled: 'บัญชีผู้ใช้นี้ถูกระงับการใช้งาน กรุณาติดต่อทีมงาน',
  failed: 'เข้าสู่ระบบด้วย Google ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
};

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

function LoginFormWrapper() {
  return <LoginForm />;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ google?: string; redirect?: string }>;
}) {
  const usingD1 = Boolean(getSessionDatabase());
  let googleEnabled = false;
  let liffId = '';
  if (usingD1) {
    const { env } = await import('cloudflare:workers');
    liffId = env.LINE_LIFF_ID?.trim() || process.env.NEXT_PUBLIC_LINE_LIFF_ID?.trim() || '';
    const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim() || process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
    const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
    googleEnabled = Boolean(clientId && clientSecret);
  }
  const params = await searchParams;
  const googleStatus = usingD1 ? params.google : undefined;
  const safeRedirect = getSafeRedirectPath(params.redirect, '');
  const googleHref = safeRedirect
    ? `/api/auth/google?returnTo=${encodeURIComponent(safeRedirect)}`
    : '/api/auth/google';
  const googleErrorMessage = googleStatus
    ? (GOOGLE_ERROR_MESSAGES[googleStatus] || GOOGLE_ERROR_MESSAGES.failed)
    : '';

  return (
    <div className="flex min-h-screen">
      {/* LEFT PANEL: Brand */}
      <div className="relative hidden flex-col justify-between overflow-hidden bg-gradient-to-br from-blue-800 via-indigo-700 to-violet-700 p-10 lg:flex lg:w-[45%]">
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute -top-20 -left-20 h-72 w-72 rounded-full bg-blue-400/25 blur-3xl" />
          <div className="absolute bottom-0 right-0 h-80 w-80 rounded-full bg-cyan-400/20 blur-3xl" />
          <div className="absolute top-1/2 left-1/2 h-64 w-64 -translate-x-1/2 -translate-y-1/2 rounded-full bg-violet-300/20 blur-2xl" />
        </div>

        <div className="relative flex items-center gap-3">
          <div className="animate-bounce-soft flex h-11 w-11 items-center justify-center rounded-2xl bg-white/20 backdrop-blur ring-2 ring-white/30">
            <GraduationCap className="h-6 w-6 text-white" />
          </div>
          <span className="font-display text-2xl font-extrabold tracking-tight text-white">TutorFinder</span>
        </div>

        <div className="relative">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-semibold text-blue-100 ring-1 ring-white/25">
            <Sparkles className="h-4 w-4" />
            แพลตฟอร์มการศึกษาอันดับ 1
          </div>
          <h2 className="font-display text-4xl font-extrabold leading-tight text-white">
            เรียนเสริม<br />
            <span className="text-cyan-100">ง่าย</span> เร็ว ดี<br />
            ในที่เดียว
          </h2>
          <p className="mt-4 max-w-xs leading-relaxed text-blue-100">
            เชื่อมต่อผู้ปกครองกับครูพิเศษคุณภาพ ติดตามผลและจัดการทุกอย่างครบจบ
          </p>

          <div className="mt-8 space-y-3">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <div key={f.text} className="flex items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/20 ring-2 ring-white/25">
                    <Icon className="h-4 w-4 text-white" />
                  </div>
                  <span className="text-sm font-semibold text-blue-100">{f.text}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="relative rounded-3xl bg-white/15 p-5 ring-2 ring-white/20 backdrop-blur">
          <div className="flex gap-1 text-amber-300">
            {Array.from({ length: 5 }).map((_, i) => (
              <Star key={i} className="h-4 w-4 fill-current" />
            ))}
          </div>
          <p className="mt-3 text-sm leading-relaxed text-blue-100">
            &quot;ใช้งานง่ายมาก หาครูพิเศษให้ลูกได้ภายใน 10 นาที ครูมีคุณภาพและตรวจสอบประวัติแล้ว&quot;
          </p>
          <div className="mt-4 flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20 text-sm font-bold text-white">
              ส
            </div>
            <div>
              <p className="text-sm font-bold text-white">คุณสมหญิง วิชาการ</p>
              <p className="text-xs text-blue-200">ผู้ปกครอง / กรุงเทพฯ</p>
            </div>
          </div>
        </div>
      </div>

      {/* RIGHT PANEL: Form */}
      <div className="flex flex-1 items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-md animate-pop-in">
          <div className="mb-8 flex flex-col items-center lg:hidden">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-edu-gradient shadow-button">
              <GraduationCap className="h-6 w-6 text-white" />
            </div>
            <span className="mt-3 font-display text-2xl font-bold text-slate-900">TutorFinder</span>
          </div>

          <div className="mb-8 hidden lg:block">
            <h1 className="font-display text-3xl font-extrabold text-slate-900">
              ยินดีต้อนรับกลับ
            </h1>
            <p className="mt-2 text-slate-500">เข้าสู่ระบบเพื่อเริ่มใช้งาน</p>
          </div>
          <div className="mb-8 text-center lg:hidden">
            <h1 className="font-display text-2xl font-extrabold text-slate-900">เข้าสู่ระบบ</h1>
            <p className="mt-2 text-slate-500">ยินดีต้อนรับกลับ</p>
          </div>

          {usingD1 ? (
            <>
              {googleErrorMessage && (
                <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
                  {googleErrorMessage}
                </p>
              )}

              <D1PasswordLogin redirectTo={safeRedirect} />

              {(liffId || googleEnabled) && (
                <div className="my-4 flex items-center gap-3">
                  <div className="h-px flex-1 bg-slate-200" />
                  <span className="text-xs font-semibold text-slate-400">หรือเข้าสู่ระบบด้วย</span>
                  <div className="h-px flex-1 bg-slate-200" />
                </div>
              )}

              {liffId && <D1LineLogin liffId={liffId} redirectTo={safeRedirect} />}

              {googleEnabled ? (
                <a
                  href={googleHref}
                  className="mt-3 inline-flex min-h-[48px] w-full items-center justify-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-sm transition-all hover:bg-slate-50"
                >
                  <GoogleIcon />
                  เข้าสู่ระบบด้วย Google
                </a>
              ) : (
                <p className="mt-3 text-center text-xs text-slate-500">
                  Google ยังไม่พร้อมใช้งาน ตอนนี้เข้าสู่ระบบหรือสมัครด้วยอีเมลและรหัสผ่านได้
                </p>
              )}
            </>
          ) : (
            <Suspense fallback={<div className="flex h-64 items-center justify-center">Loading...</div>}>
              <LoginFormWrapper />
            </Suspense>
          )}

          <div className="mt-6 flex flex-col gap-2">
            {['ไม่มีค่าธรรมเนียม', 'ข้อมูลปลอดภัย 100%', 'ครูผ่านการตรวจสอบ'].map((t) => (
              <div key={t} className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                {t}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

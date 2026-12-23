import Link from 'next/link';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  GraduationCap,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import MobileMenu from '@/components/landing/mobile-menu';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1PublicStats } from '@/lib/catalog/public-stats';
import { ThemeToggle } from '@/components/theme/theme-controller';

async function getPublicStats() {
  try {
    const d1 = getSessionDatabase();
    if (!d1) return null;
    return await getD1PublicStats(d1);
  } catch {
    return null;
  }
}

const FEATURES = [
  {
    icon: Search,
    color: 'bg-blue-100 text-blue-700',
    title: 'ค้นหาครูง่าย',
    desc: 'กรองตามวิชา ระดับชั้น พื้นที่ และราคา อ่านรีวิวจากผู้ปกครองจริง ไม่มีค่าธรรมเนียมซ่อน',
    points: ['กรองตามวิชาและระดับชั้น', 'รีวิวจากผู้ปกครองจริง', 'เปรียบเทียบราคาได้ง่าย'],
  },
  {
    icon: CalendarCheck,
    color: 'bg-violet-100 text-violet-700',
    title: 'จัดการครบในที่เดียว',
    desc: 'ตารางสอน การจอง การเช็คชื่อ ผลการเรียน — ทุกอย่างอยู่ในระบบเดียว ลดงาน admin ลง 80%',
    points: ['ตารางสอนอัตโนมัติ', 'เช็คชื่อเรียลไทม์', 'รายงานผลครบถ้วน'],
  },
  {
    icon: ShieldCheck,
    color: 'bg-cyan-100 text-cyan-700',
    title: 'ชำระเงินปลอดภัย',
    desc: 'PromptPay QR / บัตรเครดิต / TrueMoney ระบบ escrow ปกป้องทั้งผู้ปกครองและครู',
    points: ['หลากหลายช่องทางชำระ', 'Escrow ปกป้องทุกฝ่าย', 'ใบเสร็จอัตโนมัติ'],
  },
];

const ROLES = [
  {
    icon: Users,
    role: 'ผู้ปกครอง',
    desc: 'ค้นหาครูที่เหมาะกับลูกหลาน ติดตามผลการเรียนแบบเรียลไทม์',
    href: '/register?role=parent',
    gradient: 'from-blue-600 to-indigo-600',
    badge: 'สมัครฟรี',
  },
  {
    icon: GraduationCap,
    role: 'ครูพิเศษ',
    desc: 'เปิดคอร์สเรียน จัดการตารางสอน รับเงินตรงโดยไม่มีตัวกลาง',
    href: '/register?role=teacher',
    gradient: 'from-violet-600 to-purple-600',
    badge: 'รับรายได้เพิ่ม',
  },
];

export default async function HomePage() {
  const stats = await getPublicStats();
  // ตัวเลขจริงจาก D1 เท่านั้น — ถ้ายังไม่มีข้อมูลให้ซ่อนแถบสถิติ
  // แทนการโชว์ตัวเลข hardcode ที่พิสูจน์ไม่ได้
  const statItems = stats
    ? [
        { value: `${stats.teachers.toLocaleString('th-TH')}+`, label: 'ครูพิเศษ', icon: Users },
        { value: `${stats.subjects.toLocaleString('th-TH')}+`, label: 'วิชาเรียน', icon: BookOpen },
        { value: `${stats.reviews.toLocaleString('th-TH')}+`, label: 'รีวิวจากผู้ปกครอง', icon: CheckCircle2 },
      ]
    : [];
  return (
    <div className="app-shell">
      {/* ── NAVBAR ── */}
      <header className="sticky top-0 z-50 border-b border-slate-200/75 bg-white/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-edu-gradient shadow-button">
              <GraduationCap className="h-5 w-5 text-white" />
            </div>
            <span className="font-display text-xl font-bold tracking-tight text-slate-900">TutorFinder</span>
          </div>

          <nav className="hidden items-center gap-1 lg:flex">
            {[
              { label: 'คอร์สเรียน', href: '/explore' },
              { label: 'ครูพิเศษ', href: '/explore' },
              { label: 'ราคา', href: '#pricing' },
              { label: 'เกี่ยวกับเรา', href: '#features' },
            ].map((item) => (
              <Link
                key={item.label}
                href={item.href}
                className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <MobileMenu />
            <ThemeToggle />
            <Link
              href="/login"
              className="hidden min-h-[44px] items-center rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700 sm:inline-flex"
            >
              เข้าสู่ระบบ
            </Link>
            <Link
              href="/register"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-edu-gradient px-4 py-2 text-sm font-semibold text-white shadow-button transition-all hover:-translate-y-0.5 hover:shadow-elevated active:translate-y-px"
            >
              <Sparkles className="h-4 w-4" />
              <span className="sm:hidden">สมัคร</span>
              <span className="hidden sm:inline">เริ่มใช้งานฟรี</span>
            </Link>
          </div>
        </div>
      </header>

      {/* ── HERO ── */}
      <section className="relative isolate overflow-hidden border-b border-slate-200/60">
        <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 -z-10 h-96 w-96 rounded-full bg-violet-200/35 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 left-[35%] -z-10 h-80 w-80 rounded-full bg-cyan-200/30 blur-3xl" />
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16 lg:px-8 lg:py-24">
          <div className="animate-fadeInUp">
            <div className="inline-flex items-center gap-2 rounded-full border border-blue-200/80 bg-white/80 px-3.5 py-2 text-xs font-semibold text-blue-800 shadow-sm backdrop-blur sm:text-sm">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-100 text-blue-700"><GraduationCap className="h-3.5 w-3.5" /></span>
              แพลตฟอร์มเรียนเสริมสำหรับครูและผู้ปกครอง
            </div>
            <h1 className="mt-6 max-w-2xl font-display text-4xl font-bold leading-[1.16] tracking-tight text-slate-900 sm:text-5xl lg:text-6xl">
              วางแผนการเรียน
              <span className="mt-1 block edu-gradient-text">ให้ไปได้ไกลกว่าเดิม</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-600 sm:text-lg">
              ค้นหาครูที่เหมาะกับเป้าหมาย จัดการการจอง และติดตามผลการเรียนของลูกได้ในที่เดียว
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link href="/register" className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-edu-gradient px-6 py-3 text-sm font-bold text-white shadow-button transition-all hover:-translate-y-0.5 hover:shadow-elevated sm:text-base">
                เริ่มใช้งานฟรี<ArrowRight className="h-4 w-4" />
              </Link>
              <Link href="/explore" className="inline-flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white/85 px-6 py-3 text-sm font-semibold text-blue-800 shadow-sm backdrop-blur transition-all hover:-translate-y-0.5 hover:border-blue-200 hover:bg-blue-50/60 hover:shadow-card sm:text-base">
                <Search className="h-4 w-4" />ค้นหาครู
              </Link>
            </div>
            <div className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-xs font-semibold text-slate-500 sm:text-sm">
              {['ไม่มีค่าสมัคร', 'ชำระเงินปลอดภัย', 'ครูผ่านการตรวจสอบ'].map((item) => <span key={item} className="inline-flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4 text-emerald-600" />{item}</span>)}
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-xl lg:justify-self-end">
            <div aria-hidden="true" className="absolute -inset-4 rounded-[2rem] bg-gradient-to-br from-blue-300/25 via-violet-300/25 to-cyan-300/30 blur-xl" />
            <div className="glass-card relative overflow-hidden rounded-[1.75rem] p-4 sm:p-6">
              <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-edu-gradient text-white shadow-sm"><GraduationCap className="h-5 w-5" /></div>
                  <div><p className="text-sm font-bold text-slate-900">TutorFinder</p><p className="text-xs text-slate-500">เรียนรู้อย่างเป็นระบบ</p></div>
                </div>
                <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">พร้อมใช้งาน</span>
              </div>
              <p className="mt-5 text-sm font-bold text-slate-900">เส้นทางการเรียนรู้</p>
              <div className="mt-3 space-y-3">
                {[
                  { icon: Search, label: 'ค้นหาครูที่ใช่', detail: 'เลือกตามวิชาและเป้าหมาย', tone: 'bg-blue-100 text-blue-700' },
                  { icon: CalendarCheck, label: 'นัดหมายและจัดตาราง', detail: 'ติดตามการจองได้สะดวก', tone: 'bg-violet-100 text-violet-700' },
                  { icon: BarChart3, label: 'ดูพัฒนาการต่อเนื่อง', detail: 'รวมรายงานการเรียนไว้ด้วยกัน', tone: 'bg-cyan-100 text-cyan-700' },
                ].map((step, index) => {
                  const Icon = step.icon;
                  return <div key={step.label} className="flex items-center gap-3 rounded-2xl border border-slate-100 bg-white/70 p-3.5 transition-colors hover:border-blue-100 hover:bg-blue-50/40">
                    <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${step.tone}`}><Icon className="h-5 w-5" /></div>
                    <div className="min-w-0 flex-1"><p className="text-sm font-bold text-slate-800">{step.label}</p><p className="mt-0.5 text-xs text-slate-500">{step.detail}</p></div>
                    <span className="text-xs font-bold tabular-nums text-slate-400">0{index + 1}</span>
                  </div>;
                })}
              </div>
              <div className="mt-4 flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-50 to-violet-50 px-3.5 py-3 text-xs font-medium text-slate-600"><ShieldCheck className="h-4 w-4 shrink-0 text-blue-700" />ข้อมูลการเรียนและการจองอยู่ในระบบเดียว</div>
            </div>
          </div>
        </div>
      </section>

      {/* ── STATS BAR (เฉพาะเมื่อมีข้อมูลจริง) ── */}
      {statItems.length > 0 && (
      <section className="border-y border-slate-200/70 bg-white/65 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 gap-6 md:grid-cols-3">
            {statItems.map((stat, i) => (
              <div key={stat.label} className={`text-center animate-fadeInUp delay-${(i + 1) * 100}`}>
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-100 to-violet-100 text-blue-700"><stat.icon className="h-5 w-5" /></div>
                <p className="mt-2 text-2xl font-bold edu-gradient-text sm:text-3xl">{stat.value}</p>
                <p className="mt-1 text-sm font-semibold text-slate-500">{stat.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
      )}

      {/* ── FEATURES ── */}
      <section id="features" className="mx-auto max-w-7xl px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
        <div className="text-center">
          <span className="pill-badge-primary mb-4">✨ ทำไมต้อง TutorFinder?</span>
          <h2 className="mt-3 font-display text-3xl font-extrabold text-slate-900 sm:text-4xl">
            ทุกอย่างที่คุณต้องการ<br />
            <span className="edu-gradient-text">ครบในที่เดียว</span>
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-slate-600">
            ออกแบบมาเพื่อนักการศึกษาไทย ใช้งานง่าย ตอบโจทย์ทั้งครูและผู้ปกครอง
          </p>
        </div>

        <div className="mt-14 grid gap-7 md:grid-cols-3">
          {FEATURES.map((f, i) => {
            const Icon = f.icon;
            return (
              <div
                key={f.title}
                className={`glass-card h-full p-6 animate-fadeInUp delay-${(i + 1) * 100} sm:p-7`}
              >
                <div className={`mb-5 inline-flex rounded-2xl ${f.color} p-4 shadow-card sticker`}>
                  <Icon className="h-6 w-6" />
                </div>
                <h3 className="font-display text-xl font-bold text-slate-900">{f.title}</h3>
                <p className="mt-3 text-sm leading-relaxed text-slate-600">{f.desc}</p>
                <ul className="mt-5 space-y-2">
                  {f.points.map((p) => (
                  <li key={p} className="flex items-center gap-2 text-sm text-slate-600">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-600" />
                      {p}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      {/* ── ROLE CTA ── */}
      <section id="pricing" className="mx-auto max-w-7xl px-4 pb-20 sm:px-6 sm:pb-24 lg:px-8">
        <div className="overflow-hidden rounded-[2rem] bg-gradient-to-br from-blue-700 via-indigo-700 to-violet-700 p-1 shadow-elevated">
          <div className="rounded-[1.8rem] bg-gradient-to-br from-blue-950/35 to-violet-950/35 px-6 py-10 backdrop-blur sm:px-10 sm:py-14">
            <div className="text-center">
              <h2 className="font-display text-3xl font-extrabold text-white sm:text-4xl">
                พร้อมเริ่มต้นแล้วหรือยัง? <span className="inline-block animate-wiggle">🎉</span>
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-pink-200">
                เลือกบทบาทของคุณแล้วเริ่มใช้งานได้ทันที ฟรี ไม่มีข้อผูกมัด
              </p>
            </div>

            <div className="mt-10 grid gap-5 sm:grid-cols-2">
              {ROLES.map((r) => {
                const Icon = r.icon;
                return (
                  <Link
                    key={r.role}
                    href={r.href}
                    className="group relative overflow-hidden rounded-3xl border-2 border-white/30 bg-white/15 p-7 backdrop-blur transition-all hover:scale-[1.03] hover:bg-white/25 hover:shadow-glow"
                  >
                    <div className="flex items-start gap-4">
                      <div className={`rounded-2xl bg-gradient-to-br ${r.gradient} p-3 shadow-lg`}>
                        <Icon className="h-7 w-7 text-white" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-lg font-bold text-white">{r.role}</h3>
                          <span className="rounded-full bg-white/25 px-2.5 py-0.5 text-xs font-semibold text-white">
                            {r.badge}
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm leading-relaxed text-blue-50">{r.desc}</p>
                      </div>
                    </div>
                    <div className="mt-5 flex items-center gap-2 text-sm font-semibold text-white">
                      สมัครเลย
                      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ── FOOTER ── */}
      <footer className="border-t border-slate-200/70 bg-white/65 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <div className="flex flex-col items-center justify-between gap-6 sm:flex-row">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-edu-gradient">
                <GraduationCap className="h-4 w-4 text-white" />
              </div>
              <span className="font-display font-bold text-slate-900">TutorFinder</span>
            </div>
            <p className="text-sm text-slate-500">
              © 2025 TutorFinder — แพลตฟอร์มการศึกษาไทย
            </p>
            <div className="flex items-center gap-1">
              {[
                { label: 'นโยบายความเป็นส่วนตัว', href: '/privacy' },
                { label: 'ข้อตกลงผู้ใช้บริการ', href: '/terms' },
              ].map((item) => (
                <Link
                  key={item.label}
                  href={item.href}
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-500 transition-colors hover:bg-blue-50 hover:text-blue-700"
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

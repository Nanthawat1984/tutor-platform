import Link from 'next/link';
import { GraduationCap } from 'lucide-react';
import { ThemeToggle } from '@/components/theme/theme-controller';

export function PublicHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/75 bg-white/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link href="/" className="flex min-w-0 items-center gap-2.5" aria-label="TutorFinder หน้าหลัก">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-edu-gradient shadow-button">
            <GraduationCap className="h-5 w-5 text-white" aria-hidden="true" />
          </span>
          <span className="truncate font-display text-lg font-bold tracking-tight text-slate-900 sm:text-xl">TutorFinder</span>
        </Link>

        <nav className="hidden items-center gap-1 lg:flex" aria-label="เมนูหลัก">
          <Link href="/tutors" className="rounded-xl px-3.5 py-2 text-sm font-semibold text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700">ค้นหาครู</Link>
          <Link href="/help" className="rounded-xl px-3.5 py-2 text-sm font-semibold text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700">ช่วยเหลือ</Link>
          <Link href="/support" className="rounded-xl px-3.5 py-2 text-sm font-semibold text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700">ติดต่อเรา</Link>
        </nav>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <ThemeToggle />
          <Link href="/login" className="hidden min-h-10 items-center rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700 sm:inline-flex">เข้าสู่ระบบ</Link>
          <Link href="/register" className="inline-flex min-h-10 items-center justify-center rounded-xl bg-edu-gradient px-3.5 py-2 text-xs font-bold text-white shadow-button transition-all hover:-translate-y-0.5 hover:shadow-elevated sm:px-4 sm:text-sm">เริ่มใช้งานฟรี</Link>
        </div>
      </div>
    </header>
  );
}

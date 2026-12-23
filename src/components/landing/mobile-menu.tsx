"use client";

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Menu, X, LogIn, Sparkles, GraduationCap } from 'lucide-react';

const NAV_ITEMS = [
  { label: 'คอร์สเรียน', href: '/explore' },
  { label: 'ครูพิเศษ', href: '/explore' },
  { label: 'ราคา', href: '#pricing' },
  { label: 'เกี่ยวกับเรา', href: '#features' },
];

export default function MobileMenu() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  const close = () => setOpen(false);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <>
      {/* ── Hamburger button (shown below md) ── */}
      <button
        onClick={() => setOpen(true)}
        aria-label="เปิดเมนู"
        aria-expanded={open}
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white/85 text-slate-700 shadow-sm transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700 active:scale-95 lg:hidden"
        aria-controls="public-mobile-navigation"
      >
        <Menu className="h-5 w-5" />
      </button>

      {mounted && createPortal(
        <>
          {open && (
            <div
              className="fixed inset-0 z-[60] bg-slate-900/40 backdrop-blur-sm lg:hidden"
              onClick={close}
            />
          )}

          {/* Portal keeps the fixed drawer anchored to the viewport below the glass header. */}
          <div
            id="public-mobile-navigation"
            role="dialog"
            aria-modal="true"
            aria-label="เมนูนำทาง"
            className={`fixed inset-y-0 left-0 z-[70] flex w-72 max-w-[85vw] flex-col border-r border-slate-200 bg-white/95 shadow-elevated backdrop-blur-xl transition-transform duration-300 lg:hidden ${
              open ? 'pointer-events-auto translate-x-0' : 'pointer-events-none -translate-x-full'
            }`}
            aria-hidden={!open}
            inert={!open}
          >
        {/* Drawer header */}
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-edu-gradient shadow-button">
              <GraduationCap className="h-5 w-5 text-white" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">TutorFinder</span>
          </div>
          <button
            onClick={close}
            aria-label="ปิดเมนู"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-blue-50 hover:text-blue-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Nav links */}
        <nav className="flex-1 overflow-y-auto px-3 py-4">
          <ul className="space-y-1">
            {NAV_ITEMS.map((item) => (
              <li key={item.label}>
                <Link
                  href={item.href}
                  onClick={close}
                  className="block w-full rounded-xl px-4 py-3 text-left text-base font-semibold text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {/* Actions */}
        <div className="shrink-0 border-t border-slate-200 p-4">
          <div className="flex flex-col gap-2">
            <Link
              href="/login"
              onClick={close}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-blue-700 shadow-sm transition-colors hover:border-blue-200 hover:bg-blue-50"
            >
              <LogIn className="h-4 w-4" />
              เข้าสู่ระบบ
            </Link>
            <Link
              href="/register"
              onClick={close}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-edu-gradient px-4 py-2.5 text-sm font-bold text-white shadow-button transition-all hover:-translate-y-0.5 hover:shadow-card active:translate-y-px"
            >
              <Sparkles className="h-4 w-4" />
              เริ่มใช้งานฟรี
            </Link>
          </div>
        </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}

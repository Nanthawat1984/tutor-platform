'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import NotificationBell from '@/components/notifications/notification-bell';
import UnreadMessagesBadge from '@/components/chat/unread-badge';
import { ThemeToggle } from '@/components/theme/theme-controller';
import {
  BookOpen,
  CalendarCheck,
  ChevronRight,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Menu,
  TrendingUp,
  TrendingDown,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useState, useCallback, useEffect } from 'react';

interface NavItem {
  href: string;
  label: string;
  icon?: React.ReactNode;
  unreadBadge?: boolean;
}

interface DashboardLayoutProps {
  children: React.ReactNode;
  title?: string;
  navItems: NavItem[];
  role: 'teacher' | 'parent' | 'admin';
  userName?: string;
}

const ROLE_CONFIG = {
  teacher: {
    label: 'ครูพิเศษ',
    gradient: 'from-violet-600 to-indigo-600',
    color: 'text-violet-700',
    bg: 'bg-violet-100',
  },
  parent: {
    label: 'ผู้ปกครอง',
    gradient: 'from-blue-600 to-cyan-500',
    color: 'text-blue-700',
    bg: 'bg-blue-100',
  },
  admin: {
    label: 'แอดมิน',
    gradient: 'from-amber-500 to-orange-500',
    color: 'text-amber-700',
    bg: 'bg-amber-100',
  },
};

export function DashboardLayout({
  children,
  title,
  navItems,
  role,
  userName,
}: DashboardLayoutProps) {
  const pathname = usePathname();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarAnimating, setSidebarAnimating] = useState<'open' | 'close' | null>(null);
  const [overlayAnimating, setOverlayAnimating] = useState<'open' | 'close' | null>(null);
  const config = ROLE_CONFIG[role];

  const openSidebar = () => {
    setSidebarAnimating('open');
    setOverlayAnimating('open');
    setSidebarOpen(true);
  };

  const closeSidebar = () => {
    setSidebarAnimating('close');
    setOverlayAnimating('close');
    setTimeout(() => {
      setSidebarOpen(false);
      setSidebarAnimating(null);
      setOverlayAnimating(null);
    }, 300);
  };

  // Lock body scroll when mobile sidebar is open
  useEffect(() => {
    if (sidebarOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [sidebarOpen]);

  const SidebarContent = () => (
    <>
      {/* Logo */}
      <div className="flex h-16 shrink-0 items-center gap-3 border-b border-slate-200/80 px-5">
        <div className={`flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br ${config.gradient} shadow-button`}>
          <GraduationCap className="h-5 w-5 text-white" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-bold tracking-tight text-slate-900">TutorFinder</p>
          <span className={`rounded-full ${config.bg} ${config.color} px-2 py-0.5 text-[10px] font-bold`}>
            {config.label}
          </span>
        </div>
        {/* Close button — visible on mobile only */}
        <button
          onClick={closeSidebar}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 lg:hidden"
          aria-label="ปิดเมนู"
        >
          <X className="h-5 w-5 text-slate-500" />
        </button>
      </div>

      {/* Nav Items */}
      <nav className="flex-1 overflow-y-auto px-2 py-4">
        <p className="mb-2 px-4 text-[10px] font-bold uppercase tracking-widest text-slate-400">เมนูหลัก</p>
        <ul className="space-y-0.5">
          {navItems.map((item, index) => {
            const isActive = pathname === item.href || pathname.startsWith(item.href + '/');
            return (
              <li key={item.href} className="sidebar-nav-item-animate" style={{ animationDelay: `${60 * index}ms` }}>
                <Link
                  href={item.href}
                  onClick={closeSidebar}
                  className={cn(
                    'sidebar-nav-item group min-w-0',
                    isActive && 'active'
                  )}
                  aria-current={isActive ? 'page' : undefined}
                >
                  {item.icon && (
                    <span className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors',
                      isActive
                        ? 'bg-gradient-to-br from-blue-600 to-violet-600 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-500 group-hover:bg-blue-100 group-hover:text-blue-700'
                    )}>
                      {item.icon}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 whitespace-normal break-words leading-snug">{item.label}</span>
                  {item.unreadBadge && <UnreadMessagesBadge />}
                  {isActive && <ChevronRight className="h-4 w-4 shrink-0 text-blue-600" />}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* User & Logout */}
      <div className="shrink-0 border-t border-slate-200/80 p-4">
        {userName && (
          <div className="mb-3 flex items-center gap-3 rounded-2xl border border-slate-100 bg-slate-50/90 px-3 py-2.5">
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${config.gradient} text-sm font-bold text-white shadow-sm`}>
              {userName.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-800">{userName}</p>
              <p className="text-xs text-slate-500">{config.label}</p>
            </div>
          </div>
        )}
        <button
          onClick={async () => {
            await fetch('/api/auth/session', { method: 'DELETE' });
            window.location.href = '/login';
          }}
          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-700"
        >
          <LogOut className="h-4 w-4" />
          ออกจากระบบ
        </button>
      </div>
    </>
  );

  return (
    <div className="dashboard-shell">
      {/* ── MOBILE OVERLAY ── */}
      {sidebarOpen && (
        <div
          className={cn(
            'fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-sm lg:hidden',
            overlayAnimating === 'open' && 'sidebar-overlay-open',
            overlayAnimating === 'close' && 'sidebar-overlay-close'
          )}
          onClick={closeSidebar}
        />
      )}

      {/* ── SIDEBAR (Desktop) ── */}
      <aside className="sidebar sidebar-animate hidden lg:flex lg:flex-col">
        <SidebarContent />
      </aside>

      {/* ── SIDEBAR (Mobile Drawer) ── */}
      {(sidebarOpen || sidebarAnimating === 'close') && (
        <aside
          className={cn(
            'sidebar lg:hidden flex flex-col',
            sidebarAnimating === 'open' && 'sidebar-mobile-open pointer-events-auto',
            sidebarAnimating === 'close' && 'sidebar-mobile-close pointer-events-none'
          )}
        >
          <SidebarContent />
        </aside>
      )}

      {/* ── MAIN CONTENT ── */}
      <div className="sidebar-content flex flex-1 flex-col">
          {/* Header */}
          <header className="dashboard-header">
            <button
              onClick={openSidebar}
              className="mr-3 flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700 lg:hidden"
              aria-label="เปิดเมนู"
              aria-expanded={sidebarOpen}
            >
              <Menu className="h-5 w-5 text-slate-600" />
            </button>

            <div className="flex flex-1 items-center justify-between gap-4 min-w-0">
              {title && (
                <h1 className="truncate text-xl font-bold text-slate-900">{title}</h1>
              )}
              <div className="ml-auto flex items-center gap-2 shrink-0">
                <NotificationBell roleHref="/notifications" />
                <ThemeToggle />
                <span className={`hidden rounded-full ${config.bg} ${config.color} px-3 py-1 text-xs font-bold sm:inline`}>
                  {config.label}
                </span>
              </div>
            </div>
          </header>

          {/* Page Content */}
          <main className="dashboard-main flex-1">
            {children}
          </main>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────
   STAT CARD
───────────────────────────────────────── */
interface StatCardProps {
  label: string;
  value: string | number;
  icon?: React.ReactNode;
  iconGradient?: string;
  subtext?: string;
  trend?: { value: number; isPositive: boolean };
}

export function StatCard({
  label,
  value,
  icon,
  iconGradient = 'from-blue-600 via-indigo-600 to-violet-600',
  subtext,
  trend,
}: StatCardProps) {
  return (
    <div className="stat-card group">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-slate-500">{label}</p>
          <p className="mt-1.5 text-3xl font-extrabold tracking-tight text-slate-900">{value}</p>
          {subtext && <p className="mt-1 text-xs text-slate-400">{subtext}</p>}
          {trend && (
            <p className={cn(
              'mt-2 flex items-center gap-1 text-xs font-bold',
              trend.isPositive ? 'text-emerald-600' : 'text-red-500'
            )}>
              {trend.isPositive
                ? <TrendingUp className="h-3.5 w-3.5" />
                : <TrendingDown className="h-3.5 w-3.5" />}
              {Math.abs(trend.value)}% จากเดือนก่อน
            </p>
          )}
        </div>
        {icon && (
          <div className={`shrink-0 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br ${iconGradient} shadow-lg transition-transform group-hover:scale-110`}>
            <span className="text-white">{icon}</span>
          </div>
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────
   EMPTY STATE
───────────────────────────────────────── */
interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: { label: string; href?: string; onClick?: () => void };
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-blue-200 bg-blue-50/45 px-6 py-14 text-center">
      {icon && (
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-100 to-violet-100 text-blue-700 shadow-sm">
          {icon}
        </div>
      )}
      <h3 className="mt-5 text-lg font-bold text-slate-800">{title}</h3>
      {description && (
        <p className="mt-2 max-w-xs text-sm leading-relaxed text-slate-500">{description}</p>
      )}
      {action && (
        <div className="mt-7">
          {action.href ? (
            <Link
              href={action.href}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-edu-gradient px-5 py-2.5 text-sm font-bold text-white shadow-button transition-all hover:scale-[1.03] hover:shadow-elevated"
            >
              {action.label}
            </Link>
          ) : (
            <button
              onClick={action.onClick}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-edu-gradient px-5 py-2.5 text-sm font-bold text-white shadow-button transition-all hover:scale-[1.03] hover:shadow-elevated"
            >
              {action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────────────────────
   SECTION CARD
───────────────────────────────────────── */
export function SectionCard({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="glass-card overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 sm:px-6">
        <h2 className="text-base font-bold text-slate-900">{title}</h2>
        {action}
      </div>
      <div className="p-5 sm:p-6">{children}</div>
    </div>
  );
}

export function WelcomeBanner({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: React.ReactNode;
}) {
  return (
    <section className="hero-gradient relative isolate mb-6 overflow-hidden rounded-3xl p-6 text-white shadow-elevated sm:mb-7 sm:p-8">
      <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-16 z-0 h-56 w-56 rounded-full border border-white/15 bg-white/10 blur-[1px]" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 right-1/3 z-0 h-48 w-48 rounded-full bg-cyan-300/15 blur-3xl" />
      <div className="relative z-10 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-blue-100">TutorFinder · Learning dashboard</p>
          <h2 className="text-2xl font-bold leading-tight text-white sm:text-3xl">{title}</h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-blue-50/90 sm:text-base">{description}</p>
        </div>
        {children && <div className="flex shrink-0 flex-wrap gap-2">{children}</div>}
      </div>
    </section>
  );
}

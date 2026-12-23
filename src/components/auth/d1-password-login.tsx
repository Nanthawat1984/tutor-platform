'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getSafeRedirectPath } from '@/lib/auth/redirects';
import { getRoleHomePath, type RoleRoute } from '@/lib/auth/role-routes';

export function D1PasswordLogin({ redirectTo }: { redirectTo?: string }) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData(event.currentTarget);
      const response = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'login',
          email: form.get('email'),
          password: form.get('password'),
        }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        if (response.status === 429 || result.error === 'rate_limited') {
          setError('ลองเข้าสู่ระบบหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่');
        } else if (response.status === 503) {
          setError('ระบบยังไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่ภายหลัง');
        } else {
          setError('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
        }
        return;
      }

      const roleHeader = response.headers.get('X-Tutor-Role');
      const role: RoleRoute =
        roleHeader === 'teacher' || roleHeader === 'admin' || roleHeader === 'parent'
          ? roleHeader
          : 'parent';
      const safeTarget = getSafeRedirectPath(redirectTo, '') || getRoleHomePath(role);
      router.replace(safeTarget);
      router.refresh();
    } catch {
      setError('ไม่สามารถเชื่อมต่อระบบได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="form-card space-y-4 p-6 sm:p-8">
      <Input
        name="email"
        type="email"
        label="อีเมล"
        required
        autoComplete="email"
        placeholder="you@example.com"
      />
      <Input
        name="password"
        type="password"
        label="รหัสผ่าน"
        minLength={8}
        required
        autoComplete="current-password"
        placeholder="อย่างน้อย 8 ตัวอักษร"
      />
      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">
          {error}
        </p>
      )}
      <Button type="submit" isLoading={busy} disabled={busy} className="w-full min-h-[48px]">
        <Mail className="h-4 w-4" />
        {busy ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบด้วยอีเมล'}
      </Button>
      <p className="text-center text-sm text-slate-600">
        ยังไม่มีบัญชี?{' '}
        <Link href="/register" className="font-bold text-blue-700 hover:underline">
          สมัครสมาชิก
        </Link>
      </p>
    </form>
  );
}

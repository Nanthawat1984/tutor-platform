'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

export function D1PasswordLogin() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const response = await fetch('/api/auth/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: mode,
        email: form.get('email'),
        password: form.get('password'),
        displayName: form.get('displayName'),
        role: form.get('role'),
        consent: mode === 'register' ? form.get('consent') === 'on' : undefined,
      }),
    });
    const result = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(result.error === 'consent_required' ? 'กรุณายอมรับข้อตกลงก่อนสมัคร' : 'อีเมลหรือรหัสผ่านไม่ถูกต้อง');
      return;
    }
    const role = response.headers.get('X-Tutor-Role') || 'parent';
    router.replace(role === 'admin' ? '/admin/dashboard' : role === 'teacher' ? '/dashboard' : '/my-bookings');
    router.refresh();
  }
  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
      {mode === 'register' && <input name="displayName" required placeholder="ชื่อที่แสดง" className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3" />}
      <input name="email" type="email" required placeholder="อีเมล" className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3" />
      <input name="password" type="password" minLength={8} required placeholder="รหัสผ่านอย่างน้อย 8 ตัวอักษร" className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3" />
      {mode === 'register' && <label className="flex gap-2 text-xs text-slate-600"><input name="consent" type="checkbox" required /> ยอมรับข้อตกลงและนโยบายความเป็นส่วนตัว</label>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <Button type="submit" disabled={busy} className="w-full">{busy ? 'กำลังดำเนินการ…' : mode === 'login' ? 'เข้าสู่ระบบด้วยอีเมล' : 'สมัครด้วยอีเมล'}</Button>
      <button type="button" onClick={() => setMode(mode === 'login' ? 'register' : 'login')} className="w-full text-xs font-semibold text-pink-700">
        {mode === 'login' ? 'ยังไม่มีบัญชี? สมัครด้วยอีเมล' : 'มีบัญชีแล้ว? เข้าสู่ระบบ'}
      </button>
    </form>
  );
}

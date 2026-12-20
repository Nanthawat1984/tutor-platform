import { redirect } from 'next/navigation';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { DashboardLayout } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { LineLinkCard } from '@/components/line/line-link-card';

export default async function MyProfilePage() {
  const session = await requireSessionUser();
  const parentId = session.uid;
  const d1 = getSessionDatabase();
  if (!d1) return redirect('/login');
  if (session.role !== 'parent') redirect('/dashboard');
  const account = await d1.prepare(`
    SELECT id, email, display_name AS displayName,
      line_user_id AS lineUserId, line_notification_enabled AS lineNotificationEnabled
    FROM accounts WHERE id = ?
  `).bind(parentId).first() as {
    id?: string; email?: string; displayName?: string;
    lineUserId?: string | null; lineNotificationEnabled?: number;
  } | null;
  const { env } = await import('cloudflare:workers');
  async function updateD1Profile(formData: FormData) {
    'use server';
    const current = await requireSessionUser();
    const currentDb = getSessionDatabase();
    if (!currentDb || current.role !== 'parent' || current.uid !== parentId) return;
    const displayName = String(formData.get('display_name') || '').trim().slice(0, 120);
    if (!displayName) return;
    await currentDb.prepare('UPDATE accounts SET display_name = ? WHERE id = ? AND role = \'parent\'').bind(displayName, current.uid).run();
    redirect('/my-profile?updated=1');
  }
  return <DashboardLayout title="โปรไฟล์ของฉัน" navItems={PARENT_NAV_ITEMS} role="parent" userName={account?.displayName || session.displayName || 'ผู้ปกครอง'}>
    <p className="mb-6 text-sm text-slate-500">จัดการข้อมูลบัญชีผู้ปกครองบน Cloudflare D1</p>
    <div className="mb-6 max-w-2xl">
      <LineLinkCard
        authMode="d1"
        liffIdOverride={env.LINE_LIFF_ID}
        initialLinked={Boolean(account?.lineUserId)}
        initialEnabled={account?.lineNotificationEnabled === 1}
      />
    </div>
    <form action={updateD1Profile} className="form-card max-w-2xl space-y-5 p-6 sm:p-8">
      <div><p className="mb-1.5 text-sm font-semibold text-slate-700">อีเมล</p><div className="flex min-h-[44px] items-center rounded-xl border border-pink-100 bg-slate-50/70 px-4 text-sm text-slate-500">{account?.email || session.email}</div></div>
      <Input label="ชื่อที่แสดง" name="display_name" defaultValue={account?.displayName || session.displayName} required maxLength={120} />
      <Button type="submit">บันทึกโปรไฟล์</Button>
    </form>
  </DashboardLayout>;
}

export const dynamic = 'force-dynamic';

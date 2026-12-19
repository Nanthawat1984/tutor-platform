import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Input, Textarea } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { DashboardLayout } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { ProfilePhotoUploader } from '@/components/teacher/profile-photo-uploader';
import { ParentIdCardUploader } from '@/components/parent/parent-id-card-uploader';
import { Mail, ShieldCheck, UserRound } from 'lucide-react';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { LineLinkCard } from '@/components/line/line-link-card';

export default async function MyProfilePage() {
  const session = await requireSessionUser();
  const parentId = session.uid;
  const d1 = getSessionDatabase();
  if (d1) {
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

  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { FieldValue } = await import('firebase-admin/firestore');
  const { requireRole } = await import('@/lib/auth/guards');
  const db = getServerDb();
  if (!db) return redirect('/login');

  const userSnap = await db.collection(COLLECTIONS.USERS).doc(parentId).get();
  const user = userSnap.exists ? { id: userSnap.id, ...userSnap.data() } as any : null;

  async function updateProfileAction(formData: FormData) {
    'use server';
    const dbRef = getServerDb();
    if (!dbRef) return;
    const current = (await requireRole(['parent'])).session;
    if (current.uid !== parentId) return;

    const displayName = (formData.get('display_name') as string || '').trim();
    const phone = (formData.get('phone') as string || '').trim();
    const address = (formData.get('address') as string || '').trim();
    const photoUrl = (formData.get('photo_url') as string || '').trim();
    const idCardPath = (formData.get('id_card_path') as string || '').trim();
    const idCardPrefix = `parent-kyc/${parentId}/`;
    const idCardFileName = idCardPath.slice(idCardPrefix.length);
    const validIdCardPath = !idCardPath || (
      idCardPath.startsWith(idCardPrefix) &&
      /^id-card-\d+\.[a-z0-9]+$/i.test(idCardFileName)
    );

    if (!validIdCardPath) {
      redirect('/my-profile?error=idcard');
    }

    await dbRef.collection(COLLECTIONS.USERS).doc(parentId).update({
      displayName,
      phone: phone || null,
      address: address || null,
      photoURL: photoUrl || null,
      idCardPath: idCardPath || null,
      updatedAt: FieldValue.serverTimestamp(),
    });

    redirect('/my-profile?updated=1');
  }

  return (
    <DashboardLayout
      title="โปรไฟล์ของฉัน"
      navItems={PARENT_NAV_ITEMS}
      role="parent"
      userName={user?.displayName || session.displayName || 'ผู้ปกครอง'}
    >
      <p className="mb-6 text-sm text-slate-500">
        จัดการข้อมูลส่วนตัวของคุณ — ใช้สำหรับการติดต่อและการจองเรียน
      </p>

      <div className="mb-6 max-w-2xl">
        <LineLinkCard
          initialLinked={Boolean(user?.lineUserId)}
          initialEnabled={user?.lineNotificationEnabled !== false}
        />
      </div>

      <form action={updateProfileAction} className="max-w-2xl space-y-6">
        <div className="form-card p-6 sm:p-8 space-y-5">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-pink-100 text-pink-600">
              <UserRound className="h-4 w-4" />
            </span>
            ข้อมูลส่วนตัว
          </h2>

          <ProfilePhotoUploader userId={parentId} currentPhotoURL={user?.photoURL} />

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="ชื่อ-นามสกุล"
              name="display_name"
              defaultValue={user?.displayName || ''}
              required
              placeholder="ชื่อ นามสกุล"
            />
            <Input
              label="เบอร์โทรศัพท์"
              name="phone"
              type="tel"
              defaultValue={user?.phone || ''}
              placeholder="08X-XXX-XXXX"
            />
          </div>

          <Textarea
            label="ที่อยู่"
            name="address"
            defaultValue={user?.address || ''}
            placeholder="บ้านเลขที่ หมู่ ซอย ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด รหัสไปรษณีย์"
            rows={4}
          />

          {/* Email — อ่านอย่างเดียว (ผูกกับบัญชี) */}
          <div>
            <p className="mb-1.5 text-sm font-semibold text-slate-700">อีเมล</p>
            <div className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border border-pink-100 bg-slate-50/70 px-4 py-2.5 text-sm text-slate-400">
              <Mail className="h-4 w-4" />
              {user?.email || '—'}
            </div>
            <p className="mt-1.5 flex items-center gap-1 text-xs text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5" />
              อีเมลใช้สำหรับเข้าสู่ระบบ ไม่สามารถเปลี่ยนได้
            </p>
          </div>
        </div>

        <div className="form-card p-6 sm:p-8 space-y-4">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <UserRound className="h-4 w-4" />
            </span>
            เอกสารยืนยันตัวตน
          </h2>
          <ParentIdCardUploader uid={parentId} initialPath={user?.idCardPath} />
        </div>

        <div className="responsive-actions">
          <Button type="submit" className="w-full sm:w-auto">บันทึกโปรไฟล์</Button>
          <Link href="/my-bookings" className="w-full sm:w-auto">
            <Button type="button" variant="outline" className="w-full sm:w-auto">ยกเลิก</Button>
          </Link>
        </div>
      </form>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

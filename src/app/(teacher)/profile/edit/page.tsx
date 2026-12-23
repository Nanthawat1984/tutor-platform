import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Input, Textarea } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { DashboardLayout } from '@/components/layout/dashboard';
import { TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { GraduationCap, Sparkles, FileText } from 'lucide-react';
import { getAccountAuthMethods } from '@/lib/auth/d1-identities';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { AccountLinkingPanel } from '@/components/auth/account-linking-panel';
import { LineLinkCard } from '@/components/line/line-link-card';
import { getD1TeacherProfile, updateD1TeacherProfile } from '@/lib/catalog/d1-teacher-editor';
import { getD1TeacherTaxProfile, updateD1TeacherTaxProfile } from '@/lib/tax/d1-profiles';

const TEACHING_STYLE_OPTIONS = [
  { value: 'fun', label: 'เน้นสนุก', desc: 'เรียนสนุก ไม่เครียด' },
  { value: 'exam_focused', label: 'เน้นข้อสอบ', desc: 'เน้นแนวข้อสอบ/คะแนน' },
  { value: 'concept_based', label: 'เน้นความเข้าใจ', desc: 'ปูพื้นฐาน เข้าใจแก่นแท้' },
];

function flagEnabled(value?: string): boolean {
  return ['1', 'true', 'yes', 'on'].includes((value || '').trim().toLowerCase());
}

export default async function EditProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ google?: string; updated?: string; error?: string }>;
}) {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
  const teacherId = session.uid;
  const profile = await getD1TeacherProfile(d1, teacherId);
  const taxProfile = await getD1TeacherTaxProfile(d1, teacherId);
  const lineAccount = await d1.prepare(`
    SELECT line_user_id AS lineUserId, line_notification_enabled AS lineNotificationEnabled
    FROM accounts WHERE id = ? AND role = 'teacher'
  `).bind(teacherId).first() as { lineUserId?: string | null; lineNotificationEnabled?: number } | null;

  const authMethods = await getAccountAuthMethods(d1, teacherId);
  const { env } = await import('cloudflare:workers');
  const liffId = env.LINE_LIFF_ID?.trim() || process.env.NEXT_PUBLIC_LINE_LIFF_ID?.trim() || '';
  const googleEnabled = Boolean(
    (env.GOOGLE_OAUTH_CLIENT_ID?.trim() || process.env.GOOGLE_OAUTH_CLIENT_ID?.trim())
    && (env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim()),
  );
  const notificationsConfigured = flagEnabled(env.LINE_NOTIFICATIONS_ENABLED)
    && Boolean(env.LINE_CHANNEL_ACCESS_TOKEN?.trim());
  const params = await searchParams;
  const teachingStyles = profile?.teachingStyle ? JSON.parse(profile.teachingStyle) as string[] : [];

  async function updateD1ProfileAction(formData: FormData) {
    'use server';
    const currentDb = getSessionDatabase();
    if (!currentDb) return;
    const current = await requireSessionUser();
    if (current.role !== 'teacher' || current.uid !== teacherId) return;
    const taxId = String(formData.get('tax_id') || '').replace(/\D/g, '');
    const taxAddrNo = String(formData.get('tax_addr_no') || '').trim().slice(0, 100);
    const taxSubdistrict = String(formData.get('tax_subdistrict') || '').trim().slice(0, 60);
    const taxDistrict = String(formData.get('tax_district') || '').trim().slice(0, 60);
    const taxProvince = String(formData.get('tax_province') || '').trim().slice(0, 60);
    const taxPostcode = String(formData.get('tax_postcode') || '').replace(/\D/g, '').slice(0, 5);
    const taxAddressLegacy = String(formData.get('tax_address') || '').trim().slice(0, 500);
    if (taxId && taxId.length !== 13) redirect('/profile/edit?error=taxid');
    if (taxPostcode && taxPostcode.length !== 5) redirect('/profile/edit?error=taxpostcode');
    const taxAddressParts = [taxAddrNo, taxSubdistrict ? `แขวง/ตำบล${taxSubdistrict}` : '', taxDistrict ? `เขต/อำเภอ${taxDistrict}` : '', taxProvince, taxPostcode].filter(Boolean);
    const taxAddress = taxAddressParts.length > 0 ? taxAddressParts.join(' ') : taxAddressLegacy;
    const result = await updateD1TeacherProfile(currentDb, {
      teacherId: current.uid,
      displayName: String(formData.get('display_name') || ''),
      bio: String(formData.get('bio') || '').trim() || null,
      education: String(formData.get('education') || '').trim() || null,
      experienceYears: Number(formData.get('experience_years') || 0),
      teachingStyle: formData.getAll('teaching_style').map(String),
    });
    if (!result.ok) redirect('/profile/edit?error=invalid');
    const taxResult = await updateD1TeacherTaxProfile(currentDb, {
      actorId: current.uid,
      teacherId: current.uid,
      taxId: taxId || null,
      taxAddress: taxAddress || null,
      taxAddrNo: taxAddrNo || null,
      taxSubdistrict: taxSubdistrict || null,
      taxDistrict: taxDistrict || null,
      taxProvince: taxProvince || null,
      taxPostcode: taxPostcode || null,
    });
    if (!taxResult.ok) redirect('/profile/edit?error=invalid');
    redirect('/profile/edit?updated=1');
  }

  return (
    <DashboardLayout title="แก้ไขโปรไฟล์" navItems={TEACHER_NAV_ITEMS} role="teacher" userName={session.displayName || 'คุณครู'}>
      <p className="mb-6 text-sm text-slate-500">ข้อมูลนี้จะแสดงบนโปรไฟล์สาธารณะหลังทีมงานอนุมัติ โปรไฟล์และคอร์สถูกเก็บใน Cloudflare D1</p>
      <div className="mb-6 max-w-2xl">
        <AccountLinkingPanel
          initialMethods={authMethods}
          googleEnabled={googleEnabled}
          notificationsConfigured={notificationsConfigured}
          liffId={liffId}
          returnTo="/profile/edit"
          googleStatus={params.google}
        >
          <LineLinkCard
            authMode="d1"
            liffIdOverride={liffId}
            initialLinked={Boolean(lineAccount?.lineUserId || authMethods.lineLinked)}
            initialEnabled={lineAccount?.lineNotificationEnabled === 1 || authMethods.lineNotificationEnabled}
            handoffPath="/profile/edit"
            notificationsConfigured={notificationsConfigured}
          />
        </AccountLinkingPanel>
      </div>
      <form action={updateD1ProfileAction} className="max-w-3xl space-y-6">
        <div className="form-card space-y-5 p-6 sm:p-8">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><GraduationCap className="h-5 w-5 text-pink-600" />ข้อมูลทั่วไป</h2>
          <Input label="ชื่อ-นามสกุล" name="display_name" defaultValue={profile?.displayName || session.displayName} required maxLength={120} />
          <Input label="ประสบการณ์สอน (ปี)" name="experience_years" type="number" min="0" max="60" defaultValue={String(profile?.experienceYears || 0)} />
          <Input label="การศึกษา" name="education" defaultValue={profile?.education || ''} placeholder="เช่น คณะวิศวกรรมศาสตร์ จุฬาฯ" />
          <Textarea label="แนะนำตัวเอง (bio)" name="bio" defaultValue={profile?.bio || ''} placeholder="เล่าถึงตัวคุณ ประสบการณ์สอน และวิชาที่ถนัด" />
        </div>
        <div className="form-card space-y-4 p-6 sm:p-8">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><Sparkles className="h-5 w-5 text-pink-600" />รูปแบบการสอน</h2>
          <p className="text-sm text-slate-500">เลือกได้มากกว่า 1 แบบ</p>
          <div className="grid gap-3 sm:grid-cols-3">{TEACHING_STYLE_OPTIONS.map((style) => <label key={style.value} className="relative flex cursor-pointer flex-col gap-1 rounded-xl border-2 border-pink-100 bg-white/70 p-4 has-[:checked]:border-pink-500 has-[:checked]:bg-pink-50"><input type="checkbox" name="teaching_style" value={style.value} defaultChecked={teachingStyles.includes(style.value)} className="sr-only" /><p className="font-bold text-slate-800">{style.label}</p><p className="text-xs text-slate-500">{style.desc}</p></label>)}</div>
        </div>
        <div className="form-card space-y-4 p-6 sm:p-8">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><FileText className="h-5 w-5 text-pink-600" />ข้อมูลสำหรับเอกสารภาษี</h2>
          <p className="text-xs text-slate-500">ข้อมูลนี้เก็บแยกจากโปรไฟล์สาธารณะ และใช้กับเอกสารภาษีของคุณเท่านั้น</p>
          <Input label="เลขประจำตัวผู้เสียภาษี (13 หลัก)" name="tax_id" defaultValue={taxProfile?.taxId || ''} inputMode="numeric" maxLength={13} />
          <Input label="บ้านเลขที่ หมู่ ซอย ถนน" name="tax_addr_no" defaultValue={taxProfile?.taxAddrNo || ''} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="แขวง/ตำบล" name="tax_subdistrict" defaultValue={taxProfile?.taxSubdistrict || ''} />
            <Input label="เขต/อำเภอ" name="tax_district" defaultValue={taxProfile?.taxDistrict || ''} />
            <Input label="จังหวัด" name="tax_province" defaultValue={taxProfile?.taxProvince || ''} />
            <Input label="รหัสไปรษณีย์ (5 หลัก)" name="tax_postcode" defaultValue={taxProfile?.taxPostcode || ''} inputMode="numeric" maxLength={5} />
          </div>
          <Textarea label="ที่อยู่ (แบบเดิม หากยังไม่ได้แยกส่วน)" name="tax_address" defaultValue={taxProfile?.taxAddress && !(taxProfile.taxAddrNo || taxProfile.taxProvince) ? taxProfile.taxAddress : ''} rows={2} maxLength={500} />
        </div>
        <div className="responsive-actions"><Button type="submit" className="w-full sm:w-auto">บันทึกโปรไฟล์</Button><Link href="/dashboard" className="w-full sm:w-auto"><Button type="button" variant="outline" className="w-full sm:w-auto">ยกเลิก</Button></Link></div>
      </form>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

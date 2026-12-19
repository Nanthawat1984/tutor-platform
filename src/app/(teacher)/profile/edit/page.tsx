import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Input, Textarea } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { DashboardLayout } from '@/components/layout/dashboard';
import { TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { GraduationCap, Video, Sparkles, FileText } from 'lucide-react';
import { ProfilePhotoUploader } from '@/components/teacher/profile-photo-uploader';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { LineLinkCard } from '@/components/line/line-link-card';
import { getD1TeacherProfile, updateD1TeacherProfile } from '@/lib/catalog/d1-teacher-editor';
import { getD1TeacherTaxProfile, updateD1TeacherTaxProfile } from '@/lib/tax/d1-profiles';

const TEACHING_STYLE_OPTIONS = [
  { value: 'fun', label: 'เน้นสนุก', desc: 'เรียนสนุก ไม่เครียด' },
  { value: 'exam_focused', label: 'เน้นข้อสอบ', desc: 'เน้นแนวข้อสอบ/คะแนน' },
  { value: 'concept_based', label: 'เน้นความเข้าใจ', desc: 'ปูพื้นฐาน เข้าใจแก่นแท้' },
];

export default async function EditProfilePage() {
  const session = await requireSessionUser();
  const teacherId = session.uid;
  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
    const profile = await getD1TeacherProfile(d1, teacherId);
    const taxProfile = await getD1TeacherTaxProfile(d1, teacherId);
    const lineAccount = await d1.prepare(`
      SELECT line_user_id AS lineUserId, line_notification_enabled AS lineNotificationEnabled
      FROM accounts WHERE id = ? AND role = 'teacher'
    `).bind(teacherId).first() as { lineUserId?: string | null; lineNotificationEnabled?: number } | null;
    const { env } = await import('cloudflare:workers');
    const teachingStyles = profile?.teachingStyle ? JSON.parse(profile.teachingStyle) as string[] : [];
    async function updateD1ProfileAction(formData: FormData) {
      'use server';
      const current = await requireSessionUser();
      const currentDb = getSessionDatabase();
      if (!currentDb || current.role !== 'teacher' || current.uid !== teacherId) return;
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
          <LineLinkCard
            authMode="d1"
            liffIdOverride={env.LINE_LIFF_ID}
            initialLinked={Boolean(lineAccount?.lineUserId)}
            initialEnabled={lineAccount?.lineNotificationEnabled === 1}
            handoffPath="/profile/edit"
          />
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
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { FieldValue } = await import('firebase-admin/firestore');
  const { requireRole } = await import('@/lib/auth/guards');
  const db = getServerDb();
  if (!db) return redirect('/login');

  const teacherSnap = await db.collection(COLLECTIONS.TEACHERS).doc(teacherId).get();
  const teacher = teacherSnap.exists ? { id: teacherSnap.id, ...teacherSnap.data() } as any : null;

  const userSnap = await db.collection(COLLECTIONS.USERS).doc(teacherId).get();
  const user = userSnap.exists ? { id: userSnap.id, ...userSnap.data() } as any : null;

  const teachingStyles: string[] = teacher?.teachingStyle ?? [];

  async function updateProfileAction(formData: FormData) {
    'use server';
    const dbRef = getServerDb();
    if (!dbRef) return;
    const current = (await requireRole(['teacher'])).session;
    if (current.uid !== teacherId) return;

    const teachingStyle = formData.getAll('teaching_style').map(String);
    const experienceYears = parseInt(formData.get('experience_years') as string) || 0;

    await dbRef.collection(COLLECTIONS.TEACHERS).doc(teacherId).set({
      uid: teacherId,
      bio: formData.get('bio') as string || null,
      education: formData.get('education') as string || null,
      videoIntroURL: formData.get('video_intro_url') as string || null,
      experienceYears,
      teachingStyle,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    const displayName = (formData.get('display_name') as string || '').trim();
    const photoUrl = (formData.get('photo_url') as string || '').trim();
    const taxId = (formData.get('tax_id') as string || '').replace(/\D/g, '');
    // ที่อยู่แยกส่วนตามแบบราชการ (เลขที่/หมู่/ถนน + ตำบล/อำเภอ/จังหวัด/รหัส)
    // เก็บ taxAddress เดิมไว้เพื่อ backward-compat กับเอกสารที่ออกไปแล้ว
    const taxAddrNo = (formData.get('tax_addr_no') as string || '').trim().slice(0, 100);
    const taxSubdistrict = (formData.get('tax_subdistrict') as string || '').trim().slice(0, 60);
    const taxDistrict = (formData.get('tax_district') as string || '').trim().slice(0, 60);
    const taxProvince = (formData.get('tax_province') as string || '').trim().slice(0, 60);
    const taxPostcode = (formData.get('tax_postcode') as string || '').replace(/\D/g, '').slice(0, 5);
    const taxAddressLegacy = (formData.get('tax_address') as string || '').trim();

    if (taxId && taxId.length !== 13) {
      redirect('/profile/edit?error=taxid');
    }
    if (taxPostcode && taxPostcode.length !== 5) {
      redirect('/profile/edit?error=taxpostcode');
    }

    const taxAddressParts = [taxAddrNo, taxSubdistrict ? `แขวง/ตำบล${taxSubdistrict}` : '', taxDistrict ? `เขต/อำเภอ${taxDistrict}` : '', taxProvince, taxPostcode].filter(Boolean);
    const taxAddress = taxAddressParts.length > 0 ? taxAddressParts.join(' ') : taxAddressLegacy;

    const userUpdates: Record<string, unknown> = {
      // photo_url สะท้อนสถานะปัจจุบันเสมอ (อัปโหลดใหม่ = URL, ลบรูป = ว่าง → ลบ photoURL)
      photoURL: photoUrl || null,
      taxId: taxId || null,          // เลขประจำตัวผู้เสียภาษี (13 หลัก) — ใช้ทำ 50 ทวิ
      taxAddress: taxAddress || null, // ที่อยู่รวม (ประกอบจากส่วนย่อย) — ใช้พิมพ์บน 50 ทวิ
      taxAddrNo: taxAddrNo || null,
      taxSubdistrict: taxSubdistrict || null,
      taxDistrict: taxDistrict || null,
      taxProvince: taxProvince || null,
      taxPostcode: taxPostcode || null,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (displayName) userUpdates.displayName = displayName;

    await dbRef.collection(COLLECTIONS.USERS).doc(teacherId).update(userUpdates);

    redirect('/dashboard?profile=updated');
  }

  return (
    <DashboardLayout
      title="แก้ไขโปรไฟล์"
      navItems={TEACHER_NAV_ITEMS}
      role="teacher"
      userName={session.displayName || 'คุณครู'}
    >
      <p className="mb-6 text-sm text-slate-500">
        ข้อมูลนี้จะแสดงบนโปรไฟล์สาธารณะของคุณ ({`/teachers/${teacherId}`})
      </p>

      <div className="mb-6">
        <LineLinkCard
          initialLinked={Boolean(user?.lineUserId)}
          initialEnabled={user?.lineNotificationEnabled !== false}
          handoffPath="/profile/edit"
        />
      </div>

      <form action={updateProfileAction} className="space-y-6">
        <div className="form-card p-6 sm:p-8 space-y-5">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-pink-100 text-pink-600">
              <GraduationCap className="h-4 w-4" />
            </span>
            ข้อมูลทั่วไป
          </h2>

          <ProfilePhotoUploader userId={teacherId} currentPhotoURL={user?.photoURL} />

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="ชื่อ-นามสกุล"
              name="display_name"
              defaultValue={user?.displayName || ''}
              placeholder="ชื่อ นามสกุล"
            />
            <Input
              label="ประสบการณ์สอน (ปี)"
              name="experience_years"
              type="number"
              min="0"
              max="60"
              defaultValue={teacher?.experienceYears ?? 0}
            />
          </div>

          <Input
            label="การศึกษา"
            name="education"
            defaultValue={teacher?.education || ''}
            placeholder="เช่น คณะวิศวกรรมศาสตร์ จุฬาฯ"
          />

          <Textarea
            label="แนะนำตัวเอง (bio)"
            name="bio"
            defaultValue={teacher?.bio || ''}
            placeholder="เล่าถึงตัวคุณ ประสบการณ์สอน วิชาที่ถนัด ฯลฯ"
            helperText="จะแสดงบนโปรไฟล์สาธารณะของคุณ"
          />

          <Input
            label="ลิงก์วิดีโอแนะนำตัว (YouTube)"
            name="video_intro_url"
            type="url"
            defaultValue={teacher?.videoIntroURL || ''}
            placeholder="https://youtube.com/..."
            leftIcon={<Video className="h-4 w-4" />}
          />
        </div>

        <div className="form-card p-6 sm:p-8 space-y-4">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-pink-100 text-pink-600">
              <Sparkles className="h-4 w-4" />
            </span>
            รูปแบบการสอน
          </h2>
          <p className="text-sm text-slate-500">เลือกได้มากกว่า 1 แบบ</p>

          <div className="grid gap-3 sm:grid-cols-3">
            {TEACHING_STYLE_OPTIONS.map((style) => (
              <label
                key={style.value}
                className="relative flex cursor-pointer flex-col gap-1 rounded-xl border-2 border-pink-100 bg-white/70 p-4 transition-all has-[:checked]:border-pink-500 has-[:checked]:bg-pink-50 hover:border-pink-300"
              >
                <input
                  type="checkbox"
                  name="teaching_style"
                  value={style.value}
                  defaultChecked={teachingStyles.includes(style.value)}
                  className="sr-only"
                />
                <p className="font-bold text-slate-800">{style.label}</p>
                <p className="text-xs text-slate-500">{style.desc}</p>
                <div className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full border-2 border-pink-200 bg-white transition-all [label:has(:checked)_&]:border-pink-500">
                  <div className="h-2.5 w-2.5 rounded-full bg-pink-500 opacity-0 [label:has(:checked)_&]:opacity-100" />
                </div>
              </label>
            ))}
          </div>
        </div>

        <div className="form-card p-6 sm:p-8 space-y-4">
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-100 text-emerald-600">
              <FileText className="h-4 w-4" />
            </span>
            ข้อมูลสำหรับออกเอกสารภาษี (50 ทวิ)
          </h2>
          <p className="text-sm text-slate-500">
            ใช้พิมพ์บนหนังสือรับรองการหักภาษี ณ ที่จ่าย (50 ทวิ) — ไม่แสดงบนโปรไฟล์สาธารณะ
          </p>
          <Input
            label="เลขประจำตัวผู้เสียภาษี / เลขบัตรประชาชน (13 หลัก)"
            name="tax_id"
            defaultValue={user?.taxId || ''}
            placeholder="X XXXX XXXXX XX X"
            inputMode="numeric"
            maxLength={17}
          />
          <Textarea
            label="ที่อยู่ตามบัตรประชาชน (แบบเดิม — ถ้ากรอกแยกส่วนด้านล่างจะใช้ส่วนนั้นแทน)"
            name="tax_address"
            defaultValue={user?.taxAddress && !(user?.taxAddrNo || user?.taxProvince) ? user.taxAddress : ''}
            placeholder="บ้านเลขที่ หมู่ ซอย ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด รหัสไปรษณีย์"
            rows={2}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="บ้านเลขที่ หมู่ ซอย ถนน"
              name="tax_addr_no"
              defaultValue={user?.taxAddrNo || ''}
              placeholder="เช่น 123/45 ซ.สุขุมวิท 20 ถ.สุขุมวิท"
            />
            <Input
              label="รหัสไปรษณีย์ (5 หลัก)"
              name="tax_postcode"
              defaultValue={user?.taxPostcode || ''}
              placeholder="เช่น 10110"
              inputMode="numeric"
              maxLength={5}
            />
            <Input
              label="แขวง/ตำบล"
              name="tax_subdistrict"
              defaultValue={user?.taxSubdistrict || ''}
              placeholder="เช่น คลองเตย"
            />
            <Input
              label="เขต/อำเภอ"
              name="tax_district"
              defaultValue={user?.taxDistrict || ''}
              placeholder="เช่น คลองเตย"
            />
            <Input
              label="จังหวัด"
              name="tax_province"
              defaultValue={user?.taxProvince || ''}
              placeholder="เช่น กรุงเทพมหานคร"
            />
          </div>
        </div>

        <div className="responsive-actions">
          <Button type="submit" className="w-full sm:w-auto">บันทึกโปรไฟล์</Button>
          <Link href="/dashboard" className="w-full sm:w-auto">
            <Button type="button" variant="outline" className="w-full sm:w-auto">ยกเลิก</Button>
          </Link>
        </div>
      </form>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

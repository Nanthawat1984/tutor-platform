import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { DashboardLayout } from '@/components/layout/dashboard';
import { ADMIN_NAV_ITEMS } from '@/components/layout/nav';
import { requireAdmin } from '@/lib/auth/guards';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { requireSessionUser } from '@/lib/auth/session';
import { getD1CompanyProfile, updateD1CompanyProfile } from '@/lib/tax/d1-profiles';

type CompanyFormValues = {
  name?: string | null;
  taxId?: string | null;
  address?: string | null;
  branch?: string | null;
  addrNo?: string | null;
  subdistrict?: string | null;
  district?: string | null;
  province?: string | null;
  postcode?: string | null;
};
type CompanyAction = (formData: FormData) => Promise<void>;

function companyAddress(formData: FormData) {
  const addrNo = String(formData.get('addrNo') || '').trim().slice(0, 100);
  const subdistrict = String(formData.get('subdistrict') || '').trim().slice(0, 60);
  const district = String(formData.get('district') || '').trim().slice(0, 60);
  const province = String(formData.get('province') || '').trim().slice(0, 60);
  const postcode = String(formData.get('postcode') || '').replace(/\D/g, '').slice(0, 5);
  const addressLegacy = String(formData.get('address') || '').trim().slice(0, 300);
  const parts = [addrNo, subdistrict ? `แขวง/ตำบล${subdistrict}` : '', district ? `เขต/อำเภอ${district}` : '', province, postcode].filter(Boolean);
  return { addrNo, subdistrict, district, province, postcode, address: parts.length ? parts.join(' ') : addressLegacy };
}

async function saveD1CompanyAction(formData: FormData) {
  'use server';
  const session = await requireSessionUser();
  const db = getSessionDatabase();
  if (!db || session.role !== 'admin') redirect('/admin/company?error=forbidden');
  const name = String(formData.get('name') || '').trim().slice(0, 120);
  const taxIdValue = String(formData.get('taxId') || '').replace(/\D/g, '').slice(0, 13);
  const branch = String(formData.get('branch') || '').trim().slice(0, 60) || 'สำนักงานใหญ่';
  const address = companyAddress(formData);
  const result = await updateD1CompanyProfile(db, {
    adminId: session.uid,
    name,
    taxId: taxIdValue || null,
    address: address.address || null,
    branch,
    addrNo: address.addrNo || null,
    subdistrict: address.subdistrict || null,
    district: address.district || null,
    province: address.province || null,
    postcode: address.postcode || null,
  });
  redirect(result.ok ? '/admin/company?saved=1' : '/admin/company?error=invalid');
}

async function saveFirebaseCompanyAction(formData: FormData) {
  'use server';
  const { requireAdmin: requireFirebaseAdmin } = await import('@/lib/auth/guards');
  const { db, session: admin } = await requireFirebaseAdmin();
  const name = String(formData.get('name') || '').trim().slice(0, 120);
  const taxId = String(formData.get('taxId') || '').replace(/\D/g, '').slice(0, 13);
  const branch = String(formData.get('branch') || '').trim().slice(0, 60) || 'สำนักงานใหญ่';
  const address = companyAddress(formData);
  if (!name || (taxId && taxId.length !== 13) || (address.postcode && address.postcode.length !== 5)) {
    redirect('/admin/company?error=invalid');
  }
  const { FieldValue } = await import('firebase-admin/firestore');
  const { logEvent } = await import('@/lib/log');
  await db!.collection('settings').doc('company').set({
    name, taxId: taxId || null, address: address.address || null, branch,
    addrNo: address.addrNo || null, subdistrict: address.subdistrict || null, district: address.district || null,
    province: address.province || null, postcode: address.postcode || null,
    updatedBy: admin.uid,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  logEvent('info', 'company_settings_updated', {});
  redirect('/admin/company?saved=1');
}

function CompanyForm({
  values,
  action,
  userName,
  saved,
  error,
}: {
  values: CompanyFormValues;
  action: CompanyAction;
  userName: string;
  saved: boolean;
  error?: string;
}) {
  return (
    <DashboardLayout title="ข้อมูลบริษัท (สำหรับเอกสารภาษี)" navItems={ADMIN_NAV_ITEMS} role="admin" userName={userName}>
      <div className="mb-6"><Link href="/admin/dashboard" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-pink-700"><ArrowLeft className="h-4 w-4" />กลับไปแดชบอร์ดแอดมิน</Link></div>
      {saved && <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">บันทึกข้อมูลบริษัทแล้ว</p>}
      {error && <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">ข้อมูลไม่ถูกต้อง กรุณาตรวจเลขภาษีและรหัสไปรษณีย์</p>}
      <form action={action} className="max-w-xl space-y-4 rounded-2xl border border-slate-200 bg-white p-6">
        <div><label className="mb-1 block text-xs font-bold text-slate-600">ชื่อบริษัท/ผู้หักภาษี</label><input name="name" defaultValue={values.name || ''} required maxLength={120} className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></div>
        <div><label className="mb-1 block text-xs font-bold text-slate-600">เลขประจำตัวผู้เสียภาษี (13 หลัก)</label><input name="taxId" defaultValue={values.taxId || ''} inputMode="numeric" maxLength={13} className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm" /></div>
        <div><label className="mb-1 block text-xs font-bold text-slate-600">ที่อยู่ (แบบเดิม — ถ้ากรอกแยกส่วนจะใช้ส่วนนั้นแทน)</label><textarea name="address" defaultValue={values.address && !(values.addrNo || values.province) ? values.address : ''} rows={2} maxLength={300} className="min-h-[60px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><label className="mb-1 block text-xs font-bold text-slate-600">บ้านเลขที่ หมู่ ซอย ถนน</label><input name="addrNo" defaultValue={values.addrNo || ''} maxLength={100} className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></div>
          <div><label className="mb-1 block text-xs font-bold text-slate-600">แขวง/ตำบล</label><input name="subdistrict" defaultValue={values.subdistrict || ''} maxLength={60} className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></div>
          <div><label className="mb-1 block text-xs font-bold text-slate-600">เขต/อำเภอ</label><input name="district" defaultValue={values.district || ''} maxLength={60} className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></div>
          <div><label className="mb-1 block text-xs font-bold text-slate-600">จังหวัด</label><input name="province" defaultValue={values.province || ''} maxLength={60} className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></div>
          <div><label className="mb-1 block text-xs font-bold text-slate-600">รหัสไปรษณีย์ (5 หลัก)</label><input name="postcode" defaultValue={values.postcode || ''} inputMode="numeric" maxLength={5} className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></div>
        </div>
        <div><label className="mb-1 block text-xs font-bold text-slate-600">สาขา</label><input name="branch" defaultValue={values.branch || 'สำนักงานใหญ่'} maxLength={60} className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></div>
        <button type="submit" className="min-h-[44px] rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-slate-700">บันทึก</button>
        <p className="text-[11px] text-slate-400">ใช้พิมพ์บน 50 ทวิและ ภ.ง.ด.53; หากยังไม่ได้ตั้งเลขผู้เสียภาษี ใบรับรองจะแสดงเป็นฉบับร่าง</p>
      </form>
    </DashboardLayout>
  );
}

export default async function AdminCompanyPage({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const params = await searchParams;
  const d1 = getSessionDatabase();
  if (d1) {
    const session = await requireSessionUser();
    if (session.role !== 'admin') redirect(session.role === 'parent' ? '/my-bookings' : '/dashboard');
    return <CompanyForm values={await getD1CompanyProfile(d1)} action={saveD1CompanyAction} userName={session.displayName || 'Admin'} saved={params.saved === '1'} error={params.error} />;
  }
  const { db, session } = await requireAdmin();
  if (!db) return redirect('/login');
  const snap = await db.collection('settings').doc('company').get();
  const settings = snap.exists ? snap.data() as CompanyFormValues : {};
  return <CompanyForm values={settings} action={saveFirebaseCompanyAction} userName={session.displayName || 'Admin'} saved={params.saved === '1'} error={params.error} />;
}

export const dynamic = 'force-dynamic';

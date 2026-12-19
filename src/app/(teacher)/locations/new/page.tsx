import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, MapPin } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DashboardLayout } from '@/components/layout/dashboard';
import { TEACHER_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import LocationPicker from '@/components/teacher/location-picker';
import { createD1TeacherLocation } from '@/lib/catalog/d1-locations';

export default async function NewLocationPage() {
  const session = await requireSessionUser();
  const teacherId = session.uid;
  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'teacher') redirect(session.role === 'parent' ? '/my-bookings' : '/admin/dashboard');
    async function createD1LocationAction(formData: FormData) {
      'use server';
      const current = await requireSessionUser();
      const currentDb = getSessionDatabase();
      if (!currentDb || current.role !== 'teacher' || current.uid !== teacherId) return;
      const parseNumber = (value: FormDataEntryValue | null) => { const number = Number(value || ''); return Number.isFinite(number) ? number : null; };
      const result = await createD1TeacherLocation(currentDb, { teacherId: current.uid, name: String(formData.get('location_name') || ''), address: String(formData.get('location_address') || '').trim() || null, subdistrict: String(formData.get('location_subdistrict') || '').trim() || null, district: String(formData.get('location_district') || '').trim() || null, province: String(formData.get('location_province') || '').trim() || null, postalCode: String(formData.get('location_postal_code') || '').trim() || null, latitude: parseNumber(formData.get('location_latitude')), longitude: parseNumber(formData.get('location_longitude')), isOnline: formData.get('is_online') === 'on' });
      if (!result.ok) redirect(`/locations/new?error=${encodeURIComponent(result.error)}`);
      redirect('/locations?added=1');
    }
    return <DashboardLayout title="เพิ่มสถานที่สอน" navItems={TEACHER_NAV_ITEMS} role="teacher" userName={session.displayName || 'คุณครู'}><Link href="/locations" className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-pink-600 hover:underline"><ArrowLeft className="h-4 w-4" />กลับไปสถานที่สอน</Link><Card className="p-6 sm:p-8"><div className="mb-6 flex items-center gap-2"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-pink-100 text-pink-600"><MapPin className="h-5 w-5" /></span><div><h2 className="text-lg font-bold text-slate-900">ข้อมูลสถานที่สอน</h2><p className="text-sm text-slate-500">ข้อมูลจะถูกเก็บใน Cloudflare D1</p></div></div><form action={createD1LocationAction} className="space-y-4"><input name="location_name" required maxLength={120} placeholder="ชื่อสถานที่ เช่น สถาบันกวดวิชา" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /><input name="location_address" placeholder="ที่อยู่" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /><div className="grid gap-3 sm:grid-cols-2"><input name="location_subdistrict" placeholder="แขวง/ตำบล" className="rounded-xl border border-slate-200 px-3 py-2 text-sm" /><input name="location_district" placeholder="เขต/อำเภอ" className="rounded-xl border border-slate-200 px-3 py-2 text-sm" /><input name="location_province" placeholder="จังหวัด" className="rounded-xl border border-slate-200 px-3 py-2 text-sm" /><input name="location_postal_code" placeholder="รหัสไปรษณีย์" className="rounded-xl border border-slate-200 px-3 py-2 text-sm" /><input name="location_latitude" type="number" step="any" placeholder="Latitude (ไม่บังคับ)" className="rounded-xl border border-slate-200 px-3 py-2 text-sm" /><input name="location_longitude" type="number" step="any" placeholder="Longitude (ไม่บังคับ)" className="rounded-xl border border-slate-200 px-3 py-2 text-sm" /></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="is_online" />สถานที่นี้เป็นการสอนออนไลน์</label><div className="flex flex-col gap-2 border-t border-pink-100/70 pt-4 sm:flex-row sm:justify-end"><Link href="/locations" className="w-full sm:w-auto"><Button type="button" variant="outline" className="w-full sm:w-auto">ยกเลิก</Button></Link><Button type="submit" className="w-full sm:w-auto">บันทึกสถานที่สอน</Button></div></form></Card></DashboardLayout>;
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { FieldValue } = await import('firebase-admin/firestore');
  const { requireRole } = await import('@/lib/auth/guards');

  async function createCenterAction(formData: FormData) {
    'use server';
    const dbRef = getServerDb();
    if (!dbRef) return;
    const current = (await requireRole(['teacher'])).session;
    if (current.uid !== teacherId) return;

    const parseNum = (v: FormDataEntryValue | null) => {
      const n = parseFloat(String(v || ''));
      return Number.isFinite(n) ? n : null;
    };

    await dbRef.collection(COLLECTIONS.CENTERS).add({
      teacherId,
      name: (formData.get('location_name') as string) || 'สถานที่สอน',
      address: (formData.get('location_address') as string) || '',
      subdistrict: (formData.get('location_subdistrict') as string) || '',
      district: (formData.get('location_district') as string) || '',
      province: (formData.get('location_province') as string) || '',
      postalCode: (formData.get('location_postal_code') as string) || '',
      latitude: parseNum(formData.get('location_latitude')),
      longitude: parseNum(formData.get('location_longitude')),
      isOnline: false,
      isActive: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    redirect('/locations?added=1');
  }

  return (
    <DashboardLayout
      title="เพิ่มสถานที่สอน"
      navItems={TEACHER_NAV_ITEMS}
      role="teacher"
      userName={session.displayName || 'คุณครู'}
    >
      <Link href="/locations" className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-pink-600 hover:underline">
        <ArrowLeft className="h-4 w-4" /> กลับไปสถานที่สอน
      </Link>

      <Card className="p-6 sm:p-8">
        <div className="mb-6 flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-pink-100 text-pink-600">
            <MapPin className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-lg font-bold text-slate-900">ข้อมูลสถานที่สอน</h2>
            <p className="text-sm text-slate-500">ค้นหาที่อยู่จากแผนที่ หรือกรอกด้วยตนเอง</p>
          </div>
        </div>

        <form action={createCenterAction} className="space-y-6">
          <LocationPicker namePrefix="location" />
          <div className="flex flex-col gap-2 border-t border-pink-100/70 pt-4 sm:flex-row sm:justify-end">
            <Link href="/locations" className="w-full sm:w-auto">
              <Button type="button" variant="outline" className="w-full sm:w-auto">ยกเลิก</Button>
            </Link>
            <Button type="submit" className="w-full sm:w-auto">บันทึกสถานที่สอน</Button>
          </div>
        </form>
      </Card>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

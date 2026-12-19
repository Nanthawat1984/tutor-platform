import { redirect } from 'next/navigation';
import { DashboardLayout } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1DeletionRequest, requestD1Deletion } from '@/lib/auth/d1-pdpa';

// GET /my-profile/data — PDPA self-service page: download my data (JSON)
// or request deletion. Deletion is a request reviewed by admin (not instant)
// to protect escrow/payment integrity.
export default async function MyDataPage({ searchParams }: { searchParams?: Promise<{ requested?: string }> }) {
  const session = await requireSessionUser();
  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'parent') redirect('/dashboard');
    const request = await getD1DeletionRequest(d1, session.uid);
    const params = searchParams ? await searchParams : {};
    async function requestD1DeletionAction() {
      'use server';
      const current = await requireSessionUser();
      const currentDb = getSessionDatabase();
      if (!currentDb || current.role !== 'parent' || current.uid !== session.uid) return;
      await requestD1Deletion(currentDb, current.uid);
      redirect('/my-profile/data?requested=1');
    }
    return <DashboardLayout title="ข้อมูลของฉัน (PDPA)" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}><div className="max-w-xl space-y-4">{params.requested === '1' && <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">บันทึกคำขอลบข้อมูลแล้ว ทีมงานจะตรวจสอบก่อนดำเนินการ</p>}<div className="rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-bold text-slate-900">ขอสำเนาข้อมูล</h2><p className="mt-1 text-sm text-slate-500">ดาวน์โหลดโปรไฟล์ นักเรียน การจอง การชำระเงิน รีวิว รายงานผลการเรียน และการแจ้งเตือนของคุณเป็น JSON</p><a href="/api/me/export" className="mt-3 inline-flex min-h-[44px] items-center rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-slate-700">ดาวน์โหลดข้อมูลของฉัน</a></div><div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-5"><h2 className="font-bold text-slate-900">ขอลบข้อมูล</h2><p className="mt-1 text-sm text-slate-600">การลบเป็นคำขอให้แอดมินตรวจสอบก่อน ไม่ลบอัตโนมัติ เพื่อป้องกันยอดเงินค้างใน escrow และรักษา audit trail</p>{request && <p className="mt-2 text-xs font-semibold text-slate-600">สถานะล่าสุด: {String(request.status)}</p>}{(!request || (request.status !== 'requested' && request.status !== 'approved')) && <form action={requestD1DeletionAction}><button type="submit" className="mt-3 inline-flex min-h-[44px] items-center rounded-xl border-2 border-rose-300 bg-white px-5 py-2.5 text-sm font-bold text-rose-700 hover:bg-rose-50">ส่งคำขอลบข้อมูล</button></form>}</div></div></DashboardLayout>;
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const { requireRole } = await import('@/lib/auth/guards');
  const db = getServerDb();
  if (!db) return redirect('/login');
  await requireRole(['parent']);

  async function requestDeletion() {
    'use server';
    const dbRef = getServerDb();
    if (!dbRef) return;
    const current = (await requireRole(['parent'])).session;
    const { FieldValue } = await import('firebase-admin/firestore');
    await dbRef.collection('deletionRequests').add({
      uid: current.uid,
      email: current.email,
      status: 'requested',
      createdAt: FieldValue.serverTimestamp(),
    });
    try {
      const { logEvent } = await import('@/lib/log');
      logEvent('info', 'pdpa_deletion_requested', {});
    } catch { /* ignore */ }
    redirect('/my-profile/data?requested=1');
  }

  return (
    <DashboardLayout
      title="ข้อมูลของฉัน (PDPA)"
      navItems={PARENT_NAV_ITEMS}
      role="parent"
      userName={session.displayName || 'ผู้ปกครอง'}
    >
      <div className="max-w-xl space-y-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-bold text-slate-900">ขอสำเนาข้อมูล</h2>
          <p className="mt-1 text-sm text-slate-500">ดาวน์โหลดโปรไฟล์ นักเรียน การจอง รีวิว และการแจ้งเตือนของคุณเป็น JSON</p>
          <a
            href="/api/me/export"
            className="mt-3 inline-flex min-h-[44px] items-center rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-slate-700"
          >
            ดาวน์โหลดข้อมูลของฉัน
          </a>
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-5">
          <h2 className="font-bold text-slate-900">ขอลบข้อมูล</h2>
          <p className="mt-1 text-sm text-slate-600">
            การลบเป็นคำขอให้แอดมินตรวจสอบก่อน (ไม่ลบอัตโนมัติ) เพื่อป้องกันยอดเงินค้างใน escrow
            แอดมินจะติดต่อกลับภายใน 30 วัน
          </p>
          <form action={requestDeletion}>
            <button type="submit" className="mt-3 inline-flex min-h-[44px] items-center rounded-xl border-2 border-rose-300 bg-white px-5 py-2.5 text-sm font-bold text-rose-700 hover:bg-rose-50">
              ส่งคำขอลบข้อมูล
            </button>
          </form>
        </div>
      </div>
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

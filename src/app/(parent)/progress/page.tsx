import { redirect } from 'next/navigation';
import { formatDate } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { DashboardLayout, EmptyState } from '@/components/layout/dashboard';
import { PARENT_NAV_ITEMS } from '@/components/layout/nav';
import { BarChart3, GraduationCap } from 'lucide-react';
import { requireSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import PrintButton from '@/components/teacher/print-button';
import { listD1ParentReports } from '@/lib/catalog/d1-learning';

export default async function ProgressPage() {
  const session = await requireSessionUser();
  const parentId = session.uid;
  const d1 = getSessionDatabase();
  if (d1) {
    if (session.role !== 'parent') redirect('/dashboard');
    const reports = await listD1ParentReports(d1, parentId);
    const byStudent = reports.reduce<Record<string, Array<Record<string, unknown>>>>((groups, report) => {
      const name = String(report.studentName || 'ไม่ระบุ');
      (groups[name] ||= []).push(report);
      return groups;
    }, {});
    return <DashboardLayout title="ผลการเรียน" navItems={PARENT_NAV_ITEMS} role="parent" userName={session.displayName || 'ผู้ปกครอง'}><div className="mb-5 flex items-center justify-between gap-3 print:hidden"><p className="text-sm text-slate-500">รายงานจากครูหลังแต่ละเซสชันเรียนบน Cloudflare D1</p>{reports.length > 0 && <PrintButton label="พิมพ์ / บันทึก PDF" />}</div>{reports.length === 0 ? <EmptyState icon={<BarChart3 className="h-7 w-7" />} title="ยังไม่มีรายงานผลการเรียน" description="รายงานจากครูจะแสดงที่นี่หลังแต่ละเซสชันเรียน" /> : <div className="print-document">{Object.entries(byStudent).map(([studentName, studentReports]) => <div key={studentName} className="mb-8 last:mb-0"><h2 className="mb-4 flex items-center gap-2 text-lg font-bold text-slate-900"><span className="flex h-8 w-8 items-center justify-center rounded-xl bg-pink-100 text-pink-700"><GraduationCap className="h-4 w-4" /></span>{studentName}</h2><div className="space-y-3">{studentReports.map((report) => <Card key={String(report.id)} hoverable><div className="responsive-card-row sm:items-start"><div className="flex-1"><div className="flex flex-wrap items-center gap-3"><span className="font-semibold text-slate-900">{String(report.courseTitle || 'คอร์สเรียน')}</span><span className="text-sm text-gray-400">{formatDate(String(report.sessionDate), 'd MMM yyyy')}</span></div>{Boolean(report.topicsCovered) && <p className="mt-2 text-sm text-gray-600"><span className="font-medium">เรื่องที่สอน:</span> {String(report.topicsCovered)}</p>}{Boolean(report.homework) && <p className="mt-1 text-sm text-gray-600"><span className="font-medium">การบ้าน:</span> {String(report.homework)}</p>}{Boolean(report.notes) && <p className="mt-1 text-sm italic text-gray-500">“{String(report.notes)}”</p>}{Boolean(report.aiExplanation) && <div className="mt-3 rounded-xl border border-violet-200 bg-violet-50/60 p-3"><p className="text-xs font-bold text-violet-700">✨ คำอธิบายเสริมจากครู</p><p className="mt-1 text-sm leading-relaxed text-slate-700">{String(report.aiExplanation)}</p>{Array.isArray(report.aiPracticeSteps) && report.aiPracticeSteps.length > 0 && <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-600">{report.aiPracticeSteps.map((step, index) => <li key={index}>{String(step)}</li>)}</ol>}</div>}</div>{report.score !== null && report.score !== undefined && <div className="w-full text-left sm:ml-4 sm:w-auto sm:text-center"><div className={`text-2xl font-bold ${Number(report.score) >= 80 ? 'text-emerald-600' : Number(report.score) >= 50 ? 'text-amber-600' : 'text-rose-600'}`}>{String(report.score)}</div><div className="text-xs text-gray-400">คะแนน</div></div>}</div></Card>)}</div></div>)}</div>}</DashboardLayout>;
  }
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const db = getServerDb();
  if (!db) return redirect('/login');

  const reportsSnap = await db.collection(COLLECTIONS.SESSION_REPORTS)
    .where('parentId', '==', parentId)
    .orderBy('sessionDate', 'desc')
    .limit(50)
    .get();

  const reports = reportsSnap.docs.map((doc: any) => ({ id: doc.id, ...doc.data() }));

  const byStudent: Record<string, any[]> = {};
  reports.forEach((r: any) => {
    const name = r.studentName || 'ไม่ระบุ';
    if (!byStudent[name]) byStudent[name] = [];
    byStudent[name].push(r);
  });

  return (
    <DashboardLayout
      title="ผลการเรียน"
      navItems={PARENT_NAV_ITEMS}
      role="parent"
      userName={session.displayName || 'ผู้ปกครอง'}
    >
      <div className="mb-5 flex items-center justify-between gap-3 print:hidden">
        <p className="text-sm text-slate-500">รายงานจากครูหลังแต่ละเซสชันเรียน</p>
        {reports.length > 0 && <PrintButton label="พิมพ์ / บันทึก PDF" />}
      </div>
      {reports.length === 0 ? (
        <EmptyState
          icon={<BarChart3 className="h-7 w-7" />}
          title="ยังไม่มีรายงานผลการเรียน"
          description="รายงานจากครูจะแสดงที่นี่หลังแต่ละเซสชันเรียน"
        />
      ) : (
        <div className="print-document">
        {Object.entries(byStudent).map(([studentName, studentReports]: [string, any]) => (
          <div key={studentName} className="mb-8 last:mb-0">
            <h2 className="mb-4 flex items-center gap-2 text-lg font-bold text-slate-900">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-pink-100 text-pink-700">
                <GraduationCap className="h-4.5 w-4.5" />
              </span>
              {studentName}
            </h2>
            <div className="space-y-3">
              {studentReports.map((r: any) => (
                <Card key={r.id} hoverable>
                  <div className="responsive-card-row sm:items-start">
                    <div className="flex-1">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="font-semibold text-slate-900">{r.courseTitle}</span>
                        <span className="text-sm text-gray-400">{formatDate(r.sessionDate, 'd MMM yyyy')}</span>
                      </div>
                      {r.topicsCovered && <p className="mt-2 text-sm text-gray-600"><span className="font-medium">เรื่องที่สอน:</span> {r.topicsCovered}</p>}
                      {r.homework && <p className="mt-1 text-sm text-gray-600"><span className="font-medium">การบ้าน:</span> {r.homework}</p>}
                      {r.notes && <p className="mt-1 text-sm text-gray-500 italic">"{r.notes}"</p>}
                      {r.aiExplanation && (
                        <div className="mt-3 rounded-xl border border-violet-200 bg-violet-50/60 p-3">
                          <p className="text-xs font-bold text-violet-700">✨ คำอธิบายเสริมจากครู</p>
                          <p className="mt-1 text-sm leading-relaxed text-slate-700">{r.aiExplanation}</p>
                          {Array.isArray(r.aiPracticeSteps) && r.aiPracticeSteps.length > 0 && (
                            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-slate-600">
                              {r.aiPracticeSteps.map((step: string, i: number) => (
                                <li key={i}>{step}</li>
                              ))}
                            </ol>
                          )}
                        </div>
                      )}
                    </div>
                    {r.score !== null && r.score !== undefined && (
                      <div className="w-full text-left sm:ml-4 sm:w-auto sm:text-center">
                        <div className={`text-2xl font-bold ${r.score >= 80 ? 'text-emerald-600' : r.score >= 50 ? 'text-amber-600' : 'text-rose-600'}`}>{r.score}</div>
                        <div className="text-xs text-gray-400">คะแนน</div>
                      </div>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          </div>
        ))}
        </div>
      )}
    </DashboardLayout>
  );
}

export const dynamic = 'force-dynamic';

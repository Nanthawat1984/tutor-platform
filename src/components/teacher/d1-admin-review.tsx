import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { requireSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import { getRoleHomePath } from '@/lib/auth/role-routes';
import { getD1ReviewTarget, listD1ReviewTargets, reviewD1Teacher, reviewDocumentVersion } from '@/lib/catalog/review-teacher';

async function getAdminContext() {
  const session = await requireSessionUser();
  if (session.role !== 'admin') redirect(getRoleHomePath(session.role));
  const db = getSessionDatabase();
  if (!db) notFound();
  return { db, session };
}

export async function D1AdminTeacherList() {
  const { db } = await getAdminContext();
  const teachers = await listD1ReviewTargets(db);
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-5 py-10">
      <h1 className="text-2xl font-bold text-slate-900">รายชื่อครู</h1>
      {teachers.length === 0 && <p className="text-sm text-slate-600">ยังไม่มีโปรไฟล์ครู</p>}
      <ul className="divide-y divide-slate-200">
        {teachers.map((teacher) => (
          <li key={teacher.id} className="py-3">
            <Link className="font-semibold text-pink-700" href={`/admin/teachers/${encodeURIComponent(teacher.id)}`}>
              {teacher.name}
            </Link>
            <span className="ml-3 text-sm text-slate-600">{teacher.approved ? 'อนุมัติแล้ว' : 'ยังไม่อนุมัติ'}</span>
          </li>
        ))}
      </ul>
    </main>
  );
}

export async function D1AdminReview({
  teacherId,
  feedback,
}: {
  teacherId: string;
  feedback: { error?: string; saved?: string };
}) {
  const { db } = await getAdminContext();
  const target = await getD1ReviewTarget(db, teacherId);
  if (!target) notFound();
  const teacherPath = `/admin/teachers/${encodeURIComponent(teacherId)}`;
  const documentPath = `/api${teacherPath}/documents`;
  const version = target.idCard && target.bankBook
    ? await reviewDocumentVersion({ idCard: target.idCard, bankBook: target.bankBook })
    : '';

  async function saveReview(form: FormData) {
    'use server';
    const { db, session } = await getAdminContext();
    const decision = form.get('decision');
    if (decision !== 'approved' && decision !== 'rejected') return;
    let reviewed: { idCard: string; bankBook: string } | undefined;
    if (decision === 'approved') {
      const current = await getD1ReviewTarget(db, teacherId);
      const files = getPrivateFiles();
      if (!current?.idCard || !current.bankBook || !files) redirect(`${teacherPath}?error=documents_required`);
      reviewed = { idCard: current.idCard, bankBook: current.bankBook };
      if (await reviewDocumentVersion(reviewed) !== form.get('version')) {
        redirect(`${teacherPath}?error=documents_changed`);
      }
      const [idCard, bankBook] = await Promise.all([files.head(reviewed.idCard), files.head(reviewed.bankBook)]);
      if (!idCard || !bankBook) redirect(`${teacherPath}?error=documents_required`);
    }
    const saved = await reviewD1Teacher(db, session.uid, {
      teacherId, decision, note: form.get('note') ?? '',
    }, reviewed);
    if (!saved) redirect(`${teacherPath}?error=review_not_saved`);
    redirect(`${teacherPath}?saved=${decision}`);
  }

  return (
    <main className="mx-auto max-w-2xl space-y-5 px-5 py-10">
      <Link href="/admin/teachers" className="text-sm font-semibold text-pink-700">รายชื่อครู</Link>
      <h1 className="text-2xl font-bold text-slate-900">ตรวจเอกสารของ {target.name}</h1>
      <p className="text-sm text-slate-600">{target.approved ? 'อนุมัติแล้ว' : 'ยังไม่อนุมัติ'}</p>
      {feedback.saved && <p role="status" className="text-sm text-emerald-700">บันทึกผลตรวจแล้ว</p>}
      {feedback.error && (
        <p role="alert" className="text-sm text-rose-700">
          {feedback.error === 'documents_required' ? 'ต้องมีเอกสารทั้งสองรายการก่อนอนุมัติ'
            : feedback.error === 'documents_changed' ? 'เอกสารมีการเปลี่ยนแปลง กรุณาเปิดตรวจชุดล่าสุด'
            : 'บันทึกผลตรวจไม่สำเร็จ กรุณาตรวจข้อมูลแล้วลองอีกครั้ง'}
        </p>
      )}
      <ul className="space-y-2 text-sm">
        <li>{target.idCard ? <a className="underline" href={`${documentPath}/id-card`}>ดาวน์โหลดบัตรประชาชน</a> : 'ยังไม่มีบัตรประชาชน'}</li>
        <li>{target.bankBook ? <a className="underline" href={`${documentPath}/book-bank`}>ดาวน์โหลดสำเนาสมุดบัญชี</a> : 'ยังไม่มีสำเนาสมุดบัญชี'}</li>
      </ul>
      <form action={saveReview} className="space-y-3">
        <input type="hidden" name="version" value={version} />
        <label className="block text-sm font-medium">
          หมายเหตุการตรวจ
          <textarea name="note" maxLength={2000} className="mt-1 block w-full rounded-lg border border-slate-300 p-2" />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="decision" value="approved" variant="success" disabled={!version}>อนุมัติครู</Button>
          <Button type="submit" name="decision" value="rejected" variant="outline">ไม่ผ่านการตรวจ</Button>
        </div>
      </form>
    </main>
  );
}

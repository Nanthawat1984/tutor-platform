'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';

const fields = {
  'id-card': 'บัตรประชาชน',
  'book-bank': 'สำเนาสมุดบัญชี',
} as const;
type DocumentKind = keyof typeof fields;

const uploadErrors: Record<number, string> = {
  403: 'กรุณาเข้าสู่ระบบด้วยบัญชีครูและลองอีกครั้ง',
  409: 'มีการอัปโหลดเอกสารนี้จากคำขออื่น กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง',
  413: 'ขนาดไฟล์ต้องไม่เกิน 10 MB',
  415: 'กรุณาเลือกไฟล์ JPEG, PNG หรือ PDF',
};

export function D1KycUpload({ kind, attached }: { kind: DocumentKind; attached: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    setPending(true);
    setError('');
    try {
      const response = await fetch(`/api/teacher/documents/${kind}`, {
        method: 'POST',
        body: new FormData(form),
      });
      if (!response.ok) {
        setError(uploadErrors[response.status] ?? 'อัปโหลดไม่สำเร็จ กรุณาลองอีกครั้ง');
        return;
      }
      form.reset();
      router.refresh();
    } catch {
      setError('เชื่อมต่อไม่สำเร็จ กรุณาลองอีกครั้ง');
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      action={`/api/teacher/documents/${kind}`}
      method="post"
      encType="multipart/form-data"
      onSubmit={upload}
      className="space-y-3 rounded-xl border border-slate-200 p-4"
    >
      <div>
        <label htmlFor={kind} className="text-sm font-semibold text-slate-800">{fields[kind]}</label>
        <p className="text-sm text-slate-600" aria-live="polite">
          {attached ? 'แนบเอกสารแล้ว' : 'ยังไม่ได้แนบเอกสาร'}
        </p>
      </div>
      <input id={kind} name="file" type="file" accept="image/jpeg,image/png,application/pdf" required disabled={pending} />
      <Button type="submit" disabled={pending}>
        {pending ? 'กำลังอัปโหลด…' : attached ? 'เปลี่ยนเอกสาร' : 'อัปโหลดเอกสาร'}
      </Button>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    </form>
  );
}

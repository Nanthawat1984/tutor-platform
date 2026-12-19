'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/utils';

type ReviewItem = {
  id: string;
  amount: number;
  status: string;
  kind: 'booking' | 'package';
  courseTitle: string;
  studentName: string;
  parentName: string;
  slipObjectKey: string | null;
};

export function D1PaymentReviewList({ initialItems }: { initialItems: ReviewItem[] }) {
  const [items, setItems] = useState(initialItems);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  async function review(id: string, decision: 'approve' | 'reject') {
    if (busy) return;
    setBusy(id);
    setMessage('');
    try {
      const response = await fetch('/api/admin/payments/' + encodeURIComponent(id) + '/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, note: decision === 'approve' ? 'ตรวจสอบโดย Admin' : 'เอกสารไม่ผ่านการตรวจ' }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || 'บันทึกผลตรวจไม่สำเร็จ');
      }
      setItems((current) => current.map((item) => item.id === id ? { ...item, status: decision === 'approve' ? 'paid' : 'failed' } : item));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'บันทึกผลตรวจไม่สำเร็จ');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      {message && <p role="alert" className="text-sm text-rose-700">{message}</p>}
      {items.length === 0 && <p className="text-sm text-slate-600">ไม่มีรายการโอนเงินในสถานะนี้</p>}
      {items.map((item) => (
        <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-bold text-slate-900">{item.kind === 'package' ? 'แพ็กเกจ' : 'คอร์สเรียน'}: {item.courseTitle} • {item.studentName}</p>
              <p className="text-sm text-slate-500">ผู้ปกครอง {item.parentName} • {formatCurrency(item.amount)}</p>
              <p className="mt-1 text-xs text-slate-500">สถานะ {item.status} • {item.id}</p>
            </div>
            {item.slipObjectKey && (
              <a className="text-sm font-semibold text-pink-700 underline" href={'/api/admin/payments/' + encodeURIComponent(item.id) + '/slip'} target="_blank" rel="noreferrer">
                เปิดสลิป
              </a>
            )}
          </div>
          {item.status === 'awaiting_review' && (
            <div className="mt-4 flex gap-2">
              <Button type="button" variant="success" disabled={busy === item.id} onClick={() => review(item.id, 'approve')}>อนุมัติ</Button>
              <Button type="button" variant="danger" disabled={busy === item.id} onClick={() => review(item.id, 'reject')}>ปฏิเสธ</Button>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

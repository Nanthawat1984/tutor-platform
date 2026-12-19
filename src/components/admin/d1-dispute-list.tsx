'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/utils';

type Dispute = {
  id: string; status: string; courseTitle: string; studentName: string;
  parentName: string; teacherName: string; bookingDate: string;
  reason: string | null; note: string | null; outcome: string | null; refundedSatang: number; refundKind?: string | null;
};

export function D1DisputeList({ initialItems }: { initialItems: Dispute[] }) {
  const [items, setItems] = useState(initialItems);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  async function resolve(id: string, outcome: 'no_refund' | 'refund_full' | 'refund_half') {
    if (busy) return;
    setBusy(id);
    setError('');
    try {
      const response = await fetch('/api/admin/bookings/' + encodeURIComponent(id) + '/dispute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcome, note: 'ตัดสินโดย Admin' }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'resolve_failed');
      const result = await response.json().catch(() => ({})) as { refundPending?: boolean; refundedSatang?: number };
      setItems((current) => current.map((item) => item.id === id ? { ...item, status: 'resolved', outcome, refundKind: result.refundPending ? 'stripe_pending' : item.refundKind, refundedSatang: result.refundedSatang || 0 } : item));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'resolve_failed');
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {items.length === 0 && <p className="text-sm text-slate-600">ไม่มีข้อพิพาทในสถานะนี้</p>}
      {items.map((item) => (
        <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="font-bold text-slate-900">{item.courseTitle} • {item.studentName}</p>
          <p className="mt-1 text-sm text-slate-500">ผู้ปกครอง {item.parentName} • ครู{item.teacherName} • {item.bookingDate}</p>
          <p className="mt-3 text-sm text-slate-700">เหตุผล: {item.reason || '-'}</p>
          {item.note && <p className="mt-1 text-sm text-slate-600">หมายเหตุ: {item.note}</p>}
          {item.status === 'open' ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" variant="success" disabled={busy === item.id} onClick={() => resolve(item.id, 'refund_full')}>คืนเต็ม</Button>
              <Button type="button" variant="warning" disabled={busy === item.id} onClick={() => resolve(item.id, 'refund_half')}>คืน 50%</Button>
              <Button type="button" variant="outline" disabled={busy === item.id} onClick={() => resolve(item.id, 'no_refund')}>ไม่คืนเงิน</Button>
            </div>
          ) : (
            <p className="mt-3 text-sm font-semibold text-emerald-700">ตัดสินแล้ว {item.outcome || 'no_refund'} • {item.refundKind === 'stripe_pending' ? 'กำลังคืนเงินตามช่องทางที่ชำระ' : formatCurrency((item.refundedSatang || 0) / 100)}</p>
          )}
        </article>
      ))}
    </div>
  );
}

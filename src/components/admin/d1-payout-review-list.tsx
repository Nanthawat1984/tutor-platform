'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { payoutStatusLabel } from '@/lib/payments/payout-status';
import { formatCurrency } from '@/lib/utils';

type PayoutItem = {
  id: string;
  teacherName: string;
  amountSatang: number;
  status: string;
  paymentProvider?: 'manual' | 'stripe';
  allocationReserved?: boolean;
  bankName?: string | null;
  accountName?: string | null;
  accountNumber?: string | null;
  note?: string | null;
  slipAvailable: boolean;
};

export function D1PayoutReviewList({ initialItems, stripeMode = 'disabled' }: { initialItems: PayoutItem[]; stripeMode?: 'disabled' | 'locked' | 'test' | 'live' }) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  const [busy, setBusy] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => { setItems(initialItems); }, [initialItems]);

  async function review(id: string, decision: 'approve' | 'reject' | 'stripe_transfer') {
    if (busy || uploading) return;
    setBusy(id);
    setMessage('');
    try {
      const response = await fetch('/api/admin/payouts/' + encodeURIComponent(id) + '/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, note: decision === 'approve' ? 'ตรวจสอบโดย Admin' : 'ข้อมูลไม่ผ่านการตรวจ' }),
      });
      if (!response.ok) {
        if (decision === 'stripe_transfer') throw new Error('ยังยืนยันการส่งเข้า Stripe ไม่ได้ ระบบอาจอยู่ระหว่างประมวลผล กรุณาตรวจสถานะรายการก่อนดำเนินการต่อ');
        throw new Error('ยังบันทึกผลไม่ได้ กรุณาตรวจสถานะหรือข้อจำกัดการจ่ายของรายการนี้');
      }
      setItems((current) => current.map((item) => item.id === id ? { ...item, status: decision === 'reject' ? 'rejected' : 'paid', paymentProvider: decision === 'stripe_transfer' ? 'stripe' : item.paymentProvider } : item));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'บันทึกผลไม่สำเร็จ');
    } finally {
      setBusy(null);
      router.refresh();
    }
  }

  async function upload(id: string, file: File) {
    if (busy || uploading) return;
    setUploading(id);
    setMessage('');
    try {
      const form = new FormData();
      form.append('payoutId', id);
      form.append('file', file);
      const response = await fetch('/api/admin/payout-slip', { method: 'POST', body: form });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error || 'อัปโหลดสลิปไม่สำเร็จ');
      setItems((current) => current.map((item) => item.id === id ? { ...item, slipAvailable: true } : item));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'อัปโหลดสลิปไม่สำเร็จ');
    } finally {
      setUploading(null);
    }
  }

  return (
    <div className="space-y-4">
      {message && <p role="alert" className="text-sm text-rose-700">{message}</p>}
      {items.length === 0 && <p className="text-sm text-slate-600">ไม่มีรายการเบิกเงิน</p>}
      {items.map((item) => (
        <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-bold text-slate-900">{item.teacherName || 'คุณครู'} • {formatCurrency(Number(item.amountSatang || 0) / 100)}</p>
              <p className="text-sm text-slate-500">{item.bankName || '-'} • {item.accountName || '-'} • {item.accountNumber || '-'}</p>
              <p className="mt-1 text-xs text-slate-500">สถานะ {payoutStatusLabel(item.status,item.paymentProvider)} • {item.id}</p>
              {item.paymentProvider === 'stripe' && <p className="mt-1 text-xs text-slate-500">การจ่ายเข้าบัญชีธนาคารติดตามผ่าน Stripe ของครู</p>}
              {item.note && <p className="mt-1 text-xs text-slate-500">หมายเหตุ: {item.note}</p>}
              {item.slipAvailable && (
                <a href={'/api/payouts/' + encodeURIComponent(item.id) + '/slip'} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs font-semibold text-pink-700 underline">
                  ดูหลักฐานการโอน
                </a>
              )}
            </div>
            {(item.status === 'requested' || item.status === 'processing') && (
              <div className="flex gap-2">
                {(stripeMode === 'test' || stripeMode === 'live') && (item.status === 'requested' || item.paymentProvider === 'stripe') && <Button type="button" disabled={Boolean(busy || uploading)} onClick={() => review(item.id, 'stripe_transfer')}>
                  {stripeMode === 'test' ? 'ทดสอบส่งเข้า Stripe balance' : item.paymentProvider === 'stripe' ? 'ตรวจและดำเนินการส่งเข้า Stripe ต่อ' : 'จ่ายเข้า Stripe balance ของครู'}
                </Button>}
                {item.paymentProvider !== 'stripe' && !item.allocationReserved && <Button type="button" variant="success" disabled={busy === item.id || uploading === item.id || !item.slipAvailable} onClick={() => review(item.id, 'approve')}>
                  อนุมัติและยืนยันโอน
                </Button>}
                {item.paymentProvider !== 'stripe' && !item.allocationReserved && <Button type="button" variant="danger" disabled={busy === item.id || uploading === item.id} onClick={() => review(item.id, 'reject')}>
                  ปฏิเสธ
                </Button>}
              </div>
            )}
          </div>
          {(item.status === 'requested' || item.status === 'processing') && item.paymentProvider !== 'stripe' && !item.allocationReserved && (
            <div className="mt-4 rounded-xl bg-slate-50 p-4">
              <p className="mb-2 text-xs font-semibold text-slate-600">หลักฐานการโอน (JPG/PNG/WEBP/PDF ไม่เกิน 10 MB)</p>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                disabled={Boolean(busy || uploading)}
                aria-label="แนบสลิปโอนเงิน"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) void upload(item.id, file);
                  event.currentTarget.value = '';
                }}
                className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-pink-100 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-pink-800"
              />
              {!item.slipAvailable && <p className="mt-2 text-xs text-amber-700">ต้องแนบสลิปก่อนยืนยันการโอน</p>}
              {uploading === item.id && <p className="mt-2 text-xs text-slate-500">กำลังอัปโหลด…</p>}
            </div>
          )}
        </article>
      ))}
    </div>
  );
}

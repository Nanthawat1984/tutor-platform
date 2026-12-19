'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';

export function D1PayoutProfileForm({
  banks,
  initialBankName,
  initialAccountName,
  initialAccountNumber,
}: {
  banks: readonly string[];
  initialBankName: string;
  initialAccountName: string;
  initialAccountNumber: string;
}) {
  const [bankName, setBankName] = useState(initialBankName);
  const [accountName, setAccountName] = useState(initialAccountName);
  const [accountNumber, setAccountNumber] = useState(initialAccountNumber);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage('');
    setSaved(false);
    try {
      const response = await fetch('/api/teacher/payout-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bankName, accountName, accountNumber }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        const labels: Record<string, string> = {
          invalid_bank: 'กรุณาเลือกธนาคาร',
          invalid_account_name: 'กรุณากรอกชื่อบัญชีให้ถูกต้อง',
          invalid_account_number: 'เลขบัญชีต้องมีตัวเลข 8–20 หลัก',
        };
        throw new Error(labels[result.error || ''] || 'บันทึกข้อมูลไม่สำเร็จ');
      }
      setAccountNumber((value) => value.replace(/\D/g, ''));
      setSaved(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'บันทึกข้อมูลไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-lg font-bold text-slate-900">บัญชีธนาคารสำหรับรับเงิน</h2>
      <label className="block text-sm font-semibold text-slate-700">
        ธนาคาร
        <select value={bankName} onChange={(event) => setBankName(event.target.value)} required className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 bg-white px-3">
          <option value="">-- เลือกธนาคาร --</option>
          {banks.map((bank) => <option key={bank} value={bank}>{bank}</option>)}
        </select>
      </label>
      <label className="block text-sm font-semibold text-slate-700">
        ชื่อบัญชี
        <input value={accountName} onChange={(event) => setAccountName(event.target.value)} maxLength={120} required className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3" />
      </label>
      <label className="block text-sm font-semibold text-slate-700">
        เลขที่บัญชี
        <input value={accountNumber} onChange={(event) => setAccountNumber(event.target.value)} inputMode="numeric" maxLength={24} required className="mt-1 min-h-[44px] w-full rounded-xl border border-slate-200 px-3" />
      </label>
      {message && <p role="alert" className="text-sm text-rose-700">{message}</p>}
      {saved && <p role="status" className="text-sm text-emerald-700">บันทึกแล้ว — ข้อมูลธนาคารจะรอการตรวจสอบใหม่ก่อนเบิกเงิน</p>}
      <Button type="submit" disabled={busy}>{busy ? 'กำลังบันทึก…' : 'บันทึกบัญชีรับเงิน'}</Button>
    </form>
  );
}

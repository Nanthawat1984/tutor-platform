'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { payoutStatusLabel } from '@/lib/payments/payout-status';
import { formatCurrency } from '@/lib/utils';

type Payout = { id: string; amountSatang: number; status: string; paymentProvider?: string; bankName: string; createdAt: number };

export function D1PayoutRequest({ initialAvailableSatang, initialPayouts }: { initialAvailableSatang: number; initialPayouts: Payout[] }) {
  const [available, setAvailable] = useState(initialAvailableSatang);
  const [payouts, setPayouts] = useState(initialPayouts);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function request() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const amountSatang = Math.round(Number(amount) * 100);
      const response = await fetch('/api/payouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountSatang }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'payout_failed');
      setAvailable((value) => value - amountSatang);
      setPayouts((value) => [{ id: result.payoutId, amountSatang, status: 'requested', bankName: '', createdAt: Date.now() }, ...value]);
      setAmount('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'payout_failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
      <div>
        <p className="text-sm text-slate-500">ยอดที่เบิกได้</p>
        <p className="text-2xl font-extrabold text-emerald-700">{formatCurrency(available / 100)}</p>
      </div>
      <div className="flex gap-2">
        <input
          inputMode="decimal"
          min="1"
          step="0.01"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          placeholder="จำนวนเงิน (บาท)"
          className="min-h-[42px] flex-1 rounded-xl border border-slate-200 px-3 text-sm"
        />
        <Button type="button" disabled={busy || !amount} onClick={request}>{busy ? 'กำลังส่ง…' : 'ขอเบิกเงิน'}</Button>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <ul className="divide-y divide-slate-100 text-sm">
        {payouts.map((payout) => (
          <li key={payout.id} className="flex items-center justify-between py-2">
            <span>{formatCurrency(payout.amountSatang / 100)}</span>
            <span className="text-slate-500">{payoutStatusLabel(payout.status,payout.paymentProvider)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

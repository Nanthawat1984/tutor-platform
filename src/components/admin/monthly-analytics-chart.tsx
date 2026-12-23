'use client';

import { useState } from 'react';
import { formatCurrency } from '@/lib/utils';

interface MonthlyAnalyticsPoint {
  month: string;
  bookings: number;
  revenue: number;
}

export function MonthlyAnalyticsChart({ months }: { months: MonthlyAnalyticsPoint[] }) {
  const [selectedIndex, setSelectedIndex] = useState(Math.max(0, months.length - 1));
  if (months.length === 0) {
    return <p className="rounded-xl bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">ยังไม่มีข้อมูลรายเดือน</p>;
  }

  const maxBookings = Math.max(1, ...months.map((item) => item.bookings));
  const maxRevenue = Math.max(1, ...months.map((item) => item.revenue));
  const selected = months[selectedIndex] ?? months[months.length - 1];

  return (
    <div>
      <div className="monthly-chart-summary mb-4 grid gap-3 rounded-2xl border border-blue-100 bg-gradient-to-r from-blue-50/80 to-violet-50/70 p-4 sm:grid-cols-3 sm:items-center">
        <div className="sm:col-span-1">
          <p className="text-xs font-semibold text-slate-500">เดือนที่เลือก</p>
          <p className="mt-0.5 text-base font-bold text-slate-900">{selected.month}</p>
        </div>
        <div>
          <p className="text-xs font-semibold text-slate-500">การจอง</p>
          <p className="mt-0.5 text-lg font-bold text-blue-700">{selected.bookings.toLocaleString('th-TH')}</p>
        </div>
        <div>
          <p className="text-xs font-semibold text-slate-500">รายได้</p>
          <p className="mt-0.5 text-lg font-bold text-cyan-700">{formatCurrency(selected.revenue)}</p>
        </div>
      </div>

      <div className="space-y-2" role="group" aria-label="เลือกเดือนเพื่อดูข้อมูลการจองและรายได้">
        {months.map((item, index) => {
          const bookingWidth = Math.round((item.bookings / maxBookings) * 100);
          const revenueWidth = Math.round((item.revenue / maxRevenue) * 100);
          const isSelected = index === selectedIndex;
          return (
            <button
              key={item.month}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setSelectedIndex(index)}
              className={`flex min-h-[72px] w-full items-center gap-3 rounded-xl border px-3 py-3 text-left transition-all sm:gap-4 sm:px-4 ${isSelected ? 'border-blue-200 bg-blue-50/60 shadow-sm' : 'border-transparent bg-white/60 hover:border-slate-200 hover:bg-slate-50'}`}
            >
              <span className="w-16 shrink-0 text-xs font-bold text-slate-700 sm:w-20">{item.month}</span>
              <span className="min-w-0 flex-1 space-y-2" aria-hidden="true">
                <span className="block h-2.5 overflow-hidden rounded-full bg-slate-100">
                  <span className="block h-full rounded-full bg-gradient-to-r from-blue-600 to-violet-600 transition-[width] duration-300" style={{ width: `${bookingWidth}%` }} />
                </span>
                <span className="block h-2 overflow-hidden rounded-full bg-slate-100">
                  <span className="block h-full rounded-full bg-gradient-to-r from-cyan-500 to-teal-500 transition-[width] duration-300" style={{ width: `${revenueWidth}%` }} />
                </span>
              </span>
              <span className="hidden w-36 shrink-0 text-right text-xs text-slate-500 sm:block">{item.bookings.toLocaleString('th-TH')} จอง</span>
            </button>
          );
        })}
      </div>
      <p className="mt-4 text-xs leading-relaxed text-slate-500">เลือกเดือนเพื่อดูยอดการจองและรายได้โดยละเอียด แถบเทียบกับค่าสูงสุดในช่วง 6 เดือนนี้จาก D1</p>
    </div>
  );
}

'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

export function StripePackagePaymentStatus({ pending }: { pending: boolean }) {
  const router = useRouter();
  const checks = useRef(0);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible' || checks.current >= 12) return;
      checks.current++;
      router.refresh();
    }, 10000);
    return () => clearInterval(timer);
  }, [pending, router]);
  if (!pending) return null;
  return <div className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900" role="status">
    <p>กำลังรอผลยืนยันการชำระเงิน เครดิตจะเปิดใช้เมื่อยืนยันสำเร็จแล้ว หากชำระแล้วไม่ต้องชำระซ้ำ</p>
    <Button type="button" variant="outline" className="mt-3" onClick={() => router.refresh()}>ตรวจสถานะอีกครั้ง</Button>
  </div>;
}

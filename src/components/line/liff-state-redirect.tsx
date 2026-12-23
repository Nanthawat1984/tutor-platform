'use client';

// ตาข่ายนิรภัยสำหรับส่งผู้ใช้จาก primary redirect ของ LIFF ไปหน้าเมนูที่กดจริง
//
// กรณีปกติ `middleware` จัดการไปแล้วที่ฝั่ง server — component นี้เหลือหน้าที่สองอย่าง:
//   1) เผื่อ URL หลุดจาก matcher ของ middleware ยังไปหน้าเป้าหมายได้
//   2) กรณี LINE ส่ง auth response มาพร้อม `liff.state` โดยไม่ผ่าน server redirect
//      (เช่น fragment `#id_token=...`) โดยห้ามรบกวนหน้าที่กำลังประมวลผล OAuth callback อยู่

import { useEffect, useRef } from 'react';
import { getLiffStatePath, hasLineAuthResponse } from '@/lib/line/liff-state';

function stripLiffStateFromUrl(search: string, hash: string): string {
  const params = new URLSearchParams(search);
  params.delete('liff.state');
  const query = params.toString();
  return `${window.location.pathname}${query ? `?${query}` : ''}${hash}`;
}

export function LiffStateRedirect({ liffId }: { liffId?: string }) {
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    const { pathname, search, hash } = window.location;
    const target = getLiffStatePath(search);
    if (!target) return;
    startedRef.current = true;

    const activeCallback = hasLineAuthResponse(search, hash);
    const currentPathWithSearch = `${pathname}${search}`;
    const targetPathname = new URL(target, window.location.origin).pathname;
    const isCallbackAuthPage =
      pathname === '/login' ||
      pathname === '/register' ||
      pathname === '/profile/edit' ||
      (pathname === '/my-profile' &&
        (targetPathname === '/my-profile' || new URLSearchParams(search).get('line_link') === '1'));

    if (activeCallback && isCallbackAuthPage) {
      if (new URLSearchParams(search).has('liff.state')) {
        window.history.replaceState(null, '', stripLiffStateFromUrl(search, hash));
      }
      return;
    }

    if (!activeCallback) {
      if (target !== currentPathWithSearch) {
        window.location.replace(target);
      }
      return;
    }

    // มี auth response ของ LINE ใน URL — ลบ `liff.state` ก่อน init เพื่อกันไม่ให้
    // LIFF SDK ย้ายหน้าไป URL ที่ต่อ path กับ Endpoint แล้วค่อยไปหน้าเป้าหมายเอง
    window.history.replaceState(null, '', stripLiffStateFromUrl(search, hash));

    const resolvedLiffId = liffId?.trim() || process.env.NEXT_PUBLIC_LINE_LIFF_ID?.trim() || '';
    void (async () => {
      try {
        if (resolvedLiffId) {
          const { default: liff } = await import('@line/liff');
          await liff.init({ liffId: resolvedLiffId });
        }
      } catch {
        // แลก token ไม่สำเร็จ — ไปหน้าที่ผู้ใช้กดดีกว่าค้างไว้
      }
      const latestPathWithSearch = `${window.location.pathname}${window.location.search}`;
      if (target !== latestPathWithSearch) {
        window.location.replace(target);
      }
    })();
  }, [liffId]);

  return null;
}

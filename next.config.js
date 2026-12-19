/** @type {import('next').NextConfig} */
import { fileURLToPath } from 'node:url';

const nextConfig = {
  // Pin the workspace root to this project so Next.js doesn't pick up
  // lockfiles in parent directories (e.g. the user home folder).
  outputFileTracingRoot: fileURLToPath(new URL('.', import.meta.url)),
  experimental: {
    serverActions: {
      // ⚠️ เกินลิมิตนี้ Next.js จะตอบ 500 ตั้งแต่ก่อนถึงตัว server action
      // ทำให้ผู้ใช้เห็นแค่ "Application error: a server-side exception has occurred"
      // ฟอร์มแนบรูปข่าวสารย่อรูปในเบราว์เซอร์ก่อนอัปโหลดแล้ว (src/lib/image-compress.ts)
      // ค่านี้เผื่อ headroom ต่อกรณีรูปซับซ้อนหลายรูป ไม่ใช่ขนาดที่อัปโหลดจริง
      bodySizeLimit: '8mb',
    },
  },
  async rewrites() {
    // Firebase Auth signInWithRedirect ต้องมีหน้า /__/auth/handler
    // แต่ Next.js ไม่ route โฟลเดอร์ที่ขึ้นต้นด้วย "_" จึง rewrite
    // ไปยัง route handler ที่ path ปกติ (/auth-handler)
    //
    // ⚠️ ใช้เฉพาะ local dev เท่านั้น — ใน production Firebase Hosting
    // serve /__/auth/handler ให้อัตโนมัติอยู่แล้ว และการมี rewrite นี้
    // จะทำให้ firebase deploy วิเคราะห์ล้มเหลว (backend spec timeout)
    if (process.env.NODE_ENV !== 'development') return [];
    return [
      {
        source: '/__/auth/handler',
        destination: '/auth-handler',
      },
    ];
  },
};

export default nextConfig;

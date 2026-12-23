import type { Metadata } from 'next';
import './globals.css';
import { SITE_URL } from '@/lib/seo/site';
import { getSessionDatabase } from '@/lib/auth/session-db';
import ServiceWorkerRegister from '@/components/pwa/sw-register';
import { LiffStateRedirect } from '@/components/line/liff-state-redirect';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'TutorFinder — แพลตฟอร์มการเรียนเสริมพิเศษ',
    template: '%s | TutorFinder',
  },
  description: 'ค้นหาครูพิเศษเรียนเสริมหลังเลิกเรียน สะดวก ปลอดภัย จัดการทุกอย่างในที่เดียว',
  keywords: ['ครูพิเศษ', 'เรียนเสริม', 'ติวเตอร์', 'การศึกษา', 'tutor'],
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'th_TH',
    url: SITE_URL,
    siteName: 'TutorFinder',
    title: 'TutorFinder — แพลตฟอร์มการเรียนเสริมพิเศษ',
    description: 'ค้นหาครูพิเศษและคอร์สเรียนที่เหมาะกับคุณ จัดการทุกอย่างในที่เดียว',
  },
  twitter: {
    card: 'summary',
    title: 'TutorFinder — แพลตฟอร์มการเรียนเสริมพิเศษ',
    description: 'ค้นหาครูพิเศษและคอร์สเรียนที่เหมาะกับคุณ',
  },
  manifest: '/manifest.webmanifest',
  themeColor: '#2563EB',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'TutorFinder',
  },
  icons: {
    icon: '/icon-192.png',
    apple: '/apple-touch-icon.png',
  },
  verification: {
    google: 'St15JalOelNRWevXXlcRiBQooZxxCrT1qbtouWrwLjI',
  },
  robots: { index: true, follow: true },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let liffId = process.env.NEXT_PUBLIC_LINE_LIFF_ID?.trim() || '';
  if (getSessionDatabase()) {
    const { env } = await import('cloudflare:workers');
    liffId = env.LINE_LIFF_ID?.trim() || liffId;
  }

  return (
    <html lang="th">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Sarabun:wght@300;400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="font-sans antialiased">
        <ServiceWorkerRegister />
        {/* ตัวแรกสุด: ส่งผู้ใช้จาก primary redirect ของ LIFF ไปหน้าเมนูที่กด
            (ต้องทำงานก่อนหน้าอื่นแตะ URL) */}
        <LiffStateRedirect liffId={liffId} />
        {children}
      </body>
    </html>
  );
}

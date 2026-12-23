import { FileText } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { ServiceAgreementContent } from '@/components/legal/service-agreement-content';
import { TERMS_VERSION } from '@/lib/legal/consent';

export const metadata = {
  title: 'ข้อตกลงผู้ใช้บริการ — TutorFinder',
  description: 'ข้อตกลงผู้ใช้บริการของ TutorFinder แพลตฟอร์มการเรียนเสริม',
  alternates: { canonical: '/terms' },
};

export default function TermsPage() {
  return (
    <div className="app-shell">
      <PublicHeader />

      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <div className="mb-10 text-center">
          <div className="mx-auto mb-4 inline-flex h-16 w-16 items-center justify-center rounded-3xl bg-candy-sky shadow-card sticker">
            <FileText className="h-8 w-8 text-sky-600" />
          </div>
          <h1 className="font-display text-3xl font-extrabold text-slate-900 sm:text-4xl">
            ข้อตกลงผู้ใช้บริการ
          </h1>
          <p className="mt-3 text-slate-600">
            กรุณาอ่านและทำความเข้าใจก่อนสมัครและใช้บริการ TutorFinder
          </p>
          <p className="mt-2 text-sm text-slate-400">ฉบับ {TERMS_VERSION} · อัปเดตล่าสุด: 21 สิงหาคม 2026</p>
        </div>

        <div className="glass-card p-6 sm:p-8">
          <ServiceAgreementContent />
        </div>

        <p className="mt-10 text-center text-sm text-slate-400">
          © 2025 TutorFinder — แพลตฟอร์มการศึกษาไทย
        </p>
      </main>
    </div>
  );
}

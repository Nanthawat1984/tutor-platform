import { FlaskConical } from 'lucide-react';

export default function FinancialEnvironmentBanner() {
  const environment = process.env.FINANCIAL_ENVIRONMENT ?? 'sandbox';
  if (environment === 'live') return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-2 bg-candy-sun px-4 py-2 text-center text-sm font-medium text-foreground"
    >
      <FlaskConical className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>โหมดทดสอบ Sandbox • ข้อมูลและยอดสำหรับทดสอบ</span>
    </div>
  );
}

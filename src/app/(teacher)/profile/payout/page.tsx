import { redirect } from 'next/navigation';
import { requireSessionUser } from '@/lib/auth/session';
import StripeConnectOnboarding from '@/components/teacher/stripe-connect-onboarding';
import { getStripeConnectMode } from '@/lib/payments/connect';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { getD1TeacherDocumentStatus } from '@/lib/catalog/teacher-documents';
import { D1KycUpload } from '@/components/teacher/d1-kyc-upload';
import { D1PayoutProfileForm } from '@/components/teacher/d1-payout-profile-form';
import { getD1PayoutSummary } from '@/lib/payments/d1-payouts';
import { D1PayoutRequest } from '@/components/teacher/d1-payout-request';
import { PAYOUT_BANKS } from '@/lib/payments/banks';

const BANKS = PAYOUT_BANKS;

export default async function PayoutSettingsPage() {
  const d1 = getSessionDatabase();
  if (!d1) redirect('/login');
  const session = await requireSessionUser();
  if (session.role !== 'teacher') redirect('/login');
  const status = await getD1TeacherDocumentStatus(d1, session.uid);
  const payout = await getD1PayoutSummary(d1 as never, session.uid);
  const connect = await d1.prepare(`SELECT stripe_connect_account_id AS accountId,
      stripe_connect_transfers_status AS transfersStatus
    FROM teacher_profiles WHERE account_id = ?`)
    .bind(session.uid).first() as { accountId?: string | null; transfersStatus?: string | null } | null;
  const bank = await d1.prepare('SELECT payout_bank_name AS bankName,payout_account_name AS accountName,payout_account_number AS accountNumber FROM teacher_profiles WHERE account_id = ?')
    .bind(session.uid).first() as { bankName?: string | null; accountName?: string | null; accountNumber?: string | null } | null;
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-5 py-10">
      <h1 className="text-2xl font-bold text-slate-900">เอกสารยืนยันตัวตน</h1>
      <StripeConnectOnboarding mode={getStripeConnectMode()} accountId={connect?.accountId || undefined} transfersStatus={connect?.transfersStatus || null} />
      <p className="text-sm text-slate-600">
        รองรับไฟล์ JPEG, PNG และ PDF ขนาดไม่เกิน 10 MB การเปลี่ยนเอกสารต้องรอการตรวจสอบใหม่
      </p>
      <D1PayoutProfileForm banks={BANKS} initialBankName={bank?.bankName || ''} initialAccountName={bank?.accountName || ''} initialAccountNumber={bank?.accountNumber || ''} />
      <D1KycUpload kind="id-card" attached={status.idCard} />
      <D1KycUpload kind="book-bank" attached={status.bankBook} />
      <D1PayoutRequest initialAvailableSatang={payout.availableSatang} initialPayouts={payout.payouts} />
    </main>
  );
}

export const dynamic = 'force-dynamic';

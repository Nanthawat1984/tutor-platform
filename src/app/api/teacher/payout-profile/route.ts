import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSessionUser } from '@/lib/auth/session';
import { getSessionDatabase } from '@/lib/auth/session-db';
import { PAYOUT_BANKS } from '@/lib/payments/banks';

const payoutProfileInput = z.object({
  bankName: z.string().trim().min(1).max(120),
  accountName: z.string().trim().min(2).max(120),
  accountNumber: z.string().trim().max(32),
});

export async function POST(request: NextRequest) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.role !== 'teacher') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const db = getSessionDatabase();
  if (!db) return NextResponse.json({ error: 'server_not_configured' }, { status: 503 });
  if (request.headers.get('Origin') !== request.nextUrl.origin) return NextResponse.json({ error: 'origin_required' }, { status: 403 });

  const body = await request.json().catch(() => ({}));
  const parsed = payoutProfileInput.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'invalid_account_name' }, { status: 400 });
  const bankName = parsed.data.bankName;
  const accountName = parsed.data.accountName;
  const accountNumber = parsed.data.accountNumber.replace(/\D/g, '');
  if (!(PAYOUT_BANKS as readonly string[]).includes(bankName)) return NextResponse.json({ error: 'invalid_bank' }, { status: 400 });
  if (accountNumber.length < 8 || accountNumber.length > 20) return NextResponse.json({ error: 'invalid_account_number' }, { status: 400 });

  const result = await db.prepare("UPDATE teacher_profiles SET payout_bank_name=?,payout_account_name=?,payout_account_number=?,kyc_status='pending',is_approved=0,updated_at=unixepoch() WHERE account_id=? AND EXISTS (SELECT 1 FROM accounts WHERE id=? AND role='teacher' AND disabled_at IS NULL)")
    .bind(bankName, accountName, accountNumber, session.uid, session.uid).run();
  if (result.meta.changes !== 1) return NextResponse.json({ error: 'account_not_available' }, { status: 403 });
  return NextResponse.json({ ok: true, kycStatus: 'pending' }, { headers: { 'Cache-Control': 'private, no-store' } });
}

import { z } from 'zod';
import type { D1SessionDatabase } from '../auth/d1-session';

export async function getD1TeacherEarningsSummary(db:D1SessionDatabase,teacherId:string) {
  const row = z.object({ pending:z.number().int().safe(),available:z.number().int().safe() }).parse(
    (await db.prepare('SELECT pending,available FROM teacher_adjusted_earnings WHERE teacher_id=?')
      .bind(teacherId).first()) ?? { pending:0,available:0 });
  const total = row.pending+row.available;
  if (!Number.isSafeInteger(total)) throw new Error('teacher_earnings_total_overflow');
  // These are earnings, including amounts already paid. Withdrawable funds are
  // calculated separately with holds, payout reservations and recovered principal.
  return { pendingNetSatang:row.pending,availableNetSatang:row.available,
    pendingSatang:Math.max(0,row.pending),availableEarningsSatang:Math.max(0,row.available),
    totalRecordedSatang:Math.max(0,total) };
}

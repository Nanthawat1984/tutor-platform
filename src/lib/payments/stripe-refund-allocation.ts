/** Integer satang allocation. Cumulative targets make partial refunds independent of event order. */
export function allocateStripeRefund(input: {
  chargedSatang: number;
  refundedSatang: number;
  recordedRefundSatang: number;
  teacherCashShareSatang: number;
  recordedTeacherDebitSatang: number;
}) {
  for (const value of Object.values(input)) {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('invalid_refund_amount');
  }
  const { chargedSatang, teacherCashShareSatang, recordedTeacherDebitSatang } = input;
  if (chargedSatang <= 0 || teacherCashShareSatang > chargedSatang
    || input.refundedSatang > chargedSatang || input.recordedRefundSatang > chargedSatang
    || recordedTeacherDebitSatang > teacherCashShareSatang) throw new Error('invalid_refund_allocation');
  const totalRefundedSatang = Math.max(input.refundedSatang, input.recordedRefundSatang);
  // BigInt avoids precision loss from multiplying otherwise safe integer amounts.
  const numerator = BigInt(teacherCashShareSatang) * BigInt(totalRefundedSatang);
  const denominator = BigInt(chargedSatang);
  const targetTeacherDebitSatang = Number((numerator + denominator / 2n) / denominator);
  if (recordedTeacherDebitSatang > targetTeacherDebitSatang) throw new Error('refund_ledger_inconsistent');
  return {
    totalRefundedSatang,
    newRefundSatang: totalRefundedSatang - input.recordedRefundSatang,
    targetTeacherDebitSatang,
    newTeacherDebitSatang: targetTeacherDebitSatang - recordedTeacherDebitSatang,
    fullyRefunded: totalRefundedSatang === chargedSatang,
  };
}

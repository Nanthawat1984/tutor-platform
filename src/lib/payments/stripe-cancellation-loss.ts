export function allocateRetainedCancellationLoss(input: {
  originalCashSatang:number; initialCashRefundSatang:number; cumulativeCashRefundSatang:number;
  principalDisputeLossSatang:number; retainedCashPayoutSatang:number;
}) {
  for (const value of Object.values(input)) {
    if (!Number.isSafeInteger(value) || value<0) throw new Error('invalid_retained_loss_basis');
  }
  const remaining = input.originalCashSatang-input.initialCashRefundSatang;
  if (remaining<=0 || input.cumulativeCashRefundSatang<input.initialCashRefundSatang
    || input.cumulativeCashRefundSatang>input.originalCashSatang || input.retainedCashPayoutSatang>remaining) {
    throw new Error('invalid_retained_loss_basis');
  }
  const extraRefund = input.cumulativeCashRefundSatang-input.initialCashRefundSatang;
  const total = BigInt(extraRefund)+BigInt(input.principalDisputeLossSatang);
  const exposed = total>BigInt(remaining) ? BigInt(remaining) : total;
  const allocate = (amount:bigint) => Number((BigInt(input.retainedCashPayoutSatang)*amount+BigInt(remaining)/2n)/BigInt(remaining));
  const refundDebitSatang = allocate(BigInt(extraRefund));
  const totalDebitSatang = allocate(exposed);
  return { refundDebitSatang,disputeDebitSatang:totalDebitSatang-refundDebitSatang,totalDebitSatang };
}

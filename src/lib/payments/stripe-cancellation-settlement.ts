import { calculateTaxWithholding } from './tax-withholding';

export function planRetainedCancellationSettlement(input: {
  cashTeacherNetSatang: number; walletTeacherNetSatang: number;
  cashTeacherRefundDebitSatang: number; walletTeacherRefundDebitSatang: number;
}) {
  for (const amount of Object.values(input)) {
    if (!Number.isSafeInteger(amount) || amount<0) throw new Error('invalid_cancellation_settlement');
  }
  const cash = input.cashTeacherNetSatang-input.cashTeacherRefundDebitSatang;
  const wallet = input.walletTeacherNetSatang-input.walletTeacherRefundDebitSatang;
  const retainedGrossSatang = cash+wallet;
  const originalNetSatang = input.cashTeacherNetSatang+input.walletTeacherNetSatang;
  if (cash<0 || wallet<0 || !Number.isSafeInteger(retainedGrossSatang) || !Number.isSafeInteger(originalNetSatang)) {
    throw new Error('invalid_cancellation_settlement');
  }
  const tax = calculateTaxWithholding(retainedGrossSatang);
  const cashPayoutCapSatang = retainedGrossSatang===0 ? 0
    : Number(BigInt(tax.payoutAmountSatang)*BigInt(cash)/BigInt(retainedGrossSatang));
  return { originalNetSatang,retainedGrossSatang,
    refundPendingNeutralizationSatang: originalNetSatang-retainedGrossSatang,
    taxWithheldSatang:tax.taxWithheldSatang,taxExemptReason:tax.taxExemptReason,
    payoutAmountSatang:tax.payoutAmountSatang,cashPayoutCapSatang,
    walletPayoutSatang:tax.payoutAmountSatang-cashPayoutCapSatang };
}

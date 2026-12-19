export const TAX_WITHHOLDING_RATE = 0.03;
export const TAX_WITHHOLDING_THRESHOLD_SATANG = 100_000;

export function calculateTaxWithholding(netAmountSatang: number) {
  if (!Number.isSafeInteger(netAmountSatang) || netAmountSatang < 0) {
    throw new Error('invalid_net_amount');
  }
  const belowThreshold = netAmountSatang < TAX_WITHHOLDING_THRESHOLD_SATANG;
  const taxWithheldSatang = belowThreshold ? 0 : Math.round(netAmountSatang * TAX_WITHHOLDING_RATE);
  return {
    taxWithheldSatang,
    payoutAmountSatang: netAmountSatang - taxWithheldSatang,
    taxExemptReason: belowThreshold ? 'below_threshold_1000' : null,
  } as const;
}

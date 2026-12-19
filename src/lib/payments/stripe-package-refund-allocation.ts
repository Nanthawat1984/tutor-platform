import { allocateStripeRefund } from './stripe-refund-allocation';

export function allocateStripePackageRefund(input: {
  chargedSatang: number; refundedSatang: number; cashTeacherNetSatang: number;
  totalTeacherNetSatang: number; releasedGrossSatang: number; releasedPayoutSatang: number;
}) {
  for (const amount of Object.values(input)) {
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('invalid_package_refund_basis');
  }
  const { totalTeacherNetSatang: total, releasedGrossSatang: released, cashTeacherNetSatang: cash } = input;
  if (total <= 0 || cash > total || released > total || input.releasedPayoutSatang > released) {
    throw new Error('invalid_package_refund_basis');
  }
  const loss = allocateStripeRefund({ chargedSatang: input.chargedSatang, refundedSatang: input.refundedSatang,
    teacherCashShareSatang: cash, recordedRefundSatang: 0, recordedTeacherDebitSatang: 0 }).targetTeacherDebitSatang;
  const releasedCashGross = Number(BigInt(released) * BigInt(cash) / BigInt(total));
  const releasedCashPayout = Number(BigInt(input.releasedPayoutSatang) * BigInt(cash) / BigInt(total));
  // Unreleased cash earnings absorb the loss first; wallet-funded earnings remain.
  const pendingDebitSatang = Math.min(loss, cash - releasedCashGross);
  const releasedGrossDebit = loss - pendingDebitSatang;
  const availableDebitSatang = releasedCashGross === 0 ? 0
    : Number((BigInt(releasedGrossDebit) * BigInt(releasedCashPayout) + BigInt(releasedCashGross) / 2n) / BigInt(releasedCashGross));
  return { refundedSatang: input.refundedSatang, pendingDebitSatang, availableDebitSatang };
}

export function allocatePackageWalletRefund(input:Parameters<typeof allocateStripePackageRefund>[0]) {
  // Validate common bounds using the same planner; the wallet uses complements
  // of the cash release so both sources conserve rounding to the last satang.
  allocateStripePackageRefund({...input,chargedSatang:input.totalTeacherNetSatang,refundedSatang:0});
  const walletNet=input.totalTeacherNetSatang-input.cashTeacherNetSatang;
  const loss=allocateStripeRefund({chargedSatang:input.chargedSatang,refundedSatang:input.refundedSatang,
    teacherCashShareSatang:walletNet,recordedRefundSatang:0,recordedTeacherDebitSatang:0}).targetTeacherDebitSatang;
  const releasedGross=input.releasedGrossSatang-Number(BigInt(input.releasedGrossSatang)*BigInt(input.cashTeacherNetSatang)/BigInt(input.totalTeacherNetSatang));
  const releasedPayout=input.releasedPayoutSatang-Number(BigInt(input.releasedPayoutSatang)*BigInt(input.cashTeacherNetSatang)/BigInt(input.totalTeacherNetSatang));
  const pendingDebitSatang=Math.min(loss,walletNet-releasedGross);
  const availableDebitSatang=releasedGross===0?0:Number((BigInt(loss-pendingDebitSatang)*BigInt(releasedPayout)+BigInt(releasedGross)/2n)/BigInt(releasedGross));
  return {pendingDebitSatang,availableDebitSatang};
}

import {planRetainedCancellationSettlement} from './stripe-cancellation-settlement';

export function planRetainedPackageSettlement(input:{cashTeacherNetSatang:number;totalTeacherNetSatang:number;
  releasedGrossSatang:number;cashPendingDebitSatang:number;walletPendingDebitSatang:number}) {
  for(const value of Object.values(input)) if(!Number.isSafeInteger(value)||value<0) throw new Error('invalid_package_settlement');
  const total=input.totalTeacherNetSatang;
  if(total<=0||input.cashTeacherNetSatang>total||input.releasedGrossSatang>total) throw new Error('invalid_package_settlement');
  const releasedCash=Number(BigInt(input.releasedGrossSatang)*BigInt(input.cashTeacherNetSatang)/BigInt(total));
  const plan=planRetainedCancellationSettlement({
    cashTeacherNetSatang:input.cashTeacherNetSatang-releasedCash,
    walletTeacherNetSatang:total-input.cashTeacherNetSatang-(input.releasedGrossSatang-releasedCash),
    cashTeacherRefundDebitSatang:input.cashPendingDebitSatang,walletTeacherRefundDebitSatang:input.walletPendingDebitSatang,
  });
  return {...plan,originalReleasedGrossSatang:input.releasedGrossSatang};
}

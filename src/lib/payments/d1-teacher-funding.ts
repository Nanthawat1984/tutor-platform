import type {D1SessionDatabase} from '../auth/d1-session';

/** Source-backed entitlement, not a claim about Stripe's available bank balance. */
export async function getD1TeacherFunding(db:D1SessionDatabase,teacherId:string,livemode:boolean) {
  const row=await db.prepare(`SELECT
    coalesce((SELECT available FROM teacher_adjusted_payables WHERE teacher_id=?),0) AS payable,
    coalesce(sum(available_satang),0) AS funded FROM (
      SELECT s.available_satang FROM stripe_booking_source_balances s JOIN payments p ON p.id=s.payment_id
      JOIN bookings b ON b.id=p.booking_id
      WHERE s.teacher_id=? AND p.stripe_livemode=? AND p.status='paid' AND p.stripe_charge_id IS NOT NULL
        AND s.available_satang>0 AND (b.status='completed' OR (b.status='cancelled' AND EXISTS(
          SELECT 1 FROM stripe_cancellation_settlements c WHERE c.payment_id=p.id AND c.status='released')))
      UNION ALL SELECT s.available_satang FROM stripe_package_source_balances s
      JOIN package_payment_records p ON p.id=s.payment_id
      WHERE s.teacher_id=? AND p.stripe_livemode=? AND p.status='paid' AND p.stripe_charge_id IS NOT NULL AND s.available_satang>0
    )`).bind(teacherId,teacherId,Number(livemode),teacherId,Number(livemode)).first() as {payable:number;funded:number}|null;
  const payable=row?.payable??0;
  const funded=row?.funded??0;
  if(!Number.isSafeInteger(payable)||!Number.isSafeInteger(funded)||payable<0||funded<0) throw new Error('invalid_teacher_funding');
  const cashBackedPayableSatang=Math.min(payable,funded);
  return {payableSatang:payable,cashBackedPayableSatang,fundingGapSatang:payable-cashBackedPayableSatang};
}

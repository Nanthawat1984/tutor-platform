import type {D1BookingDatabase} from '../bookings/d1-booking-payment';
import {prepareD1PackageRetainedSettlement} from './d1-stripe-package-retained-settlement';

/** Requires complete original-source/debt/recovery proofs; no automatic tax correction. */
export async function resolveD1CompletedPackageRefund(db:D1BookingDatabase,paymentId:string) {
  await prepareD1PackageRetainedSettlement(db,paymentId);
  const token=crypto.randomUUID();
  await db.batch([
    db.prepare(`UPDATE stripe_package_retained_settlements SET status='released',released_at=unixepoch(),release_token=?
      WHERE payment_id=? AND status='prepared' AND EXISTS(SELECT 1 FROM stripe_package_retained_release_proofs proof
        WHERE proof.payment_id=stripe_package_retained_settlements.payment_id AND proof.request_id=stripe_package_retained_settlements.request_id)`)
      .bind(token,paymentId),
    db.prepare(`UPDATE stripe_package_refund_authorizations SET resolved_at=unixepoch()
      WHERE payment_id=? AND resolved_at IS NULL AND (EXISTS(
        SELECT 1 FROM stripe_package_completed_refund_candidates c
        WHERE c.payment_id=stripe_package_refund_authorizations.payment_id
          AND c.request_id=stripe_package_refund_authorizations.request_id)
        OR EXISTS(SELECT 1 FROM stripe_package_retained_release_proofs proof JOIN stripe_package_retained_settlements s ON s.payment_id=proof.payment_id
          WHERE proof.payment_id=stripe_package_refund_authorizations.payment_id AND s.status='released'))`).bind(paymentId),
    db.prepare(`UPDATE stripe_package_financial_holds SET resolved_at=unixepoch()
      WHERE payment_id=? AND kind='refund' AND resolved_at IS NULL AND (EXISTS(
        SELECT 1 FROM stripe_package_completed_refund_candidates c WHERE c.payment_id=stripe_package_financial_holds.payment_id)
        OR EXISTS(SELECT 1 FROM stripe_package_retained_release_proofs proof JOIN stripe_package_retained_settlements s ON s.payment_id=proof.payment_id
          WHERE proof.payment_id=stripe_package_financial_holds.payment_id AND s.status='released'))`)
      .bind(paymentId),
  ]);
}

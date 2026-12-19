// ยกเลิกทางเงินของ booking เมื่อ admin ลบบัญชีผู้ปกครอง/นักเรียน
//
// ปัญหาเดิม: หน้า admin batch ตั้ง bookings.status='cancelled' ตรง ๆ
// โดยไม่แตะ payment ที่เป็น 'paid' แล้ว — เงิน escrow ของครูค้างใน
// wallet ตลอดไป และผู้ปกครองไม่ได้เงินคืน
//
// helper นี้ยกเลิกผ่านเส้นทางเดียวกับ resolveBookingDispute (booking-actions):
//   - payment paid ยังไม่ปล่อย escrow → เครดิตเงินเข้า wallet ผู้ปกครอง +
//     ตัด pendingBalance ครูลง (clamp ≥ 0) + ติดป้าย refund ลง payment
//   - payment paid ที่ปล่อย escrow แล้ว → ครูได้เงินแล้ว เครดิตผู้ปกครองอย่างเดียว
//   - payment pending/awaiting_review → ยกเลิกเฉย ๆ (ไม่มีเงินให้คืน)
//   - จองด้วยเครดิตแพ็กเกจ → คืนเครดิต 1 ครั้งผ่าน refundPackageCredit
// หมายเหตุ: ตั้ง payment.status = 'refunded' ไม่ได้ในเชิงระบบ deploy
// เพราะ Cloud Functions trigger onPaymentStatusChange จะหัก pendingBalance
// ซ้ำ เราจึงป้ายกำกับ refund แบบเดียวกับ dispute (ระบบเดียวกันทุกเส้นทาง)

import type { Firestore } from 'firebase-admin/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { COLLECTIONS } from '@/types/firestore';
import { getOrCreateWallet } from '@/lib/payments/process';
import { creditParentWallet } from '@/lib/parent-wallet';
import { refundPackageCredit } from '@/lib/packages';

export interface AdminCancelCleanupResult {
  ok: true;
  bookingsCancelled: number;
  refundTotal: number;      // เงินที่คืนผู้ปกครอง (บาท)
  escrowNeutralized: number; // รายการ escrow ที่ตัดออกจาก wallet ครู
}

/** payment เคยผ่านการคืนเงิน (เส้นทางใดก็ได้) — กันคืนซ้ำ */
function alreadyRefunded(payment: any): boolean {
  return Boolean(payment.refundDestination || payment.disputeRefund || payment.adminCancelRefund);
}

/** escrow ของ payment นี้ถูกปล่อยให้ครูแล้วหรือยัง */
function escrowReleased(payment: any): boolean {
  return payment.payoutAmount !== undefined || payment.taxWithheldAt !== undefined;
}

export async function adminCancelBookingsForAccountCleanup(
  db: Firestore,
  input: { bookingIds: string[]; note: string; adminId?: string },
): Promise<AdminCancelCleanupResult> {
  let bookingsCancelled = 0;
  let refundTotal = 0;
  let escrowNeutralized = 0;

  for (const bookingId of input.bookingIds) {
    const bookingRef = db.collection(COLLECTIONS.BOOKINGS).doc(bookingId);
    const bookingSnap = await bookingRef.get();
    if (!bookingSnap.exists) continue;
    const booking = bookingSnap.data() as any;

    // ── จองด้วยเครดิตแพ็กเกจ: คืนเครดิต 1 ครั้งเสมอ (เทียบเท่า full refund) ──
    // ⚠️ idempotency: refundPackageCredit ไม่มี marker ของตัวเอง — ยิงซ้ำ = +เครดิตซ้ำ
    // ทุกกรณี จึงกันด้วย marker บน booking (`accountCleanupRefunded`)
    if (booking.paidWithCredit && booking.packagePurchaseId) {
      if (!booking.accountCleanupRefunded) {
        await refundPackageCredit(db, booking.packagePurchaseId, bookingId);
      }
    } else {
      const paymentsSnap = await db.collection(COLLECTIONS.PAYMENTS)
        .where('bookingId', '==', bookingId)
        .get();
      for (const paymentDoc of paymentsSnap.docs) {
        const payment = paymentDoc.data() as any;
        if (payment.status === 'pending' || payment.status === 'awaiting_review') {
          await paymentDoc.ref.update({
            status: 'cancelled',
            note: 'booking_cancelled',
            updatedAt: FieldValue.serverTimestamp(),
          });
          continue;
        }
        if (payment.status !== 'paid' || alreadyRefunded(payment)) continue;

        const gross = Math.round(Number(payment.amount) || 0);
        if (gross > 0) {
          await creditParentWallet(db, {
            parentId: payment.parentId || booking.parentId,
            amount: gross,
            kind: 'refund',
            bookingId,
            paymentId: paymentDoc.id,
            note: input.note,
          });
          refundTotal += gross;
        }

        // escrow ยังไม่ปล่อย → ตัดยอดรอปล่อยออกจาก wallet ครู (ไม่หักติดลบ)
        let neutralized = false;
        const netAmount = Math.round(Number(payment.netAmount) || 0);
        if (!escrowReleased(payment) && netAmount > 0 && payment.teacherId) {
          const wallet = await getOrCreateWallet(db, payment.teacherId);
          await db.runTransaction(async (tx) => {
            const wal = await tx.get(wallet.ref);
            const w = (wal.exists ? wal.data() : {}) as any;
            const pending = Math.round((Number(w.pendingBalance) || 0) * 100) / 100;
            tx.update(wallet.ref, {
              pendingBalance: Math.max(0, Math.round((pending - netAmount) * 100) / 100),
              updatedAt: FieldValue.serverTimestamp(),
            });
          });
          neutralized = true;
          escrowNeutralized += 1;
        }

        await paymentDoc.ref.update({
          refundDestination: 'parent_wallet_credit',
          refundAmount: gross,
          adminCancelRefund: {
            amount: gross,
            escrowNeutralized: neutralized,
            note: input.note,
            by: input.adminId || null,
            at: FieldValue.serverTimestamp(),
          },
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }

    // หมายเหตุแปะเพียงครั้งเดียว (กันซ้ำถ้ายิง cleanup ซ้ำบน booking เดิม)
    const existingNotes = String(booking.notes || '');
    const notes = existingNotes.includes(input.note)
      ? existingNotes
      : (existingNotes ? `${existingNotes} | ${input.note}` : input.note);
    await bookingRef.update({
      status: 'cancelled',
      notes,
      // marker กันคืนเครดิตแพ็กเกจซ้ำ (เงินสดกันด้วย payment trail อยู่แล้ว)
      ...(booking.paidWithCredit && booking.packagePurchaseId && !booking.accountCleanupRefunded
        ? { accountCleanupRefunded: { packagePurchaseId: booking.packagePurchaseId, note: input.note, at: FieldValue.serverTimestamp() } }
        : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    bookingsCancelled += 1;
  }

  return { ok: true, bookingsCancelled, refundTotal, escrowNeutralized };
}

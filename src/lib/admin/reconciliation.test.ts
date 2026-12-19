import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error Node's built-in TypeScript runner needs the explicit extension.
import { buildReconciliationRows, summarizeReconciliationRows, type ReconciliationBooking, type ReconciliationPayment } from './reconciliation.ts';

const booking: ReconciliationBooking = {
  id: 'booking-1',
  teacherId: 'teacher-1',
  teacherName: 'ครูเอ',
  studentName: 'น้องบี',
  courseTitle: 'คณิตศาสตร์',
  bookingDate: '2026-08-24',
  startTime: '16:30',
  endTime: '17:30',
  status: 'pending',
  totalPrice: 500,
};

test('uses the latest payment for each booking and marks a paid booking clearly', () => {
  const payments: ReconciliationPayment[] = [
    { id: 'payment-old', bookingId: 'booking-1', status: 'pending', amount: 500, createdAtMillis: 1 },
    { id: 'payment-new', bookingId: 'booking-1', status: 'paid', amount: 500, paidAtMillis: 3, createdAtMillis: 3, payoutAmount: 390 },
  ];

  const [row] = buildReconciliationRows({ bookings: [booking], payments, attendance: [], payouts: [] });

  assert.equal(row.paymentId, 'payment-new');
  assert.equal(row.paymentStatus, 'paid');
  assert.equal(row.escrowStatus, 'released');
});

test('distinguishes missing payment, awaiting review, and pending escrow', () => {
  const rows = buildReconciliationRows({
    bookings: [
      booking,
      { ...booking, id: 'booking-2', studentName: 'น้องซี' },
      { ...booking, id: 'booking-3', studentName: 'น้องดี' },
    ],
    payments: [
      { id: 'payment-review', bookingId: 'booking-2', status: 'awaiting_review', amount: 500, createdAtMillis: 2 },
      { id: 'payment-paid', bookingId: 'booking-3', status: 'paid', amount: 500, createdAtMillis: 3 },
    ],
    attendance: [],
    payouts: [],
  });

  assert.deepEqual(rows.map((row) => [row.paymentStatus, row.escrowStatus]), [
    ['missing', 'not_paid'],
    ['awaiting_review', 'not_paid'],
    ['paid', 'pending'],
  ]);
});

test('summarizes reconciliation rows for admin cards', () => {
  const rows = buildReconciliationRows({
    bookings: [booking, { ...booking, id: 'booking-2' }, { ...booking, id: 'booking-3' }],
    payments: [
      { id: 'payment-review', bookingId: 'booking-2', status: 'awaiting_review', amount: 500, createdAtMillis: 2 },
      { id: 'payment-paid', bookingId: 'booking-3', status: 'paid', amount: 500, createdAtMillis: 3, payoutAmount: 390 },
    ],
    attendance: [],
    payouts: [],
  });

  assert.deepEqual(summarizeReconciliationRows(rows), {
    total: 3,
    paid: 1,
    awaitingReview: 1,
    unpaid: 1,
    escrowPending: 0,
    escrowReleased: 1,
    escrowRefunded: 0,
  });
});

// บั๊กแสดงผลชายใหย: payment ที่คืนเงินแล้วผ่าน trail (adminCancelRefund / disputeRefund /
// refundDestination) ยังถูกนับเป็น 'รอเรียน/รอปล่อย' ทำให้ยอดค้างของครูโห่หอ้นมากเกินจริง
test('บั๊กแสดงผล: trail refund → สถานะ คืนเงินแล้ว + เหตุผล ไม่นับในยอดรอปล่อย', () => {
  const payments: ReconciliationPayment[] = [
    { id: 'p-admin-cancel', bookingId: 'b-a', status: 'paid', amount: 500, createdAtMillis: 1, refundTrail: true, refundNote: 'ยกเลิกโดย admin (ลบบัญชีผู้ปกครอง)' },
    { id: 'p-dispute', bookingId: 'b-b', status: 'paid', amount: 500, createdAtMillis: 2, refundTrail: true, refundNote: 'คืนเต็ม — ตัดสินข้อพิพาท' },
    { id: 'p-plain', bookingId: 'b-c', status: 'paid', amount: 500, createdAtMillis: 3, refundTrail: true, refundNote: 'คืนเข้า wallet ผู้ปกครอง' },
  ];
  const rows = buildReconciliationRows({
    bookings: [
      { ...booking, id: 'b-a' },
      { ...booking, id: 'b-b' },
      { ...booking, id: 'b-c' },
    ],
    payments,
    attendance: [],
    payouts: [],
  });

  assert.deepEqual(rows.map((row) => row.escrowStatus), ['refunded', 'refunded', 'refunded']);
  assert.equal(rows[0].refundReason, 'ยกเลิกโดย admin (ลบบัญชีผู้ปกครอง)', 'เหตุผลต้องถูกส่งไปแสดงหน้าแรก');

  const summary = summarizeReconciliationRows(rows);
  assert.equal(summary.escrowPending, 0, 'รายการคืนเงินแล้วต้องไม่นับเป็นยอดรอปล่อย');
  assert.equal(summary.escrowRefunded, 3);
});

test('บั๊กแสดงผล: escrow ปล่อยไปแล้ว (จานเก้าครูได้เงินแล้ว) ต้องติด released แม้มี trail refund', () => {
  const [row] = buildReconciliationRows({
    bookings: [booking],
    payments: [
      { id: 'p-both', bookingId: 'booking-1', status: 'paid', amount: 500, createdAtMillis: 1, payoutAmount: 388, refundTrail: true, refundNote: 'คืนเต็ม' },
    ],
    attendance: [],
    payouts: [],
  });

  assert.equal(row.escrowStatus, 'released', 'ครูได้เงินไปแล้ว ไม่เปลี่ยนเป็นคืนเงินแล้ว');
});

test('D1 package-credit bookings are not shown as unpaid and follow release/refund ledger state', () => {
  const packageBooking: ReconciliationBooking = {
    ...booking,
    id: 'package-booking',
    totalPrice: 0,
    isPackageCredit: true,
    packageCreditAmount: 400,
    packageCreditNetAmount: 320,
  };
  const [pending] = buildReconciliationRows({ bookings: [packageBooking], payments: [], attendance: [], payouts: [] });
  assert.equal(pending.isPackageCredit, true);
  assert.equal(pending.paymentStatus, 'paid');
  assert.equal(pending.paymentMethod, 'package_credit');
  assert.equal(pending.paymentId, null);
  assert.equal(pending.paymentAmount, 400);
  assert.equal(pending.escrowStatus, 'pending');

  const [released] = buildReconciliationRows({ bookings: [{ ...packageBooking, creditReleased: true }], payments: [], attendance: [], payouts: [] });
  assert.equal(released.escrowStatus, 'released');

  const [refunded] = buildReconciliationRows({ bookings: [{ ...packageBooking, creditRefunded: true }], payments: [], attendance: [], payouts: [] });
  assert.equal(refunded.escrowStatus, 'refunded');
  assert.equal(refunded.refundReason, 'คืนเครดิตแพ็กเกจแล้ว');
});

test('keeps released escrow visible when D1 payment status is refunded after teacher release', () => {
  const [row] = buildReconciliationRows({
    bookings: [booking],
    payments: [{ id: 'refund-after-release', bookingId: booking.id, status: 'refunded', payoutAmount: 320, amount: 500 }],
    attendance: [],
    payouts: [],
  });
  assert.equal(row.escrowStatus, 'released');
});

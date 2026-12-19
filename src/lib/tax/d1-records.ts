import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

export type D1TaxRecord = {
  id: string;
  source: 'booking' | 'package';
  teacherId: string;
  teacherName: string;
  teacherTaxId: string;
  paidAtMs: number | null;
  withheldAtMs: number | null;
  courseTitle: string;
  studentName: string;
  amountSatang: number;
  feeSatang: number;
  netSatang: number;
  taxSatang: number;
  payoutSatang: number;
  taxExemptReason: string | null;
  method: string;
};

const payloadSchema = z.object({ payload: z.string().nullable() });
// A retained cancellation has its own frozen release basis. Later refunds do
// not erase historical withholding; any tax correction needs a separate trail.
const bookingTaxBasis = `coalesce((SELECT s.retained_gross_satang FROM stripe_cancellation_settlements s
  WHERE s.payment_id=p.id AND s.status='released'),p.net_amount_satang+p.wallet_payout_satang)`;
const recordSchema = z.object({
  id: z.string(), source: z.enum(['booking', 'package']), teacherId: z.string(), teacherName: z.string(),
  teacherTaxId: z.string().nullable(), paidAtMs: z.number().int().nullable(), withheldAtMs: z.number().int().nullable(),
  courseTitle: z.string().nullable(), studentName: z.string().nullable(),
  amountSatang: z.number().int().nonnegative(), feeSatang: z.number().int().nonnegative(),
  netSatang: z.number().int().nonnegative(), taxSatang: z.number().int().nonnegative(),
  payoutSatang: z.number().int().nonnegative().nullable(), taxExemptReason: z.string().nullable(), method: z.string(),
});

function parseRecords(payload: string | null) {
  if (!payload) return [];
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return [];
  }
  return z.array(recordSchema).parse(value).map((row) => ({
    ...row,
    teacherTaxId: row.teacherTaxId || '',
    courseTitle: row.courseTitle || '-',
    studentName: row.studentName || '-',
    payoutSatang: row.payoutSatang ?? 0,
  }));
}

async function retainedPackageTaxRecords(db:D1SessionDatabase,teacherId:string|null,period?:{year:number;month:number}) {
  const year=period?String(period.year):null;
  const month=period?String(period.month+1).padStart(2,'0'):null;
  const row=await db.prepare(`SELECT json_group_array(json_object(
    'id','package-retained:'||item.payment_id,'source','package','teacherId',item.teacher_id,'teacherName',item.teacher_name,
    'teacherTaxId',item.tax_id,'paidAtMs',item.released_at*1000,'withheldAtMs',item.released_at*1000,
    'courseTitle',item.course_title,'studentName',item.student_name,'amountSatang',item.retained_gross_satang,
    'feeSatang',0,'netSatang',item.retained_gross_satang,'taxSatang',item.tax_withheld_satang,
    'payoutSatang',item.payout_amount_satang,'taxExemptReason',item.tax_exempt_reason,'method','package_refund_settlement')) AS payload
    FROM (SELECT s.*,teacher.display_name AS teacher_name,tax.tax_id,course.title AS course_title,student.name AS student_name
      FROM stripe_package_retained_settlements s JOIN package_payment_records pay ON pay.id=s.payment_id
      JOIN package_purchases p ON p.id=pay.purchase_id JOIN accounts teacher ON teacher.id=s.teacher_id
      LEFT JOIN teacher_tax_profiles tax ON tax.teacher_id=s.teacher_id
      LEFT JOIN courses course ON course.id=p.course_id LEFT JOIN students student ON student.id=p.student_id
      WHERE s.status='released' AND s.released_at IS NOT NULL AND s.retained_gross_satang>0
        AND (? IS NULL OR s.teacher_id=?) AND (? IS NULL OR strftime('%Y',s.released_at,'unixepoch')=?)
        AND (? IS NULL OR strftime('%m',s.released_at,'unixepoch')=?) AND (?=0 OR s.tax_withheld_satang>0)
      ORDER BY s.released_at DESC,s.payment_id DESC LIMIT 500) item`)
    .bind(teacherId,teacherId,year,year,month,month,period?1:0).first();
  return parseRecords(payloadSchema.parse(row).payload);
}

export async function getD1AdminTaxReport(
  db: D1SessionDatabase,
  input: { year: number; month: number },
) {
  const month = String(input.month + 1).padStart(2, '0');
  const row = await db.prepare(`
    SELECT json_group_array(json_object(
      'id', item.id, 'source', item.source, 'teacherId', item.teacher_id, 'teacherName', item.teacher_name,
      'teacherTaxId', item.teacher_tax_id, 'paidAtMs', item.paid_at_ms, 'withheldAtMs', item.withheld_at_ms,
      'courseTitle', item.course_title, 'studentName', item.student_name, 'amountSatang', item.amount_satang,
      'feeSatang', item.fee_satang, 'netSatang', item.net_satang, 'taxSatang', item.tax_satang,
      'payoutSatang', item.payout_satang, 'taxExemptReason', item.tax_exempt_reason, 'method', item.method
    )) AS payload
    FROM (
      SELECT p.id AS id, 'booking' AS source, p.teacher_id, teacher.display_name AS teacher_name,
        tax.tax_id AS teacher_tax_id, p.paid_at * 1000 AS paid_at_ms, p.tax_withheld_at * 1000 AS withheld_at_ms,
        course.title AS course_title, student.name AS student_name, ${bookingTaxBasis} AS amount_satang,
        p.platform_fee_satang+p.wallet_platform_fee_satang AS fee_satang, ${bookingTaxBasis} AS net_satang, p.tax_withheld_satang AS tax_satang,
        p.payout_amount_satang AS payout_satang, p.tax_exempt_reason, p.method
      FROM payments p
      JOIN accounts teacher ON teacher.id = p.teacher_id
      LEFT JOIN teacher_tax_profiles tax ON tax.teacher_id = p.teacher_id
      LEFT JOIN bookings booking ON booking.id = p.booking_id
      LEFT JOIN courses course ON course.id = booking.course_id
      LEFT JOIN students student ON student.id = booking.student_id
      WHERE p.tax_withheld_satang > 0 AND p.tax_withheld_at IS NOT NULL
        AND strftime('%Y', p.tax_withheld_at, 'unixepoch') = ?
        AND strftime('%m', p.tax_withheld_at, 'unixepoch') = ?
      UNION ALL
      SELECT 'package:' || ledger.id AS id, 'package' AS source, ledger.teacher_id,
        teacher.display_name AS teacher_name, tax.tax_id AS teacher_tax_id,
        ledger.created_at * 1000 AS paid_at_ms, ledger.created_at * 1000 AS withheld_at_ms,
        course.title AS course_title, student.name AS student_name,
        ledger.gross_amount_satang AS amount_satang, 0 AS fee_satang,
        ledger.gross_amount_satang AS net_satang, ledger.tax_withheld_satang AS tax_satang,
        ledger.amount_satang AS payout_satang, ledger.tax_exempt_reason, 'package_credit' AS method
      FROM package_escrow_ledger ledger
      JOIN accounts teacher ON teacher.id = ledger.teacher_id
      LEFT JOIN teacher_tax_profiles tax ON tax.teacher_id = ledger.teacher_id
      JOIN bookings booking ON booking.id = ledger.booking_id
      LEFT JOIN courses course ON course.id = booking.course_id
      LEFT JOIN students student ON student.id = booking.student_id
      WHERE ledger.kind = 'release' AND ledger.bucket = 'available' AND ledger.tax_withheld_satang > 0
        AND strftime('%Y', ledger.created_at, 'unixepoch') = ?
        AND strftime('%m', ledger.created_at, 'unixepoch') = ?
      ORDER BY withheld_at_ms ASC, id ASC LIMIT 1000
    ) AS item
  `).bind(String(input.year), month, String(input.year), month).first();
  const retained=await retainedPackageTaxRecords(db,null,input);
  return [...parseRecords(payloadSchema.parse(row).payload),...retained]
    .sort((a,b)=>(a.withheldAtMs||0)-(b.withheldAtMs||0)||a.id.localeCompare(b.id)).slice(0,1000);
}

export async function getD1TeacherTaxRecords(db: D1SessionDatabase, teacherId: string) {
  const [payments, packageReleases, retained] = await Promise.all([
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', item.id, 'source', 'booking', 'teacherId', item.teacher_id, 'teacherName', item.teacher_name,
        'teacherTaxId', item.teacher_tax_id, 'paidAtMs', item.paid_at * 1000,
        'withheldAtMs', item.tax_withheld_at * 1000, 'courseTitle', item.course_title,
        'studentName', item.student_name, 'amountSatang', item.amount_satang,
        'feeSatang', item.platform_fee_satang, 'netSatang', item.net_amount_satang,
        'taxSatang', item.tax_withheld_satang, 'payoutSatang', item.payout_amount_satang,
        'taxExemptReason', item.tax_exempt_reason, 'method', item.method
      )) AS payload
      FROM (
        SELECT p.id,p.teacher_id,a.display_name AS teacher_name,tax.tax_id AS teacher_tax_id,
          p.paid_at,p.tax_withheld_at,c.title AS course_title,s.name AS student_name,
          p.amount_satang+p.wallet_applied_satang AS amount_satang,
          p.platform_fee_satang+p.wallet_platform_fee_satang AS platform_fee_satang,
          ${bookingTaxBasis} AS net_amount_satang,p.tax_withheld_satang,
          p.payout_amount_satang,p.tax_exempt_reason,p.method
        FROM payments p JOIN accounts a ON a.id = p.teacher_id
        LEFT JOIN teacher_tax_profiles tax ON tax.teacher_id = p.teacher_id
        LEFT JOIN bookings b ON b.id = p.booking_id
        LEFT JOIN courses c ON c.id = b.course_id
        LEFT JOIN students s ON s.id = b.student_id
        WHERE p.teacher_id = ? AND (p.status = 'paid' OR (p.status='refunded' AND p.tax_withheld_at IS NOT NULL))
        ORDER BY p.paid_at DESC, p.id DESC LIMIT 500
      ) AS item
    `).bind(teacherId).first(),
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', item.id, 'source', 'package', 'teacherId', item.teacher_id, 'teacherName', item.teacher_name,
        'teacherTaxId', item.teacher_tax_id, 'paidAtMs', item.created_at * 1000, 'withheldAtMs', item.created_at * 1000,
        'courseTitle', item.course_title, 'studentName', item.student_name,
        'amountSatang', item.gross_amount_satang, 'feeSatang', 0, 'netSatang', item.gross_amount_satang,
        'taxSatang', item.tax_withheld_satang, 'payoutSatang', item.amount_satang,
        'taxExemptReason', item.tax_exempt_reason, 'method', 'package_credit'
      )) AS payload
      FROM (
        SELECT ledger.id,ledger.teacher_id,teacher.display_name AS teacher_name,tax.tax_id AS teacher_tax_id,
          ledger.created_at,course.title AS course_title,student.name AS student_name,
          ledger.gross_amount_satang,ledger.tax_withheld_satang,ledger.amount_satang,ledger.tax_exempt_reason
        FROM package_escrow_ledger ledger
        JOIN accounts teacher ON teacher.id = ledger.teacher_id
        LEFT JOIN teacher_tax_profiles tax ON tax.teacher_id = ledger.teacher_id
        JOIN bookings booking ON booking.id = ledger.booking_id
        LEFT JOIN courses course ON course.id = booking.course_id
        LEFT JOIN students student ON student.id = booking.student_id
        WHERE ledger.teacher_id = ? AND ledger.kind = 'release' AND ledger.bucket = 'available'
          AND ledger.gross_amount_satang > 0
        ORDER BY ledger.created_at DESC, ledger.id DESC LIMIT 500
      ) AS item
    `).bind(teacherId).first(),
    retainedPackageTaxRecords(db,teacherId),
  ]);
  const paymentRows = parseRecords(payloadSchema.parse(payments).payload);
  const packageRows = parseRecords(payloadSchema.parse(packageReleases).payload);
  return [...paymentRows, ...packageRows,...retained].sort((a, b) => (b.paidAtMs || 0) - (a.paidAtMs || 0));
}

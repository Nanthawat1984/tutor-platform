import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

export type D1PackageDatabase = D1SessionDatabase;

type JsonRow = { payload?: string } | null;

export type D1TeacherPackageDashboard = {
  courses: Array<{ id: string; title: string; pricePerSession: number }>;
  packages: Array<{
    id: string; title: string; courseTitle: string; sessionsTotal: number;
    priceTotal: number; discountPercent: number; isActive: boolean; soldCount: number;
  }>;
  activeCredits: number;
  soldPackages: number;
  revenueBaht: number;
};

export type D1PublicPackage = {
  id: string; teacherId: string; teacherName: string; courseId: string; courseTitle: string;
  title: string; sessionsTotal: number; priceTotal: number; pricePerSession: number;
  discountPercent: number; singlePricePerSession: number;
};

export type D1PackagePurchaseForm = {
  package: D1PublicPackage & { durationMinutes: number; soldCount: number };
  students: Array<{ id: string; name: string }>;
  owned: Array<{ id: string; studentId: string | null; studentName: string | null; sessionsRemaining: number; sessionsTotal: number; status: string; createdAt: number }>;
};

export type D1ParentPackageDetails = {
  id: string; packageTitle: string; courseTitle: string; courseId: string; studentId: string | null;
  amount: number; sessionsTotal: number; sessionsUsed: number; sessionsRemaining: number;
  status: string; studentName: string | null; durationMinutes: number;
  paymentProvider: string; paymentStatus: string | null; financialHold: number;
};

function parseRows<T>(row: JsonRow): T[] {
  if (!row?.payload) return [];
  try {
    const value: unknown = JSON.parse(row.payload);
    return Array.isArray(value) ? value as T[] : [];
  } catch {
    return [];
  }
}

const packageInput = z.object({
  courseId: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(120),
  sessionsTotal: z.number().finite().int().min(2).max(50),
  priceTotal: z.number().finite().positive().max(1_000_000_000),
});

const packageProjection = `
  p.id, p.teacher_id AS teacherId, a.display_name AS teacherName,
  p.course_id AS courseId, c.title AS courseTitle, p.title,
  p.sessions_total AS sessionsTotal, p.price_satang / 100.0 AS priceTotal,
  p.price_satang / 100.0 / p.sessions_total AS pricePerSession,
  CASE WHEN c.price_satang * p.sessions_total > 0
    THEN max(0, round(((c.price_satang * p.sessions_total - p.price_satang) * 100.0) / (c.price_satang * p.sessions_total)))
    ELSE 0 END AS discountPercent,
  c.price_satang / 100.0 AS singlePricePerSession
`;

export async function listD1TeacherPackageDashboard(
  db: D1PackageDatabase,
  teacherId: string,
): Promise<D1TeacherPackageDashboard> {
  const [courseRow, packageRow, summary] = await Promise.all([
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', id, 'title', title, 'pricePerSession', price_satang / 100.0
      )) AS payload
      FROM (SELECT id, title, price_satang FROM courses WHERE teacher_id = ? AND is_active = 1 ORDER BY id LIMIT 50)
    `).bind(teacherId).first() as Promise<JsonRow>,
    db.prepare(`
      SELECT json_group_array(json_object(
        'id', p.id, 'title', p.title, 'courseTitle', c.title,
        'sessionsTotal', p.sessions_total, 'priceTotal', p.price_satang / 100.0,
        'discountPercent', CASE WHEN c.price_satang * p.sessions_total > 0
          THEN max(0, round(((c.price_satang * p.sessions_total - p.price_satang) * 100.0) / (c.price_satang * p.sessions_total))) ELSE 0 END,
        'isActive', p.is_active, 'soldCount', p.sold_count
      )) AS payload
      FROM (
        SELECT * FROM packages WHERE teacher_id = ? ORDER BY id DESC LIMIT 50
      ) p JOIN courses c ON c.id = p.course_id
    `).bind(teacherId).first() as Promise<JsonRow>,
    db.prepare(`
      SELECT
        coalesce((SELECT sum(sold_count) FROM packages WHERE teacher_id = ?), 0) AS soldPackages,
        coalesce((SELECT sum(sessions_remaining) FROM package_purchases WHERE teacher_id = ? AND status = 'active'), 0) AS activeCredits,
        coalesce((SELECT sum(amount_satang) FROM package_purchases WHERE teacher_id = ? AND status IN ('active', 'depleted')), 0) AS revenueSatang
    `).bind(teacherId, teacherId, teacherId).first() as Promise<{ soldPackages?: number; activeCredits?: number; revenueSatang?: number } | null>,
  ]);
  return {
    courses: parseRows(courseRow).map((course: any) => ({ ...course, pricePerSession: Number(course.pricePerSession) || 0 })),
    packages: parseRows(packageRow).map((pkg: any) => ({
      ...pkg, isActive: Number(pkg.isActive) === 1,
      sessionsTotal: Number(pkg.sessionsTotal) || 0, priceTotal: Number(pkg.priceTotal) || 0,
      discountPercent: Number(pkg.discountPercent) || 0, soldCount: Number(pkg.soldCount) || 0,
    })),
    activeCredits: Number(summary?.activeCredits || 0),
    soldPackages: Number(summary?.soldPackages || 0),
    revenueBaht: Number(summary?.revenueSatang || 0) / 100,
  };
}

export async function listD1PublicPackages(
  db: D1PackageDatabase,
  input: { courseId?: string; teacherId?: string } = {},
): Promise<D1PublicPackage[]> {
  const filters = [
    'p.is_active = 1',
    'c.is_active = 1',
    't.account_id IS NOT NULL',
    input.courseId ? 'p.course_id = ?' : '',
    input.teacherId ? 'p.teacher_id = ?' : '',
  ].filter(Boolean).join(' AND ');
  const params = [
    ...(input.courseId ? [input.courseId] : []),
    ...(input.teacherId ? [input.teacherId] : []),
  ];
  const row = await db.prepare(`
    SELECT json_group_array(json(item)) AS payload FROM (
      SELECT json_object(
        'id', p.id, 'teacherId', p.teacher_id, 'teacherName', a.display_name,
        'courseId', p.course_id, 'courseTitle', c.title, 'title', p.title,
        'sessionsTotal', p.sessions_total, 'priceTotal', p.price_satang / 100.0,
        'pricePerSession', p.price_satang / 100.0 / p.sessions_total,
        'discountPercent', CASE WHEN c.price_satang * p.sessions_total > 0
          THEN max(0, round(((c.price_satang * p.sessions_total - p.price_satang) * 100.0) / (c.price_satang * p.sessions_total)))
          ELSE 0 END,
        'singlePricePerSession', c.price_satang / 100.0
      ) AS item
      FROM packages p
      JOIN courses c ON c.id = p.course_id
      JOIN public_tutor_accounts t ON t.account_id = p.teacher_id
      JOIN accounts a ON a.id = p.teacher_id
      WHERE ${filters}
      ORDER BY p.id DESC LIMIT 50
    )
  `).bind(...params).first() as JsonRow;
  return parseRows<D1PublicPackage>(row);
}

export async function createD1TeacherPackage(
  db: D1PackageDatabase,
  input: { teacherId: string; courseId: string; title: string; sessionsTotal: number; priceTotal: number },
): Promise<
  | { ok: true; id: string; discountPercent: number }
  | { ok: false; error: 'invalid_input' | 'course_not_found' | 'no_discount'; listTotal?: number }
> {
  const parsed = packageInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const course = await db.prepare(`
    SELECT c.id, c.title, c.price_satang AS priceSatang
    FROM courses c JOIN accounts a ON a.id = c.teacher_id
    WHERE c.id = ? AND c.teacher_id = ? AND c.is_active = 1 AND a.role = 'teacher' AND a.disabled_at IS NULL
  `).bind(parsed.data.courseId, input.teacherId).first() as { id?: string; title?: string; priceSatang?: number } | null;
  if (!course?.id) return { ok: false, error: 'course_not_found' };
  const listTotalSatang = Number(course.priceSatang || 0) * parsed.data.sessionsTotal;
  const priceSatang = Math.round(parsed.data.priceTotal * 100);
  if (!Number.isSafeInteger(priceSatang) || priceSatang <= 0 || priceSatang >= listTotalSatang) {
    return { ok: false, error: 'no_discount', listTotal: listTotalSatang / 100 };
  }
  const discountPercent = Math.max(0, Math.round(((listTotalSatang - priceSatang) / listTotalSatang) * 100));
  const id = crypto.randomUUID();
  const result = await db.prepare(`
    INSERT INTO packages (id, teacher_id, course_id, title, sessions_total, price_satang, is_active, sold_count)
    SELECT ?, a.id, c.id, ?, ?, ?, 1, 0
    FROM accounts a JOIN courses c ON c.teacher_id = a.id
    WHERE a.id = ? AND a.role = 'teacher' AND a.disabled_at IS NULL AND c.id = ? AND c.is_active = 1
  `).bind(id, parsed.data.title, parsed.data.sessionsTotal, priceSatang, input.teacherId, parsed.data.courseId).run();
  if (result.meta.changes !== 1) return { ok: false, error: 'course_not_found' };
  return { ok: true, id, discountPercent };
}

export async function setD1TeacherPackageActive(
  db: D1PackageDatabase,
  input: { teacherId: string; packageId: string; isActive: boolean },
): Promise<'updated' | 'not_found' | 'forbidden'> {
  const owner = await db.prepare('SELECT teacher_id AS teacherId FROM packages WHERE id = ?')
    .bind(input.packageId).first() as { teacherId?: string } | null;
  if (!owner) return 'not_found';
  if (owner.teacherId !== input.teacherId) return 'forbidden';
  const result = await db.prepare(`
    UPDATE packages SET is_active = ?
    WHERE id = ? AND teacher_id = ?
      AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = ? AND a.role = 'teacher' AND a.disabled_at IS NULL)
  `).bind(input.isActive ? 1 : 0, input.packageId, input.teacherId, input.teacherId).run();
  return result.meta.changes === 1 ? 'updated' : 'forbidden';
}

export async function getD1PublicPackagePurchaseForm(
  db: D1PackageDatabase,
  packageId: string,
  parentId: string,
): Promise<D1PackagePurchaseForm | null> {
  const pkg = await db.prepare(`
    SELECT ${packageProjection}, c.duration_minutes AS durationMinutes, p.sold_count AS soldCount
    FROM packages p JOIN courses c ON c.id = p.course_id
    JOIN public_tutor_accounts t ON t.account_id = p.teacher_id
    JOIN accounts a ON a.id = p.teacher_id
    WHERE p.id = ? AND p.is_active = 1 AND c.is_active = 1
      AND a.role = 'teacher' AND a.disabled_at IS NULL
  `).bind(packageId).first() as (D1PublicPackage & { durationMinutes: number; soldCount: number }) | null;
  if (!pkg) return null;
  const [studentRow, ownedRow] = await Promise.all([
    db.prepare(`SELECT json_group_array(json_object('id', id, 'name', name)) AS payload
      FROM (SELECT id, name FROM students WHERE parent_id = ? ORDER BY created_at DESC, id LIMIT 20)`)
      .bind(parentId).first() as Promise<JsonRow>,
    db.prepare(`SELECT json_group_array(json_object(
      'id', p.id, 'studentId', p.student_id, 'studentName', s.name, 'sessionsRemaining', p.sessions_remaining,
      'sessionsTotal', p.sessions_total, 'status', p.status, 'createdAt', p.created_at * 1000
    )) AS payload
      FROM (SELECT * FROM package_purchases WHERE parent_id = ? AND package_id = ? ORDER BY created_at DESC LIMIT 10) p
      LEFT JOIN students s ON s.id = p.student_id`)
      .bind(parentId, packageId).first() as Promise<JsonRow>,
  ]);
  return {
    package: { ...pkg, durationMinutes: Number(pkg.durationMinutes) || 0, soldCount: Number(pkg.soldCount) || 0 },
    students: parseRows(studentRow),
    owned: parseRows(ownedRow),
  };
}

export async function getD1ParentPackageDetails(
  db: D1PackageDatabase,
  input: { parentId: string; purchaseId: string },
): Promise<D1ParentPackageDetails | null> {
  return await db.prepare(`
    SELECT p.id, pkg.title AS packageTitle, c.title AS courseTitle, p.course_id AS courseId,
      p.student_id AS studentId,
      p.amount_satang / 100.0 AS amount, p.sessions_total AS sessionsTotal,
      p.sessions_used AS sessionsUsed, p.sessions_remaining AS sessionsRemaining,
      p.status, s.name AS studentName, c.duration_minutes AS durationMinutes,
      coalesce(r.payment_provider,'mock') AS paymentProvider,r.status AS paymentStatus,
      EXISTS(SELECT 1 FROM stripe_package_financial_holds h WHERE h.payment_id=r.id AND h.resolved_at IS NULL) AS financialHold
    FROM package_purchases p
    JOIN packages pkg ON pkg.id = p.package_id
    JOIN courses c ON c.id = p.course_id
    LEFT JOIN students s ON s.id = p.student_id
    LEFT JOIN package_payment_records r ON r.id=p.payment_id
    WHERE p.id = ? AND p.parent_id = ?
  `).bind(input.purchaseId, input.parentId).first() as Promise<D1ParentPackageDetails | null>;
}

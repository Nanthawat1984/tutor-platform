import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

const teacherTaxInput = z.object({
  actorId: z.string().min(1).max(128),
  teacherId: z.string().min(1).max(128),
  taxId: z.string().length(13).regex(/^\d{13}$/).nullable(),
  taxAddress: z.string().max(500).nullable(),
  taxAddrNo: z.string().max(100).nullable(),
  taxSubdistrict: z.string().max(60).nullable(),
  taxDistrict: z.string().max(60).nullable(),
  taxProvince: z.string().max(60).nullable(),
  taxPostcode: z.string().length(5).regex(/^\d{5}$/).nullable(),
});
const companyInput = z.object({
  adminId: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(120),
  taxId: z.string().length(13).regex(/^\d{13}$/).nullable(),
  address: z.string().max(500).nullable(),
  branch: z.string().trim().min(1).max(60),
  addrNo: z.string().max(100).nullable(),
  subdistrict: z.string().max(60).nullable(),
  district: z.string().max(60).nullable(),
  province: z.string().max(60).nullable(),
  postcode: z.string().length(5).regex(/^\d{5}$/).nullable(),
});

export async function getD1TeacherTaxProfile(db: D1SessionDatabase, teacherId: string) {
  return db.prepare(`
    SELECT a.id AS teacherId, a.display_name AS displayName, a.email,
      tax.tax_id AS taxId, tax.tax_address AS taxAddress, tax.tax_addr_no AS taxAddrNo,
      tax.tax_subdistrict AS taxSubdistrict, tax.tax_district AS taxDistrict,
      tax.tax_province AS taxProvince, tax.tax_postcode AS taxPostcode
    FROM accounts a LEFT JOIN teacher_tax_profiles tax ON tax.teacher_id = a.id
    WHERE a.id = ? AND a.role = 'teacher' AND a.disabled_at IS NULL
  `).bind(teacherId).first() as Promise<{
    teacherId?: string; displayName?: string; email?: string; taxId?: string | null;
    taxAddress?: string | null; taxAddrNo?: string | null; taxSubdistrict?: string | null;
    taxDistrict?: string | null; taxProvince?: string | null; taxPostcode?: string | null;
  } | null>;
}

export async function updateD1TeacherTaxProfile(db: D1SessionDatabase, input: unknown) {
  const parsed = teacherTaxInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  const value = parsed.data;
  if (value.actorId !== value.teacherId) return { ok: false, error: 'forbidden' as const };
  const result = await db.prepare(`
    INSERT INTO teacher_tax_profiles (
      teacher_id, tax_id, tax_address, tax_addr_no, tax_subdistrict, tax_district, tax_province, tax_postcode, updated_at
    ) SELECT id, ?, ?, ?, ?, ?, ?, ?, unixepoch()
      FROM accounts WHERE id = ? AND role = 'teacher' AND disabled_at IS NULL
    ON CONFLICT(teacher_id) DO UPDATE SET
      tax_id = excluded.tax_id, tax_address = excluded.tax_address, tax_addr_no = excluded.tax_addr_no,
      tax_subdistrict = excluded.tax_subdistrict, tax_district = excluded.tax_district,
      tax_province = excluded.tax_province, tax_postcode = excluded.tax_postcode, updated_at = unixepoch()
  `).bind(
    value.taxId, value.taxAddress, value.taxAddrNo, value.taxSubdistrict, value.taxDistrict,
    value.taxProvince, value.taxPostcode, value.teacherId,
  ).run();
  return result.success && result.meta.changes === 1 ? { ok: true as const } : { ok: false as const, error: 'teacher_not_found' as const };
}

export async function getD1CompanyProfile(db: D1SessionDatabase) {
  const row = await db.prepare(`SELECT name, tax_id AS taxId, address, branch,
      addr_no AS addrNo, subdistrict, district, province, postcode
    FROM company_profile WHERE id = 'company'`).bind().first() as {
    name?: string; taxId?: string | null; address?: string | null; branch?: string;
    addrNo?: string | null; subdistrict?: string | null; district?: string | null;
    province?: string | null; postcode?: string | null;
  } | null;
  return row || { name: 'บริษัท TutorFinder จำกัด', taxId: null, address: null, branch: 'สำนักงานใหญ่', addrNo: null, subdistrict: null, district: null, province: null, postcode: null };
}

export async function updateD1CompanyProfile(db: D1SessionDatabase, input: unknown) {
  const parsed = companyInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  const value = parsed.data;
  const result = await db.prepare(`
    INSERT INTO company_profile (
      id, name, tax_id, address, branch, addr_no, subdistrict, district, province, postcode, updated_by, updated_at
    ) SELECT 'company', ?, ?, ?, ?, ?, ?, ?, ?, ?, id, unixepoch()
      FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, tax_id = excluded.tax_id, address = excluded.address, branch = excluded.branch,
      addr_no = excluded.addr_no, subdistrict = excluded.subdistrict, district = excluded.district,
      province = excluded.province, postcode = excluded.postcode, updated_by = excluded.updated_by, updated_at = unixepoch()
  `).bind(
    value.name, value.taxId, value.address, value.branch, value.addrNo, value.subdistrict,
    value.district, value.province, value.postcode, value.adminId,
  ).run();
  return result.success && result.meta.changes === 1 ? { ok: true as const } : { ok: false as const, error: 'admin_not_found' as const };
}

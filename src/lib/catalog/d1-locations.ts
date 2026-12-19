import { z } from 'zod';
import type { D1SessionDatabase } from '@/lib/auth/d1-session';

type D1Database = Pick<D1SessionDatabase, 'prepare'>;
const locationInput = z.object({
  teacherId: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(120),
  address: z.string().trim().max(300).nullable().default(null),
  subdistrict: z.string().trim().max(80).nullable().default(null),
  district: z.string().trim().max(80).nullable().default(null),
  province: z.string().trim().max(80).nullable().default(null),
  postalCode: z.string().trim().max(10).nullable().default(null),
  latitude: z.number().finite().min(-90).max(90).nullable().default(null),
  longitude: z.number().finite().min(-180).max(180).nullable().default(null),
  isOnline: z.boolean().default(false),
});

export async function listD1TeacherLocations(db: D1Database, teacherId: string) {
  const row = await db.prepare(`
    SELECT json_group_array(json_object('id', id, 'name', name, 'address', address, 'subdistrict', subdistrict,
      'district', district, 'province', province, 'postalCode', postal_code, 'latitude', latitude, 'longitude', longitude,
      'isOnline', is_online, 'isActive', is_active, 'createdAt', created_at * 1000)) AS payload
    FROM teacher_locations WHERE teacher_id = ? AND is_active = 1 ORDER BY created_at DESC LIMIT 100
  `).bind(teacherId).first() as { payload?: string } | null;
  return JSON.parse(row?.payload || '[]') as Array<Record<string, unknown>>;
}

export async function createD1TeacherLocation(db: D1Database, input: unknown) {
  const parsed = locationInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' as const };
  const value = parsed.data;
  const result = await db.prepare(`
    INSERT INTO teacher_locations (id, teacher_id, name, address, subdistrict, district, province, postal_code, latitude, longitude, is_online)
    SELECT ?, a.id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM accounts AS a WHERE a.id = ? AND a.role = 'teacher' AND a.disabled_at IS NULL
  `).bind(crypto.randomUUID(), value.name, value.address, value.subdistrict, value.district, value.province, value.postalCode, value.latitude, value.longitude, value.isOnline ? 1 : 0, value.teacherId).run();
  return result.success && result.meta.changes === 1 ? { ok: true as const } : { ok: false as const, error: 'teacher_not_found' as const };
}

export async function deleteD1TeacherLocation(db: D1Database, teacherId: string, locationId: string) {
  const result = await db.prepare('UPDATE teacher_locations SET is_active = 0, updated_at = unixepoch() WHERE id = ? AND teacher_id = ? AND is_active = 1').bind(locationId, teacherId).run();
  return { ok: result.success && result.meta.changes === 1 };
}

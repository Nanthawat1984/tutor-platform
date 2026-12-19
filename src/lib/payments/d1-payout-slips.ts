import type { D1SessionDatabase } from '@/lib/auth/d1-session';
import type { SessionUser } from '@/lib/auth/session';
import type { PrivateFiles } from '@/lib/catalog/teacher-documents';

const maxPayoutSlipBytes = 10 * 1024 * 1024;

type PayoutFile = { extension: string; contentType: string };

function payoutFileType(contentType: string, bytes: Uint8Array): PayoutFile | null {
  if (contentType === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { extension: 'jpg', contentType };
  }
  if (contentType === 'image/png' && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, i) => bytes[i] === byte)) {
    return { extension: 'png', contentType };
  }
  if (contentType === 'image/webp'
    && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') {
    return { extension: 'webp', contentType };
  }
  if (contentType === 'application/pdf' && String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-') {
    return { extension: 'pdf', contentType };
  }
  return null;
}

export async function uploadD1PayoutSlip(
  db: D1SessionDatabase,
  files: PrivateFiles,
  session: SessionUser,
  payoutId: string,
  file: File,
) {
  const admin = await db.prepare("SELECT id FROM accounts WHERE id = ? AND role = 'admin' AND disabled_at IS NULL")
    .bind(session.uid).first();
  if (!admin) return { ok: false as const, error: 'forbidden', status: 403 };
  if (!payoutId || payoutId.length > 128) return { ok: false as const, error: 'invalid_payout_id', status: 400 };
  if (!(file instanceof File) || file.size === 0) return { ok: false as const, error: 'missing_file', status: 400 };
  if (file.size > maxPayoutSlipBytes) return { ok: false as const, error: 'file_too_large', status: 400 };

  const payout = await db.prepare("SELECT id, status, slip_object_key AS previousKey FROM payouts WHERE id = ?")
    .bind(payoutId).first() as { id?: string; status?: string; previousKey?: string | null } | null;
  if (!payout?.id) return { ok: false as const, error: 'payout_not_found', status: 404 };
  if (payout.status !== 'requested' && payout.status !== 'processing') {
    return { ok: false as const, error: 'payout_not_uploadable', status: 409 };
  }

  const fileBytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const type = payoutFileType(file.type, fileBytes);
  if (!type) return { ok: false as const, error: 'invalid_file_type', status: 400 };

  const key = 'payout-slips/' + payoutId + '/' + crypto.randomUUID() + '.' + type.extension;
  let attached = false;
  try {
    await files.put(key, await file.arrayBuffer());
    const saved = await db.prepare("UPDATE payouts SET slip_object_key = ?, slip_content_type = ?, slip_file_name = ?, slip_uploaded_at = unixepoch(), updated_at = unixepoch() WHERE id = ? AND status IN ('requested', 'processing')")
      .bind(key, type.contentType, 'payout-slip.' + type.extension, payoutId).run();
    if (!saved.success || saved.meta.changes !== 1) {
      await files.delete(key).catch(() => undefined);
      return { ok: false as const, error: 'payout_not_uploadable', status: 409 };
    }
    attached = true;
    if (payout.previousKey) await files.delete(payout.previousKey).catch(() => undefined);
    return { ok: true as const, path: key };
  } catch {
    if (!attached) await files.delete(key).catch(() => undefined);
    return { ok: false as const, error: 'upload_failed', status: 500 };
  }
}

import { z } from 'zod';
import type { D1SessionDatabase } from '../auth/d1-session';
import type { SessionUser } from '../auth/session';

export type PrivateFileReader = {
  get(key: string): Promise<{ body: ReadableStream } | null>;
};

export type PrivateFiles = PrivateFileReader & {
  head(key: string): Promise<unknown>;
  put(key: string, value: ArrayBuffer): Promise<unknown>;
  delete(key: string): Promise<void>;
};

const responseHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const documentRow = z.object({ object_key: z.string().min(1) });
export const maxTeacherDocumentBytes = 10 * 1024 * 1024;

export async function getD1TeacherDocumentStatus(db: D1SessionDatabase, teacherId: string) {
  const row = await db.prepare(`
    SELECT
      max(CASE WHEN kind = 'id_card' THEN 1 ELSE 0 END) AS idCard,
      max(CASE WHEN kind = 'bank_book' THEN 1 ELSE 0 END) AS bankBook
    FROM teacher_review_documents WHERE teacher_id = ?
  `).bind(teacherId).first();
  const status = z.object({ idCard: z.literal(1).or(z.literal(0)).nullable(), bankBook: z.literal(1).or(z.literal(0)).nullable() }).parse(row);
  return { idCard: status.idCard === 1, bankBook: status.bankBook === 1 };
}

function teacherDocumentKind(kind: string) {
  if (kind === 'id-card') return 'id_card';
  if (kind === 'book-bank') return 'bank_book';
  return null;
}

function documentExtension(bytes: Uint8Array) {
  if ([0x25, 0x50, 0x44, 0x46, 0x2d].every((byte, index) => bytes[index] === byte)) return 'pdf';
  if ([0xff, 0xd8, 0xff].every((byte, index) => bytes[index] === byte)) return 'jpg';
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)) return 'png';
  return null;
}

export async function uploadD1TeacherDocument(
  db: D1SessionDatabase,
  files: PrivateFiles,
  session: SessionUser | null,
  kind: string,
  file: File,
) {
  if (session?.role !== 'teacher') return 403;
  const documentKind = teacherDocumentKind(kind);
  if (!documentKind || file.size === 0) return 400;
  if (file.size > maxTeacherDocumentBytes) return 413;
  const extension = documentExtension(new Uint8Array(await file.slice(0, 8).arrayBuffer()));
  if (!extension) return 415;

  const current = await db.prepare(`
    SELECT d.object_key FROM teacher_profiles AS t
    JOIN accounts AS a ON a.id = t.account_id
    LEFT JOIN teacher_review_documents AS d ON d.teacher_id = t.account_id AND d.kind = ?
    WHERE a.id = ? AND a.role = 'teacher' AND a.disabled_at IS NULL
  `).bind(documentKind, session.uid).first();
  if (!current) return 403;
  const { object_key: previousKey } = documentRow.extend({ object_key: z.string().nullable() }).parse(current);
  const key = `kyc/${crypto.randomUUID()}.${extension}`;
  await files.put(key, await file.arrayBuffer());
  const saved = await db.prepare(`
    INSERT INTO teacher_review_documents (teacher_id, kind, object_key, uploaded_at)
    SELECT t.account_id, ?, ?, unixepoch()
    FROM teacher_profiles AS t JOIN accounts AS a ON a.id = t.account_id
    WHERE a.id = ? AND a.role = 'teacher' AND a.disabled_at IS NULL
      AND (SELECT object_key FROM teacher_review_documents WHERE teacher_id = a.id AND kind = ?) IS ?
    ON CONFLICT(teacher_id, kind) DO UPDATE SET
      object_key = excluded.object_key, uploaded_at = excluded.uploaded_at
    RETURNING object_key
  `).bind(documentKind, key, session.uid, documentKind, previousKey).first();
  if (!saved) {
    await files.delete(key);
    return 409;
  }
  if (previousKey) await files.delete(previousKey).catch(() => undefined);
  return 201;
}

export async function readD1TeacherDocument(
  db: D1SessionDatabase,
  files: PrivateFileReader,
  session: SessionUser | null,
  teacherId: string,
  kind: string,
): Promise<Response> {
  if (session?.role !== 'admin') {
    return Response.json({ error: 'forbidden' }, { status: 403, headers: responseHeaders });
  }
  const documentKind = teacherDocumentKind(kind);
  if (!documentKind) {
    return Response.json({ error: 'document_kind_not_supported' }, { status: 400, headers: responseHeaders });
  }
  const row = documentRow.safeParse(await db.prepare(`
    SELECT d.object_key
    FROM teacher_review_documents AS d
    JOIN accounts AS teacher ON teacher.id = d.teacher_id
    WHERE d.teacher_id = ? AND d.kind = ? AND teacher.role = 'teacher'
  `).bind(teacherId, documentKind).first());
  const object = row.success ? await files.get(row.data.object_key) : null;
  if (!object) {
    return Response.json({ error: 'document_not_found' }, { status: 404, headers: responseHeaders });
  }

  const extension = row.success ? /\.(pdf|jpg|png)$/.exec(row.data.object_key)?.[0] ?? '' : '';
  return new Response(object.body, {
    headers: {
      ...responseHeaders,
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${kind}${extension}"`,
    },
  });
}

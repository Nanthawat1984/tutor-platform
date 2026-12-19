import { getSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import { maxTeacherDocumentBytes, uploadD1TeacherDocument } from '@/lib/catalog/teacher-documents';

const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const session = await getSessionUser();
  if (session?.role !== 'teacher' || request.headers.get('Origin') !== new URL(request.url).origin) {
    return Response.json({ error: 'forbidden' }, { status: 403, headers });
  }
  const length = Number(request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(length) || length <= 0) {
    return Response.json({ error: 'content_length_required' }, { status: 411, headers });
  }
  if (length > maxTeacherDocumentBytes + 4096) {
    return Response.json({ error: 'document_too_large' }, { status: 413, headers });
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) {
    return Response.json({ error: 'document_required' }, { status: 400, headers });
  }

  try {
    const db = getSessionDatabase();
    const files = getPrivateFiles();
    if (!db || !files) throw new Error('Document storage unavailable');
    const { kind } = await params;
    const status = await uploadD1TeacherDocument(db, files, session, kind, file);
    return Response.json(status === 201 ? { ok: true } : { error: 'document_upload_rejected' }, { status, headers });
  } catch {
    return Response.json({ error: 'document_upload_failed' }, { status: 503, headers });
  }
}

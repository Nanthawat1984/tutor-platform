import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import { readD1TeacherDocument } from '@/lib/catalog/teacher-documents';

export const runtime = 'nodejs';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; kind: string }> },
) {
  const d1 = getSessionDatabase();
  if (!d1) {
    return NextResponse.json({ error: 'database_unavailable' }, { status: 503 });
  }
  try {
    const files = getPrivateFiles();
    if (!files) throw new Error('Missing private file storage');
    const { id, kind } = await params;
    return await readD1TeacherDocument(d1, files, await getSessionUser(), id, kind);
  } catch {
    return NextResponse.json({ error: 'document_view_failed' }, {
      status: 503,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
}

import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import { canD1TeacherViewStudentPhoto } from '@/lib/students/d1';
import {
  canTeacherViewStudentPhoto,
  isValidStudentPhotoPath,
  STUDENT_PHOTO_MAX_BYTES,
  STUDENT_PHOTO_MIME_TYPES,
} from '@/lib/students/student-photo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function getPhotoBucketName() {
  return process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
    || `${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.firebasestorage.app`;
}

async function getParentOwnedStudent(id: string, uid: string) {
  const { getServerDb } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const db = getServerDb();
  if (!db) return { response: NextResponse.json({ error: 'server_not_configured' }, { status: 500 }) };

  const [studentSnap, userSnap] = await Promise.all([
    db.collection(COLLECTIONS.STUDENTS).doc(id).get(),
    db.collection(COLLECTIONS.USERS).doc(uid).get(),
  ]);
  if (!studentSnap.exists) {
    return { response: NextResponse.json({ error: 'student_not_found' }, { status: 404 }) };
  }
  const student = studentSnap.data() || {};
  if (userSnap.data()?.role !== 'parent' || student.parentId !== uid) {
    return { response: NextResponse.json({ error: 'forbidden' }, { status: 403 }) };
  }
  return { db, studentSnap, student };
}

function getPhotoExtension(contentType: string) {
  return contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/png' ? 'png' : 'webp';
}

function responseHeaders() {
  return { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
}

async function uploadD1Photo(request: Request, studentId: string, session: Awaited<ReturnType<typeof getSessionUser>>) {
  const db = getSessionDatabase();
  const files = getPrivateFiles();
  if (!db || !files) return NextResponse.json({ error: 'storage_not_configured' }, { status: 503, headers: responseHeaders() });
  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403, headers: responseHeaders() });
  }
  if (session?.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: responseHeaders() });

  const owner = await db.prepare(`
    SELECT s.id FROM students s
    JOIN accounts a ON a.id = s.parent_id AND a.role = 'parent' AND a.disabled_at IS NULL
    WHERE s.id = ? AND s.parent_id = ?
  `).bind(studentId, session.uid).first();
  if (!owner) return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: responseHeaders() });

  const formData = await request.formData();
  const fileValue = formData.get('file');
  if (fileValue === null || typeof fileValue === 'string' || typeof fileValue.arrayBuffer !== 'function') {
    return NextResponse.json({ error: 'file_required' }, { status: 400, headers: responseHeaders() });
  }
  const file = fileValue as File;
  if (!(STUDENT_PHOTO_MIME_TYPES as readonly string[]).includes(file.type)) {
    return NextResponse.json({ error: 'unsupported_photo_type' }, { status: 415, headers: responseHeaders() });
  }
  if (file.size === 0) return NextResponse.json({ error: 'file_required' }, { status: 400, headers: responseHeaders() });
  if (file.size > STUDENT_PHOTO_MAX_BYTES) {
    return NextResponse.json({ error: 'photo_too_large' }, { status: 413, headers: responseHeaders() });
  }
  const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const validSignature = file.type === 'image/jpeg'
    ? signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff
    : file.type === 'image/png'
      ? [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => signature[index] === byte)
      : String.fromCharCode(...signature.slice(0, 4)) === 'RIFF'
        && String.fromCharCode(...signature.slice(8, 12)) === 'WEBP';
  if (!validSignature) return NextResponse.json({ error: 'invalid_photo' }, { status: 415, headers: responseHeaders() });

  const photoPath = `student-photos/${studentId}/student-photo-${Date.now()}-${crypto.randomUUID()}.${getPhotoExtension(file.type)}`;
  try {
    await files.put(photoPath, await file.arrayBuffer());
    return NextResponse.json({ photoPath }, { headers: responseHeaders() });
  } catch {
    return NextResponse.json({ error: 'photo_upload_failed' }, { status: 500, headers: responseHeaders() });
  }
}

async function deleteD1Photo(request: Request, studentId: string, session: Awaited<ReturnType<typeof getSessionUser>>) {
  const db = getSessionDatabase();
  const files = getPrivateFiles();
  if (!db || !files) return NextResponse.json({ error: 'storage_not_configured' }, { status: 503, headers: responseHeaders() });
  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return NextResponse.json({ error: 'origin_required' }, { status: 403, headers: responseHeaders() });
  }
  if (session?.role !== 'parent') return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: responseHeaders() });
  const body = await request.json().catch(() => ({})) as { photoPath?: unknown };
  const photoPath = typeof body.photoPath === 'string' ? body.photoPath : '';
  if (!isValidStudentPhotoPath(photoPath, studentId)) {
    return NextResponse.json({ error: 'invalid_photo_path' }, { status: 400, headers: responseHeaders() });
  }
  const row = await db.prepare(`
    SELECT s.photo_path AS photoPath FROM students s
    JOIN accounts a ON a.id = s.parent_id AND a.role = 'parent' AND a.disabled_at IS NULL
    WHERE s.id = ? AND s.parent_id = ?
  `).bind(studentId, session.uid).first() as { photoPath?: string | null } | null;
  if (!row) return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: responseHeaders() });
  if (row.photoPath === photoPath) {
    return NextResponse.json({ error: 'saved_photo_requires_update' }, { status: 409, headers: responseHeaders() });
  }
  try {
    await files.delete(photoPath);
    return NextResponse.json({ deleted: true }, { headers: responseHeaders() });
  } catch {
    return NextResponse.json({ error: 'photo_delete_failed' }, { status: 500, headers: responseHeaders() });
  }
}

async function readD1Photo(studentId: string, session: Awaited<ReturnType<typeof getSessionUser>>) {
  const db = getSessionDatabase();
  const files = getPrivateFiles();
  if (!db || !files) return NextResponse.json({ error: 'storage_not_configured' }, { status: 503, headers: responseHeaders() });
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: responseHeaders() });

  const row = await db.prepare(`
    SELECT s.parent_id AS parentId, s.photo_path AS photoPath
    FROM students s WHERE s.id = ?
  `).bind(studentId).first() as { parentId?: string; photoPath?: string | null } | null;
  if (!row) return NextResponse.json({ error: 'student_not_found' }, { status: 404, headers: responseHeaders() });
  const allowed = session.role === 'parent'
    ? row.parentId === session.uid
    : session.role === 'teacher'
      ? await canD1TeacherViewStudentPhoto(db, { teacherId: session.uid, studentId })
      : false;
  if (!allowed) return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: responseHeaders() });
  if (!row.photoPath || !isValidStudentPhotoPath(row.photoPath, studentId)) {
    return NextResponse.json({ error: 'photo_not_available' }, { status: 404, headers: responseHeaders() });
  }
  const object = await files.get(row.photoPath);
  if (!object) return NextResponse.json({ error: 'photo_not_found' }, { status: 404, headers: responseHeaders() });
  const extension = /\.(jpg|jpeg|png|webp)$/i.exec(row.photoPath)?.[1]?.toLowerCase();
  const mimeType = extension === 'jpg' || extension === 'jpeg'
    ? 'image/jpeg'
    : extension === 'png' ? 'image/png' : 'image/webp';
  return new Response(object.body, { status: 200, headers: { ...responseHeaders(), 'Content-Type': mimeType } });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const { id } = await params;
  if (getSessionDatabase()) return uploadD1Photo(request, id, session);

  const { getServerStorage } = await import('@/lib/firebase/server');
  const storage = getServerStorage();
  if (!storage) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const ownedStudent = await getParentOwnedStudent(id, session.uid);
  if ('response' in ownedStudent) return ownedStudent.response;

  const formData = await request.formData();
  const fileValue = formData.get('file');
  if (fileValue === null || typeof fileValue === 'string' || typeof fileValue.arrayBuffer !== 'function') {
    return NextResponse.json({ error: 'file_required' }, { status: 400 });
  }

  const file = fileValue as File;
  if (!(STUDENT_PHOTO_MIME_TYPES as readonly string[]).includes(file.type)) {
    return NextResponse.json({ error: 'unsupported_photo_type' }, { status: 415 });
  }
  if (file.size > STUDENT_PHOTO_MAX_BYTES) {
    return NextResponse.json({ error: 'photo_too_large' }, { status: 413 });
  }

  const photoPath = `student-photos/${id}/student-photo-${Date.now()}.${getPhotoExtension(file.type)}`;
  try {
    await storage.bucket(getPhotoBucketName()).file(photoPath).save(
      Buffer.from(await file.arrayBuffer()),
      {
        resumable: false,
        metadata: {
          contentType: file.type,
          cacheControl: 'private, no-store',
        },
      },
    );
    return NextResponse.json({ photoPath });
  } catch {
    return NextResponse.json({ error: 'photo_upload_failed' }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const { id } = await params;
  if (getSessionDatabase()) return deleteD1Photo(request, id, session);

  const { getServerStorage } = await import('@/lib/firebase/server');
  const storage = getServerStorage();
  if (!storage) return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });

  const ownedStudent = await getParentOwnedStudent(id, session.uid);
  if ('response' in ownedStudent) return ownedStudent.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  }
  const photoPath = body && typeof body === 'object' && 'photoPath' in body && typeof body.photoPath === 'string'
    ? body.photoPath
    : '';
  if (!isValidStudentPhotoPath(photoPath, id)) {
    return NextResponse.json({ error: 'invalid_photo_path' }, { status: 400 });
  }
  if (ownedStudent.student.photoPath === photoPath) {
    return NextResponse.json({ error: 'saved_photo_requires_update' }, { status: 409 });
  }

  try {
    await storage.bucket(getPhotoBucketName()).file(photoPath).delete({ ignoreNotFound: true });
    return NextResponse.json({ deleted: true });
  } catch {
    return NextResponse.json({ error: 'photo_delete_failed' }, { status: 500 });
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const { id } = await params;
  if (getSessionDatabase()) return readD1Photo(id, session);

  const { getServerDb, getServerStorage } = await import('@/lib/firebase/server');
  const { COLLECTIONS } = await import('@/types/firestore');
  const db = getServerDb();
  const storage = getServerStorage();
  if (!db || !storage) {
    return NextResponse.json({ error: 'server_not_configured' }, { status: 500 });
  }

  const studentSnap = await db.collection(COLLECTIONS.STUDENTS).doc(id).get();
  if (!studentSnap.exists) return NextResponse.json({ error: 'student_not_found' }, { status: 404 });

  const student = studentSnap.data() || {};
  const userSnap = await db.collection(COLLECTIONS.USERS).doc(session.uid).get();
  const role = userSnap.data()?.role;
  if (role === 'parent') {
    if (student.parentId !== session.uid) {
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }
  } else if (role === 'teacher') {
    const bookingsSnap = await db.collection(COLLECTIONS.BOOKINGS)
      .where('studentId', '==', id)
      .get();
    const bookings = bookingsSnap.docs.map((doc) => doc.data());
    if (!canTeacherViewStudentPhoto(bookings, session.uid, id)) {
      return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    }
  } else {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const photoPath = typeof student.photoPath === 'string' ? student.photoPath : '';
  if (!isValidStudentPhotoPath(photoPath, id)) {
    return NextResponse.json({ error: 'photo_not_available' }, { status: 404 });
  }

  const fileRef = storage.bucket(getPhotoBucketName()).file(photoPath);

  try {
    const [exists] = await fileRef.exists();
    if (!exists) return NextResponse.json({ error: 'photo_not_found' }, { status: 404 });

    const [metadata] = await fileRef.getMetadata();
    const mimeType = metadata.contentType || '';
    if (!(STUDENT_PHOTO_MIME_TYPES as readonly string[]).includes(mimeType)) {
      return NextResponse.json({ error: 'unsupported_photo_type' }, { status: 415 });
    }

    const [buffer] = await fileRef.download();
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json({ error: 'photo_not_found' }, { status: 404 });
  }
}

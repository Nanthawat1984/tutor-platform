import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';

export const runtime = 'nodejs';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; imageId: string }> },
) {
  const db = getSessionDatabase();
  const files = getPrivateFiles();
  if (!db || !files) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const { id, imageId } = await params;
  const image = await db.prepare(`SELECT i.object_key AS objectKey, i.content_type AS contentType,
      a.audience, a.published, a.expires_at AS expiresAt
    FROM announcement_images i JOIN announcements a ON a.id = i.announcement_id
    WHERE a.id = ? AND i.id = ?`)
    .bind(id, imageId).first() as { objectKey?: string; contentType?: string; audience?: string; published?: number; expiresAt?: number | null } | null;
  if (!image?.objectKey || !['image/jpeg', 'image/png', 'image/webp'].includes(image.contentType || '')) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const viewer = await getSessionUser();
  const isAdmin = viewer?.role === 'admin';
  const isPublished = Number(image.published) === 1 && (!image.expiresAt || image.expiresAt >= Math.floor(Date.now() / 1000));
  const audienceMatches = image.audience === 'all' || image.audience === viewer?.role;
  if (!isAdmin && (!isPublished || !audienceMatches)) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  const object = await files.get(image.objectKey);
  if (!object) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  return new Response(object.body, {
    headers: {
      'Cache-Control': 'private, no-store',
      'Content-Type': image.contentType as string,
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    },
  });
}

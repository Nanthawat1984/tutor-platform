import { getSessionUser } from '@/lib/auth/session';
import { getPrivateFiles, getSessionDatabase } from '@/lib/auth/session-db';
import { getD1Conversation, sendD1AudioMessage } from '@/lib/chat/d1';

const MAX_BYTES = 5 * 1024 * 1024;
const EXTENSIONS = new Set(['webm', 'm4a', 'ogg']);
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session || (session.role !== 'parent' && session.role !== 'teacher')) return Response.json({ error: 'unauthorized' }, { status: 401, headers });
  if (request.headers.get('Origin') !== new URL(request.url).origin) return Response.json({ error: 'origin_required' }, { status: 403, headers });
  const length = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(length) && length > MAX_BYTES + 4096) return Response.json({ error: 'audio_too_large' }, { status: 413, headers });
  const db = getSessionDatabase();
  if (!db) return Response.json({ error: 'server_not_configured' }, { status: 503, headers });
  const { id } = await params;
  if (!await getD1Conversation(db, id, session.uid)) return Response.json({ error: 'forbidden' }, { status: 403, headers });
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  const ext = String(form?.get('ext') || '');
  const clientMsgId = String(form?.get('clientMsgId') || '');
  const durationMs = Number(form?.get('durationMs') || 0);
  let peaks: number[] = [];
  try { peaks = JSON.parse(String(form?.get('peaks') || '[]')) as number[]; } catch { peaks = []; }
  if (!(file instanceof File) || !EXTENSIONS.has(ext) || file.size <= 0 || file.size > MAX_BYTES || durationMs <= 0 || durationMs > 300_000) return Response.json({ error: 'invalid_input' }, { status: 400, headers });
  const path = `chat-audio/${id}/${session.uid}/${clientMsgId}.${ext}`;
  try {
    const files = getPrivateFiles();
    if (!files) return Response.json({ error: 'storage_not_configured' }, { status: 503, headers });
    await files.put(path, await file.arrayBuffer());
    const result = await sendD1AudioMessage(db, { conversationId: id, senderId: session.uid, clientMsgId, audio: { path, ext, durationMs: Math.round(durationMs), size: file.size, peaks: peaks.slice(0, 48).map((value) => Math.max(0, Math.min(1, Number(value) || 0))) } });
    const message = 'message' in result ? result.message : undefined;
    if (!result.ok || !message) { await files.delete(path).catch(() => undefined); return Response.json({ error: result.ok ? 'send_failed' : result.error }, { status: 400, headers }); }
    return Response.json({ ok: true, created: 'created' in result ? result.created : false, message }, { headers });
  } catch {
    return Response.json({ error: 'audio_upload_failed' }, { status: 503, headers });
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session || (session.role !== 'parent' && session.role !== 'teacher')) return Response.json({ error: 'unauthorized' }, { status: 401, headers });
  const db = getSessionDatabase();
  if (!db) return Response.json({ error: 'server_not_configured' }, { status: 503, headers });
  const { id } = await params;
  const conversation = await getD1Conversation(db, id, session.uid);
  if (!conversation) return Response.json({ error: 'forbidden' }, { status: 403, headers });
  const messageId = new URL(request.url).searchParams.get('messageId') || '';
  if (!messageId) return Response.json({ error: 'message_required' }, { status: 400, headers });
  const row = await db.prepare('SELECT audio_json AS audioJson FROM conversation_messages WHERE id = ? AND conversation_id = ? AND type = \'audio\'').bind(messageId, id).first() as { audioJson?: string } | null;
  if (!row?.audioJson) return Response.json({ error: 'audio_not_found' }, { status: 404, headers });
  let audio: { path?: string; ext?: string };
  try { audio = JSON.parse(row.audioJson) as { path?: string; ext?: string }; } catch { return Response.json({ error: 'audio_not_found' }, { status: 404, headers }); }
  if (!audio.path || !audio.path.startsWith(`chat-audio/${id}/`)) return Response.json({ error: 'audio_forbidden' }, { status: 403, headers });
  try {
    const files = getPrivateFiles();
    if (!files) return Response.json({ error: 'storage_not_configured' }, { status: 503, headers });
    const object = await files.get(audio.path);
    if (!object?.body) return Response.json({ error: 'audio_not_found' }, { status: 404, headers });
    const contentType = audio.ext === 'm4a' ? 'audio/mp4' : audio.ext === 'ogg' ? 'audio/ogg' : 'audio/webm';
    return new Response(object.body, { headers: { ...headers, 'Content-Type': contentType } });
  } catch { return Response.json({ error: 'audio_unavailable' }, { status: 503, headers }); }
}

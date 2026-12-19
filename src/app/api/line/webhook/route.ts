import { NextRequest, NextResponse } from 'next/server';
import { env } from 'cloudflare:workers';

async function validSignature(body: ArrayBuffer, signature: string, secret: string) {
  if (!signature) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, body));
  const expected = btoa(String.fromCharCode(...digest));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) diff |= expected.charCodeAt(index) ^ signature.charCodeAt(index);
  return diff === 0;
}

function liffUrl(path: string) {
  const liffId = env.LINE_LIFF_ID;
  return liffId ? 'https://liff.line.me/' + liffId + path : (env.APP_URL || '') + path;
}

async function reply(replyToken: string, messages: Array<Record<string, unknown>>) {
  if (!env.LINE_CHANNEL_ACCESS_TOKEN) return;
  await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.LINE_CHANNEL_ACCESS_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ replyToken, messages }),
  });
}

export async function POST(request: NextRequest) {
  const raw = await request.arrayBuffer();
  if (!env.LINE_CHANNEL_SECRET || !env.LINE_CHANNEL_ACCESS_TOKEN) {
    return NextResponse.json({ ok: true, disabled: true });
  }
  if (!await validSignature(raw, request.headers.get('x-line-signature') || '', env.LINE_CHANNEL_SECRET)) {
    return new Response('Invalid signature', { status: 401 });
  }
  try {
    const payload = JSON.parse(new TextDecoder().decode(raw)) as { events?: Array<Record<string, any>> };
    for (const event of Array.isArray(payload.events) ? payload.events : []) {
      if (!event.replyToken) continue;
      const path = event.type === 'message' && event.message?.type === 'text' && String(event.message.text).includes('จอง')
        ? '/bookings' : '/my-profile';
      const text = event.type === 'follow'
        ? 'สวัสดีค่ะ ยินดีต้อนรับสู่ TutorFinder 🎓\n\nกดเชื่อมบัญชีเพื่อรับแจ้งเตือนการเรียนค่ะ'
        : event.type === 'postback'
          ? 'ได้รับคำสั่งแล้วค่ะ เปิดเมนูเพื่อไปต่อได้เลยนะคะ 🌈'
          : event.type === 'message' && event.message?.type === 'text'
            ? (String(event.message.text).includes('ช่วยเหลือ') ? '📋 กด Rich Menu เพื่อดูการจอง ตารางเรียน และเชื่อมบัญชีค่ะ\n\n' + liffUrl('/my-profile') : 'เปิด TutorFinder ได้ที่นี่ค่ะ\n\n' + liffUrl(path))
            : 'เปิด TutorFinder ได้ที่นี่ค่ะ\n\n' + liffUrl('/my-profile');
      await reply(event.replyToken, [{ type: 'text', text }]);
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: 'webhook_failed' }, { status: 500 });
  }
}

export const dynamic = 'force-dynamic';

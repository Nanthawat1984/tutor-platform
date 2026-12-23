// LIFF sign-in glue — รองรับทั้งเบราว์เซอร์ปกติ (LINE OAuth 2.1 PKCE ผ่าน LIFF SDK)
// และเบราว์เซอร์ในแอป LINE (LIFF WebView) โดยไม่บล็อกเบราว์เซอร์ปกติ
//
// Flow:
//   1) Client: liff.init + liff.login({ redirectUri }) (ถ้ายังไม่ login) → liff.getIDToken()
//   2) Callback return: tryConsumeLiffRedirectToken(liffId) เรียก liff.init() แล้วคืน token หรือ null
//   3) POST /api/line/auth พร้อม { idToken, ... }
//   4) Server: ตรวจ ID token กับ LINE verify endpoint ด้วย LINE_LOGIN_CHANNEL_ID

import { getSafeRedirectPath } from '@/lib/auth/redirects';
import { isLineWebview } from './liff-client';

export interface LiffSignInDecision {
  action: 'direct' | 'login';
}

export interface LiffClientLike {
  init(config: { liffId: string }): Promise<void>;
  isLoggedIn(): boolean;
  login(loginConfig?: { redirectUri?: string }): void;
  logout?(): void;
  getIDToken(): string | null;
}

/**
 * ตรวจสอบเบื้องต้นฝั่ง client ว่า LIFF ID Token หมดอายุหรือใกล้หมดอายุหรือไม่
 * (LIFF ID token มีอายุ 1 ชม. ในขณะที่ access token ค้างอยู่ใน localStorage นานกว่า
 * ทำให้ liff.isLoggedIn() ยังเป็น true แต่ส่งไป verify กับ LINE จะโดน 401)
 */
export function isLineIdTokenExpired(
  idToken: string | null | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
  skewSeconds = 30,
): boolean {
  if (!idToken || typeof idToken !== 'string') return true;
  const parts = idToken.split('.');
  if (parts.length !== 3 || !parts[1]) return false;
  try {
    const base64 = parts[1].replaceAll('-', '+').replaceAll('_', '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = atob(padded);
    const payload = JSON.parse(json) as { exp?: unknown };
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
      return false;
    }
    return payload.exp <= nowSeconds + skewSeconds;
  } catch {
    return false;
  }
}

/**
 * ตัดสินใจว่า client ควรเรียก `liff.getIDToken()` ได้เลย หรือต้องพาไปหน้า
 * login ของ LINE ก่อน (รองรับทั้งเบราว์เซอร์ปกติและ LINE WebView)
 */
export function decideLiffSignInAction(input: {
  inLineWebview: boolean;
  liffLoggedIn: boolean;
}): LiffSignInDecision {
  void input.inLineWebview;
  return input.liffLoggedIn ? { action: 'direct' } : { action: 'login' };
}

/**
 * สร้าง redirectUri ที่ขึ้นต้นด้วย `${origin}/my-profile` เสมอ (สอดคล้องกับ LIFF Endpoint URL)
 * พร้อมแนบปลายทางจริงใน `liff.state` เมื่อปลายทางไม่ใช่ `/my-profile` หรือมี query params
 */
export function buildLiffRedirectUri(
  origin: string,
  targetPath: string,
  extraParams?: Record<string, string | undefined>,
): string {
  const safeTarget = getSafeRedirectPath(targetPath, '/my-profile');
  const baseEndpoint = new URL('/my-profile', origin);
  const targetUrl = new URL(safeTarget, baseEndpoint.origin);
  targetUrl.searchParams.delete('liff.state');

  if (extraParams) {
    for (const [key, value] of Object.entries(extraParams)) {
      if (key === 'liff.state' || typeof value !== 'string' || value.length === 0) continue;
      targetUrl.searchParams.set(key, value);
    }
  }

  const resolvedTarget = `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`;
  if (resolvedTarget !== '/my-profile') {
    baseEndpoint.searchParams.set('liff.state', resolvedTarget);
  }
  return baseEndpoint.toString();
}

/**
 * ตรวจสถานะ LIFF ฝั่ง client แล้วคืน LIFF ID token
 * - หากยังไม่ login จะเรียก `liff.login({ redirectUri })` เพื่อพาไปยืนยันตัวตนกับ LINE แล้วคืน `''`
 * - หาก login แล้วจะคืน ID token ทันที
 */
export async function getLiffIdToken(
  liffId: string,
  options?: { redirectUri?: string; liffClient?: LiffClientLike },
): Promise<string> {
  const trimmedLiffId = liffId.trim();
  if (!trimmedLiffId) throw new Error('ยังไม่ได้ตั้งค่า LIFF ID');

  const liff = options?.liffClient ?? (await import('@line/liff')).default;
  await liff.init({ liffId: trimmedLiffId });

  const decision = decideLiffSignInAction({
    inLineWebview: isLineWebview(),
    liffLoggedIn: liff.isLoggedIn(),
  });
  if (decision.action === 'login') {
    if (options?.redirectUri) {
      liff.login({ redirectUri: options.redirectUri });
    } else {
      liff.login();
    }
    return '';
  }

  const idToken = liff.getIDToken();
  if (!idToken || isLineIdTokenExpired(idToken)) {
    liff.logout?.();
    if (options?.redirectUri) {
      liff.login({ redirectUri: options.redirectUri });
    } else {
      liff.login();
    }
    return '';
  }
  return idToken;
}

/**
 * ใช้เมื่อกลับมาจาก LINE OAuth callback เท่านั้น:
 * เรียก `liff.init({ liffId })` โดยไม่เรียก `liff.login()` ซ้ำหาก `!liff.isLoggedIn()`
 * เพื่อป้องกัน redirect loop กรณีผู้ใช้กดยกเลิก (`?error=access_denied`) หรือไม่มี codeVerifier
 */
export async function tryConsumeLiffRedirectToken(
  liffId: string,
  options?: { liffClient?: LiffClientLike },
): Promise<string | null> {
  const trimmedLiffId = liffId.trim();
  if (!trimmedLiffId) return null;

  try {
    const liff = options?.liffClient ?? (await import('@line/liff')).default;
    await liff.init({ liffId: trimmedLiffId });
    if (!liff.isLoggedIn()) return null;
    const idToken = liff.getIDToken();
    if (!idToken || isLineIdTokenExpired(idToken)) return null;
    return idToken;
  } catch {
    return null;
  }
}

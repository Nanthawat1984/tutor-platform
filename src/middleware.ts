import { NextRequest, NextResponse } from 'next/server';
import { getLiffStatePath, getLiffStateRedirect, hasLineAuthResponse } from '@/lib/line/liff-state';

const SESSION_COOKIE_NAME = '__session';

const LINE_AUTH_PARAMS = [
  'code',
  'state',
  'liffClientId',
  'liffRedirectUri',
  'error',
  'error_description',
  'friendship_status_changed',
] as const;

// Routes that require authentication
const PROTECTED_ROUTES = [
  '/dashboard',
  '/courses',
  '/schedule',
  '/attendance',
  '/earnings',
  '/students',
  '/profile',
  '/explore',
  '/bookings',
  '/progress',
  '/my-bookings',
  '/my-profile',
  '/my-students',
  '/referrals',
  '/messages',
  '/notifications',
  '/admin/',
];

export function middleware(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  const requestOrigin = new URL(request.url).origin;
  const lineAuthResponse = hasLineAuthResponse(search, '');

  if (lineAuthResponse) {
    const liffTarget = getLiffStatePath(search);
    if (liffTarget) {
      const targetUrl = new URL(liffTarget, request.url);
      if (targetUrl.origin === requestOrigin) {
        targetUrl.searchParams.delete('liff.state');
        for (const param of LINE_AUTH_PARAMS) {
          const value = searchParams.get(param);
          if (value !== null) {
            targetUrl.searchParams.set(param, value);
          }
        }
        if (targetUrl.href !== request.url) {
          return NextResponse.redirect(targetUrl);
        }
      }
    }
  } else {
    // ลิงก์จาก LINE OA (Rich Menu ทุก tile) จะผ่าน primary redirect ของ LIFF มาก่อน
    // พร้อม path จริงที่ผู้ใช้กดอยู่ใน `liff.state` — ย้ายไปหน้านั้นทันทีที่ฝั่ง server
    // (ไม่ต้องรอ JS hydrate) และใช้ได้ไม่ว่า Endpoint URL ใน Console จะตั้งเป็นอะไร
    const liffTarget = getLiffStateRedirect(search);
    if (liffTarget) {
      const targetUrl = new URL(liffTarget, request.url);
      if (targetUrl.origin === requestOrigin && targetUrl.href !== request.url) {
        return NextResponse.redirect(targetUrl);
      }
    }
  }

  const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const isLoggedIn = Boolean(sessionToken);

  // Check if the current path matches any protected route
  const isProtected = PROTECTED_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(route + '/'),
  );

  // Redirect unauthenticated users away from protected routes
  if (isProtected && !isLoggedIn) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('redirect', pathname);
    if (lineAuthResponse) {
      for (const param of LINE_AUTH_PARAMS) {
        const value = searchParams.get(param);
        if (value !== null) {
          loginUrl.searchParams.set(param, value);
        }
      }
    }
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Match all paths except static files, images, etc.
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};

import { D1RegisterForm } from '@/components/auth/d1-register-form';
import { getSessionDatabase } from '@/lib/auth/session-db';

export const dynamic = 'force-dynamic';

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ complete?: string; google?: string }>;
}) {
  const usingD1 = Boolean(getSessionDatabase());
  let liffId = process.env.NEXT_PUBLIC_LINE_LIFF_ID?.trim() || '';
  let googleEnabled = Boolean(
    process.env.GOOGLE_OAUTH_CLIENT_ID?.trim()
    && process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim(),
  );

  if (usingD1) {
    const { env } = await import('cloudflare:workers');
    liffId = env.LINE_LIFF_ID?.trim() || liffId;
    const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim() || process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
    const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
    googleEnabled = Boolean(clientId && clientSecret);
  }

  const params = await searchParams;
  const initialComplete = params.complete === 'google' || params.complete === 'line'
    ? params.complete
    : undefined;

  return (
    <D1RegisterForm
      liffId={liffId}
      googleEnabled={googleEnabled}
      initialComplete={initialComplete}
      initialGoogleStatus={params.google}
    />
  );
}

export class LineTokenVerificationError extends Error {
  readonly code = 'LINE_TOKEN_INVALID';

  constructor(message = 'LINE ID token is invalid') {
    super(message);
    this.name = 'LineTokenVerificationError';
  }
}

interface LineVerifyResponse {
  iss?: string;
  sub?: string;
  aud?: string;
  exp?: number;
  name?: string;
  email?: string;
  error?: string;
}

export async function verifyLineIdToken(
  idToken: string,
  expectedChannelId?: string,
): Promise<{ lineUserId: string; channelId: string; name?: string; email?: string }> {
  const channelId = expectedChannelId?.trim() || process.env.LINE_LOGIN_CHANNEL_ID?.trim();
  if (!channelId) throw new LineTokenVerificationError('LINE channel is not configured');

  const response = await fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: idToken, client_id: channelId }),
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) throw new LineTokenVerificationError();

  const payload = await response.json() as LineVerifyResponse;
  const now = Math.floor(Date.now() / 1000);
  if (
    payload.iss !== 'https://access.line.me' ||
    !payload.sub ||
    payload.aud !== channelId ||
    !payload.exp ||
    payload.exp <= now
  ) {
    throw new LineTokenVerificationError();
  }

  const name = typeof payload.name === 'string' && payload.name.trim()
    ? payload.name.trim()
    : undefined;
  const email = typeof payload.email === 'string' && payload.email.trim()
    ? payload.email.trim().toLowerCase()
    : undefined;

  return {
    lineUserId: payload.sub,
    channelId: payload.aud,
    ...(name ? { name } : {}),
    ...(email ? { email } : {}),
  };
}

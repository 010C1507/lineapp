import crypto from 'node:crypto';
import { config } from './config.js';

// ---------- LINE Login (OAuth 2.1 / OpenID Connect) ----------
export function loginRedirectUri() {
  return `${config.publicBaseUrl}/auth/line/callback`;
}

export function buildAuthorizeUrl(state: string, nonce: string) {
  const u = new URL('https://access.line.me/oauth2/v2.1/authorize');
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', config.lineLogin.channelId);
  u.searchParams.set('redirect_uri', loginRedirectUri());
  u.searchParams.set('state', state);
  u.searchParams.set('scope', 'profile openid');
  u.searchParams.set('nonce', nonce);
  return u.toString();
}

export interface LineIdentity { sub: string; name: string; picture?: string }

export async function exchangeCode(code: string, nonce: string): Promise<LineIdentity> {
  const tokenRes = await fetch(`${config.lineApiBase}/oauth2/v2.1/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: loginRedirectUri(),
      client_id: config.lineLogin.channelId,
      client_secret: config.lineLogin.channelSecret,
    }),
  });
  if (!tokenRes.ok) throw new Error(`LINE token exchange failed: ${tokenRes.status} ${await tokenRes.text()}`);
  const token = (await tokenRes.json()) as { id_token: string };

  // Let LINE verify the ID token signature, audience, expiry and nonce.
  const verifyRes = await fetch(`${config.lineApiBase}/oauth2/v2.1/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: token.id_token, client_id: config.lineLogin.channelId, nonce }),
  });
  if (!verifyRes.ok) throw new Error(`LINE id_token verify failed: ${verifyRes.status} ${await verifyRes.text()}`);
  const idt = (await verifyRes.json()) as LineIdentity;
  return { sub: idt.sub, name: idt.name || 'LINE user', picture: idt.picture };
}

// ---------- Messaging API (Official Account) ----------
export function verifyWebhookSignature(rawBody: Buffer, signature: string | undefined) {
  if (!signature || !config.messaging.channelSecret) return false;
  const expected = crypto.createHmac('sha256', config.messaging.channelSecret).update(rawBody).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const botHeaders = () => ({
  Authorization: `Bearer ${config.messaging.accessToken}`,
  'Content-Type': 'application/json',
});

export type LineOutMessage =
  | { type: 'text'; text: string }
  | { type: 'image'; originalContentUrl: string; previewImageUrl: string };

export async function pushMessages(to: string, messages: LineOutMessage[]) {
  const res = await fetch(`${config.lineApiBase}/v2/bot/message/push`, {
    method: 'POST',
    headers: { ...botHeaders(), 'X-Line-Retry-Key': crypto.randomUUID() },
    body: JSON.stringify({ to, messages }),
  });
  if (!res.ok) throw new Error(`LINE push failed: ${res.status} ${await res.text()}`);
}

export async function getBotProfile(userId: string): Promise<{ displayName: string; pictureUrl?: string } | null> {
  try {
    const res = await fetch(`${config.lineApiBase}/v2/bot/profile/${encodeURIComponent(userId)}`, { headers: botHeaders() });
    if (!res.ok) return null;
    return (await res.json()) as { displayName: string; pictureUrl?: string };
  } catch (e) {
    console.error('[line] profile lookup failed', (e as Error).message);
    return null;
  }
}

export async function getMessageContent(messageId: string): Promise<{ data: Buffer; mime: string }> {
  const res = await fetch(`${config.lineDataApiBase}/v2/bot/message/${encodeURIComponent(messageId)}/content`, {
    headers: botHeaders(),
  });
  if (!res.ok) throw new Error(`LINE content fetch failed: ${res.status}`);
  return { data: Buffer.from(await res.arrayBuffer()), mime: res.headers.get('content-type') || 'application/octet-stream' };
}

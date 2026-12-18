import { Router } from 'express';
import crypto from 'node:crypto';
import { config, lineLoginEnabled } from '../config.js';
import { buildAuthorizeUrl, exchangeCode } from '../line.js';
import { setSessionCookie, SESSION_COOKIE } from '../auth.js';
import { upsertLineUser, createDevUser } from '../users.js';

export const authRouter = Router();

const OAUTH_COOKIE = 'chatra_oauth';

authRouter.get('/config', (_req, res) => {
  res.json({ lineLogin: lineLoginEnabled(), devLogin: config.devLogin });
});

authRouter.get('/line/login', (_req, res) => {
  if (!lineLoginEnabled()) return res.status(503).send('LINE Login is not configured (set LINE_LOGIN_CHANNEL_ID / SECRET).');
  const state = crypto.randomBytes(16).toString('hex');
  const nonce = crypto.randomBytes(16).toString('hex');
  res.cookie(OAUTH_COOKIE, JSON.stringify({ state, nonce }), {
    httpOnly: true, sameSite: 'lax', secure: config.publicBaseUrl.startsWith('https://'), maxAge: 10 * 60 * 1000, path: '/auth',
  });
  res.redirect(buildAuthorizeUrl(state, nonce));
});

authRouter.get('/line/callback', async (req, res) => {
  const fail = (reason: string) => res.redirect(`${config.publicBaseUrl}/?login_error=${encodeURIComponent(reason)}`);
  try {
    if (req.query.error) return fail(String(req.query.error_description || req.query.error));
    let saved: { state?: string; nonce?: string } = {};
    try { saved = JSON.parse(req.cookies?.[OAUTH_COOKIE] ?? '{}'); } catch { /* ignore */ }
    res.clearCookie(OAUTH_COOKIE, { path: '/auth' });
    if (!saved.state || saved.state !== req.query.state || !saved.nonce) return fail('invalid_state');
    const identity = await exchangeCode(String(req.query.code ?? ''), saved.nonce);
    const user = await upsertLineUser(identity);
    setSessionCookie(res, user.id);
    res.redirect(`${config.publicBaseUrl}/`);
  } catch (e) {
    console.error('[auth] LINE callback failed', e);
    fail('login_failed');
  }
});

// Local development only: sign in without LINE credentials.
authRouter.post('/dev-login', async (req, res) => {
  if (!config.devLogin) return res.status(404).end();
  const name = String(req.body?.name ?? '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: 'name required' });
  const user = await createDevUser(name);
  setSessionCookie(res, user.id);
  res.json({ ok: true });
});

authRouter.post('/logout', (_req, res) => {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

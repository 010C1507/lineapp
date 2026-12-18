import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { createServer } from 'node:http';
import { config, lineLoginEnabled, messagingEnabled } from './config.js';
import { migrate, pool } from './db.js';
import { ensureBucket } from './storage.js';
import { createSocketServer } from './socket.js';
import { authRouter } from './routes/auth.js';
import { apiRouter } from './routes/api.js';
import { webhookRouter } from './routes/webhook.js';
import { filesRouter } from './routes/files.js';
import { HttpError } from './services.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');
  app.use('/webhook', webhookRouter); // before json(): needs the raw body
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.get('/healthz', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  });
  app.use('/auth', authRouter);
  app.use('/api', apiRouter);
  app.use('/files', filesRouter);
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large' });
    if (err?.code === '22P02') return res.status(400).json({ error: 'invalid input' });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}

async function main() {
  await migrate();
  await ensureBucket();
  const http = createServer(createApp());
  await createSocketServer(http);
  http.listen(config.port, () => {
    console.log(`[server] listening on :${config.port}`);
    console.log(`[server] LINE Login: ${lineLoginEnabled() ? 'on' : 'OFF'} · Messaging API: ${messagingEnabled() ? 'on' : 'OFF'} · dev login: ${config.devLogin ? 'on' : 'off'}`);
    if (lineLoginEnabled()) console.log(`[server] LINE Login callback URL: ${config.publicBaseUrl}/auth/line/callback`);
    if (messagingEnabled()) console.log(`[server] Messaging API webhook URL: ${config.publicBaseUrl}/webhook/line`);
  });
}

if (process.env.NODE_ENV !== 'test') {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import { config } from './config.js';

export const SESSION_COOKIE = 'chatra_session';

export interface AuthUser { id: string }
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { user?: AuthUser } }
}

export function signSession(userId: string) {
  return jwt.sign({ sub: userId }, config.jwtSecret, { expiresIn: '30d' });
}

export function verifySession(token: string | undefined): AuthUser | null {
  if (!token) return null;
  try {
    const p = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;
    return typeof p.sub === 'string' ? { id: p.sub } : null;
  } catch {
    return null;
  }
}

export function setSessionCookie(res: Response, userId: string) {
  res.cookie(SESSION_COOKIE, signSession(userId), {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.publicBaseUrl.startsWith('https://'),
    maxAge: 30 * 24 * 3600 * 1000,
    path: '/',
  });
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const u = verifySession(req.cookies?.[SESSION_COOKIE]);
  if (!u) return res.status(401).json({ error: 'unauthorized' });
  req.user = u;
  next();
}

import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from 'redis';
import { parse as parseCookie } from 'cookie';
import { config } from './config.js';
import { SESSION_COOKIE, verifySession } from './auth.js';
import { setIo, emitToUsers } from './realtime.js';
import { one, q } from './db.js';

export async function createSocketServer(http: HttpServer) {
  const io = new Server(http, { path: '/socket.io', cors: { origin: config.publicBaseUrl, credentials: true } });
  if (config.redisUrl) {
    const pub = createClient({ url: config.redisUrl });
    const sub = pub.duplicate();
    await Promise.all([pub.connect(), sub.connect()]);
    io.adapter(createAdapter(pub, sub));
    console.log('[socket] redis adapter enabled');
  }
  setIo(io);

  io.use((socket, next) => {
    const cookies = parseCookie(socket.handshake.headers.cookie ?? '');
    const u = verifySession(cookies[SESSION_COOKIE]);
    if (!u) return next(new Error('unauthorized'));
    socket.data.userId = u.id;
    next();
  });

  const sharesRoom = async (a: string, b: string, roomId: string) =>
    !!(await one(`SELECT 1 FROM room_members x JOIN room_members y ON x.room_id = y.room_id
      WHERE x.room_id=$1 AND x.user_id=$2 AND y.user_id=$3`, [roomId, a, b]));

  io.on('connection', async (socket) => {
    const userId: string = socket.data.userId;
    await socket.join(`user:${userId}`);
    await q('UPDATE users SET last_seen_at = now() WHERE id=$1', [userId]);
    socket.broadcast.emit('presence', { userId, online: true });

    socket.on('typing', async ({ roomId }: { roomId: string }) => {
      if (typeof roomId !== 'string') return;
      const ids = await q<{ user_id: string }>('SELECT user_id FROM room_members WHERE room_id=$1', [roomId]).catch(() => []);
      if (!ids.some((r) => r.user_id === userId)) return;
      emitToUsers(ids.map((r) => r.user_id).filter((id) => id !== userId), 'typing', { roomId, userId });
    });

    // WebRTC signaling for 1:1 voice/video calls. The server only relays between
    // two users who share the room; media flows peer-to-peer.
    for (const ev of ['call:invite', 'call:accept', 'call:reject', 'call:signal', 'call:end'] as const) {
      socket.on(ev, async (payload: { roomId: string; toUserId: string; [k: string]: unknown }) => {
        if (!payload || typeof payload.toUserId !== 'string' || typeof payload.roomId !== 'string') return;
        if (!(await sharesRoom(userId, payload.toUserId, payload.roomId).catch(() => false))) return;
        emitToUsers([payload.toUserId], ev, { ...payload, fromUserId: userId });
      });
    }

    socket.on('disconnect', async () => {
      const still = await io.in(`user:${userId}`).fetchSockets();
      if (still.length === 0) {
        await q('UPDATE users SET last_seen_at = now() WHERE id=$1', [userId]).catch(() => {});
        io.emit('presence', { userId, online: false });
      }
    });
  });
  return io;
}

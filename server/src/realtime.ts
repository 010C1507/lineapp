import type { Server } from 'socket.io';

let io: Server | null = null;
export function setIo(s: Server) { io = s; }
export function emitToUsers(userIds: string[], event: string, payload: unknown) {
  if (!io || userIds.length === 0) return;
  io.to(userIds.map((id) => `user:${id}`)).emit(event, payload);
}
export function isOnline(userId: string): Promise<boolean> {
  if (!io) return Promise.resolve(false);
  return io.in(`user:${userId}`).fetchSockets().then((s) => s.length > 0);
}

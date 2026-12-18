import type { Me, Message, Room, Sticker, User } from './types';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: 'include', headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, init);
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? res.statusText);
  return data as T;
}

export const api = {
  authConfig: () => req<{ lineLogin: boolean; devLogin: boolean }>('GET', '/auth/config'),
  devLogin: (name: string) => req('POST', '/auth/dev-login', { name }),
  logout: () => req('POST', '/auth/logout'),
  me: () => req<Me>('GET', '/api/me'),
  updateMe: (p: Partial<Pick<User, 'displayName' | 'statusMessage' | 'chatId'>>) => req<User>('PATCH', '/api/me', p),
  searchUsers: (q: string) => req<User[]>('GET', `/api/users/search?q=${encodeURIComponent(q)}`),
  user: (id: string) => req<User>('GET', `/api/users/${id}`),
  friends: () => req<User[]>('GET', '/api/friends'),
  addFriend: (userId: string) => req('POST', '/api/friends', { userId }),
  removeFriend: (userId: string) => req('DELETE', `/api/friends/${userId}`),
  rooms: () => req<Room[]>('GET', '/api/rooms'),
  room: (id: string) => req<Room>('GET', `/api/rooms/${id}`),
  openDirect: (userId: string) => req<Room>('POST', '/api/rooms/direct', { userId }),
  createGroup: (name: string, memberIds: string[]) => req<Room>('POST', '/api/rooms/group', { name, memberIds }),
  renameGroup: (id: string, name: string) => req<Room>('PATCH', `/api/rooms/${id}`, { name }),
  roomSettings: (id: string, s: { pinned?: boolean; muted?: boolean }) => req('PATCH', `/api/rooms/${id}/settings`, s),
  addMembers: (id: string, userIds: string[]) => req<Room>('POST', `/api/rooms/${id}/members`, { userIds }),
  leaveGroup: (id: string) => req('DELETE', `/api/rooms/${id}/members/me`),
  messages: (id: string, before?: string) =>
    req<Message[]>('GET', `/api/rooms/${id}/messages${before ? `?before=${before}` : ''}`),
  search: (id: string, q: string) => req<Message[]>('GET', `/api/rooms/${id}/search?q=${encodeURIComponent(q)}`),
  media: (id: string) => req<{ id: string; type: string; fileUrl: string; fileName: string; fileSize: number; mime: string; createdAt: string }[]>('GET', `/api/rooms/${id}/media`),
  sendText: (id: string, text: string, replyToId?: string) => req<Message>('POST', `/api/rooms/${id}/messages`, { type: 'text', text, replyToId }),
  sendSticker: (id: string, stickerId: string) => req<Message>('POST', `/api/rooms/${id}/messages`, { type: 'sticker', stickerId }),
  sendFile: (id: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return req<Message>('POST', `/api/rooms/${id}/files`, fd);
  },
  markRead: (id: string) => req('POST', `/api/rooms/${id}/read`),
  unsend: (messageId: string) => req<Message>('DELETE', `/api/messages/${messageId}`),
  stickers: () => req<Sticker[]>('GET', '/api/stickers'),
};

import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { q, one, tx } from '../db.js';
import { config } from '../config.js';
import { requireAuth } from '../auth.js';
import { newKey, putObject, fileUrl } from '../storage.js';
import { STICKERS } from '../stickers.js';
import { emitToUsers, isOnline } from '../realtime.js';
import {
  HttpError, USER_COLS, assertMember, broadcastRoomUpdate, createMessage, getMessage, getRoom, listMessages,
  listRooms, memberIds, searchMessages, systemMessage,
} from '../services.js';

export const apiRouter = Router();
apiRouter.use(requireAuth);

type H = (req: Request, res: Response) => Promise<unknown>;
const h = (fn: H) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);
const me = (req: Request) => req.user!.id;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = (v: unknown, field = 'id') => {
  if (typeof v !== 'string' || !UUID.test(v)) throw new HttpError(400, `invalid ${field}`);
  return v;
};
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes } });

// ---------- profile ----------
apiRouter.get('/me', h(async (req, res) => {
  const u = await one(`SELECT ${USER_COLS}, u.is_oa_agent AS "isOaAgent", (u.line_user_id IS NOT NULL) AS "lineLinked" FROM users u WHERE u.id=$1`, [me(req)]);
  if (!u) throw new HttpError(401, 'unauthorized');
  res.json(u);
}));

apiRouter.patch('/me', h(async (req, res) => {
  const { displayName, statusMessage, chatId } = req.body ?? {};
  if (chatId !== undefined && chatId !== null && chatId !== '' && !/^[a-z0-9._-]{4,20}$/i.test(chatId)) {
    throw new HttpError(400, 'ID must be 4-20 letters, numbers, . _ -');
  }
  try {
    await q(`UPDATE users SET
        display_name = COALESCE(NULLIF($2,''), display_name),
        status_message = COALESCE($3, status_message),
        chat_id = CASE WHEN $4::text IS NULL THEN chat_id WHEN $4 = '' THEN NULL ELSE lower($4) END
      WHERE id=$1`,
    [me(req), displayName === undefined ? null : str(displayName, 40), statusMessage === undefined ? null : str(statusMessage, 120),
      chatId === undefined ? null : String(chatId ?? '')]);
  } catch (e: any) {
    if (e.code === '23505') throw new HttpError(409, 'This ID is already taken');
    throw e;
  }
  res.json(await one(`SELECT ${USER_COLS} FROM users u WHERE u.id=$1`, [me(req)]));
}));

apiRouter.get('/users/search', h(async (req, res) => {
  const text = str(req.query.q, 40);
  if (text.length < 2) return res.json([]);
  const rows = await q(`SELECT ${USER_COLS}, EXISTS(SELECT 1 FROM friendships f WHERE f.user_id=$1 AND f.friend_id=u.id) AS "isFriend"
    FROM users u WHERE u.id <> $1 AND (u.chat_id = lower($2) OR u.display_name ILIKE $3) ORDER BY u.display_name LIMIT 20`,
  [me(req), text, `%${text.replace(/[%_\\]/g, (c) => '\\' + c)}%`]);
  res.json(rows);
}));

apiRouter.get('/users/:id', h(async (req, res) => {
  const u = await one(`SELECT ${USER_COLS} FROM users u WHERE u.id=$1`, [uuid(req.params.id)]);
  if (!u) throw new HttpError(404, 'user not found');
  res.json({ ...u, online: await isOnline(u.id) });
}));

// ---------- friends ----------
apiRouter.get('/friends', h(async (req, res) => {
  const rows = await q(`SELECT ${USER_COLS} FROM friendships f JOIN users u ON u.id = f.friend_id WHERE f.user_id=$1 ORDER BY u.display_name`, [me(req)]);
  res.json(await Promise.all(rows.map(async (u: any) => ({ ...u, online: await isOnline(u.id) }))));
}));

apiRouter.post('/friends', h(async (req, res) => {
  const fid = uuid(req.body?.userId, 'userId');
  if (fid === me(req)) throw new HttpError(400, 'cannot add yourself');
  if (!(await one('SELECT 1 FROM users WHERE id=$1', [fid]))) throw new HttpError(404, 'user not found');
  await q('INSERT INTO friendships (user_id, friend_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [me(req), fid]);
  emitToUsers([me(req)], 'friends:updated', {});
  res.json({ ok: true });
}));

apiRouter.delete('/friends/:id', h(async (req, res) => {
  await q('DELETE FROM friendships WHERE user_id=$1 AND friend_id=$2', [me(req), uuid(req.params.id)]);
  emitToUsers([me(req)], 'friends:updated', {});
  res.json({ ok: true });
}));

// ---------- rooms ----------
apiRouter.get('/rooms', h(async (req, res) => res.json(await listRooms(me(req)))));

apiRouter.post('/rooms/direct', h(async (req, res) => {
  const other = uuid(req.body?.userId, 'userId');
  if (!(await one('SELECT 1 FROM users WHERE id=$1', [other]))) throw new HttpError(404, 'user not found');
  const key = [me(req), other].sort().join(':');
  const roomId = await tx(async (c) => {
    const ins = await c.query(`INSERT INTO rooms (type, direct_key, created_by) VALUES ('direct', $1, $2)
      ON CONFLICT (direct_key) DO UPDATE SET direct_key = EXCLUDED.direct_key RETURNING id`, [key, me(req)]);
    const id = ins.rows[0].id;
    await c.query(`INSERT INTO room_members (room_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING`,
      [id, me(req), other === me(req) ? me(req) : other]);
    return id as string;
  });
  await broadcastRoomUpdate(roomId);
  res.json(await getRoom(roomId, me(req)));
}));

apiRouter.post('/rooms/group', h(async (req, res) => {
  const name = str(req.body?.name, 50);
  if (!name) throw new HttpError(400, 'name required');
  const ids: string[] = Array.isArray(req.body?.memberIds) ? req.body.memberIds.map((x: unknown) => uuid(x, 'memberIds')) : [];
  const all = [...new Set([me(req), ...ids])];
  const roomId = await tx(async (c) => {
    const r = await c.query(`INSERT INTO rooms (type, name, created_by) VALUES ('group', $1, $2) RETURNING id`, [name, me(req)]);
    for (const uid of all) {
      await c.query(`INSERT INTO room_members (room_id, user_id, role) SELECT $1, id, $3 FROM users WHERE id=$2 ON CONFLICT DO NOTHING`,
        [r.rows[0].id, uid, uid === me(req) ? 'owner' : 'member']);
    }
    return r.rows[0].id as string;
  });
  const creator = await one('SELECT display_name FROM users WHERE id=$1', [me(req)]);
  await systemMessage(roomId, `${creator.display_name} created the group "${name}"`);
  await broadcastRoomUpdate(roomId);
  res.json(await getRoom(roomId, me(req)));
}));

apiRouter.get('/rooms/:id', h(async (req, res) => res.json(await getRoom(uuid(req.params.id), me(req)))));

apiRouter.patch('/rooms/:id', h(async (req, res) => {
  const id = uuid(req.params.id);
  await assertMember(id, me(req));
  const room = await one('SELECT type FROM rooms WHERE id=$1', [id]);
  if (room.type !== 'group') throw new HttpError(400, 'only groups can be renamed');
  const name = str(req.body?.name, 50);
  if (!name) throw new HttpError(400, 'name required');
  await q('UPDATE rooms SET name=$2 WHERE id=$1', [id, name]);
  const u = await one('SELECT display_name FROM users WHERE id=$1', [me(req)]);
  await systemMessage(id, `${u.display_name} renamed the group to "${name}"`);
  await broadcastRoomUpdate(id);
  res.json(await getRoom(id, me(req)));
}));

apiRouter.patch('/rooms/:id/settings', h(async (req, res) => {
  const id = uuid(req.params.id);
  await assertMember(id, me(req));
  const { pinned, muted } = req.body ?? {};
  await q(`UPDATE room_members SET pinned = COALESCE($3, pinned), muted = COALESCE($4, muted) WHERE room_id=$1 AND user_id=$2`,
    [id, me(req), typeof pinned === 'boolean' ? pinned : null, typeof muted === 'boolean' ? muted : null]);
  emitToUsers([me(req)], 'room:updated', { roomId: id });
  res.json({ ok: true });
}));

apiRouter.post('/rooms/:id/members', h(async (req, res) => {
  const id = uuid(req.params.id);
  await assertMember(id, me(req));
  const room = await one('SELECT type FROM rooms WHERE id=$1', [id]);
  if (room.type !== 'group') throw new HttpError(400, 'only groups accept new members');
  const ids: string[] = Array.isArray(req.body?.userIds) ? req.body.userIds.map((x: unknown) => uuid(x, 'userIds')) : [];
  const added = await q<{ display_name: string }>(`WITH ins AS (
      INSERT INTO room_members (room_id, user_id) SELECT $1, id FROM users WHERE id = ANY($2::uuid[])
      ON CONFLICT DO NOTHING RETURNING user_id)
    SELECT u.display_name FROM ins JOIN users u ON u.id = ins.user_id`, [id, ids]);
  if (added.length) {
    const u = await one('SELECT display_name FROM users WHERE id=$1', [me(req)]);
    await systemMessage(id, `${u.display_name} invited ${added.map((a) => a.display_name).join(', ')}`);
  }
  await broadcastRoomUpdate(id);
  res.json(await getRoom(id, me(req)));
}));

apiRouter.delete('/rooms/:id/members/me', h(async (req, res) => {
  const id = uuid(req.params.id);
  await assertMember(id, me(req));
  const room = await one('SELECT type FROM rooms WHERE id=$1', [id]);
  if (room.type !== 'group') throw new HttpError(400, 'you can only leave groups');
  await q('DELETE FROM room_members WHERE room_id=$1 AND user_id=$2', [id, me(req)]);
  const u = await one('SELECT display_name FROM users WHERE id=$1', [me(req)]);
  await systemMessage(id, `${u.display_name} left the group`);
  await broadcastRoomUpdate(id, [me(req)]);
  res.json({ ok: true });
}));

// ---------- messages ----------
apiRouter.get('/rooms/:id/messages', h(async (req, res) => {
  const id = uuid(req.params.id);
  await assertMember(id, me(req));
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const before = req.query.before ? uuid(req.query.before, 'before') : undefined;
  res.json(await listMessages(id, before, limit));
}));

apiRouter.get('/rooms/:id/search', h(async (req, res) => {
  const id = uuid(req.params.id);
  await assertMember(id, me(req));
  res.json(await searchMessages(id, str(req.query.q, 100)));
}));

apiRouter.post('/rooms/:id/messages', h(async (req, res) => {
  const id = uuid(req.params.id);
  await assertMember(id, me(req));
  const type = req.body?.type ?? 'text';
  const replyToId = req.body?.replyToId ? uuid(req.body.replyToId, 'replyToId') : null;
  if (type === 'text') {
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 5000) : '';
    if (!text.trim()) throw new HttpError(400, 'text required');
    return res.json(await createMessage({ roomId: id, senderUserId: me(req), type: 'text', body: text, replyToId }));
  }
  if (type === 'sticker') {
    const sid = String(req.body?.stickerId ?? '');
    if (!STICKERS.some((s) => s.id === sid)) throw new HttpError(400, 'unknown sticker');
    return res.json(await createMessage({ roomId: id, senderUserId: me(req), type: 'sticker', body: sid, replyToId }));
  }
  throw new HttpError(400, 'unsupported type');
}));

apiRouter.post('/rooms/:id/files', upload.single('file'), h(async (req, res) => {
  const id = uuid(req.params.id);
  await assertMember(id, me(req));
  const f = req.file;
  if (!f) throw new HttpError(400, 'file required');
  // multer decodes the filename as latin1; restore UTF-8 (Thai names etc.)
  const name = Buffer.from(f.originalname, 'latin1').toString('utf8').slice(0, 200);
  const mime = f.mimetype || 'application/octet-stream';
  const type = mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'file';
  const key = newKey(id, name);
  await putObject(key, f.buffer, mime);
  res.json(await createMessage({ roomId: id, senderUserId: me(req), type, fileKey: key, fileName: name, fileSize: f.size, mime }));
}));

apiRouter.post('/rooms/:id/read', h(async (req, res) => {
  const id = uuid(req.params.id);
  await assertMember(id, me(req));
  const r = await one(`UPDATE room_members SET last_read_at = GREATEST(last_read_at, now())
    WHERE room_id=$1 AND user_id=$2 RETURNING last_read_at AS "lastReadAt"`, [id, me(req)]);
  emitToUsers(await memberIds(id), 'read:updated', { roomId: id, userId: me(req), lastReadAt: r.lastReadAt });
  res.json(r);
}));

apiRouter.delete('/messages/:id', h(async (req, res) => {
  const id = uuid(req.params.id);
  const m = await one('SELECT room_id, sender_user_id FROM messages WHERE id=$1', [id]);
  if (!m || m.sender_user_id !== me(req)) throw new HttpError(404, 'message not found');
  await q('UPDATE messages SET unsent = true WHERE id=$1', [id]);
  const msg = await getMessage(id);
  emitToUsers(await memberIds(m.room_id), 'message:updated', msg);
  emitToUsers(await memberIds(m.room_id), 'room:updated', { roomId: m.room_id });
  res.json(msg);
}));

// Shared photos/files in a room (the "Photos & Files" panel)
apiRouter.get('/rooms/:id/media', h(async (req, res) => {
  const id = uuid(req.params.id);
  await assertMember(id, me(req));
  const rows = await q(`SELECT id, type, file_key, file_name AS "fileName", file_size AS "fileSize", mime, created_at AS "createdAt"
    FROM messages WHERE room_id=$1 AND file_key IS NOT NULL AND NOT unsent ORDER BY created_at DESC LIMIT 200`, [id]);
  res.json(rows.map(({ file_key, ...r }: any) => ({ ...r, fileSize: Number(r.fileSize), fileUrl: fileUrl(file_key) })));
}));

apiRouter.get('/stickers', (_req, res) => res.json(STICKERS));

apiRouter.get('/messages/:id', h(async (req, res) => {
  const m = await getMessage(uuid(req.params.id));
  if (!m) throw new HttpError(404, 'message not found');
  await assertMember(m.roomId, me(req));
  res.json(m);
}));

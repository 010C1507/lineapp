import { q, one, tx } from './db.js';
import { emitToUsers } from './realtime.js';
import { fileUrl } from './storage.js';
import { config, messagingEnabled } from './config.js';
import { pushMessages, type LineOutMessage } from './line.js';
import { stickerAlt } from './stickers.js';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const USER_COLS = 'u.id, u.display_name AS "displayName", u.picture_url AS "pictureUrl", u.status_message AS "statusMessage", u.chat_id AS "chatId"';

export async function memberIds(roomId: string): Promise<string[]> {
  return (await q<{ user_id: string }>('SELECT user_id FROM room_members WHERE room_id=$1', [roomId])).map((r) => r.user_id);
}

export async function assertMember(roomId: string, userId: string) {
  const m = await one('SELECT 1 FROM room_members WHERE room_id=$1 AND user_id=$2', [roomId, userId]);
  if (!m) throw new HttpError(404, 'room not found');
}

// ---------- serialization ----------
const MESSAGE_SELECT = `
  SELECT m.id, m.room_id AS "roomId", m.type, m.body, m.file_key, m.file_name AS "fileName", m.file_size AS "fileSize",
         m.mime, m.reply_to_id AS "replyToId", m.unsent, m.delivery_status AS "deliveryStatus", m.created_at AS "createdAt",
         m.sender_user_id AS "senderUserId", m.sender_oa_contact_id AS "senderOaContactId",
         COALESCE(su.display_name, oc.display_name) AS "senderName",
         COALESCE(su.picture_url, oc.picture_url) AS "senderPictureUrl",
         (SELECT count(*)::int FROM room_members rm
            WHERE rm.room_id = m.room_id AND rm.user_id IS DISTINCT FROM m.sender_user_id
              AND rm.last_read_at >= m.created_at) AS "readCount",
         r.id AS "reply_id", r.type AS "reply_type", r.body AS "reply_body", r.unsent AS "reply_unsent",
         COALESCE(ru.display_name, roc.display_name) AS "reply_sender"
  FROM messages m
  LEFT JOIN users su ON su.id = m.sender_user_id
  LEFT JOIN oa_contacts oc ON oc.id = m.sender_oa_contact_id
  LEFT JOIN messages r ON r.id = m.reply_to_id
  LEFT JOIN users ru ON ru.id = r.sender_user_id
  LEFT JOIN oa_contacts roc ON roc.id = r.sender_oa_contact_id`;

function shape(row: any) {
  const { file_key, reply_id, reply_type, reply_body, reply_unsent, reply_sender, ...rest } = row;
  const unsent = rest.unsent;
  return {
    ...rest,
    body: unsent ? '' : rest.body,
    fileUrl: unsent ? null : fileUrl(file_key),
    fileSize: rest.fileSize == null ? null : Number(rest.fileSize),
    replyTo: reply_id
      ? { id: reply_id, type: reply_type, body: reply_unsent ? '' : reply_body, senderName: reply_sender, unsent: reply_unsent }
      : null,
  };
}

export async function getMessage(id: string) {
  const row = await one(`${MESSAGE_SELECT} WHERE m.id = $1`, [id]);
  return row ? shape(row) : null;
}

export async function listMessages(roomId: string, before: string | undefined, limit: number) {
  const rows = before
    ? await q(`${MESSAGE_SELECT} WHERE m.room_id=$1 AND (m.created_at, m.seq) < (SELECT created_at, seq FROM messages WHERE id=$2) ORDER BY m.created_at DESC, m.seq DESC LIMIT $3`, [roomId, before, limit])
    : await q(`${MESSAGE_SELECT} WHERE m.room_id=$1 ORDER BY m.created_at DESC, m.seq DESC LIMIT $2`, [roomId, limit]);
  return rows.reverse().map(shape);
}

export async function searchMessages(roomId: string, text: string) {
  const rows = await q(`${MESSAGE_SELECT} WHERE m.room_id=$1 AND NOT m.unsent AND m.type='text' AND m.body ILIKE $2 ORDER BY m.created_at DESC, m.seq DESC LIMIT 50`,
    [roomId, `%${text.replace(/[%_\\]/g, (c) => '\\' + c)}%`]);
  return rows.map(shape);
}

export async function listRooms(userId: string) {
  const rows = await q(`
    SELECT r.id, r.type, r.created_at AS "createdAt", r.last_message_at AS "lastMessageAt",
           rm.pinned, rm.muted, rm.last_read_at AS "lastReadAt",
           COALESCE(r.name, peer.display_name, oc.display_name, 'Chat') AS name,
           COALESCE(r.picture_url, peer.picture_url, oc.picture_url) AS "pictureUrl",
           peer.id AS "peerUserId", oc.id AS "oaContactId", oc.following AS "oaFollowing",
           (SELECT count(*)::int FROM room_members x WHERE x.room_id = r.id) AS "memberCount",
           (SELECT count(*)::int FROM messages um WHERE um.room_id = r.id AND um.created_at > rm.last_read_at
               AND um.sender_user_id IS DISTINCT FROM $1 AND um.type <> 'system') AS "unreadCount",
           lm.type AS "lastType", lm.body AS "lastBody", lm.unsent AS "lastUnsent", lm.sender_user_id AS "lastSenderUserId"
    FROM room_members rm
    JOIN rooms r ON r.id = rm.room_id
    LEFT JOIN LATERAL (
      SELECT u.* FROM room_members o JOIN users u ON u.id = o.user_id
      WHERE r.type = 'direct' AND o.room_id = r.id AND o.user_id <> $1 LIMIT 1) peer ON true
    LEFT JOIN oa_contacts oc ON oc.id = r.oa_contact_id
    LEFT JOIN LATERAL (
      SELECT * FROM messages m WHERE m.room_id = r.id ORDER BY m.created_at DESC, m.seq DESC LIMIT 1) lm ON true
    WHERE rm.user_id = $1
    ORDER BY rm.pinned DESC, r.last_message_at DESC`, [userId]);
  return rows.map(({ lastType, lastBody, lastUnsent, lastSenderUserId, ...r }: any) => ({
    ...r,
    lastMessage: lastType ? previewText(lastType, lastBody, lastUnsent) : null,
    lastMessageMine: lastSenderUserId === userId,
  }));
}

export function previewText(type: string, body: string, unsent: boolean) {
  if (unsent) return 'Message unsent';
  switch (type) {
    case 'text': case 'system': return body;
    case 'image': return 'Sent a photo';
    case 'video': return 'Sent a video';
    case 'audio': return 'Sent a voice message';
    case 'file': return 'Sent a file';
    case 'sticker': case 'line_sticker': return 'Sent a sticker';
    case 'location': return 'Sent a location';
    default: return '';
  }
}

export async function getRoom(roomId: string, userId: string) {
  const r = (await listRooms(userId)).find((x) => x.id === roomId);
  if (!r) throw new HttpError(404, 'room not found');
  const members = await q(`SELECT ${USER_COLS}, rm.role, rm.last_read_at AS "lastReadAt"
    FROM room_members rm JOIN users u ON u.id = rm.user_id WHERE rm.room_id=$1 ORDER BY u.display_name`, [roomId]);
  return { ...r, members };
}

/** Notify every member that the room list changed (new room, rename, membership). */
export async function broadcastRoomUpdate(roomId: string, extraUserIds: string[] = []) {
  const ids = [...new Set([...(await memberIds(roomId)), ...extraUserIds])];
  emitToUsers(ids, 'room:updated', { roomId });
}

// ---------- creating messages ----------
export interface NewMessage {
  roomId: string;
  senderUserId?: string | null;
  senderOaContactId?: string | null;
  type: string;
  body?: string;
  fileKey?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  mime?: string | null;
  replyToId?: string | null;
  lineMessageId?: string | null;
  createdAt?: Date;
}

export async function createMessage(m: NewMessage) {
  const row = await tx(async (c) => {
    if (m.replyToId) {
      const ok = await c.query('SELECT 1 FROM messages WHERE id=$1 AND room_id=$2', [m.replyToId, m.roomId]);
      if (!ok.rowCount) throw new HttpError(400, 'invalid replyToId');
    }
    const ins = await c.query(
      `INSERT INTO messages (room_id, sender_user_id, sender_oa_contact_id, type, body, file_key, file_name, file_size, mime, reply_to_id, line_message_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, COALESCE($12, now()))
       ON CONFLICT (line_message_id) DO NOTHING RETURNING id, created_at`,
      [m.roomId, m.senderUserId ?? null, m.senderOaContactId ?? null, m.type, m.body ?? '', m.fileKey ?? null,
        m.fileName ?? null, m.fileSize ?? null, m.mime ?? null, m.replyToId ?? null, m.lineMessageId ?? null, m.createdAt ?? null]);
    if (!ins.rowCount) return null; // duplicate webhook redelivery
    await c.query('UPDATE rooms SET last_message_at = GREATEST(last_message_at, $2) WHERE id=$1', [m.roomId, ins.rows[0].created_at]);
    if (m.senderUserId) {
      await c.query('UPDATE room_members SET last_read_at = GREATEST(last_read_at, $3) WHERE room_id=$1 AND user_id=$2',
        [m.roomId, m.senderUserId, ins.rows[0].created_at]);
    }
    return ins.rows[0];
  });
  if (!row) return null;
  const msg = await getMessage(row.id);
  emitToUsers(await memberIds(m.roomId), 'message:new', msg);

  // Agents replying inside an OA conversation: forward to the LINE user.
  if (m.senderUserId) {
    const oa = await one<{ line_user_id: string }>(
      `SELECT oc.line_user_id FROM rooms r JOIN oa_contacts oc ON oc.id = r.oa_contact_id WHERE r.id=$1`, [m.roomId]);
    if (oa) void forwardToLine(row.id, oa.line_user_id, m);
  }
  return msg;
}

async function forwardToLine(messageId: string, lineUserId: string, m: NewMessage) {
  let status = 'sent';
  try {
    if (!messagingEnabled()) throw new Error('Messaging API not configured');
    const out: LineOutMessage[] = [];
    if (m.type === 'text') out.push({ type: 'text', text: m.body || ' ' });
    else if (m.type === 'sticker') out.push({ type: 'text', text: stickerAlt(m.body || '') });
    else if (m.type === 'image' && m.fileKey && config.publicBaseUrl.startsWith('https://')) {
      const url = fileUrl(m.fileKey, true)!;
      out.push({ type: 'image', originalContentUrl: url, previewImageUrl: url });
    } else if (m.fileKey) {
      out.push({ type: 'text', text: `${m.fileName ?? 'File'}: ${fileUrl(m.fileKey, true)}` });
    }
    if (out.length) await pushMessages(lineUserId, out);
  } catch (e) {
    status = 'failed';
    console.error('[line] push failed', (e as Error).message);
  }
  await q('UPDATE messages SET delivery_status=$2 WHERE id=$1', [messageId, status]);
  const roomId = m.roomId;
  emitToUsers(await memberIds(roomId), 'message:updated', await getMessage(messageId));
}

export async function systemMessage(roomId: string, text: string) {
  return createMessage({ roomId, type: 'system', body: text });
}

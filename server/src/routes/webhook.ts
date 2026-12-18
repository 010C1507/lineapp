import { Router, raw } from 'express';
import { q, one } from '../db.js';
import { verifyWebhookSignature, getBotProfile, getMessageContent } from '../line.js';
import { newKey, putObject } from '../storage.js';
import { createMessage, broadcastRoomUpdate, systemMessage } from '../services.js';

export const webhookRouter = Router();

interface LineEvent {
  type: string;
  timestamp: number;
  source?: { type: string; userId?: string };
  webhookEventId?: string;
  message?: { id: string; type: string; text?: string; fileName?: string; packageId?: string; stickerId?: string;
    title?: string; address?: string; latitude?: number; longitude?: number };
}

// LINE requires the raw body for signature verification.
webhookRouter.post('/line', raw({ type: '*/*', limit: '2mb' }), async (req, res) => {
  const body = req.body as Buffer;
  if (!Buffer.isBuffer(body) || !verifyWebhookSignature(body, req.header('x-line-signature'))) {
    return res.status(401).send('bad signature');
  }
  res.status(200).end(); // acknowledge quickly, then process
  let events: LineEvent[] = [];
  try { events = JSON.parse(body.toString('utf8')).events ?? []; } catch { return; }
  for (const ev of events) {
    try { await handleEvent(ev); } catch (e) { console.error('[webhook] event failed', ev.type, e); }
  }
});

async function ensureContactRoom(lineUserId: string) {
  let contact = await one<{ id: string }>('SELECT id FROM oa_contacts WHERE line_user_id=$1', [lineUserId]);
  if (!contact) {
    const profile = await getBotProfile(lineUserId);
    contact = (await one<{ id: string }>(`INSERT INTO oa_contacts (line_user_id, display_name, picture_url) VALUES ($1,$2,$3)
      ON CONFLICT (line_user_id) DO UPDATE SET line_user_id = EXCLUDED.line_user_id RETURNING id`,
    [lineUserId, profile?.displayName ?? 'LINE user', profile?.pictureUrl ?? null]))!;
  }
  let room = await one<{ id: string }>('SELECT id FROM rooms WHERE oa_contact_id=$1', [contact.id]);
  if (!room) {
    room = (await one<{ id: string }>(`INSERT INTO rooms (type, oa_contact_id) VALUES ('oa', $1)
      ON CONFLICT (oa_contact_id) DO UPDATE SET oa_contact_id = EXCLUDED.oa_contact_id RETURNING id`, [contact.id]))!;
    // every OA agent sees the conversation; start unread from the beginning
    await q(`INSERT INTO room_members (room_id, user_id, last_read_at) SELECT $1, id, 'epoch' FROM users WHERE is_oa_agent
      ON CONFLICT DO NOTHING`, [room.id]);
  }
  return { contactId: contact.id, roomId: room.id };
}

export async function handleEvent(ev: LineEvent) {
  const userId = ev.source?.userId;
  if (!userId || ev.source?.type !== 'user') return; // group/room chats of the OA are out of scope
  const { contactId, roomId } = await ensureContactRoom(userId);
  const createdAt = new Date(ev.timestamp);

  if (ev.type === 'follow' || ev.type === 'unfollow') {
    await q('UPDATE oa_contacts SET following=$2 WHERE id=$1', [contactId, ev.type === 'follow']);
    await systemMessage(roomId, ev.type === 'follow' ? 'Added the Official Account as a friend' : 'Blocked the Official Account');
    await broadcastRoomUpdate(roomId);
    return;
  }
  if (ev.type !== 'message' || !ev.message) return;
  const m = ev.message;
  const base = { roomId, senderOaContactId: contactId, lineMessageId: m.id, createdAt };

  switch (m.type) {
    case 'text':
      await createMessage({ ...base, type: 'text', body: m.text ?? '' });
      break;
    case 'sticker':
      await createMessage({ ...base, type: 'line_sticker', body: `${m.packageId}/${m.stickerId}` });
      break;
    case 'location':
      await createMessage({ ...base, type: 'location', body: JSON.stringify({ title: m.title, address: m.address, lat: m.latitude, lng: m.longitude }) });
      break;
    case 'image': case 'video': case 'audio': case 'file': {
      const { data, mime } = await getMessageContent(m.id);
      const ext = m.fileName ?? `${m.type}.${mime.split('/')[1]?.split(';')[0] ?? 'bin'}`;
      const key = newKey(roomId, ext);
      await putObject(key, data, mime);
      await createMessage({ ...base, type: m.type, fileKey: key, fileName: m.fileName ?? ext, fileSize: data.length, mime });
      break;
    }
    default:
      await createMessage({ ...base, type: 'text', body: `[${m.type} message]` });
  }
}

import { q, one } from './db.js';
import { config } from './config.js';
import type { LineIdentity } from './line.js';
import { broadcastRoomUpdate } from './services.js';

function isAgent(lineUserId: string | null) {
  return config.oa.allUsersAreAgents || (!!lineUserId && config.oa.agentLineUserIds.includes(lineUserId));
}

/** Keep OA-inbox membership in sync with the agent flag. */
export async function syncAgentRooms(userId: string, agent: boolean) {
  if (agent) {
    const added = await q<{ room_id: string }>(`INSERT INTO room_members (room_id, user_id, last_read_at)
      SELECT r.id, $1, now() FROM rooms r WHERE r.type='oa' ON CONFLICT DO NOTHING RETURNING room_id`, [userId]);
    for (const r of added) await broadcastRoomUpdate(r.room_id);
  } else {
    await q(`DELETE FROM room_members WHERE user_id=$1 AND room_id IN (SELECT id FROM rooms WHERE type='oa')`, [userId]);
  }
}

export async function upsertLineUser(idt: LineIdentity) {
  const agent = isAgent(idt.sub);
  const user = (await one<{ id: string }>(`
    INSERT INTO users (line_user_id, display_name, picture_url, is_oa_agent)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (line_user_id) DO UPDATE SET picture_url = EXCLUDED.picture_url, is_oa_agent = EXCLUDED.is_oa_agent, last_seen_at = now()
    RETURNING id`, [idt.sub, idt.name, idt.picture ?? null, agent]))!;
  await syncAgentRooms(user.id, agent);
  return user;
}

export async function createDevUser(name: string) {
  const existing = await one<{ id: string }>('SELECT id FROM users WHERE line_user_id IS NULL AND display_name=$1', [name]);
  const user = existing ?? (await one<{ id: string }>(
    'INSERT INTO users (display_name, is_oa_agent) VALUES ($1, $2) RETURNING id', [name, isAgent(null)]))!;
  await syncAgentRooms(user.id, isAgent(null));
  return user;
}

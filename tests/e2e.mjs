import { io } from 'socket.io-client';
import crypto from 'node:crypto';
const B = process.env.BASE_URL || 'http://localhost:8080';
// Needs: docker compose up with DEV_LOGIN=true and LINE_MESSAGING_CHANNEL_SECRET=testsecret
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } console.log('ok  ', m); };
async function login(name) {
  const r = await fetch(B + '/auth/dev-login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, body, isForm) => {
    const res = await fetch(B + path, { method, headers: { cookie, ...(body && !isForm ? { 'content-type': 'application/json' } : {}) }, body: isForm ? body : body && JSON.stringify(body) });
    const t = await res.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
    if (!res.ok) throw new Error(`${method} ${path} ${res.status} ${t}`);
    return j;
  };
  return { cookie, call };
}
const a = await login('Alice'), b = await login('Bob'), c = await login('Carol');
const meA = await a.call('GET', '/api/me'), meB = await b.call('GET', '/api/me'), meC = await c.call('GET', '/api/me');
assert(meA.displayName === 'Alice', 'dev login + /me');
await b.call('PATCH', '/api/me', { chatId: 'bob.test', statusMessage: 'hi there' });
const found = await a.call('GET', '/api/users/search?q=bob.test');
assert(found[0]?.id === meB.id, 'search by ID');
await a.call('POST', '/api/friends', { userId: meB.id });
await a.call('POST', '/api/friends', { userId: meC.id });
assert((await a.call('GET', '/api/friends')).length === 2, 'add friends');

const sockB = io(B, { extraHeaders: { cookie: b.cookie }, transports: ['websocket'] });
await new Promise((r, j) => { sockB.on('connect', r); sockB.on('connect_error', j); });
const gotB = []; sockB.on('message:new', (m) => gotB.push(m));
const reads = []; 
const sockA = io(B, { extraHeaders: { cookie: a.cookie }, transports: ['websocket'] });
await new Promise((r) => sockA.on('connect', r));
sockA.on('read:updated', (e) => reads.push(e));
const typingB = []; sockB.on('typing', (e) => typingB.push(e));

const room = await a.call('POST', '/api/rooms/direct', { userId: meB.id });
const room2 = await b.call('POST', '/api/rooms/direct', { userId: meA.id });
assert(room.id === room2.id, 'direct room is unique per pair');
const m1 = await a.call('POST', `/api/rooms/${room.id}/messages`, { type: 'text', text: 'สวัสดีครับ Bob' });
sockA.emit('typing', { roomId: room.id });
await new Promise((r) => setTimeout(r, 400));
assert(gotB.some((m) => m.id === m1.id && m.body === 'สวัสดีครับ Bob'), 'realtime message delivered to Bob');
assert(typingB.length === 1, 'typing indicator relayed');
let roomsB = await b.call('GET', '/api/rooms');
assert(roomsB.find((r) => r.id === room.id).unreadCount === 1, 'unread count = 1');
assert(roomsB.find((r) => r.id === room.id).name === 'Alice', 'direct room named after peer');
await b.call('POST', `/api/rooms/${room.id}/read`);
await new Promise((r) => setTimeout(r, 300));
assert(reads.some((e) => e.userId === meB.id), 'read receipt pushed to Alice');
const msgsA = await a.call('GET', `/api/rooms/${room.id}/messages`);
assert(msgsA.find((m) => m.id === m1.id).readCount === 1, 'message readCount = 1');
roomsB = await b.call('GET', '/api/rooms');
assert(roomsB.find((r) => r.id === room.id).unreadCount === 0, 'unread cleared');

const reply = await b.call('POST', `/api/rooms/${room.id}/messages`, { type: 'text', text: 'reply!', replyToId: m1.id });
assert(reply.replyTo?.id === m1.id, 'reply to message');
const st = await b.call('POST', `/api/rooms/${room.id}/messages`, { type: 'sticker', stickerId: 'love' });
assert(st.type === 'sticker', 'sticker message');

const fd = new FormData();
fd.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'รูปภาพ.png');
const img = await a.call('POST', `/api/rooms/${room.id}/files`, fd, true);
assert(img.type === 'image' && img.fileName === 'รูปภาพ.png', 'image upload (Thai filename kept)');
const fr = await fetch(B + img.fileUrl);
assert(fr.status === 200 && fr.headers.get('content-type') === 'image/png', 'signed file URL serves image');
assert((await fetch(B + img.fileUrl.replace(/sig=.*/, 'sig=bad'))).status === 403, 'bad signature rejected');
assert((await a.call('GET', `/api/rooms/${room.id}/media`)).length === 1, 'media panel lists file');

const un = await a.call('DELETE', `/api/messages/${m1.id}`);
assert(un.unsent && un.body === '', 'unsend');
let denied = false; try { await b.call('DELETE', `/api/messages/${img.id}`); } catch { denied = true; }
assert(denied, "cannot unsend someone else's message");
assert((await b.call('GET', `/api/rooms/${room.id}/search?q=reply`)).length === 1, 'search in chat');

let outsider = false; try { await c.call('GET', `/api/rooms/${room.id}/messages`); } catch { outsider = true; }
assert(outsider, 'non-member cannot read room');

const g = await a.call('POST', '/api/rooms/group', { name: 'ทีมงาน', memberIds: [meB.id] });
assert(g.memberCount === 2, 'create group');
const g2 = await a.call('POST', `/api/rooms/${g.id}/members`, { userIds: [meC.id] });
assert(g2.memberCount === 3, 'invite to group');
const gm = await a.call('POST', `/api/rooms/${g.id}/messages`, { type: 'text', text: 'hello team' });
await b.call('POST', `/api/rooms/${g.id}/read`); await c.call('POST', `/api/rooms/${g.id}/read`);
const gmsgs = await a.call('GET', `/api/rooms/${g.id}/messages`);
assert(gmsgs.find((m) => m.id === gm.id).readCount === 2, 'group read count = 2');
await c.call('DELETE', `/api/rooms/${g.id}/members/me`);
assert((await a.call('GET', `/api/rooms/${g.id}`)).memberCount === 2, 'leave group');
await a.call('PATCH', `/api/rooms/${g.id}`, { name: 'Team' });
await a.call('PATCH', `/api/rooms/${g.id}/settings`, { pinned: true });
assert((await a.call('GET', '/api/rooms'))[0].id === g.id, 'rename + pinned room sorts first');

// call signaling relay
const inv = []; sockB.on('call:invite', (e) => inv.push(e));
sockA.emit('call:invite', { roomId: room.id, toUserId: meB.id, video: true });
const sockC = io(B, { extraHeaders: { cookie: c.cookie }, transports: ['websocket'] });
await new Promise((r) => sockC.on('connect', r));
const invC = []; sockC.on('call:invite', (e) => invC.push(e));
sockA.emit('call:invite', { roomId: room.id, toUserId: meC.id, video: true });
await new Promise((r) => setTimeout(r, 400));
assert(inv.length === 1 && inv[0].fromUserId === meA.id, 'call invite relayed');
assert(invC.length === 0, 'call relay refused outside shared room');

// LINE OA webhook
const body = JSON.stringify({ destination: 'x', events: [
  { type: 'message', timestamp: Date.now(), source: { type: 'user', userId: 'U1234567890abcdef' }, webhookEventId: 'e1', message: { id: 'line-msg-1', type: 'text', text: 'สนใจสินค้าครับ' } },
  { type: 'message', timestamp: Date.now(), source: { type: 'user', userId: 'U1234567890abcdef' }, webhookEventId: 'e2', message: { id: 'line-msg-2', type: 'sticker', packageId: '1', stickerId: '2' } },
] });
const sig = crypto.createHmac('sha256', 'testsecret').update(body).digest('base64');
assert((await fetch(B + '/webhook/line', { method: 'POST', headers: { 'content-type': 'application/json', 'x-line-signature': 'bad' }, body })).status === 401, 'webhook rejects bad signature');
const wr = await fetch(B + '/webhook/line', { method: 'POST', headers: { 'content-type': 'application/json', 'x-line-signature': sig }, body });
assert(wr.status === 200, 'webhook accepts valid signature');
await fetch(B + '/webhook/line', { method: 'POST', headers: { 'content-type': 'application/json', 'x-line-signature': sig }, body }); // redelivery
await new Promise((r) => setTimeout(r, 2500));
const oa = (await b.call('GET', '/api/rooms')).find((r) => r.type === 'oa');
assert(oa && oa.unreadCount === 2, 'OA conversation appears in agent inbox (deduped redelivery)');
const oaMsgs = await b.call('GET', `/api/rooms/${oa.id}/messages`);
assert(oaMsgs[0].body === 'สนใจสินค้าครับ' && oaMsgs[1].type === 'line_sticker', 'OA messages stored');
const out = await b.call('POST', `/api/rooms/${oa.id}/messages`, { type: 'text', text: 'ยินดีครับ' });
await new Promise((r) => setTimeout(r, 2500));
const after = await b.call('GET', `/api/messages/${out.id}`);
assert(after.deliveryStatus === 'failed', 'agent reply forwarded to LINE push (fails here: sandbox has no LINE access)');
const d = await login('Dave');
assert((await d.call('GET', '/api/rooms')).some((r) => r.type === 'oa'), 'new agent gets existing OA conversations');
console.log('\nALL PASSED');
process.exit(0);

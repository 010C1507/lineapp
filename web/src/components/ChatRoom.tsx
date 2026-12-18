import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../api';
import { getSocket } from '../socket';
import type { Me, Message, Room } from '../types';
import { dayLabel } from '../util';
import { Avatar } from './Avatar';
import { MessageBubble } from './MessageBubble';
import { StickerPicker } from './StickerPicker';

interface Props {
  room: Room;
  me: Me;
  onToggleInfo: () => void;
  onCall: (video: boolean) => void;
  peerOnline: boolean;
}

export function ChatRoom({ room, me, onToggleInfo, onCall, peerOnline }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [showStickers, setShowStickers] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; m: Message } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [typing, setTyping] = useState<Record<string, number>>({});
  const [search, setSearch] = useState<{ q: string; results: Message[]; idx: number } | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [uploading, setUploading] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stickToBottom = useRef(true);
  const lastTypingSent = useRef(0);
  const restoreScroll = useRef<number | null>(null);

  const markRead = useCallback(() => {
    if (document.visibilityState === 'visible') api.markRead(room.id).catch(() => {});
  }, [room.id]);

  // initial load
  useEffect(() => {
    let alive = true;
    setMessages([]); setHasMore(true); setReplyTo(null); setSearch(null); setText(''); setShowStickers(false);
    stickToBottom.current = true;
    api.messages(room.id).then((ms) => {
      if (!alive) return;
      setMessages(ms); setHasMore(ms.length >= 50); markRead();
    });
    return () => { alive = false; };
  }, [room.id, markRead]);

  // realtime
  useEffect(() => {
    const s = getSocket();
    const onNew = (m: Message) => {
      if (m.roomId !== room.id) return;
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      if (m.senderUserId !== me.id) markRead();
      if (m.senderUserId) setTyping((t) => { const n = { ...t }; delete n[m.senderUserId!]; return n; });
    };
    const onUpd = (m: Message) => { if (m.roomId === room.id) setMessages((prev) => prev.map((x) => (x.id === m.id ? m : x))); };
    const onRead = (e: { roomId: string; userId: string; lastReadAt: string }) => {
      if (e.roomId === room.id) setReads((r) => ({ ...r, [e.userId]: e.lastReadAt }));
    };
    const onTyping = (e: { roomId: string; userId: string }) => {
      if (e.roomId === room.id) setTyping((t) => ({ ...t, [e.userId]: Date.now() }));
    };
    s.on('message:new', onNew); s.on('message:updated', onUpd); s.on('read:updated', onRead); s.on('typing', onTyping);
    const vis = () => markRead();
    document.addEventListener('visibilitychange', vis);
    return () => {
      s.off('message:new', onNew); s.off('message:updated', onUpd); s.off('read:updated', onRead); s.off('typing', onTyping);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [room.id, me.id, markRead]);

  // Each member's last-read time drives the "Read" / "Read N" labels.
  const [reads, setReads] = useState<Record<string, string>>({});
  useEffect(() => {
    setReads(Object.fromEntries((room.members ?? []).map((m) => [m.id, m.lastReadAt])));
  }, [room.id, room.members]);
  const readCount = (m: Message) => {
    const t = new Date(m.createdAt).getTime();
    return Object.entries(reads).filter(([uid, at]) => uid !== m.senderUserId && new Date(at).getTime() >= t).length;
  };

  // expire typing indicators
  useEffect(() => {
    const t = setInterval(() => setTyping((cur) => {
      const now = Date.now();
      const next = Object.fromEntries(Object.entries(cur).filter(([, ts]) => now - ts < 4000));
      return Object.keys(next).length === Object.keys(cur).length ? cur : next;
    }), 1000);
    return () => clearInterval(t);
  }, []);

  // scrolling
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (restoreScroll.current != null) {
      el.scrollTop = el.scrollHeight - restoreScroll.current;
      restoreScroll.current = null;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  const onScroll = async () => {
    const el = listRef.current!;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 60 && hasMore && messages.length) {
      setHasMore(false);
      const older = await api.messages(room.id, messages[0].id);
      restoreScroll.current = el.scrollHeight - el.scrollTop;
      setMessages((prev) => [...older, ...prev]);
      setHasMore(older.length >= 50);
    }
  };

  const send = async () => {
    const t = text;
    if (!t.trim()) return;
    setText(''); setReplyTo(null); stickToBottom.current = true;
    try {
      const m = await api.sendText(room.id, t, replyTo?.id);
      setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
    } catch (e) { setError((e as Error).message); setText(t); }
  };

  const sendFiles = async (files: FileList | File[]) => {
    stickToBottom.current = true;
    for (const f of Array.from(files)) {
      setUploading((n) => n + 1);
      try {
        const m = await api.sendFile(room.id, f);
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
      } catch (e) { setError(`${f.name}: ${(e as Error).message}`); }
      finally { setUploading((n) => n - 1); }
    }
  };

  const sendSticker = async (id: string) => {
    setShowStickers(false); stickToBottom.current = true;
    const m = await api.sendSticker(room.id, id);
    setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };
  const onType = (v: string) => {
    setText(v);
    if (Date.now() - lastTypingSent.current > 2000) {
      lastTypingSent.current = Date.now();
      getSocket().emit('typing', { roomId: room.id });
    }
  };

  const jumpTo = (id: string) => {
    const el = document.getElementById(`msg-${id}`);
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setHighlight(id); setTimeout(() => setHighlight(null), 1500);
    }
  };

  const runSearch = async (q: string) => {
    if (!q.trim()) return setSearch({ q, results: [], idx: 0 });
    const results = await api.search(room.id, q);
    setSearch({ q, results, idx: 0 });
    if (results[0]) await ensureLoadedAndJump(results[0].id);
  };
  const ensureLoadedAndJump = async (id: string) => {
    if (!document.getElementById(`msg-${id}`)) {
      // load older pages until the hit is present (bounded)
      let all = messages;
      for (let i = 0; i < 20 && !all.some((m) => m.id === id) && all.length; i++) {
        const older = await api.messages(room.id, all[0].id);
        if (!older.length) break;
        all = [...older, ...all];
      }
      stickToBottom.current = false;
      setMessages(all);
      setTimeout(() => jumpTo(id), 50);
    } else jumpTo(id);
  };

  const typingNames = Object.keys(typing)
    .map((id) => room.members?.find((m) => m.id === id)?.displayName)
    .filter(Boolean);

  const title = room.type === 'group' ? `${room.name} (${room.memberCount})` : room.name;

  return (
    <section
      className={`chat-room ${dragOver ? 'drag' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files.length) sendFiles(e.dataTransfer.files); }}
      onClick={() => setMenu(null)}
    >
      <header className="room-head">
        <div className="room-title">
          <Avatar id={room.peerUserId ?? room.oaContactId ?? room.id} name={room.name} url={room.pictureUrl} size={34} online={peerOnline} />
          <div>
            <b>{title}</b>
            {room.type === 'oa' && <span className="tag">LINE OA{room.oaFollowing === false ? ' · blocked' : ''}</span>}
          </div>
        </div>
        <div className="room-actions">
          <button className="icon-btn" title="Search in chat" onClick={() => setSearch(search ? null : { q: '', results: [], idx: 0 })}>🔍</button>
          {room.type === 'direct' && room.peerUserId !== me.id && <>
            <button className="icon-btn" title="Voice call" onClick={() => onCall(false)}>📞</button>
            <button className="icon-btn" title="Video call" onClick={() => onCall(true)}>🎥</button>
          </>}
          <button className="icon-btn" title="Chat info" onClick={onToggleInfo}>☰</button>
        </div>
      </header>
      {search && (
        <div className="search-bar">
          <input autoFocus placeholder="Search messages" value={search.q}
            onChange={(e) => setSearch({ ...search, q: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && runSearch(search.q)} />
          <span className="muted small">{search.results.length ? `${search.idx + 1}/${search.results.length}` : ''}</span>
          <button className="icon-btn" disabled={search.idx >= search.results.length - 1}
            onClick={() => { const i = search.idx + 1; setSearch({ ...search, idx: i }); ensureLoadedAndJump(search.results[i].id); }}>▲</button>
          <button className="icon-btn" disabled={search.idx <= 0}
            onClick={() => { const i = search.idx - 1; setSearch({ ...search, idx: i }); ensureLoadedAndJump(search.results[i].id); }}>▼</button>
          <button className="icon-btn" onClick={() => setSearch(null)}>✕</button>
        </div>
      )}
      <div className="messages" ref={listRef} onScroll={onScroll}>
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
          const sameSender = prev && !newDay && prev.type !== 'system' &&
            prev.senderUserId === m.senderUserId && prev.senderOaContactId === m.senderOaContactId &&
            new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60 * 1000;
          return (
            <div key={m.id}>
              {newDay && <div className="day-sep"><span>{dayLabel(m.createdAt)}</span></div>}
              <MessageBubble m={m.senderUserId === me.id && room.members ? { ...m, readCount: readCount(m) } : m} mine={m.senderUserId === me.id} room={room} showSender={!sameSender}
                onContext={(e, msg) => { e.preventDefault(); if (!msg.unsent && msg.type !== 'system') setMenu({ x: e.clientX, y: e.clientY, m: msg }); }}
                onImage={setPreview} onJump={ensureLoadedAndJump} highlight={highlight === m.id} />
            </div>
          );
        })}
        {typingNames.length > 0 && <div className="typing">{typingNames.join(', ')} is typing…</div>}
      </div>

      {menu && (
        <ul className="context-menu" style={{ left: menu.x, top: menu.y }}>
          <li onClick={() => { setReplyTo(menu.m); setMenu(null); }}>Reply</li>
          {menu.m.type === 'text' && <li onClick={() => { navigator.clipboard.writeText(menu.m.body); setMenu(null); }}>Copy</li>}
          {menu.m.fileUrl && <li onClick={() => { window.open(menu.m.fileUrl!, '_blank'); setMenu(null); }}>Save / open</li>}
          {menu.m.senderUserId === me.id && <li className="danger" onClick={() => { api.unsend(menu.m.id); setMenu(null); }}>Unsend</li>}
        </ul>
      )}

      {error && <div className="toast" onClick={() => setError(null)}>{error}</div>}

      <footer className="composer">
        {replyTo && (
          <div className="reply-bar">
            <span>Replying to <b>{replyTo.senderName}</b>: {replyTo.type === 'text' ? replyTo.body.slice(0, 80) : `[${replyTo.type}]`}</span>
            <button className="icon-btn" onClick={() => setReplyTo(null)}>✕</button>
          </div>
        )}
        {showStickers && <StickerPicker onPick={sendSticker} />}
        <div className="composer-tools">
          <button className="icon-btn" title="Stickers" onClick={() => setShowStickers((v) => !v)}>☺</button>
          <button className="icon-btn" title="Send file" onClick={() => fileRef.current?.click()}>📎</button>
          <input ref={fileRef} type="file" multiple hidden onChange={(e) => { if (e.target.files) sendFiles(e.target.files); e.target.value = ''; }} />
          {uploading > 0 && <span className="muted small">Uploading {uploading}…</span>}
        </div>
        <div className="composer-input">
          <textarea placeholder="Enter a message" value={text} onChange={(e) => onType(e.target.value)} onKeyDown={onKey}
            onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); sendFiles(e.clipboardData.files); } }} rows={3} />
          <button className="btn send" onClick={send} disabled={!text.trim()}>Send</button>
        </div>
      </footer>

      {preview && (
        <div className="lightbox" onClick={() => setPreview(null)}>
          <img src={preview} alt="" />
        </div>
      )}
    </section>
  );
}

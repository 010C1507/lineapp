import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { closeSocket, getSocket } from './socket';
import type { Me, Message, Room, User } from './types';
import { listTimeLabel } from './util';
import { Avatar } from './components/Avatar';
import { Login } from './components/Login';
import { ChatRoom } from './components/ChatRoom';
import { RoomInfo } from './components/RoomInfo';
import { AddFriendModal, PickFriends, ProfileModal, UserProfileModal } from './components/Modals';
import { CallManager, type CallHandle } from './components/Call';

type Tab = 'friends' | 'chats' | 'oa';

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const loadMe = useCallback(() => api.me().then(setMe).catch((e) => {
    if (e instanceof ApiError && e.status === 401) setMe(null);
    else setTimeout(loadMe, 3000);
  }), []);
  useEffect(() => { loadMe(); }, [loadMe]);

  if (me === undefined) return <div className="splash"><img src="/logo.svg" width={64} alt="" /></div>;
  if (me === null) return <Login onLoggedIn={loadMe} />;
  return <Main me={me} reloadMe={loadMe} onLogout={async () => { await api.logout(); closeSocket(); setMe(null); }} />;
}

function Main({ me, reloadMe, onLogout }: { me: Me; reloadMe: () => void; onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>('chats');
  const [rooms, setRooms] = useState<Room[]>([]);
  const [friends, setFriends] = useState<User[]>([]);
  const [online, setOnline] = useState<Record<string, boolean>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [active, setActive] = useState<Room | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  const [filter, setFilter] = useState('');
  const [modal, setModal] = useState<null | 'addFriend' | 'group' | 'profile'>(null);
  const [viewUser, setViewUser] = useState<User | null>(null);
  const callRef = useRef<CallHandle>(null);
  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activeId;
  const roomsRef = useRef<Room[]>([]);
  roomsRef.current = rooms;

  const loadRooms = useCallback(() => api.rooms().then(setRooms), []);
  const loadFriends = useCallback(() => api.friends().then((f) => {
    setFriends(f);
    setOnline((o) => ({ ...o, ...Object.fromEntries(f.map((x) => [x.id, !!x.online])) }));
  }), []);
  const loadActive = useCallback((id: string) => api.room(id).then(setActive).catch(() => { setActive(null); setActiveId(null); }), []);

  useEffect(() => { loadRooms(); loadFriends(); }, [loadRooms, loadFriends]);
  useEffect(() => { if (activeId) loadActive(activeId); else setActive(null); }, [activeId, loadActive]);

  // realtime: keep the chat list, badges and title in sync
  useEffect(() => {
    const s = getSocket();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { clearTimeout(timer); timer = setTimeout(loadRooms, 150); };
    const onNew = (m: Message) => {
      refresh();
      const room = roomsRef.current.find((r) => r.id === m.roomId);
      const mine = m.senderUserId === me.id;
      const visible = document.visibilityState === 'visible' && activeIdRef.current === m.roomId;
      if (!mine && !visible && !room?.muted && m.type !== 'system' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const n = new Notification(m.senderName ?? 'New message', {
          body: m.type === 'text' ? m.body : 'Sent you a message', icon: m.senderPictureUrl ?? '/logo.svg', tag: m.roomId,
        });
        n.onclick = () => { window.focus(); setActiveId(m.roomId); setTab(room?.type === 'oa' ? 'oa' : 'chats'); };
      }
    };
    const onRoom = (e: { roomId: string }) => { refresh(); if (e.roomId === activeIdRef.current) loadActive(e.roomId); };
    const onRead = (e: { userId: string }) => { if (e.userId === me.id) refresh(); };
    const onPresence = (e: { userId: string; online: boolean }) => setOnline((o) => ({ ...o, [e.userId]: e.online }));
    s.on('message:new', onNew); s.on('room:updated', onRoom); s.on('read:updated', onRead);
    s.on('presence', onPresence); s.on('friends:updated', loadFriends); s.on('connect', refresh);
    return () => {
      s.off('message:new', onNew); s.off('room:updated', onRoom); s.off('read:updated', onRead);
      s.off('presence', onPresence); s.off('friends:updated', loadFriends); s.off('connect', refresh);
    };
  }, [me.id, loadRooms, loadFriends, loadActive]);

  const unreadChats = rooms.filter((r) => r.type !== 'oa' && !r.muted).reduce((n, r) => n + r.unreadCount, 0);
  const unreadOa = rooms.filter((r) => r.type === 'oa').reduce((n, r) => n + r.unreadCount, 0);
  useEffect(() => {
    const n = unreadChats + unreadOa;
    document.title = n ? `(${n}) Chatra` : 'Chatra';
  }, [unreadChats, unreadOa]);

  const openChatWith = async (userId: string) => {
    const r = await api.openDirect(userId);
    await loadRooms();
    setViewUser(null); setModal(null); setTab('chats'); setActiveId(r.id);
  };

  const resolvePeer = useCallback((userId: string) => {
    const f = friends.find((x) => x.id === userId);
    const m = active?.members?.find((x) => x.id === userId);
    const r = roomsRef.current.find((x) => x.peerUserId === userId);
    const u = f ?? m;
    return { id: userId, name: u?.displayName ?? r?.name ?? 'Unknown', pictureUrl: u?.pictureUrl ?? r?.pictureUrl ?? null };
  }, [friends, active]);

  const startCall = async (userId: string, video: boolean) => {
    const r = roomsRef.current.find((x) => x.type === 'direct' && x.peerUserId === userId) ?? (await api.openDirect(userId));
    callRef.current?.start(r.id, resolvePeer(userId), video);
  };

  const visibleRooms = useMemo(() => rooms
    .filter((r) => (tab === 'oa' ? r.type === 'oa' : r.type !== 'oa'))
    .filter((r) => r.name.toLowerCase().includes(filter.toLowerCase())), [rooms, tab, filter]);
  const groups = rooms.filter((r) => r.type === 'group');

  return (
    <div className="app">
      <nav className="rail">
        <button className="rail-me" onClick={() => setModal('profile')} title="Settings">
          <Avatar id={me.id} name={me.displayName} url={me.pictureUrl} size={36} />
        </button>
        <button className={tab === 'friends' ? 'on' : ''} onClick={() => setTab('friends')} title="Friends">👤</button>
        <button className={tab === 'chats' ? 'on' : ''} onClick={() => setTab('chats')} title="Chats">
          💬{unreadChats > 0 && <span className="badge">{unreadChats > 99 ? '99+' : unreadChats}</span>}
        </button>
        {me.isOaAgent && (
          <button className={tab === 'oa' ? 'on' : ''} onClick={() => setTab('oa')} title="LINE OA inbox">
            🏪{unreadOa > 0 && <span className="badge">{unreadOa > 99 ? '99+' : unreadOa}</span>}
          </button>
        )}
        <div className="grow" />
        <button onClick={() => setModal('addFriend')} title="Add friends">➕</button>
        <button onClick={() => setModal('profile')} title="Settings">⚙️</button>
      </nav>

      <section className="sidebar">
        <div className="sidebar-head">
          <h2>{tab === 'friends' ? 'Friends' : tab === 'chats' ? 'Chats' : 'LINE OA inbox'}</h2>
          {tab !== 'oa' && <button className="icon-btn" title="Create group" onClick={() => setModal('group')}>👥＋</button>}
        </div>
        <input className="sidebar-search" placeholder="Search" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <div className="sidebar-list">
          {tab === 'friends' ? (
            <>
              <div className="row me-row" onClick={() => setViewUser(me)}>
                <Avatar id={me.id} name={me.displayName} url={me.pictureUrl} size={48} />
                <div className="grow"><b>{me.displayName}</b><div className="muted small">{me.statusMessage}</div></div>
              </div>
              {groups.length > 0 && <div className="section-label">Groups {groups.length}</div>}
              {groups.filter((g) => g.name.toLowerCase().includes(filter.toLowerCase())).map((g) => (
                <div key={g.id} className="row" onClick={() => { setTab('chats'); setActiveId(g.id); }}>
                  <Avatar id={g.id} name={g.name} url={g.pictureUrl} size={40} />
                  <span className="grow">{g.name} ({g.memberCount})</span>
                </div>
              ))}
              <div className="section-label">Friends {friends.length}</div>
              {friends.filter((f) => f.displayName.toLowerCase().includes(filter.toLowerCase())).map((f) => (
                <div key={f.id} className="row" onClick={() => setViewUser({ ...f, online: online[f.id] })} onDoubleClick={() => openChatWith(f.id)}>
                  <Avatar id={f.id} name={f.displayName} url={f.pictureUrl} size={40} online={online[f.id]} />
                  <div className="grow"><b>{f.displayName}</b><div className="muted small ellipsis">{f.statusMessage}</div></div>
                </div>
              ))}
              {!friends.length && <p className="muted small pad">No friends yet. Click ➕ to find people by ID or name.</p>}
            </>
          ) : (
            <>
              {visibleRooms.map((r) => (
                <div key={r.id} className={`chat-item ${r.id === activeId ? 'active' : ''}`} onClick={() => setActiveId(r.id)}>
                  <Avatar id={r.peerUserId ?? r.oaContactId ?? r.id} name={r.name} url={r.pictureUrl} size={46}
                    online={r.peerUserId ? online[r.peerUserId] : undefined} />
                  <div className="grow chat-item-text">
                    <div className="chat-item-top">
                      <b className="ellipsis">{r.name}{r.type === 'group' && ` (${r.memberCount})`}</b>
                      <span className="muted small">{listTimeLabel(r.lastMessageAt)}</span>
                    </div>
                    <div className="chat-item-bottom">
                      <span className="muted small ellipsis">{r.pinned && '📌 '}{r.muted && '🔕 '}{r.lastMessage ?? ''}</span>
                      {r.unreadCount > 0 && <span className={`badge inline ${r.muted ? 'grey' : ''}`}>{r.unreadCount}</span>}
                    </div>
                  </div>
                </div>
              ))}
              {!visibleRooms.length && (
                <p className="muted small pad">
                  {tab === 'oa' ? 'Messages sent to your LINE Official Account will appear here.' : 'No chats yet.'}
                </p>
              )}
            </>
          )}
        </div>
      </section>

      <main className="main">
        {active ? (
          <ChatRoom key={active.id} room={active} me={me} onToggleInfo={() => setShowInfo((v) => !v)}
            peerOnline={!!(active.peerUserId && online[active.peerUserId])}
            onCall={(video) => active.peerUserId && startCall(active.peerUserId, video)} />
        ) : (
          <div className="empty-main"><img src="/logo.svg" width={96} alt="" /><p className="muted">Select a chat to start messaging</p></div>
        )}
      </main>
      {active && showInfo && (
        <RoomInfo room={active} me={me} friends={friends} onClose={() => setShowInfo(false)}
          onLeft={() => { setShowInfo(false); setActiveId(null); loadRooms(); }} />
      )}

      {modal === 'addFriend' && <AddFriendModal onClose={() => { setModal(null); loadFriends(); }} onChat={openChatWith} />}
      {modal === 'group' && (
        <PickFriends title="Create group" friends={friends} withName confirmLabel="Create" onClose={() => setModal(null)}
          onConfirm={async (ids, name) => { const r = await api.createGroup(name, ids); await loadRooms(); setModal(null); setTab('chats'); setActiveId(r.id); }} />
      )}
      {modal === 'profile' && <ProfileModal me={me} onClose={() => setModal(null)} onSaved={reloadMe} onLogout={onLogout} />}
      {viewUser && (
        <UserProfileModal user={viewUser} me={me} isFriend={friends.some((f) => f.id === viewUser.id)} onClose={() => setViewUser(null)}
          onChat={() => openChatWith(viewUser.id)} onCall={(v) => { setViewUser(null); startCall(viewUser.id, v); }} />
      )}
      <CallManager ref={callRef} resolvePeer={resolvePeer} />
    </div>
  );
}

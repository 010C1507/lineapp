import { useState } from 'react';
import { api } from '../api';
import type { Me, User } from '../types';
import { Avatar } from './Avatar';
import { Modal } from './Modal';

export function AddFriendModal({ onClose, onChat }: { onClose: () => void; onChat: (userId: string) => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<User[] | null>(null);
  const search = async (e: React.FormEvent) => { e.preventDefault(); setResults(await api.searchUsers(q)); };
  return (
    <Modal title="Add friends" onClose={onClose}>
      <form onSubmit={search} className="inline-form">
        <input autoFocus placeholder="Search by ID or name" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" disabled={q.trim().length < 2}>Search</button>
      </form>
      <div className="list">
        {results?.length === 0 && <p className="muted small">No users found</p>}
        {results?.map((u) => (
          <div key={u.id} className="row">
            <Avatar id={u.id} name={u.displayName} url={u.pictureUrl} size={40} />
            <div className="grow"><b>{u.displayName}</b>{u.chatId && <div className="muted small">ID: {u.chatId}</div>}</div>
            {u.isFriend ? <button className="btn ghost" onClick={() => onChat(u.id)}>Chat</button>
              : <button className="btn" onClick={async () => {
                await api.addFriend(u.id);
                setResults((r) => r!.map((x) => (x.id === u.id ? { ...x, isFriend: true } : x)));
              }}>Add</button>}
          </div>
        ))}
      </div>
    </Modal>
  );
}

export function PickFriends({ title, friends, confirmLabel, onClose, onConfirm, withName }: {
  title: string; friends: User[]; confirmLabel: string; onClose: () => void;
  onConfirm: (ids: string[], name: string) => void | Promise<void>; withName?: boolean;
}) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');
  const [filter, setFilter] = useState('');
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const list = friends.filter((f) => f.displayName.toLowerCase().includes(filter.toLowerCase()));
  return (
    <Modal title={title} onClose={onClose}>
      {withName && <input placeholder="Group name" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoFocus />}
      <input placeholder="Search friends" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div className="list pick">
        {list.map((f) => (
          <label key={f.id} className="row">
            <input type="checkbox" checked={sel.has(f.id)} onChange={() => toggle(f.id)} />
            <Avatar id={f.id} name={f.displayName} url={f.pictureUrl} size={32} />
            <span>{f.displayName}</span>
          </label>
        ))}
        {!friends.length && <p className="muted small">Add friends first</p>}
      </div>
      <button className="btn wide" disabled={(withName && !name.trim()) || (!withName && sel.size === 0)}
        onClick={() => onConfirm([...sel], name)}>{confirmLabel}{sel.size ? ` (${sel.size})` : ''}</button>
    </Modal>
  );
}

export function ProfileModal({ me, onClose, onSaved, onLogout }: { me: Me; onClose: () => void; onSaved: () => void; onLogout: () => void }) {
  const [displayName, setDisplayName] = useState(me.displayName);
  const [statusMessage, setStatus] = useState(me.statusMessage);
  const [chatId, setChatId] = useState(me.chatId ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [notif, setNotif] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'denied');
  const save = async () => {
    try { await api.updateMe({ displayName, statusMessage, chatId }); onSaved(); onClose(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <Modal title="Settings" onClose={onClose}>
      <div className="center"><Avatar id={me.id} name={me.displayName} url={me.pictureUrl} size={80} /></div>
      {me.lineLinked && <p className="muted small center">Signed in with LINE</p>}
      <label className="field">Display name<input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={40} /></label>
      <label className="field">Status message<input value={statusMessage} onChange={(e) => setStatus(e.target.value)} maxLength={120} /></label>
      <label className="field">ID (friends can find you by it)<input value={chatId} onChange={(e) => setChatId(e.target.value)} placeholder="e.g. somchai.k" maxLength={20} /></label>
      {err && <div className="error">{err}</div>}
      <button className="btn wide" onClick={save}>Save</button>
      {notif !== 'granted' && typeof Notification !== 'undefined' && (
        <button className="btn ghost wide" onClick={async () => setNotif(await Notification.requestPermission())}>Enable desktop notifications</button>
      )}
      <button className="btn ghost wide danger" onClick={onLogout}>Log out</button>
    </Modal>
  );
}

export function UserProfileModal({ user, me, isFriend, onClose, onChat, onCall }: {
  user: User; me: Me; isFriend: boolean; onClose: () => void; onChat: () => void; onCall: (video: boolean) => void;
}) {
  const [friend, setFriend] = useState(isFriend);
  return (
    <Modal title="" onClose={onClose} width={340}>
      <div className="profile-card">
        <Avatar id={user.id} name={user.displayName} url={user.pictureUrl} size={96} online={user.online} />
        <h2>{user.displayName}</h2>
        <p className="muted">{user.statusMessage}</p>
        <div className="profile-actions">
          <button onClick={onChat}>💬<br />Chat</button>
          {user.id !== me.id && <>
            <button onClick={() => onCall(false)}>📞<br />Voice</button>
            <button onClick={() => onCall(true)}>🎥<br />Video</button>
          </>}
        </div>
        {user.id !== me.id && (friend
          ? <button className="btn ghost small" onClick={async () => { await api.removeFriend(user.id); setFriend(false); }}>Remove friend</button>
          : <button className="btn small" onClick={async () => { await api.addFriend(user.id); setFriend(true); }}>Add friend</button>)}
      </div>
    </Modal>
  );
}

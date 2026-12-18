import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Me, Room, User } from '../types';
import { fileSize } from '../util';
import { Avatar } from './Avatar';
import { PickFriends } from './Modals';

export function RoomInfo({ room, me, friends, onClose, onLeft }: { room: Room; me: Me; friends: User[]; onClose: () => void; onLeft: () => void }) {
  const [tab, setTab] = useState<'members' | 'photos' | 'files'>(room.type === 'group' ? 'members' : 'photos');
  const [media, setMedia] = useState<Awaited<ReturnType<typeof api.media>>>([]);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(room.name);
  const [inviting, setInviting] = useState(false);

  useEffect(() => { api.media(room.id).then(setMedia); }, [room.id, room.lastMessageAt]);
  useEffect(() => setName(room.name), [room.name]);

  const photos = media.filter((m) => m.type === 'image' || m.type === 'video');
  const files = media.filter((m) => m.type !== 'image' && m.type !== 'video');
  const memberIds = new Set(room.members?.map((m) => m.id));

  return (
    <aside className="room-info">
      <div className="info-head">
        <button className="icon-btn" onClick={onClose}>✕</button>
      </div>
      <div className="info-profile">
        <Avatar id={room.peerUserId ?? room.oaContactId ?? room.id} name={room.name} url={room.pictureUrl} size={80} />
        {renaming ? (
          <form onSubmit={async (e) => { e.preventDefault(); await api.renameGroup(room.id, name); setRenaming(false); }}>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoFocus />
          </form>
        ) : <h3>{room.name}</h3>}
        {room.type === 'oa' && <p className="muted small">Customer chatting with your LINE Official Account</p>}
      </div>
      <div className="info-actions">
        <button onClick={() => api.roomSettings(room.id, { pinned: !room.pinned })}>{room.pinned ? '📌 Unpin' : '📌 Pin'}</button>
        <button onClick={() => api.roomSettings(room.id, { muted: !room.muted })}>{room.muted ? '🔔 Unmute' : '🔕 Mute'}</button>
        {room.type === 'group' && <>
          <button onClick={() => setRenaming(true)}>✏️ Rename</button>
          <button onClick={() => setInviting(true)}>➕ Invite</button>
          <button className="danger" onClick={async () => { if (confirm('Leave this group?')) { await api.leaveGroup(room.id); onLeft(); } }}>🚪 Leave</button>
        </>}
      </div>
      <div className="tabs">
        {room.type === 'group' && <button className={tab === 'members' ? 'on' : ''} onClick={() => setTab('members')}>Members</button>}
        <button className={tab === 'photos' ? 'on' : ''} onClick={() => setTab('photos')}>Photos</button>
        <button className={tab === 'files' ? 'on' : ''} onClick={() => setTab('files')}>Files</button>
      </div>
      <div className="info-body">
        {tab === 'members' && room.members?.map((m) => (
          <div key={m.id} className="row">
            <Avatar id={m.id} name={m.displayName} url={m.pictureUrl} size={32} />
            <span>{m.displayName}{m.id === me.id ? ' (you)' : ''}</span>
          </div>
        ))}
        {tab === 'photos' && (
          <div className="photo-grid">
            {photos.map((p) => <a key={p.id} href={p.fileUrl} target="_blank" rel="noreferrer">
              {p.type === 'image' ? <img src={p.fileUrl} alt="" loading="lazy" /> : <span className="video-thumb">▶</span>}
            </a>)}
            {!photos.length && <p className="muted small">No photos yet</p>}
          </div>
        )}
        {tab === 'files' && (
          <>
            {files.map((f) => <a key={f.id} className="row" href={f.fileUrl} download={f.fileName}>📄 <span>{f.fileName}<br /><small className="muted">{fileSize(f.fileSize)}</small></span></a>)}
            {!files.length && <p className="muted small">No files yet</p>}
          </>
        )}
      </div>
      {inviting && (
        <PickFriends title="Invite friends" friends={friends.filter((f) => !memberIds.has(f.id))} confirmLabel="Invite"
          onClose={() => setInviting(false)} onConfirm={async (ids) => { await api.addMembers(room.id, ids); setInviting(false); }} />
      )}
    </aside>
  );
}

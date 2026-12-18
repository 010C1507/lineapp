import type { Message, Room } from '../types';
import { fileSize, timeLabel } from '../util';
import { Avatar } from './Avatar';

interface Props {
  m: Message;
  mine: boolean;
  room: Room;
  showSender: boolean;
  onContext: (e: React.MouseEvent, m: Message) => void;
  onImage: (url: string) => void;
  onJump: (id: string) => void;
  highlight: boolean;
}

function Content({ m, onImage }: { m: Message; onImage: (u: string) => void }) {
  if (m.unsent) return <div className="bubble unsent">Message unsent</div>;
  switch (m.type) {
    case 'text':
      return <div className="bubble">{linkify(m.body)}</div>;
    case 'sticker':
      return <img className="sticker" src={`/stickers/${m.body}.svg`} alt={m.body} />;
    case 'line_sticker':
      return <div className="bubble muted">LINE sticker</div>;
    case 'image':
      return <img className="photo" src={m.fileUrl!} alt={m.fileName ?? ''} onClick={() => onImage(m.fileUrl!)} loading="lazy" />;
    case 'video':
      return <video className="photo" src={m.fileUrl!} controls preload="metadata" />;
    case 'audio':
      return <audio src={m.fileUrl!} controls preload="metadata" />;
    case 'file':
      return (
        <a className="bubble file" href={m.fileUrl!} download={m.fileName ?? undefined}>
          <span className="file-icon">📄</span>
          <span><b>{m.fileName}</b><br /><small>{fileSize(m.fileSize)}</small></span>
        </a>
      );
    case 'location': {
      let loc: { title?: string; address?: string; lat?: number; lng?: number } = {};
      try { loc = JSON.parse(m.body); } catch { /* ignore */ }
      return (
        <a className="bubble file" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${loc.lat},${loc.lng}`}>
          <span className="file-icon">📍</span><span><b>{loc.title || 'Location'}</b><br /><small>{loc.address}</small></span>
        </a>
      );
    }
    default:
      return <div className="bubble">{m.body}</div>;
  }
}

function linkify(text: string) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((p, i) => (/^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noreferrer">{p}</a> : p));
}

export function MessageBubble({ m, mine, room, showSender, onContext, onImage, onJump, highlight }: Props) {
  if (m.type === 'system') return <div className="system-msg">{m.body}</div>;
  const others = room.memberCount - 1;
  const readLabel = mine && m.readCount > 0 && room.type !== 'oa'
    ? (room.type === 'group' ? `Read ${m.readCount}` : 'Read')
    : null;
  return (
    <div id={`msg-${m.id}`} className={`msg-row ${mine ? 'mine' : ''} ${highlight ? 'highlight' : ''}`} onContextMenu={(e) => onContext(e, m)}>
      {!mine && (
        <div className="msg-avatar">
          {showSender && <Avatar id={m.senderUserId ?? m.senderOaContactId ?? m.id} name={m.senderName ?? '?'} url={m.senderPictureUrl} size={36} />}
        </div>
      )}
      <div className="msg-main">
        {!mine && showSender && room.type !== 'direct' && <div className="msg-sender">{m.senderName}</div>}
        {m.replyTo && (
          <button className="reply-quote" onClick={() => onJump(m.replyTo!.id)}>
            <b>{m.replyTo.senderName}</b>
            <span>{m.replyTo.unsent ? 'Message unsent' : m.replyTo.type === 'text' ? m.replyTo.body : `[${m.replyTo.type}]`}</span>
          </button>
        )}
        <div className="msg-line">
          <Content m={m} onImage={onImage} />
          <div className="msg-meta">
            {readLabel && others > 0 && <span className="read">{readLabel}</span>}
            {mine && m.deliveryStatus === 'failed' && <span className="failed" title="Could not deliver to LINE">Not delivered</span>}
            <span>{timeLabel(m.createdAt)}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

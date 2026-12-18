import { colorFor, initials } from '../util';

export function Avatar({ id, name, url, size = 40, online }: { id: string; name: string; url?: string | null; size?: number; online?: boolean }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.42, background: url ? undefined : colorFor(id) }}>
      {url ? <img src={url} alt="" referrerPolicy="no-referrer" /> : initials(name)}
      {online && <span className="avatar-online" />}
    </span>
  );
}

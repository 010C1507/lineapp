import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Sticker } from '../types';

let cache: Sticker[] | null = null;
export function StickerPicker({ onPick }: { onPick: (id: string) => void }) {
  const [list, setList] = useState<Sticker[]>(cache ?? []);
  useEffect(() => { if (!cache) api.stickers().then((s) => { cache = s; setList(s); }); }, []);
  return (
    <div className="sticker-picker">
      <div className="sticker-tab">Mochi</div>
      <div className="sticker-grid">
        {list.map((s) => (
          <button key={s.id} onClick={() => onPick(s.id)} title={s.alt}>
            <img src={`/stickers/${s.id}.svg`} alt={s.alt} />
          </button>
        ))}
      </div>
    </div>
  );
}

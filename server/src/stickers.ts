// Our own sticker set (original artwork in web/public/stickers). `alt` is the
// fallback sent to LINE OA contacts, since LINE only renders its own sticker packages.
export const STICKERS: { id: string; alt: string }[] = [
  { id: 'hello', alt: '👋 Hello!' },
  { id: 'love', alt: '❤️' },
  { id: 'laugh', alt: '😂' },
  { id: 'ok', alt: '👌 OK' },
  { id: 'thanks', alt: '🙏 Thank you' },
  { id: 'sad', alt: '😢' },
  { id: 'angry', alt: '😠' },
  { id: 'sleep', alt: '😴' },
  { id: 'party', alt: '🎉' },
  { id: 'think', alt: '🤔' },
  { id: 'wow', alt: '😮' },
  { id: 'bye', alt: '👋 Bye!' },
];
export const stickerAlt = (id: string) => STICKERS.find((s) => s.id === id)?.alt ?? '[sticker]';

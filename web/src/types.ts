export interface User {
  id: string;
  displayName: string;
  pictureUrl: string | null;
  statusMessage: string;
  chatId: string | null;
  online?: boolean;
  isFriend?: boolean;
}
export interface Me extends User { isOaAgent: boolean; lineLinked: boolean }

export type RoomType = 'direct' | 'group' | 'oa';
export interface Room {
  id: string;
  type: RoomType;
  name: string;
  pictureUrl: string | null;
  peerUserId: string | null;
  oaContactId: string | null;
  oaFollowing: boolean | null;
  memberCount: number;
  unreadCount: number;
  pinned: boolean;
  muted: boolean;
  lastMessage: string | null;
  lastMessageMine: boolean;
  lastMessageAt: string;
  lastReadAt: string;
  members?: (User & { role: string; lastReadAt: string })[];
}

export type MessageType = 'text' | 'image' | 'video' | 'audio' | 'file' | 'sticker' | 'line_sticker' | 'location' | 'system';
export interface Message {
  id: string;
  roomId: string;
  type: MessageType;
  body: string;
  fileUrl: string | null;
  fileName: string | null;
  fileSize: number | null;
  mime: string | null;
  unsent: boolean;
  deliveryStatus: string | null;
  createdAt: string;
  senderUserId: string | null;
  senderOaContactId: string | null;
  senderName: string | null;
  senderPictureUrl: string | null;
  readCount: number;
  replyTo: { id: string; type: MessageType; body: string; senderName: string | null; unsent: boolean } | null;
}
export interface Sticker { id: string; alt: string }

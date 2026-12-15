import { InjectionToken } from '@angular/core';

export type GtalkChatTheme = 'system' | 'light' | 'dark';
export interface GtalkChatConfig {
  apiBaseUrl?: string;
  assetsBaseUrl?: string;
  language?: 'fa';
  theme?: GtalkChatTheme;
}
export const GTALK_CHAT_CONFIG = new InjectionToken<GtalkChatConfig>('GTalk chat', {
  providedIn: 'root',
  factory: () => ({}),
});

export type Presence = 'online' | 'away' | 'busy' | 'offline';
export interface ChatPerson {
  id: string;
  name: string;
  avatar?: string;
  tone?: 'blue' | 'peach' | 'teal' | 'purple' | 'rose' | 'sky' | 'orange' | 'green';
  presence?: Presence;
  description?: string;
}
export interface ChatAttachment {
  name: string;
  url: string;
  size: number;
  type: string;
}
export interface ChatMessage {
  id: string;
  sender: string;
  sentAt: number;
  text: string;
  read?: boolean;
  edited?: boolean;
  pinned?: boolean;
  replyTo?: string;
  forwardedFrom?: string;
  reactions?: Record<string, string[]>;
  attachments?: ChatAttachment[];
}
export interface ChatRoom extends ChatPerson {
  kind: 'direct' | 'group' | 'channel' | 'saved';
  members: string[];
  messages: ChatMessage[];
  unread?: number;
  archived?: boolean;
  muted?: boolean;
  readOnly?: boolean;
  typing?: string;
}
export interface ChatSession {
  organizationId: string;
  self: ChatPerson;
  contacts: ChatPerson[];
  rooms: ChatRoom[];
  capabilities?: { calls?: boolean; createRooms?: boolean };
}
export type ChatConnection = 'loading' | 'ready' | 'offline' | 'ended';
export interface ChatCallRequest {
  roomId: string;
  kind: 'audio' | 'video';
}

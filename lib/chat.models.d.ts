import { InjectionToken } from '@angular/core';
export declare type GtalkChatTheme = 'system' | 'light' | 'dark';
export declare type ChatTarget = {
    organizationId?: string;
    messageId?: string;
} & ({
    kind: 'room';
    roomId: string;
} | {
    kind: 'direct' | 'group' | 'channel';
    externalId: string;
});
export interface GtalkChatConfig {
    apiBaseUrl?: string;
    assetsBaseUrl?: string;
    language?: 'fa';
    theme?: GtalkChatTheme;
}
export declare const GTALK_CHAT_CONFIG: InjectionToken<GtalkChatConfig>;
export declare type Presence = 'online' | 'away' | 'busy' | 'offline';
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
    updatedAt?: number;
    senderName?: string;
    quote?: ChatMessage;
    reactionCodes?: Record<string, string>;
    reactionCounts?: Record<string, number>;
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
    preview?: ChatMessage;
    loading?: boolean;
    failed?: boolean;
    more?: boolean;
    newer?: boolean;
    readPending?: boolean;
    focusMessage?: string;
    firstUnread?: string;
    pinnedPreview?: ChatMessage;
    files?: ChatAttachment[];
    memberCount?: number;
    nextMember?: number;
    olderFiles?: {
        media?: string;
        files?: string;
    };
}
export interface ChatSession {
    organizationId: string;
    self: ChatPerson;
    contacts: ChatPerson[];
    rooms: ChatRoom[];
    capabilities?: {
        calls?: boolean;
        createRooms?: boolean;
        notifications?: boolean;
    };
}
export interface ChatNotification {
    id: string;
    kind: 'direct' | 'mention' | 'review';
    roomId?: string | null;
    messageId?: string | null;
    sentAt: string;
    seenAt?: string | null;
}
export interface ChatNotificationState {
    available: boolean;
    enabled: boolean;
    unread: number;
    items: readonly ChatNotification[];
    busy: boolean;
    error: boolean;
}
export declare type ChatConnection = 'loading' | 'ready' | 'offline' | 'ended';
export interface ChatCallRequest {
    roomId: string;
    kind: 'audio' | 'video';
}

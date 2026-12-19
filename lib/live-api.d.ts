import { RoomSocket } from './live-socket';
export { ApiError } from './live-socket';
import { ChatRoom, Presence } from './chat.models';
export interface FileInfo {
    id: string;
    name: string;
    size: number;
    type: string;
    media: string;
}
export interface Receipt {
    ts: string;
    id: string;
}
export interface Conversation {
    id: string;
    kind: ChatRoom['kind'];
    title: string;
    description?: string;
    activityAt: string;
    unread: number;
    open: boolean;
    muted: boolean;
    readOnly: boolean;
    blocked: boolean;
    archived: boolean;
    encrypted: boolean;
    peerId?: string;
    peerReadThrough?: Receipt;
    hasAvatar: boolean;
    presence?: Presence;
    lastMessage?: {
        id: string;
        text: string;
        sentAt: string;
        isOwn: boolean;
        hasAttachments: boolean;
    };
}
export interface Message {
    systemEvent?: boolean;
    type?: string;
    id: string;
    roomId: string;
    sender: {
        id: string;
        name: string;
    };
    text: string;
    sentAt: string;
    updatedAt: string;
    editedAt?: string;
    pinned: boolean;
    forwarded?: {
        author: string;
    };
    quotes?: {
        messageId: string;
        name: string;
        text: string;
        attachmentName?: string;
        sentAt: string;
    }[];
    attachments?: FileInfo[];
    reactions?: {
        emoji: string;
        symbol: string;
        count: number;
        reacted: boolean;
        names: string[];
    }[];
}
export interface Page {
    messages: Message[];
    cursor: {
        previous?: string;
        next?: string;
    };
    firstUnreadId?: string;
    readGuard?: {
        messageId: string;
        version: string;
        unread: number;
    };
    syncSince: string;
    updated?: Message[];
    deleted?: string[];
    reset?: boolean;
}
export interface Hits {
    results: {
        id: string;
        senderName: string;
        sentAt: string;
        snippet: string;
    }[];
    previous?: string;
}
export declare function segment(id: string): string;
export declare const route: (r: ChatRoom) => string;
export declare const postHeaders: {
    'Content-Type': string;
    'X-GTalk-Chat': string;
};
/** The embedding application's same-origin backend owns the proof cookie and renews its upstream grant. */
export declare class LiveApi {
    private expired;
    private base;
    private path;
    private socket?;
    private websocket;
    private retrySocketAt;
    private requests;
    closed: boolean;
    constructor(endpoint: string, expired: () => void);
    start(context: Record<string, string>): Promise<{
        organizationId: string;
        userId: string;
        name: string;
        notify: boolean;
        capabilities: {
            notifications: boolean;
        };
    }>;
    identity(): Promise<{
        organizationId: string;
        userId: string;
        name: string;
        notify: boolean;
        capabilities: {
            notifications: boolean;
        };
    }>;
    url(path: string): string;
    events(roomId: string | undefined, fallback: () => void): RoomSocket | EventSource;
    request<T = unknown>(path: string, body?: object): Promise<T>;
    close(): void;
}

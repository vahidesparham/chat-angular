import { NgZone, OnDestroy } from '@angular/core';
import { GtalkChatConfig } from './chat.models';
import { ChatNotificationState } from './chat.models';
import { EmojiAssets } from './emoji';
import { ChatConnection, ChatMessage, ChatPerson, ChatRoom, ChatSession, ChatTarget, Presence } from './chat.models';
import * as i0 from "@angular/core";
export interface Draft {
    text: string;
    replyTo?: string;
}
export interface ChatView {
    connection: ChatConnection;
    session: ChatSession | null;
    room: ChatRoom | null;
    unread: number;
}
/** One chat session per Angular injector. The server authorizes every live operation. */
export declare class GtalkChatService implements OnDestroy {
    private config;
    private emoji;
    private zone;
    constructor(config: GtalkChatConfig, emoji: EmojiAssets, zone: NgZone);
    private live?;
    private navigation;
    get onlineMode(): boolean;
    /** Production hosts derive identity from their authenticated user. Context is only a selection hint. */
    connectLive(context?: Record<string, string>, initialRoomId?: string | ChatTarget): Promise<boolean>;
    typing(room: ChatRoom, active: boolean): void;
    fetchFiles(room: ChatRoom, older?: boolean): Promise<void> | undefined;
    fetchMembers(room: ChatRoom): Promise<void> | undefined;
    fetchPage(room: ChatRoom, around?: string, direction?: 'older' | 'newer' | 'latest'): Promise<void> | undefined;
    search(room: ChatRoom, term: string, cursor?: string): Promise<{
        items: {
            id: string;
            sentAt: number;
            sender: string;
            senderName: string;
            text: string;
        }[];
        previous: string | undefined;
    }> | undefined;
    private state;
    private drafts;
    private resources;
    private members;
    private inbox;
    readonly notifications$: import("rxjs").Observable<ChatNotificationState>;
    refreshNotifications(): Promise<void> | undefined;
    setNotificationsEnabled(enabled: boolean): Promise<void> | undefined;
    markNotificationRead(id: string): Promise<void> | undefined;
    openNotification(id: string): boolean;
    private actions;
    readonly view$: import("rxjs").Observable<ChatView>;
    readonly notices$: import("rxjs").Observable<string>;
    get view(): ChatView;
    get session(): ChatSession | null;
    get selfId(): string | undefined;
    /** Replacing a session discards previous messages, drafts, selections and temporary files. */
    connect(session: ChatSession, initialRoomId?: string): void;
    disconnect(reason?: Exclude<ChatConnection, 'ready'>): void;
    private clear;
    private emit;
    private allowed;
    roomById(id: string): ChatRoom | undefined;
    directRoom(id: string): ChatRoom | undefined;
    person(id: string): ChatPerson | undefined;
    name(id: string): string;
    notify(message: string): void;
    openTarget(target: ChatTarget): Promise<boolean>;
    openConversation(id: string, messageId?: string): boolean;
    closeConversation(): void;
    openContact(memberId: string): boolean;
    createRoom(kind: 'direct' | 'group' | 'channel', name: string, ids: string[]): boolean;
    setPresence(status: Presence): void;
    archive(room: ChatRoom): void;
    mute(room: ChatRoom): void;
    markRead(room: ChatRoom): void;
    draft(room: ChatRoom): Draft;
    draftText(room: ChatRoom): string | undefined;
    send(room: ChatRoom, text: string, files?: File[], replyTo?: string): true | Promise<boolean> | undefined;
    private append;
    forward(source: ChatRoom, messages: ChatMessage[], destination: ChatRoom): true | Promise<boolean> | undefined;
    edit(room: ChatRoom, m: ChatMessage, text: string): boolean | Promise<boolean>;
    remove(room: ChatRoom, m: ChatMessage): void;
    react(room: ChatRoom, message: ChatMessage, emoji: string): void;
    pin(room: ChatRoom, message: ChatMessage): void;
    ngOnDestroy(): void;
    static ɵfac: i0.ɵɵFactoryDeclaration<GtalkChatService, never>;
    static ɵprov: i0.ɵɵInjectableDeclaration<GtalkChatService>;
}

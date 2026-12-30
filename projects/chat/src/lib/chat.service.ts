import { Inject, Injectable, NgZone, OnDestroy } from '@angular/core';
import { GTALK_CHAT_CONFIG, GtalkChatConfig } from './chat.models';
import { ChatNotificationState } from './chat.models';
import { emptyInbox } from './live-inbox';
import { LiveChat } from './live-chat';
import { EmojiAssets } from './emoji';
import { BehaviorSubject, Subject } from 'rxjs';
import { ChatConnection, ChatMessage, ChatPerson, ChatRoom, ChatSession, ChatTarget, Presence } from './chat.models';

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
@Injectable({ providedIn: 'root' })
export class GtalkChatService implements OnDestroy {
  constructor(
    @Inject(GTALK_CHAT_CONFIG) private config: GtalkChatConfig,
    private emoji: EmojiAssets,
    private zone: NgZone
  ) {}
  private live?: LiveChat;
  private navigation = 0;
  get onlineMode() {
    return !!this.live;
  }
  uploadIssue(bytes: number) {
    return this.live?.uploadIssue(bytes);
  }
  /** Production hosts derive identity from their authenticated user. Context is only a selection hint. */
  async connectLive(context: Record<string, string> = {}, initialRoomId?: string | ChatTarget) {
    this.disconnect('loading');
    let client: LiveChat | undefined;
    const active = () => !!client && client === this.live;
    try {
      client = new LiveChat(this.config.apiBaseUrl || '/api/chat', this.members, this.emoji, {
        emit: (unreadChanged) => {
          if (active() && this.session) this.zone.run(() => this.emit(this.view, !!unreadChanged));
        },
        connected: (ready) => {
          const connection = ready ? 'ready' : 'offline';
          if (active() && this.view.connection !== connection)
            this.zone.run(() => this.emit({ ...this.view, connection }, false));
        },
        notice: (message) => {
          if (active()) this.zone.run(() => this.notify(message));
        },
        inbox: (state) => {
          if (active()) this.zone.run(() => this.inbox.next(state));
        },
        revoked: () => {
          if (active()) this.zone.run(() => this.disconnect('offline'));
        },
        removed: () => {
          if (active()) this.zone.run(() => this.closeConversation());
        },
        forget: (room) => {
          if (active()) this.drafts.delete(room.id);
        },
        deleted: (room, id) => {
          if (active() && this.drafts.get(room.id)?.replyTo === id) this.drafts.get(room.id)!.replyTo = undefined;
        },
      });
      this.live = client;
      const session = await client.start(context);
      if (!active()) return false;
      const room = typeof initialRoomId === 'string' ? session.rooms.find((r) => r.id === initialRoomId) || null : null;
      this.zone.run(() => this.emit({ session, room, connection: 'loading', unread: 0 }));
      if (active()) client.select(this.view.room || undefined);
      if (active() && initialRoomId && typeof initialRoomId !== 'string') await this.openTarget(initialRoomId);
      return active();
    } catch {
      if (!client || active()) this.zone.run(() => this.disconnect('offline'));
      return false;
    }
  }
  typing(room: ChatRoom, active: boolean) {
    this.live?.typing(room, active);
  }
  fetchFiles(room: ChatRoom, older = false) {
    return this.allowed(room) ? this.live?.files(room, older) : undefined;
  }
  fetchMembers(room: ChatRoom) {
    return this.allowed(room) ? this.live?.members(room, room.nextMember) : undefined;
  }
  fetchPage(room: ChatRoom, around?: string, direction?: 'older' | 'newer' | 'latest') {
    return this.allowed(room) ? this.live?.page(room, around, direction) : undefined;
  }
  search(room: ChatRoom, term: string, cursor?: string) {
    return this.allowed(room) ? this.live?.search(room, term, cursor) : undefined;
  }
  private state = new BehaviorSubject<ChatView>({ connection: 'ended', session: null, room: null, unread: 0 });
  private drafts = new Map<string, Draft>();
  private resources = new Set<string>();
  private members = new Map<string, ChatPerson>();
  private inbox = new BehaviorSubject<ChatNotificationState>(emptyInbox());
  readonly notifications$ = this.inbox.asObservable();
  refreshNotifications() {
    return this.live?.inbox.refresh();
  }
  setNotificationsEnabled(enabled: boolean) {
    return this.live?.inbox.setEnabled(enabled);
  }
  markNotificationRead(id: string) {
    return this.live?.inbox.read(id);
  }
  openNotification(id: string) {
    const item = this.inbox.value.items.find((n) => n.id === id);
    if (!item || !this.live || !this.session) return false;
    if (item.roomId) {
      const room = this.roomById(item.roomId);
      if (!room) {
        this.notify('گفت‌وگو در دسترس نیست.');
        this.refreshNotifications();
        return false;
      }
      this.openConversation(room.id, item.messageId || undefined);
    }
    void this.markNotificationRead(id);
    return true;
  }
  private actions = new Subject<string>();
  readonly view$ = this.state.asObservable();
  readonly notices$ = this.actions.asObservable();
  get view() {
    return this.state.value;
  }
  get session() {
    return this.view.session;
  }
  get selfId() {
    return this.session?.self.id;
  }

  /** Replacing a session discards previous messages, drafts, selections and temporary files. */
  connect(session: ChatSession, initialRoomId?: string) {
    this.clear();
    const data: ChatSession = {
      ...session,
      self: { ...session.self },
      contacts: session.contacts.map((c) => ({ ...c })),
      rooms: session.rooms.map((room) => ({
        ...room,
        members: [...room.members],
        messages: room.messages.map((m) => ({
          ...m,
          attachments: m.attachments?.map((a) => ({ ...a })),
          reactions: Object.fromEntries(Object.entries(m.reactions || {}).map(([emoji, ids]) => [emoji, [...ids]])),
        })),
      })),
    };
    for (const member of [data.self, ...data.contacts]) this.members.set(member.id, member);
    this.emit({
      session: data,
      room: data.rooms.find((r) => r.id === initialRoomId) || null,
      connection: 'ready',
      unread: 0,
    });
  }

  disconnect(reason: Exclude<ChatConnection, 'ready'> = 'ended') {
    this.clear();
    this.state.next({ session: null, room: null, connection: reason, unread: 0 });
  }
  private clear() {
    this.navigation++;
    this.live?.close();
    this.live = undefined;
    this.inbox.next(emptyInbox());
    this.resources.forEach((url) => URL.revokeObjectURL(url));
    this.resources.clear();
    this.drafts.clear();
    this.members = new Map();
  }
  private emit(view = this.view, recount = true) {
    const unread = recount
      ? view.session?.rooms.reduce((sum, r) => sum + (r.archived || r.muted ? 0 : r.unread || 0), 0) || 0
      : view.unread;
    this.state.next({ ...view, unread });
  }
  private allowed(room: ChatRoom) {
    return this.roomById(room.id) === room;
  }
  roomById(id: string) {
    if (!this.session) return undefined;
    return this.live ? this.live.roomById(id) : this.session.rooms.find(r => r.id === id);
  }
  directRoom(id: string) {
    if (!this.session) return undefined;
    return this.live ? this.live.directRoom(id) : this.session.rooms.find(r => r.kind === 'direct' && r.members.includes(id));
  }
  person(id: string) {
    return this.members.get(id);
  }
  name(id: string) {
    return this.person(id)?.name || 'کاربر';
  }
  notify(message: string) {
    this.actions.next(message);
  }
  async openTarget(target: ChatTarget): Promise<boolean> {
    const session = this.session;
    const live = this.live;
    const request = ++this.navigation;
    if (!session || (target.organizationId !== undefined && target.organizationId !== session.organizationId)) return false;
    if (target.kind === 'room') return this.openConversation(target.roomId, target.messageId);
    if (!live || !target.externalId) return false;
    const id = await live.resolve(target.kind, target.externalId);
    if (request !== this.navigation || session !== this.session || !id || this.roomById(id)?.kind !== target.kind)
      return false;
    return this.openConversation(id, target.messageId);
  }
  openConversation(id: string, messageId?: string) {
    this.navigation++;
    const room = this.roomById(id);
    if (!room) return false;
    room.focusMessage = messageId;
    this.emit({ ...this.view, room }, false);
    this.live?.select(room);
    return true;
  }
  closeConversation() {
    this.navigation++;
    if (!this.view.room) return;
    this.emit({ ...this.view, room: null }, false);
    this.live?.select();
  }
  openContact(memberId: string) {
    if (memberId === this.selfId || !this.members.has(memberId)) return false;
    const direct = this.directRoom(memberId);
    if (direct) return this.openConversation(direct.id);
    if (!this.session?.capabilities?.createRooms) return false;
    const person = this.person(memberId);
    if (!person) return false;
    return this.createRoom('direct', person.name, [memberId]);
  }
  createRoom(kind: 'direct' | 'group' | 'channel', name: string, ids: string[]) {
    const session = this.session;
    if (
      !session?.capabilities?.createRooms ||
      !name.trim() ||
      !ids.length ||
      ids.some((id) => !this.members.has(id))
    )
      return false;
    const person = this.person(ids[0])!;
    const room: ChatRoom = {
      ...(kind === 'direct' ? person : { tone: 'teal' as const }),
      id: crypto.randomUUID(),
      kind,
      name: name.trim(),
      messages: [],
      members: [...new Set([session.self.id, ...ids])],
    };
    session.rooms = [room, ...session.rooms];
    this.emit();
    return this.openConversation(room.id);
  }
  setPresence(status: Presence): void {
    if (!this.session) return;
    if (this.live) return void this.live.presence(status);
    this.session.self.presence = status;
    this.emit();
  }
  archive(room: ChatRoom): void {
    if (!this.allowed(room)) return;
    if (this.live) return void this.live.setting(room, 'visibility');
    room.archived = !room.archived;
    this.session!.rooms = this.session!.rooms.slice();
    if (this.view.room === room) this.closeConversation();
    else this.emit();
  }
  mute(room: ChatRoom): void {
    if (!this.allowed(room)) return;
    if (this.live) return void this.live.setting(room, 'mute');
    room.muted = !room.muted;
    this.emit();
  }
  markRead(room: ChatRoom): void {
    if (room !== this.view.room || (!room.unread && !room.readPending)) return;
    if (this.live) return void this.live.read(room);
    room.unread = 0;
    this.session!.rooms = this.session!.rooms.slice();
    this.emit();
  }
  draft(room: ChatRoom): Draft {
    if (!this.allowed(room)) return { text: '' };
    let draft = this.drafts.get(room.id);
    if (!draft) this.drafts.set(room.id, (draft = { text: '' }));
    return draft;
  }
  draftText(room: ChatRoom) {
    return this.allowed(room) ? this.drafts.get(room.id)?.text : undefined;
  }
  send(room: ChatRoom, text: string, files: File[] = [], replyTo?: string) {
    if (!this.allowed(room) || room.readOnly || (!text.trim() && !files.length) || text.length > 5000) return;
    if (this.live) return this.live.send(room, text, files, replyTo);
    const attachments = files.map((file) => {
      const url = URL.createObjectURL(file);
      this.resources.add(url);
      return { url, name: file.name, size: file.size, type: file.type };
    });
    this.append(room, { text: text.trim(), replyTo, attachments });
    return true;
  }
  private append(room: ChatRoom, data: Pick<ChatMessage, 'text' | 'attachments' | 'replyTo' | 'forwardedFrom'>) {
    const session = this.session!;
    room.messages.push({ ...data, id: crypto.randomUUID(), sentAt: Date.now(), sender: session.self.id });
    room.archived = false;
    session.rooms = [room, ...session.rooms.filter((r) => r !== room)];
    this.emit();
  }
  forward(source: ChatRoom, messages: ChatMessage[], destination: ChatRoom) {
    if (!this.allowed(source) || !this.allowed(destination) || destination.readOnly) return;
    if (this.live)
      return this.live.forward(source, messages, destination).then((ok) => {
        if (ok && this.view.room === source && this.allowed(destination)) this.openConversation(destination.id);
        return ok;
      });
    for (const m of messages) {
      if (source.messages.includes(m))
        this.append(destination, {
          text: m.text,
          attachments: m.attachments,
          forwardedFrom: m.forwardedFrom || this.name(m.sender),
        });
    }
    this.openConversation(destination.id);
    return true;
  }
  edit(room: ChatRoom, m: ChatMessage, text: string) {
    if (
      this.allowed(room) &&
      !room.readOnly &&
      room.messages.includes(m) &&
      m.sender === this.selfId &&
      !m.forwardedFrom &&
      text.trim() &&
      text.length <= 5000
    ) {
      if (this.live) return this.live.action(room, m, 'edit', text);
      m.text = text.trim();
      m.edited = true;
      this.emit();
      return true;
    }
    return false;
  }
  remove(room: ChatRoom, m: ChatMessage): void {
    if (!this.allowed(room) || room.readOnly || m.sender !== this.selfId || !room.messages.includes(m)) return;
    if (this.live) return void this.live.action(room, m, 'delete');
    room.messages.splice(room.messages.indexOf(m), 1);
    if (this.draft(room).replyTo === m.id) this.draft(room).replyTo = undefined;
    for (const f of m.attachments || []) {
      if (
        this.resources.has(f.url) &&
        !this.session?.rooms.some((r) => r.messages.some((msg) => msg.attachments?.some((a) => a.url === f.url)))
      ) {
        URL.revokeObjectURL(f.url);
        this.resources.delete(f.url);
      }
    }
    this.emit();
  }
  react(room: ChatRoom, message: ChatMessage, emoji: string): void {
    if (!this.allowed(room) || !room.messages.includes(message)) return;
    if (this.live) return void this.live.action(room, message, 'react', emoji);
    const reactions = (message.reactions ||= {});
    const users = reactions[emoji] || [];
    const self = this.selfId!;
    reactions[emoji] = users.includes(self) ? users.filter((id) => id !== self) : [...users, self];
    if (!reactions[emoji].length) delete reactions[emoji];
    message.reactions = { ...reactions };
    this.emit();
  }
  pin(room: ChatRoom, message: ChatMessage): void {
    if (
      this.live &&
      this.allowed(room) &&
      !room.readOnly &&
      (room.messages.includes(message) || room.pinnedPreview === message)
    )
      return void this.live.action(room, message, 'pin');
    if (!this.allowed(room) || room.readOnly || !room.messages.includes(message)) return;
    message.pinned = !message.pinned;
    this.emit();
  }
  ngOnDestroy() {
    this.clear();
    this.state.complete();
    this.inbox.complete();
    this.actions.complete();
  }
}

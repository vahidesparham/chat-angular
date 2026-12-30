import { RoomSocket } from './live-socket';
import { LiveInbox } from './live-inbox';
import {
  ChatNotificationState,
  ChatAttachment,
  ChatMessage,
  ChatPerson,
  ChatRoom,
  ChatSession,
  Presence,
} from './chat.models';
import { ApiError, Conversation, FileInfo, Hits, LiveApi, Message, Page, Receipt, route, segment } from './live-api';
import { EmojiAssets } from './emoji';

interface Hooks {
  emit: (unreadChanged?: boolean) => void;
  notice: (message: string) => void;
  connected: (ready: boolean) => void;
  inbox: (state: ChatNotificationState) => void;
  revoked: () => void;
  removed: () => void;
  forget: (room: ChatRoom) => void;
  deleted: (room: ChatRoom, id: string) => void;
}
interface History {
  previous?: string;
  next?: string;
  loading?: boolean;
  dirty?: boolean;
  since?: string;
  guard?: Page['readGuard'];
  reading?: boolean;
  paging?: boolean;
  receipt?: Receipt;
  removed: Set<string>;
}
const windowSize = 90;
const symbolKey = (emoji: string) => emoji.replace(/\uFE0F/g, '');
const tones: ChatPerson['tone'][] = ['teal', 'sky', 'orange', 'purple', 'rose', 'green'];
const byTime = (a: ChatMessage, b: ChatMessage) => a.sentAt - b.sentAt || a.id.localeCompare(b.id);
const userId = (name: string) => name.replace(/^oc-/, '');
const throttled = (e: unknown): e is ApiError => e instanceof ApiError && e.status === 429;
const delayFor = (seconds: number) => Math.min(3600, Math.max(1, seconds || 5)) * 1000;
const retryable = (e: unknown) => !(e instanceof ApiError) || e.status >= 500 || e.status === 429;

/** All state here belongs to exactly one server session. Never reuse across host users. */
export class LiveChat {
  private api: LiveApi;
  private maxUploadBytes?: number;
  private session!: ChatSession;
  private current?: ChatRoom;
  private history = new WeakMap<ChatRoom, History>();
  private source?: EventSource | RoomSocket;
  private tabs?: BroadcastChannel;
  private watchdog?: number;
  private lastEvent = 0;
  private rooms = new Map<string, ChatRoom>();
  private direct = new Map<string, ChatRoom>();
  private retries = 0;
  private retryTimer?: number;
  private listTimer?: number;
  private roomTimer?: number;
  private typingTimer?: number;
  private typedAt = 0;
  private lastSync = 0;
  private refreshAfter = 0;
  private reconnectAfter = 0;
  private lastList = 0;
  readonly inbox: LiveInbox;
  private resuming = false;
  private lastReady = 0;
  private typingTimeout?: number;
  private listing = false;
  private listAgain = false;
  private keys = new Map<string, string>();
  private uploads = new WeakMap<File, { id: string; done?: boolean }>();
  private emojiCodes?: Map<string, string>;

  constructor(
    base: string,
    private people: Map<string, ChatPerson>,
    private assets: EmojiAssets,
    private hooks: Hooks
  ) {
    this.api = new LiveApi(base, hooks.revoked);
    this.inbox = new LiveInbox(this.api, hooks.inbox);
  }
  async start(context: Record<string, string>) {
    const me = await this.api.start(context);
    const self: ChatPerson = { id: me.userId, name: me.name, presence: 'online', tone: 'blue' };
    this.people.set(self.id, self);
    this.session = {
      organizationId: me.organizationId,
      self,
      contacts: [],
      rooms: [],
      capabilities: { calls: false, createRooms: false, notifications: !!me.capabilities?.notifications },
    };
    await Promise.all([this.contacts(), this.list()]);
    this.hydratePeers();
    this.inbox.configure(!!me.capabilities?.notifications, me.notify);
    if (this.api.closed) throw Error('Closed');
    // Only invalidate cached state. Each tab re-reads through its own authorized session.
    if (window.BroadcastChannel) {
      try {
        this.tabs = new BroadcastChannel('gtalk-chat:' + JSON.stringify([me.organizationId, me.userId]));
        this.tabs.onmessage = ({ data }) => {
          if (data !== 'list' || this.api.closed || !navigator.onLine) return;
          this.scheduleList();
        };
      } catch {
        // Storage-restricted hosts can rely on stream events and visibility refreshes.
      }
    }
    window.addEventListener('online', this.resume);
    window.addEventListener('offline', this.retry);
    document.addEventListener('visibilitychange', this.visible);
    return this.session;
  }
  private async contacts() {
    const { contacts } = await this.api.request<{
      contacts: { userId: string; name: string; department?: string }[];
    }>('/contacts');
    const active = new Set([this.session.self.id]);
    this.session.contacts = contacts.map(({ userId: id, name, department }, i) => {
      active.add(id);
      const person = Object.assign(this.people.get(id) || { id, name }, {
        name, description: department, tone: tones[i % tones.length],
      });
      this.people.set(id, person);
      return person;
    });
    for (const id of this.people.keys()) if (!active.has(id)) this.people.delete(id);
  }
  roomById(id: string) {
    return this.rooms.get(id);
  }
  directRoom(id: string) {
    return this.direct.get(id);
  }
  private hydratePeers() {
    for (const [id, room] of this.direct) {
      const peer = this.people.get(id);
      if (peer) {
        peer.presence = room.presence;
        room.tone = peer.tone;
      }
    }
  }
  async resolve(kind: 'direct' | 'group' | 'channel', externalId: string) {
    try {
      const { roomId } = await this.api.request<{ roomId: string }>('/resolve', { kind, externalId });
      if (!this.rooms.has(roomId)) await this.list();
      return this.rooms.get(roomId)?.kind === kind ? roomId : undefined;
    } catch (e) {
      this.error(e);
      return undefined;
    }
  }
  private info(room: ChatRoom) {
    let h = this.history.get(room);
    if (!h) this.history.set(room, (h = { removed: new Set() }));
    return h;
  }
  private async list() {
    if (this.listing) {
      this.listAgain = true;
      return;
    }
    this.listing = true;
    try {
      const data = await this.api.request<{ conversations: Conversation[]; maxUploadBytes: number }>('/conversations');
      if (Number.isSafeInteger(data.maxUploadBytes) && data.maxUploadBytes > 0) this.maxUploadBytes = data.maxUploadBytes;
      this.lastList = Date.now();
      const old = this.rooms;
      const next = new Map<string, ChatRoom>();
      const direct = new Map<string, ChatRoom>();
      this.session.rooms = data.conversations
        .sort((a, b) => Date.parse(b.activityAt) - Date.parse(a.activityAt))
        .map((item) => {
          const { id, kind, peerId, lastMessage: last, peerReadThrough } = item;
          segment(id);
          const room: ChatRoom = old.get(id) || { id, kind, name: item.title, members: [], messages: [] };
          next.set(id, room);
          const peer = peerId ? this.people.get(peerId) : undefined;
          if (kind === 'direct' && peerId) {
            room.members = [this.session.self.id, peerId];
            direct.set(peerId, room);
          }
          // A direct room without an uploaded picture returns an "O" generated
          // from the internal oc- username. Show the contact's initials instead.
          const avatar = item.hasAvatar && kind !== 'direct' ? this.api.url(route(room) + '/avatar') : undefined;
          if (peer) Object.assign(peer, { presence: item.presence, avatar });
          Object.assign(room, {
            name: item.title,
            description: item.description,
            avatar,
            tone: peer?.tone || (kind === 'group' ? 'teal' : 'purple'),
            muted: item.muted,
            archived: !item.open,
            readOnly: item.readOnly || item.blocked || item.encrypted || item.archived,
            unread: item.unread,
            presence: item.presence,
          });
          this.receipt(room, peerReadThrough);
          room.preview = last
            ? {
                id: last.id,
                text: this.display(last.text) || (last.hasAttachments ? 'پیوست' : ''),
                sender: last.isOwn ? this.session.self.id : peerId || '',
                sentAt: Date.parse(last.sentAt),
                read: this.seen(room, Date.parse(last.sentAt), last.id),
              }
            : undefined;
          if (
            room === this.current &&
            !room.newer &&
            room.unread &&
            !this.info(room).guard &&
            !this.info(room).loading
          )
            this.scheduleRoom();
          return room;
        });
      this.rooms = next;
      this.direct = direct;
      for (const [id, room] of old) if (!next.has(id)) this.hooks.forget(room);
      if (this.current && !next.has(this.current.id)) this.hooks.removed();
      this.hooks.emit(true);
    } finally {
      this.listing = false;
      if (this.listAgain) {
        this.listAgain = false;
        this.scheduleList();
      }
    }
  }
  private scheduleList() {
    if (this.listTimer || this.api.closed) return;
    this.listTimer = window.setTimeout(
      () => {
        this.listTimer = undefined;
        if (Date.now() < this.refreshAfter) return this.scheduleList();
        void this.list().catch((e) => {
          if (throttled(e)) {
            this.refreshAfter = Date.now() + delayFor(e.retryAfter);
            this.scheduleList();
          } else this.retry();
        });
      },
      Math.max(300, this.refreshAfter - Date.now())
    );
  }
  private seen(room: ChatRoom, time: number, id: string) {
    const r = this.info(room).receipt;
    return !!r && (Date.parse(r.ts) > time || (Date.parse(r.ts) === time && r.id >= id));
  }
  private receipt(room: ChatRoom, r?: Receipt) {
    if (!r) return;
    this.info(room).receipt = r;
    for (const m of room.messages) if (m.sender === this.session.self.id) m.read = this.seen(room, m.sentAt, m.id);
    if (room.preview) room.preview.read = this.seen(room, room.preview.sentAt, room.preview.id);
  }
  private display(text: string) {
    return (text || '').replace(
      /(@?)oc-([a-f0-9]{32})\b/g,
      (_, prefix, id) => prefix + (this.people.get(id)?.name || 'کاربر')
    );
  }
  private encode(room: ChatRoom, text: string) {
    if (!text.includes('@')) return text.trim();
    const mentions = room.members
      .map((id) => this.people.get(id))
      .filter((p): p is ChatPerson => !!p)
      .sort((a, b) => b.name.length - a.name.length);
    for (const person of mentions) {
      if (text.includes('@' + person.name)) text = text.split('@' + person.name).join('@oc-' + person.id);
    }
    return text.trim();
  }
  private attachment(room: ChatRoom, messageId: string, file: FileInfo): ChatAttachment {
    const path =
      route(room) + '/messages/' + segment(messageId) + '/files/' + segment(file.id);
    return {
      name: file.name,
      size: file.size,
      type: file.type,
      url: this.api.url(path) + (file.media === 'file' ? '?download=1' : ''),
    };
  }
  private merge(
    room: ChatRoom,
    rows: Message[],
    deleted: string[] = [],
    direction: 'older' | 'newer' | 'live' = 'live'
  ) {
    if (room !== this.current) return;
    const info = this.info(room);
    if (!rows.length && !deleted.length) return;
    const items = new Map(room.messages.map((m) => [m.id, m]));
    for (const id of deleted) {
      const old = items.get(id);
      if (old?.attachments?.length)
        room.files = room.files?.filter((f) => !old.attachments!.some((item) => item.url === f.url));
      items.delete(id);
      info.removed.add(id);
      if (info.removed.size > 200) info.removed.delete(info.removed.values().next().value);
      if (room.pinnedPreview?.id === id) room.pinnedPreview = undefined;
      this.hooks.deleted(room, id);
    }
    for (const m of rows) {
      if (m.roomId !== room.id || info.removed.has(m.id)) continue;
      if (m.systemEvent && m.type === 'message_pinned') continue;
      const previous = items.get(m.id);
      // Keep old windows contiguous even as the last page receives new messages.
      if (!previous && direction === 'live' && room.newer) continue;
      if (previous?.updatedAt && previous.updatedAt > Date.parse(m.updatedAt)) continue;
      if (!this.people.has(m.sender.id)) this.people.set(m.sender.id, m.sender);
      const q = m.quotes?.[0];
      const message: ChatMessage = {
        id: m.id,
        text: this.display(m.text),
        sentAt: Date.parse(m.sentAt),
        updatedAt: Date.parse(m.updatedAt),
        sender: m.sender.id,
        edited: !!m.editedAt,
        forwardedFrom: m.forwarded?.author,
        pinned: m.pinned,
        read: this.seen(room, Date.parse(m.sentAt), m.id),
        attachments: m.attachments?.map((file) => this.attachment(room, m.id, file)),
        replyTo: q?.messageId,
        quote: q
          ? {
              id: q.messageId,
              sender: userId(q.name),
              sentAt: Date.parse(q.sentAt),
              text: this.display(q.text || q.attachmentName || ''),
            }
          : undefined,
        reactions: Object.create(null),
        reactionCodes: Object.create(null),
        reactionCounts: Object.create(null),
      };
      for (const reaction of m.reactions || []) {
        const emoji = reaction.symbol || reaction.emoji;
        const ids = reaction.names.map(userId);
        if (reaction.reacted && !ids.includes(this.session.self.id)) ids.push(this.session.self.id);
        message.reactions![emoji] = ids;
        message.reactionCodes![emoji] = reaction.emoji;
        message.reactionCounts![emoji] = reaction.count;
      }
      if (!m.pinned && room.pinnedPreview?.id === m.id) room.pinnedPreview = undefined;
      items.set(m.id, previous ? Object.assign(previous, message) : message);
    }
    for (const row of items.values()) if (row.replyTo && info.removed.has(row.replyTo)) row.quote = undefined;
    room.messages = [...items.values()].sort(byTime);
    if (room.messages.length > windowSize) {
      // A server cursor points outside the former page. Re-anchor at the
      // retained edge on reversal instead of skipping discarded messages.
      if (direction === 'older') {
        room.messages.length = windowSize;
        room.newer = true;
        info.next = undefined;
      } else {
        room.messages = room.messages.slice(-windowSize);
        room.more = true;
        info.previous = undefined;
      }
    }
  }
  private memberRequests = new WeakSet<ChatRoom>();
  private fileRequests = new WeakSet<ChatRoom>();
  async members(room: ChatRoom, offset = 0) {
    if (room.kind === 'direct' || this.memberRequests.has(room)) return;
    this.memberRequests.add(room);
    try {
      const data = await this.api.request<{ items: ChatPerson[]; nextOffset: number | null; total: number }>(
        route(room) + '/members?offset=' + offset
      );
      if (this.current !== room || this.rooms.get(room.id) !== room) return;
      const ids = new Set(offset ? room.members : []);
      for (const { id, name, presence } of data.items) {
        const person = this.people.get(id) || { id, name };
        this.people.set(id, Object.assign(person, { name, presence }));
        ids.add(id);
      }
      room.memberCount = data.total;
      room.members = [...ids];
      room.nextMember = data.nextOffset && data.nextOffset > offset ? data.nextOffset : undefined;
      this.hooks.emit();
    } catch (e) {
      this.error(e);
    } finally {
      this.memberRequests.delete(room);
    }
  }
  async files(room: ChatRoom, older = false) {
    if (this.fileRequests.has(room)) return;
    const info = this.info(room);
    this.fileRequests.add(room);
    try {
      const next: ChatRoom['olderFiles'] = {};
      const pages = await Promise.all(
        (['media', 'files'] as const).map(async (kind) => {
          const cursor = room.olderFiles?.[kind];
          if (older && !cursor) return [];
          const data = await this.api.request<{
            items: { messageId: string; file: FileInfo }[];
            previous?: string;
          }>(route(room) + '/attachments?kind=' + kind + (older ? '&previous=' + encodeURIComponent(cursor!) : ''));
          next[kind] = data.previous;
          return data.items
            .filter((item) => !this.info(room).removed.has(item.messageId))
            .map((item) => this.attachment(room, item.messageId, item.file));
        })
      );
      if (this.current !== room || this.history.get(room) !== info) return;
      room.olderFiles = next;
      room.files = [...(older ? room.files || [] : []), ...pages.flat()];
      this.hooks.emit();
    } catch (e) {
      this.error(e);
    } finally {
      this.fileRequests.delete(room);
    }
  }
  private hits(data: Hits) {
    return data.results.map((m) => ({
      id: m.id,
      sentAt: Date.parse(m.sentAt),
      sender: '',
      senderName: m.senderName,
      text: this.display(m.snippet),
    }));
  }
  private async pins(room: ChatRoom) {
    const info = this.info(room);
    const data = await this.api.request<Hits>(route(room) + '/pins');
    if (this.history.get(room) !== info || this.current !== room) return;
    room.pinnedPreview = this.hits(data).find(m => !info.removed.has(m.id));
    this.hooks.emit();
  }
  async search(room: ChatRoom, query: string, previous?: string) {
    const params = new URLSearchParams({ q: query });
    if (previous) params.set('previous', previous);
    try {
      const response = await this.api.request<Hits>(route(room) + '/search?' + params);
      return { items: this.hits(response), previous: response.previous };
    } catch (e) {
      this.error(e);
      return { items: [], previous: undefined };
    }
  }
  async page(room: ChatRoom, around?: string, direction: 'older' | 'newer' | 'latest' = 'older') {
    const info = this.info(room);
    if (this.current !== room || info.paging) return;
    const replace = !!around || direction === 'latest';
    const older = direction === 'older';
    const params = new URLSearchParams({ count: '30' });
    if (around) params.set('aroundId', around);
    if (!replace) {
      if (!(older ? room.more : room.newer)) return;
      const cursor = older ? info.previous : info.next;
      if (cursor) params.set(older ? 'previous' : 'next', cursor);
      else {
        const edge = room.messages[older ? 0 : room.messages.length - 1];
        if (!edge) return;
        params.set('aroundId', edge.id);
      }
    }
    info.paging = true;
    try {
      const page = await this.api.request<Page>(route(room) + '/messages?' + params);
      if (this.current !== room || this.history.get(room) !== info) return;
      if (replace) {
        room.messages = [];
        info.since = page.syncSince;
      }
      if (replace || older) {
        info.previous = page.cursor.previous;
        room.more = !!info.previous;
      }
      if (replace || !older) {
        info.next = page.cursor.next;
        room.newer = !!info.next;
      }
      this.merge(room, page.messages, [], older && !replace ? 'older' : 'newer');
      if (!room.newer && (replace || !older)) this.scheduleRoom();
      this.hooks.emit();
    } catch (e) {
      if (this.current === room) this.error(e);
    } finally {
      info.paging = false;
      if (info.dirty && this.current === room) this.scheduleRoom();
    }
  }
  private scheduleRoom() {
    if (this.roomTimer || !this.current || this.api.closed) return;
    this.roomTimer = window.setTimeout(
      () => {
        this.roomTimer = undefined;
        void this.sync();
      },
      Math.max(250, this.refreshAfter - Date.now())
    );
  }
  private async sync() {
    const room = this.current;
    if (!room) return;
    if (Date.now() < this.refreshAfter) return this.scheduleRoom();
    const info = this.info(room);
    if (info.loading || info.paging) {
      info.dirty = true;
      return;
    }
    info.loading = true;
    info.dirty = false;
    const since = info.since;
    try {
      const page = await this.api.request<Page>(
        route(room) + (info.since ? '/update?since=' + encodeURIComponent(info.since) : '/messages')
      );
      if (this.current !== room || this.history.get(room) !== info) return;
      if (info.paging || since !== info.since) {
        info.dirty = true;
        return;
      }
      if (page.reset && !room.newer) {
        room.messages = [];
        info.removed.clear();
      }
      if (!room.newer && (!info.since || page.reset)) {
        info.previous = page.cursor.previous;
        room.more = !!info.previous;
      }
      info.since = page.syncSince;
      this.lastSync = Date.now();
      info.guard = page.readGuard;
      room.readPending = !!info.guard;
      room.firstUnread = page.firstUnreadId;
      // An edit to a much older message must not introduce gaps in this page.
      const ids = new Set(room.messages.map((m) => m.id));
      const first = room.messages[0]?.sentAt ?? Infinity;
      const updates = (page.updated || []).filter((m) => ids.has(m.id) || Date.parse(m.sentAt) >= first);
      this.merge(room, [...page.messages, ...updates], page.deleted);
      this.updateUnread(room, page.readGuard?.unread ?? 0);
      room.failed = false;
    } catch (e) {
      if (this.current === room && this.history.get(room) === info && !this.api.closed) {
        if (throttled(e)) {
          this.refreshAfter = Date.now() + delayFor(e.retryAfter);
          this.scheduleRoom();
          return;
        }
        room.failed = true;
        if (retryable(e)) this.retry();
        else this.scheduleList();
      }
    } finally {
      info.loading = false;
      if (this.history.get(room) === info) {
        room.loading = !room.messages.length && Date.now() < this.refreshAfter;
        this.hooks.emit(true);
        if (info.dirty) this.scheduleRoom();
      }
    }
  }
  private updateUnread(room: ChatRoom, unread: number) {
    if (room.unread === unread) return;
    room.unread = unread;
    this.session.rooms = this.session.rooms.slice();
  }
  async read(room: ChatRoom) {
    const info = this.info(room);
    if (!info.guard || !room.readPending || room.newer || info.paging || info.reading || this.current !== room)
      return;
    const guard = info.guard;
    info.reading = true;
    room.readPending = false;
    try {
      const result = await this.api.request<{ unread: number }>(route(room) + '/read', guard);
      if (this.history.get(room) !== info) return;
      if (info.guard === guard) {
        this.updateUnread(room, result.unread);
        info.guard = undefined;
      }
      if (guard.unread) {
        this.inbox.refresh();
        this.tabs?.postMessage('list');
      }
    } catch (e) {
      if (this.current !== room) return;
      if (e instanceof ApiError && e.status === 409) this.scheduleRoom();
      else if (throttled(e)) {
        this.refreshAfter = Date.now() + delayFor(e.retryAfter);
        this.scheduleRoom();
      } else if (retryable(e)) this.retry();
    } finally {
      info.reading = false;
      this.hooks.emit(true);
    }
  }

  select(room?: ChatRoom) {
    if (this.current === room && this.source && !room?.failed) return;
    if (this.current) {
      const old = this.current;
      this.typing(old, false);
      old.typing = undefined;
      if (old !== room) {
        // Only the active conversation needs a window. Previews and drafts survive.
        const receipt = this.info(old).receipt;
        this.history.set(old, { removed: new Set(), receipt });
        Object.assign(old, {
          messages: [],
          files: undefined,
          olderFiles: undefined,
          more: false,
          newer: false,
          focusMessage: undefined,
          readPending: false,
          firstUnread: undefined,
          loading: false,
        });
      }
    }
    clearTimeout(this.typingTimeout);
    clearTimeout(this.roomTimer);
    this.roomTimer = undefined;
    this.current = room;
    if (navigator.onLine === false || this.retryTimer || this.resuming) {
      if (room) room.loading = !room.messages.length;
      if (navigator.onLine === false) this.retry();
      return;
    }
    if (room) {
      room.loading = !room.messages.length;
      room.failed = false;
      this.hooks.emit();
      void this.sync();
      void this.members(room);
      void this.pins(room).catch(() => {});
    }
    this.listen();
  }
  private visible = () => {
    if (!document.hidden) {
      if (!this.source || Date.now() - this.lastEvent > 30000) {
        this.source?.close();
        this.source = undefined;
        void this.resume();
      } else {
        this.scheduleList();
        this.scheduleRoom();
        this.inbox.refresh();
      }
    }
  };
  private resume = async () => {
    if (this.api.closed || this.resuming || !navigator.onLine || this.source) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    if (this.reconnectAfter > Date.now()) return this.retry();
    this.resuming = true;
    try {
      const me = await this.api.identity();
      if (this.api.closed) return;
      if (me.userId !== this.session.self.id || me.organizationId !== this.session.organizationId) {
        this.hooks.revoked();
        return;
      }
      this.inbox.configure(!!me.capabilities?.notifications, me.notify);
      if (!this.source) {
        await Promise.all([this.contacts(), this.list()]);
        if (this.api.closed || !navigator.onLine) return;
        this.hydratePeers();
        this.listen(true);
      }
    } catch (e) {
      if (throttled(e)) this.reconnectAfter = Date.now() + delayFor(e.retryAfter);
      this.retry();
    } finally {
      this.resuming = false;
    }
  };
  private retry = () => {
    if (this.api.closed) return;
    clearTimeout(this.watchdog);
    this.source?.close();
    this.source = undefined;
    this.hooks.connected(false);
    if (navigator.onLine === false) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
      return;
    }
    if (this.retryTimer) return;
    this.retryTimer = window.setTimeout(
      this.resume,
      Math.max(this.reconnectAfter - Date.now(), Math.min(30000, 800 * 2 ** this.retries++)) + Math.random() * 400
    );
  };
  private listen(recovering = false) {
    if (this.api.closed) return;
    if (navigator.onLine === false || Date.now() < this.reconnectAfter) return this.retry();
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.source?.close();
    this.lastReady = 0;
    const room = this.current;
    const source = this.api.events(room?.id, () => {
      if (this.source === source && !this.api.closed) this.listen(true);
    });
    this.source = source;
    // The host sends a notification count every five seconds, even in a quiet room.
    // A suspended or half-open connection may never fire EventSource.onerror.
    clearTimeout(this.watchdog);
    this.lastEvent = Date.now();
    const watch = () => {
      if (this.source !== source || this.api.closed) return;
      const wait = (this.lastReady ? 30000 : 65000) - (Date.now() - this.lastEvent);
      if (wait <= 0) this.retry();
      else this.watchdog = window.setTimeout(watch, wait);
    };
    this.watchdog = window.setTimeout(watch, 30000);
    const on = <T>(name: string, handler: (payload: T) => void) => {
      if (source instanceof RoomSocket) {
        source.on<T>(name, data => {
          if (this.source !== source || this.api.closed) return;
          this.lastEvent = Date.now();
          handler(data);
        });
        return;
      }
      source.addEventListener(name, (event: Event) => {
        if (this.source !== source || this.api.closed) return;
        let payload;
        try {
          payload = JSON.parse((event as MessageEvent).data || '{}');
        } catch {
          return;
        }
        this.lastEvent = Date.now();
        handler(payload);
      });
    };
    on('ready', () => {
      this.retries = 0;
      this.inbox.refresh();
      this.lastReady = Date.now();
      this.hooks.connected(true);
      // Reconcile changes between the initial HTTP snapshot and the live subscription.
      if (recovering || Date.now() - this.lastList > 3000) this.scheduleList();
      if (recovering && room) {
        void this.members(room);
        void this.pins(room).catch(() => {});
      }
      if (room) this.scheduleRoom();
    });
    on('revoked', () => this.hooks.revoked());
    on('reauth', this.retry);
    on<{ retryAfter?: number }>('offline', (state) => {
      if (state?.retryAfter) this.reconnectAfter = Date.now() + delayFor(state.retryAfter);
      this.retry();
    });
    on('list', () => this.scheduleList());
    on<{ unread: number }>('notifications', (data) => {
      this.inbox.refresh(data.unread);
      // Reconcile edits from other workers even if an upstream change event was lost.
      if (room && !document.hidden && Date.now() - this.lastSync > 45000) this.scheduleRoom();
    });
    on('room', () => {
      this.scheduleRoom();
      this.scheduleList();
    });
    on<Message>('message', (m) => {
      if (room && m.roomId === room.id && m.sender) {
        this.merge(room, [m]);
        if (m.type === 'message_pinned') void this.pins(room).catch(() => {});
        this.hooks.emit();
      }
      this.scheduleRoom();
      this.scheduleList();
    });
    on<{ id: string }>('removed', (data) => {
      if (room && data.id) {
        this.merge(room, [], [data.id]);
        this.hooks.emit();
      }
      this.scheduleRoom();
      this.scheduleList();
    });
    on<{ roomId: string; active: boolean; name: string }>('typing', (data) => {
      if (!room || data.roomId !== room.id || !data.name) return;
      const person = this.people.get(userId(data.name));
      if (person?.id === this.session.self.id) return;
      clearTimeout(this.typingTimeout);
      room.typing = data.active ? person?.name || 'یک نفر' : undefined;
      this.hooks.emit();
      if (data.active)
        this.typingTimeout = window.setTimeout(() => {
          room.typing = undefined;
          this.hooks.emit();
        }, 5000);
    });
    on<{ id: string; status: Presence }>('presence', ({ id, status }) => {
      const person = this.people.get(id);
      if (person) person.presence = status;
      const direct = this.direct.get(id);
      if (direct) direct.presence = status;
      this.hooks.emit();
    });
    on<Receipt & { roomId: string }>('receipt', (receipt) => {
      const target = this.rooms.get(receipt.roomId);
      if (target) {
        this.receipt(target, receipt);
        this.hooks.emit();
      }
    });
    source.onerror = () => {
      if (this.source !== source) return;
      // A long-lived stream can rotate during renewal. Recheck identity before resuming.
      if (this.lastReady && Date.now() - this.lastReady >= 80000 && navigator.onLine) {
        this.lastReady = 0;
        source.close();
        this.source = undefined;
        this.resume();
      } else this.retry();
    };
  }
  typing(room: ChatRoom, active: boolean) {
    if (this.current !== room || room.readOnly || this.api.closed) return;
    clearTimeout(this.typingTimer);
    if (active) this.typingTimer = window.setTimeout(() => this.typing(room, false), 2800);
    if (active ? Date.now() - this.typedAt < 1800 : !this.typedAt) return;
    this.typedAt = active ? Date.now() : 0;
    void this.api.request(route(room) + '/typing', { active }).catch(() => {});
  }
  private error(e: unknown) {
    if (this.api.closed) return;
    const status = e instanceof ApiError ? e.status : 0;
    this.hooks.notice(
      status === 403
        ? 'برای این کار دسترسی ندارید.'
        : status === 413
          ? 'حجم فایل بیش از حد مجاز است.'
          : status === 429
            ? e instanceof ApiError && e.retryAfter
              ? 'لطفاً ' + e.retryAfter.toLocaleString('fa-IR') + ' ثانیهٔ دیگر دوباره تلاش کنید.'
              : 'لطفاً چند لحظه بعد دوباره تلاش کنید.'
            : status === 415
              ? 'نوع فایل مجاز نیست.'
              : status === 404
                ? 'این مورد دیگر در دسترس نیست.'
                : 'عملیات انجام نشد. دوباره تلاش کنید.'
    );
    if (status === 403 || status === 404) this.scheduleList();
  }
  private async perform(task: () => Promise<void>) {
    try {
      await task();
      if (this.api.closed) return false;
      this.hooks.emit(true);
      this.scheduleList();
      return true;
    } catch (error) {
      this.error(error);
      return false;
    }
  }
  presence(status: Presence) {
    return this.perform(async () => {
      await this.api.request('/presence', { status });
      this.session.self.presence = status;
    });
  }
  setting(room: ChatRoom, op: 'visibility' | 'mute') {
    return this.perform(async () => {
      const archive = op === 'visibility';
      const next = archive ? !room.archived : !room.muted;
      await this.api.request(route(room) + '/' + op, archive ? { open: !next } : { muted: next });
      if (archive) {
        room.archived = next;
        this.session.rooms = this.session.rooms.slice();
        if (this.current === room) this.hooks.removed();
      } else room.muted = next;
      this.tabs?.postMessage('list');
    });
  }
  private key(intent: string) {
    const value = this.keys.get(intent) || crypto.randomUUID();
    if (this.keys.size >= 64) this.keys.delete(this.keys.keys().next().value);
    this.keys.set(intent, value);
    return value;
  }
  uploadIssue(bytes: number) {
    if (!bytes) return 'فایل خالی قابل ارسال نیست.';
    const limit = this.maxUploadBytes;
    if (!limit || bytes <= limit) return;
    const size = limit % 1048576 === 0
      ? (limit / 1048576).toLocaleString('fa-IR') + ' مگابایت'
      : limit.toLocaleString('fa-IR') + ' بایت';
    return 'حداکثر حجم هر پیوست ' + size + ' است.';
  }
  send(room: ChatRoom, text: string, files: File[], replyToId?: string) {
    for (const file of files) {
      const issue = !this.uploads.has(file) && this.uploadIssue(file.size);
      if (issue) {
        this.hooks.notice(issue);
        return Promise.resolve(false);
      }
    }
    return this.perform(async () => {
      this.typing(room, false);
      text = this.encode(room, text);
      if (!files.length) {
        const intent = JSON.stringify([room.id, text, replyToId]);
        const data = await this.api.request<{ message: Message }>(route(room) + '/messages', {
          text,
          replyToId,
          clientMessageId: this.key(intent),
        });
        this.keys.delete(intent);
        this.merge(room, [data.message]);
      } else {
        for (const [index, file] of files.entries()) {
          const path = route(room) + '/uploads';
          let upload = this.uploads.get(file);
          if (upload?.done) continue;
          if (!upload) {
            const result = await this.api.request<{ fileId: string }>(path, file);
            this.uploads.set(file, (upload = { id: result.fileId }));
          }
          const target = path + '/' + segment(upload.id);
          const data = await this.api
            .request<{
              message: Message;
            }>(target, { text: index ? '' : text, replyToId: index ? undefined : replyToId })
            .catch(async (e) => {
              if (!retryable(e)) throw e;
              const status = await this.api.request<{ message?: Message }>(target);
              if (!status.message) throw e;
              return { message: status.message };
            });
          upload.done = true;
          this.merge(room, [data.message]);
          this.hooks.emit();
        }
      }
      if (room.newer && this.current === room) await this.page(room, undefined, 'latest');
      this.scheduleRoom();
    });
  }
  action(room: ChatRoom, m: ChatMessage, action: 'edit' | 'delete' | 'pin' | 'react', value = '') {
    return this.perform(async () => {
      let params: object = {};
      if (action === 'edit') params = { text: this.encode(room, value) };
      if (action === 'pin') params = { pinned: !m.pinned };
      if (action === 'react') {
        const symbol = symbolKey(value);
        const existing = Object.keys(m.reactionCodes || {}).find((k) => symbolKey(k) === symbol);
        if (!existing && !this.emojiCodes) {
          const entries = await this.assets.list();
          this.emojiCodes = new Map(entries.map((e) => [symbolKey(e[1]), e[2]]));
          this.emojiCodes.set('👍', '+1');
        }
        const emoji = existing ? m.reactionCodes?.[existing] : this.emojiCodes?.get(symbol);
        if (!emoji) throw Error('Missing emoji');
        params = { emoji, shouldReact: !existing || !m.reactions?.[existing]?.includes(this.session.self.id) };
      }
      const result = await this.api.request<{ message?: Message }>(route(room) + '/actions', {
        action,
        messageId: m.id,
        ...params,
      });
      if (action === 'delete') this.merge(room, [], [m.id]);
      else if (result.message) this.merge(room, [result.message]);
      if (action === 'pin' || action === 'delete') void this.pins(room).catch(() => {});
      this.scheduleRoom();
    });
  }
  forward(room: ChatRoom, messages: ChatMessage[], dest: ChatRoom) {
    return this.perform(async () => {
      const keys = [];
      for (const m of messages) {
        const intent = JSON.stringify([room.id, m.id, dest.id, 'forward']);
        await this.api.request(route(room) + '/forward', {
          messageId: m.id,
          destinationId: dest.id,
          requestId: this.key(intent),
        });
        keys.push(intent);
      }
      for (const key of keys) this.keys.delete(key);
    });
  }
  close() {
    window.removeEventListener('online', this.resume);
    window.removeEventListener('offline', this.retry);
    document.removeEventListener('visibilitychange', this.visible);
    for (const timer of [this.roomTimer, this.listTimer, this.retryTimer, this.typingTimer, this.typingTimeout, this.watchdog])
      clearTimeout(timer);
    this.source?.close();
    this.tabs?.close();
    this.tabs = undefined;
    this.api.close();
    this.current = undefined;
    this.keys.clear();
  }
}

import { RoomSocket } from './live-socket';
import { LiveInbox } from './live-inbox';
import { ApiError, LiveApi, route, segment } from './live-api';
const windowSize = 90;
const symbolKey = (emoji) => emoji.replace(/\uFE0F/g, '');
const tones = ['teal', 'sky', 'orange', 'purple', 'rose', 'green'];
const byTime = (a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id);
const userId = (name) => name.replace(/^oc-/, '');
const throttled = (e) => e instanceof ApiError && e.status === 429;
const delayFor = (seconds) => Math.min(3600, Math.max(1, seconds || 5)) * 1000;
const retryable = (e) => !(e instanceof ApiError) || e.status >= 500 || e.status === 429;
/** All state here belongs to exactly one server session. Never reuse across host users. */
export class LiveChat {
    constructor(base, people, assets, hooks) {
        this.people = people;
        this.assets = assets;
        this.hooks = hooks;
        this.history = new WeakMap();
        this.lastEvent = 0;
        this.rooms = new Map();
        this.direct = new Map();
        this.retries = 0;
        this.typedAt = 0;
        this.lastSync = 0;
        this.refreshAfter = 0;
        this.reconnectAfter = 0;
        this.lastList = 0;
        this.resuming = false;
        this.lastReady = 0;
        this.listing = false;
        this.listAgain = false;
        this.keys = new Map();
        this.uploads = new WeakMap();
        this.memberRequests = new WeakSet();
        this.fileRequests = new WeakSet();
        this.visible = () => {
            if (!document.hidden) {
                if (!this.source || Date.now() - this.lastEvent > 30000) {
                    this.source?.close();
                    this.source = undefined;
                    void this.resume();
                }
                else {
                    this.scheduleList();
                    this.scheduleRoom();
                    this.inbox.refresh();
                }
            }
        };
        this.resume = async () => {
            if (this.api.closed || this.resuming || !navigator.onLine || this.source)
                return;
            clearTimeout(this.retryTimer);
            this.retryTimer = undefined;
            if (this.reconnectAfter > Date.now())
                return this.retry();
            this.resuming = true;
            try {
                const me = await this.api.identity();
                if (this.api.closed)
                    return;
                if (me.userId !== this.session.self.id || me.organizationId !== this.session.organizationId) {
                    this.hooks.revoked();
                    return;
                }
                this.inbox.configure(!!me.capabilities?.notifications, me.notify);
                if (!this.source) {
                    await Promise.all([this.contacts(), this.list()]);
                    if (this.api.closed || !navigator.onLine)
                        return;
                    this.hydratePeers();
                    this.listen(true);
                }
            }
            catch (e) {
                if (throttled(e))
                    this.reconnectAfter = Date.now() + delayFor(e.retryAfter);
                this.retry();
            }
            finally {
                this.resuming = false;
            }
        };
        this.retry = () => {
            if (this.api.closed)
                return;
            clearTimeout(this.watchdog);
            this.source?.close();
            this.source = undefined;
            this.hooks.connected(false);
            if (navigator.onLine === false) {
                clearTimeout(this.retryTimer);
                this.retryTimer = undefined;
                return;
            }
            if (this.retryTimer)
                return;
            this.retryTimer = window.setTimeout(this.resume, Math.max(this.reconnectAfter - Date.now(), Math.min(30000, 800 * 2 ** this.retries++)) + Math.random() * 400);
        };
        this.api = new LiveApi(base, hooks.revoked);
        this.inbox = new LiveInbox(this.api, hooks.inbox);
    }
    async start(context) {
        const me = await this.api.start(context);
        const self = { id: me.userId, name: me.name, presence: 'online', tone: 'blue' };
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
        if (this.api.closed)
            throw Error('Closed');
        // Only invalidate cached state. Each tab re-reads through its own authorized session.
        if (window.BroadcastChannel) {
            try {
                this.tabs = new BroadcastChannel('gtalk-chat:' + JSON.stringify([me.organizationId, me.userId]));
                this.tabs.onmessage = ({ data }) => {
                    if (data !== 'list' || this.api.closed || !navigator.onLine)
                        return;
                    this.scheduleList();
                };
            }
            catch {
                // Storage-restricted hosts can rely on stream events and visibility refreshes.
            }
        }
        window.addEventListener('online', this.resume);
        window.addEventListener('offline', this.retry);
        document.addEventListener('visibilitychange', this.visible);
        return this.session;
    }
    async contacts() {
        const { contacts } = await this.api.request('/contacts');
        const active = new Set([this.session.self.id]);
        this.session.contacts = contacts.map(({ userId: id, name, department }, i) => {
            active.add(id);
            const person = Object.assign(this.people.get(id) || { id, name }, {
                name, description: department, tone: tones[i % tones.length],
            });
            this.people.set(id, person);
            return person;
        });
        for (const id of this.people.keys())
            if (!active.has(id))
                this.people.delete(id);
    }
    roomById(id) {
        return this.rooms.get(id);
    }
    directRoom(id) {
        return this.direct.get(id);
    }
    hydratePeers() {
        for (const [id, room] of this.direct) {
            const peer = this.people.get(id);
            if (peer) {
                peer.presence = room.presence;
                room.tone = peer.tone;
            }
        }
    }
    async resolve(kind, externalId) {
        try {
            const { roomId } = await this.api.request('/resolve', { kind, externalId });
            if (!this.rooms.has(roomId))
                await this.list();
            return this.rooms.get(roomId)?.kind === kind ? roomId : undefined;
        }
        catch (e) {
            this.error(e);
            return undefined;
        }
    }
    info(room) {
        let h = this.history.get(room);
        if (!h)
            this.history.set(room, (h = { removed: new Set() }));
        return h;
    }
    async list() {
        if (this.listing) {
            this.listAgain = true;
            return;
        }
        this.listing = true;
        try {
            const data = await this.api.request('/conversations');
            this.lastList = Date.now();
            const old = this.rooms;
            const next = new Map();
            const direct = new Map();
            this.session.rooms = data.conversations
                .sort((a, b) => Date.parse(b.activityAt) - Date.parse(a.activityAt))
                .map((item) => {
                const { id, kind, peerId, lastMessage: last, peerReadThrough } = item;
                segment(id);
                const room = old.get(id) || { id, kind, name: item.title, members: [], messages: [] };
                next.set(id, room);
                const peer = peerId ? this.people.get(peerId) : undefined;
                if (kind === 'direct' && peerId) {
                    room.members = [this.session.self.id, peerId];
                    direct.set(peerId, room);
                }
                // A direct room without an uploaded picture returns an "O" generated
                // from the internal oc- username. Show the contact's initials instead.
                const avatar = item.hasAvatar && kind !== 'direct' ? this.api.url(route(room) + '/avatar') : undefined;
                if (peer)
                    Object.assign(peer, { presence: item.presence, avatar });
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
                if (room === this.current &&
                    !room.newer &&
                    room.unread &&
                    !this.info(room).guard &&
                    !this.info(room).loading)
                    this.scheduleRoom();
                return room;
            });
            this.rooms = next;
            this.direct = direct;
            for (const [id, room] of old)
                if (!next.has(id))
                    this.hooks.forget(room);
            if (this.current && !next.has(this.current.id))
                this.hooks.removed();
            this.hooks.emit(true);
        }
        finally {
            this.listing = false;
            if (this.listAgain) {
                this.listAgain = false;
                this.scheduleList();
            }
        }
    }
    scheduleList() {
        if (this.listTimer || this.api.closed)
            return;
        this.listTimer = window.setTimeout(() => {
            this.listTimer = undefined;
            if (Date.now() < this.refreshAfter)
                return this.scheduleList();
            void this.list().catch((e) => {
                if (throttled(e)) {
                    this.refreshAfter = Date.now() + delayFor(e.retryAfter);
                    this.scheduleList();
                }
                else
                    this.retry();
            });
        }, Math.max(300, this.refreshAfter - Date.now()));
    }
    seen(room, time, id) {
        const r = this.info(room).receipt;
        return !!r && (Date.parse(r.ts) > time || (Date.parse(r.ts) === time && r.id >= id));
    }
    receipt(room, r) {
        if (!r)
            return;
        this.info(room).receipt = r;
        for (const m of room.messages)
            if (m.sender === this.session.self.id)
                m.read = this.seen(room, m.sentAt, m.id);
        if (room.preview)
            room.preview.read = this.seen(room, room.preview.sentAt, room.preview.id);
    }
    display(text) {
        return (text || '').replace(/(@?)oc-([a-f0-9]{32})\b/g, (_, prefix, id) => prefix + (this.people.get(id)?.name || 'کاربر'));
    }
    encode(room, text) {
        if (!text.includes('@'))
            return text.trim();
        const mentions = room.members
            .map((id) => this.people.get(id))
            .filter((p) => !!p)
            .sort((a, b) => b.name.length - a.name.length);
        for (const person of mentions) {
            if (text.includes('@' + person.name))
                text = text.split('@' + person.name).join('@oc-' + person.id);
        }
        return text.trim();
    }
    attachment(room, messageId, file) {
        const path = route(room) + '/messages/' + segment(messageId) + '/files/' + segment(file.id);
        return {
            name: file.name,
            size: file.size,
            type: file.type,
            url: this.api.url(path) + (file.media === 'file' ? '?download=1' : ''),
        };
    }
    merge(room, rows, deleted = [], direction = 'live') {
        if (room !== this.current)
            return;
        const info = this.info(room);
        if (!rows.length && !deleted.length)
            return;
        const items = new Map(room.messages.map((m) => [m.id, m]));
        for (const id of deleted) {
            const old = items.get(id);
            if (old?.attachments?.length)
                room.files = room.files?.filter((f) => !old.attachments.some((item) => item.url === f.url));
            items.delete(id);
            info.removed.add(id);
            if (info.removed.size > 200)
                info.removed.delete(info.removed.values().next().value);
            if (room.pinnedPreview?.id === id)
                room.pinnedPreview = undefined;
            this.hooks.deleted(room, id);
        }
        for (const m of rows) {
            if (m.roomId !== room.id || info.removed.has(m.id))
                continue;
            if (m.systemEvent && m.type === 'message_pinned')
                continue;
            const previous = items.get(m.id);
            // Keep old windows contiguous even as the last page receives new messages.
            if (!previous && direction === 'live' && room.newer)
                continue;
            if (previous?.updatedAt && previous.updatedAt > Date.parse(m.updatedAt))
                continue;
            if (!this.people.has(m.sender.id))
                this.people.set(m.sender.id, m.sender);
            const q = m.quotes?.[0];
            const message = {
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
                if (reaction.reacted && !ids.includes(this.session.self.id))
                    ids.push(this.session.self.id);
                message.reactions[emoji] = ids;
                message.reactionCodes[emoji] = reaction.emoji;
                message.reactionCounts[emoji] = reaction.count;
            }
            if (!m.pinned && room.pinnedPreview?.id === m.id)
                room.pinnedPreview = undefined;
            items.set(m.id, previous ? Object.assign(previous, message) : message);
        }
        for (const row of items.values())
            if (row.replyTo && info.removed.has(row.replyTo))
                row.quote = undefined;
        room.messages = [...items.values()].sort(byTime);
        if (room.messages.length > windowSize) {
            // A server cursor points outside the former page. Re-anchor at the
            // retained edge on reversal instead of skipping discarded messages.
            if (direction === 'older') {
                room.messages.length = windowSize;
                room.newer = true;
                info.next = undefined;
            }
            else {
                room.messages = room.messages.slice(-windowSize);
                room.more = true;
                info.previous = undefined;
            }
        }
    }
    async members(room, offset = 0) {
        if (room.kind === 'direct' || this.memberRequests.has(room))
            return;
        this.memberRequests.add(room);
        try {
            const data = await this.api.request(route(room) + '/members?offset=' + offset);
            if (this.current !== room || this.rooms.get(room.id) !== room)
                return;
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
        }
        catch (e) {
            this.error(e);
        }
        finally {
            this.memberRequests.delete(room);
        }
    }
    async files(room, older = false) {
        if (this.fileRequests.has(room))
            return;
        const info = this.info(room);
        this.fileRequests.add(room);
        try {
            const next = {};
            const pages = await Promise.all(['media', 'files'].map(async (kind) => {
                const cursor = room.olderFiles?.[kind];
                if (older && !cursor)
                    return [];
                const data = await this.api.request(route(room) + '/attachments?kind=' + kind + (older ? '&previous=' + encodeURIComponent(cursor) : ''));
                next[kind] = data.previous;
                return data.items
                    .filter((item) => !this.info(room).removed.has(item.messageId))
                    .map((item) => this.attachment(room, item.messageId, item.file));
            }));
            if (this.current !== room || this.history.get(room) !== info)
                return;
            room.olderFiles = next;
            room.files = [...(older ? room.files || [] : []), ...pages.flat()];
            this.hooks.emit();
        }
        catch (e) {
            this.error(e);
        }
        finally {
            this.fileRequests.delete(room);
        }
    }
    hits(data) {
        return data.results.map((m) => ({
            id: m.id,
            sentAt: Date.parse(m.sentAt),
            sender: '',
            senderName: m.senderName,
            text: this.display(m.snippet),
        }));
    }
    async pins(room) {
        const info = this.info(room);
        const data = await this.api.request(route(room) + '/pins');
        if (this.history.get(room) !== info || this.current !== room)
            return;
        room.pinnedPreview = this.hits(data).find(m => !info.removed.has(m.id));
        this.hooks.emit();
    }
    async search(room, query, previous) {
        const params = new URLSearchParams({ q: query });
        if (previous)
            params.set('previous', previous);
        try {
            const response = await this.api.request(route(room) + '/search?' + params);
            return { items: this.hits(response), previous: response.previous };
        }
        catch (e) {
            this.error(e);
            return { items: [], previous: undefined };
        }
    }
    async page(room, around, direction = 'older') {
        const info = this.info(room);
        if (this.current !== room || info.paging)
            return;
        const replace = !!around || direction === 'latest';
        const older = direction === 'older';
        const params = new URLSearchParams({ count: '30' });
        if (around)
            params.set('aroundId', around);
        if (!replace) {
            if (!(older ? room.more : room.newer))
                return;
            const cursor = older ? info.previous : info.next;
            if (cursor)
                params.set(older ? 'previous' : 'next', cursor);
            else {
                const edge = room.messages[older ? 0 : room.messages.length - 1];
                if (!edge)
                    return;
                params.set('aroundId', edge.id);
            }
        }
        info.paging = true;
        try {
            const page = await this.api.request(route(room) + '/messages?' + params);
            if (this.current !== room || this.history.get(room) !== info)
                return;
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
            if (!room.newer && (replace || !older))
                this.scheduleRoom();
            this.hooks.emit();
        }
        catch (e) {
            if (this.current === room)
                this.error(e);
        }
        finally {
            info.paging = false;
            if (info.dirty && this.current === room)
                this.scheduleRoom();
        }
    }
    scheduleRoom() {
        if (this.roomTimer || !this.current || this.api.closed)
            return;
        this.roomTimer = window.setTimeout(() => {
            this.roomTimer = undefined;
            void this.sync();
        }, Math.max(250, this.refreshAfter - Date.now()));
    }
    async sync() {
        const room = this.current;
        if (!room)
            return;
        if (Date.now() < this.refreshAfter)
            return this.scheduleRoom();
        const info = this.info(room);
        if (info.loading || info.paging) {
            info.dirty = true;
            return;
        }
        info.loading = true;
        info.dirty = false;
        const since = info.since;
        try {
            const page = await this.api.request(route(room) + (info.since ? '/update?since=' + encodeURIComponent(info.since) : '/messages'));
            if (this.current !== room || this.history.get(room) !== info)
                return;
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
        }
        catch (e) {
            if (this.current === room && this.history.get(room) === info && !this.api.closed) {
                if (throttled(e)) {
                    this.refreshAfter = Date.now() + delayFor(e.retryAfter);
                    this.scheduleRoom();
                    return;
                }
                room.failed = true;
                if (retryable(e))
                    this.retry();
                else
                    this.scheduleList();
            }
        }
        finally {
            info.loading = false;
            if (this.history.get(room) === info) {
                room.loading = !room.messages.length && Date.now() < this.refreshAfter;
                this.hooks.emit(true);
                if (info.dirty)
                    this.scheduleRoom();
            }
        }
    }
    updateUnread(room, unread) {
        if (room.unread === unread)
            return;
        room.unread = unread;
        this.session.rooms = this.session.rooms.slice();
    }
    async read(room) {
        const info = this.info(room);
        if (!info.guard || !room.readPending || room.newer || info.paging || info.reading || this.current !== room)
            return;
        const guard = info.guard;
        info.reading = true;
        room.readPending = false;
        try {
            const result = await this.api.request(route(room) + '/read', guard);
            if (this.history.get(room) !== info)
                return;
            if (info.guard === guard) {
                this.updateUnread(room, result.unread);
                info.guard = undefined;
            }
            if (guard.unread) {
                this.inbox.refresh();
                this.tabs?.postMessage('list');
            }
        }
        catch (e) {
            if (this.current !== room)
                return;
            if (e instanceof ApiError && e.status === 409)
                this.scheduleRoom();
            else if (throttled(e)) {
                this.refreshAfter = Date.now() + delayFor(e.retryAfter);
                this.scheduleRoom();
            }
            else if (retryable(e))
                this.retry();
        }
        finally {
            info.reading = false;
            this.hooks.emit(true);
        }
    }
    select(room) {
        if (this.current === room && this.source && !room?.failed)
            return;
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
            if (room)
                room.loading = !room.messages.length;
            if (navigator.onLine === false)
                this.retry();
            return;
        }
        if (room) {
            room.loading = !room.messages.length;
            room.failed = false;
            this.hooks.emit();
            void this.sync();
            void this.members(room);
            void this.pins(room).catch(() => { });
        }
        this.listen();
    }
    listen(recovering = false) {
        if (this.api.closed)
            return;
        if (navigator.onLine === false || Date.now() < this.reconnectAfter)
            return this.retry();
        clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
        this.source?.close();
        this.lastReady = 0;
        const room = this.current;
        const source = this.api.events(room?.id, () => {
            if (this.source === source && !this.api.closed)
                this.listen(true);
        });
        this.source = source;
        // The host sends a notification count every five seconds, even in a quiet room.
        // A suspended or half-open connection may never fire EventSource.onerror.
        clearTimeout(this.watchdog);
        this.lastEvent = Date.now();
        const watch = () => {
            if (this.source !== source || this.api.closed)
                return;
            const wait = (this.lastReady ? 30000 : 65000) - (Date.now() - this.lastEvent);
            if (wait <= 0)
                this.retry();
            else
                this.watchdog = window.setTimeout(watch, wait);
        };
        this.watchdog = window.setTimeout(watch, 30000);
        const on = (name, handler) => {
            if (source instanceof RoomSocket) {
                source.on(name, data => {
                    if (this.source !== source || this.api.closed)
                        return;
                    this.lastEvent = Date.now();
                    handler(data);
                });
                return;
            }
            source.addEventListener(name, (event) => {
                if (this.source !== source || this.api.closed)
                    return;
                let payload;
                try {
                    payload = JSON.parse(event.data || '{}');
                }
                catch {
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
            if (recovering || Date.now() - this.lastList > 3000)
                this.scheduleList();
            if (recovering && room) {
                void this.members(room);
                void this.pins(room).catch(() => { });
            }
            if (room)
                this.scheduleRoom();
        });
        on('revoked', () => this.hooks.revoked());
        on('reauth', this.retry);
        on('offline', (state) => {
            if (state?.retryAfter)
                this.reconnectAfter = Date.now() + delayFor(state.retryAfter);
            this.retry();
        });
        on('list', () => this.scheduleList());
        on('notifications', (data) => {
            this.inbox.refresh(data.unread);
            // Reconcile edits from other workers even if an upstream change event was lost.
            if (room && !document.hidden && Date.now() - this.lastSync > 45000)
                this.scheduleRoom();
        });
        on('room', () => {
            this.scheduleRoom();
            this.scheduleList();
        });
        on('message', (m) => {
            if (room && m.roomId === room.id && m.sender) {
                this.merge(room, [m]);
                if (m.type === 'message_pinned')
                    void this.pins(room).catch(() => { });
                this.hooks.emit();
            }
            this.scheduleRoom();
            this.scheduleList();
        });
        on('removed', (data) => {
            if (room && data.id) {
                this.merge(room, [], [data.id]);
                this.hooks.emit();
            }
            this.scheduleRoom();
            this.scheduleList();
        });
        on('typing', (data) => {
            if (!room || data.roomId !== room.id || !data.name)
                return;
            const person = this.people.get(userId(data.name));
            if (person?.id === this.session.self.id)
                return;
            clearTimeout(this.typingTimeout);
            room.typing = data.active ? person?.name || 'یک نفر' : undefined;
            this.hooks.emit();
            if (data.active)
                this.typingTimeout = window.setTimeout(() => {
                    room.typing = undefined;
                    this.hooks.emit();
                }, 5000);
        });
        on('presence', ({ id, status }) => {
            const person = this.people.get(id);
            if (person)
                person.presence = status;
            const direct = this.direct.get(id);
            if (direct)
                direct.presence = status;
            this.hooks.emit();
        });
        on('receipt', (receipt) => {
            const target = this.rooms.get(receipt.roomId);
            if (target) {
                this.receipt(target, receipt);
                this.hooks.emit();
            }
        });
        source.onerror = () => {
            if (this.source !== source)
                return;
            // A long-lived stream can rotate during renewal. Recheck identity before resuming.
            if (this.lastReady && Date.now() - this.lastReady >= 80000 && navigator.onLine) {
                this.lastReady = 0;
                source.close();
                this.source = undefined;
                this.resume();
            }
            else
                this.retry();
        };
    }
    typing(room, active) {
        if (this.current !== room || room.readOnly || this.api.closed)
            return;
        clearTimeout(this.typingTimer);
        if (active)
            this.typingTimer = window.setTimeout(() => this.typing(room, false), 2800);
        if (active ? Date.now() - this.typedAt < 1800 : !this.typedAt)
            return;
        this.typedAt = active ? Date.now() : 0;
        void this.api.request(route(room) + '/typing', { active }).catch(() => { });
    }
    error(e) {
        if (this.api.closed)
            return;
        const status = e instanceof ApiError ? e.status : 0;
        this.hooks.notice(status === 403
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
                            : 'عملیات انجام نشد. دوباره تلاش کنید.');
        if (status === 403 || status === 404)
            this.scheduleList();
    }
    async perform(task) {
        try {
            await task();
            if (this.api.closed)
                return false;
            this.hooks.emit(true);
            this.scheduleList();
            return true;
        }
        catch (error) {
            this.error(error);
            return false;
        }
    }
    presence(status) {
        return this.perform(async () => {
            await this.api.request('/presence', { status });
            this.session.self.presence = status;
        });
    }
    setting(room, op) {
        return this.perform(async () => {
            const archive = op === 'visibility';
            const next = archive ? !room.archived : !room.muted;
            await this.api.request(route(room) + '/' + op, archive ? { open: !next } : { muted: next });
            if (archive) {
                room.archived = next;
                this.session.rooms = this.session.rooms.slice();
                if (this.current === room)
                    this.hooks.removed();
            }
            else
                room.muted = next;
            this.tabs?.postMessage('list');
        });
    }
    key(intent) {
        const value = this.keys.get(intent) || crypto.randomUUID();
        if (this.keys.size >= 64)
            this.keys.delete(this.keys.keys().next().value);
        this.keys.set(intent, value);
        return value;
    }
    send(room, text, files, replyToId) {
        return this.perform(async () => {
            this.typing(room, false);
            text = this.encode(room, text);
            if (!files.length) {
                const intent = JSON.stringify([room.id, text, replyToId]);
                const data = await this.api.request(route(room) + '/messages', {
                    text,
                    replyToId,
                    clientMessageId: this.key(intent),
                });
                this.keys.delete(intent);
                this.merge(room, [data.message]);
            }
            else {
                for (const [index, file] of files.entries()) {
                    const path = route(room) + '/uploads';
                    let upload = this.uploads.get(file);
                    if (upload?.done)
                        continue;
                    if (!upload) {
                        const result = await this.api.request(path, file);
                        this.uploads.set(file, (upload = { id: result.fileId }));
                    }
                    const target = path + '/' + segment(upload.id);
                    const data = await this.api
                        .request(target, { text: index ? '' : text, replyToId: index ? undefined : replyToId })
                        .catch(async (e) => {
                        if (!retryable(e))
                            throw e;
                        const status = await this.api.request(target);
                        if (!status.message)
                            throw e;
                        return { message: status.message };
                    });
                    upload.done = true;
                    this.merge(room, [data.message]);
                    this.hooks.emit();
                }
            }
            if (room.newer && this.current === room)
                await this.page(room, undefined, 'latest');
            this.scheduleRoom();
        });
    }
    action(room, m, action, value = '') {
        return this.perform(async () => {
            let params = {};
            if (action === 'edit')
                params = { text: this.encode(room, value) };
            if (action === 'pin')
                params = { pinned: !m.pinned };
            if (action === 'react') {
                const symbol = symbolKey(value);
                const existing = Object.keys(m.reactionCodes || {}).find((k) => symbolKey(k) === symbol);
                if (!existing && !this.emojiCodes) {
                    const entries = await this.assets.list();
                    this.emojiCodes = new Map(entries.map((e) => [symbolKey(e[1]), e[2]]));
                    this.emojiCodes.set('👍', '+1');
                }
                const emoji = existing ? m.reactionCodes?.[existing] : this.emojiCodes?.get(symbol);
                if (!emoji)
                    throw Error('Missing emoji');
                params = { emoji, shouldReact: !existing || !m.reactions?.[existing]?.includes(this.session.self.id) };
            }
            const result = await this.api.request(route(room) + '/actions', {
                action,
                messageId: m.id,
                ...params,
            });
            if (action === 'delete')
                this.merge(room, [], [m.id]);
            else if (result.message)
                this.merge(room, [result.message]);
            if (action === 'pin' || action === 'delete')
                void this.pins(room).catch(() => { });
            this.scheduleRoom();
        });
    }
    forward(room, messages, dest) {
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
            for (const key of keys)
                this.keys.delete(key);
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
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoibGl2ZS1jaGF0LmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsiLi4vLi4vLi4vLi4vcHJvamVjdHMvY2hhdC9zcmMvbGliL2xpdmUtY2hhdC50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiQUFBQSxPQUFPLEVBQUUsVUFBVSxFQUFFLE1BQU0sZUFBZSxDQUFDO0FBQzNDLE9BQU8sRUFBRSxTQUFTLEVBQUUsTUFBTSxjQUFjLENBQUM7QUFVekMsT0FBTyxFQUFFLFFBQVEsRUFBZ0MsT0FBTyxFQUEwQixLQUFLLEVBQUUsT0FBTyxFQUFFLE1BQU0sWUFBWSxDQUFDO0FBeUJySCxNQUFNLFVBQVUsR0FBRyxFQUFFLENBQUM7QUFDdEIsTUFBTSxTQUFTLEdBQUcsQ0FBQyxLQUFhLEVBQUUsRUFBRSxDQUFDLEtBQUssQ0FBQyxPQUFPLENBQUMsU0FBUyxFQUFFLEVBQUUsQ0FBQyxDQUFDO0FBQ2xFLE1BQU0sS0FBSyxHQUF5QixDQUFDLE1BQU0sRUFBRSxLQUFLLEVBQUUsUUFBUSxFQUFFLFFBQVEsRUFBRSxNQUFNLEVBQUUsT0FBTyxDQUFDLENBQUM7QUFDekYsTUFBTSxNQUFNLEdBQUcsQ0FBQyxDQUFjLEVBQUUsQ0FBYyxFQUFFLEVBQUUsQ0FBQyxDQUFDLENBQUMsTUFBTSxHQUFHLENBQUMsQ0FBQyxNQUFNLElBQUksQ0FBQyxDQUFDLEVBQUUsQ0FBQyxhQUFhLENBQUMsQ0FBQyxDQUFDLEVBQUUsQ0FBQyxDQUFDO0FBQ25HLE1BQU0sTUFBTSxHQUFHLENBQUMsSUFBWSxFQUFFLEVBQUUsQ0FBQyxJQUFJLENBQUMsT0FBTyxDQUFDLE1BQU0sRUFBRSxFQUFFLENBQUMsQ0FBQztBQUMxRCxNQUFNLFNBQVMsR0FBRyxDQUFDLENBQVUsRUFBaUIsRUFBRSxDQUFDLENBQUMsWUFBWSxRQUFRLElBQUksQ0FBQyxDQUFDLE1BQU0sS0FBSyxHQUFHLENBQUM7QUFDM0YsTUFBTSxRQUFRLEdBQUcsQ0FBQyxPQUFlLEVBQUUsRUFBRSxDQUFDLElBQUksQ0FBQyxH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ZXNDb250ZW50IjpbImltcG9ydCB7IFJvb21Tb2NrZXQgfSBmcm9tICcuL2xpdmUtc29ja2V0JztcbmltcG9ydCB7IExpdmVJbmJveCB9IGZyb20gJy4vbGl2ZS1pbmJveCc7XG5pbXBvcnQge1xuICBDaGF0Tm90aWZpY2F0aW9uU3RhdGUsXG4gIENoYXRBdHRhY2htZW50LFxuICBDaGF0TWVzc2FnZSxcbiAgQ2hhdFBlcnNvbixcbiAgQ2hhdFJvb20sXG4gIENoYXRTZXNzaW9uLFxuICBQcmVzZW5jZSxcbn0gZnJvbSAnLi9jaGF0Lm1vZGVscyc7XG5pbXBvcnQgeyBBcGlFcnJvciwgQ29udmVyc2F0aW9uLCBGaWxlSW5mbywgSGl0cywgTGl2ZUFwaSwgTWVzc2FnZSwgUGFnZSwgUmVjZWlwdCwgcm91dGUsIHNlZ21lbnQgfSBmcm9tICcuL2xpdmUtYXBpJztcbmltcG9ydCB7IEVtb2ppQXNzZXRzIH0gZnJvbSAnLi9lbW9qaSc7XG5cbmludGVyZmFjZSBIb29rcyB7XG4gIGVtaXQ6ICh1bnJlYWRDaGFuZ2VkPzogYm9vbGVhbikgPT4gdm9pZDtcbiAgbm90aWNlOiAobWVzc2FnZTogc3RyaW5nKSA9PiB2b2lkO1xuICBjb25uZWN0ZWQ6IChyZWFkeTogYm9vbGVhbikgPT4gdm9pZDtcbiAgaW5ib3g6IChzdGF0ZTogQ2hhdE5vdGlmaWNhdGlvblN0YXRlKSA9PiB2b2lkO1xuICByZXZva2VkOiAoKSA9PiB2b2lkO1xuICByZW1vdmVkOiAoKSA9PiB2b2lkO1xuICBmb3JnZXQ6IChyb29tOiBDaGF0Um9vbSkgPT4gdm9pZDtcbiAgZGVsZXRlZDogKHJvb206IENoYXRSb29tLCBpZDogc3RyaW5nKSA9PiB2b2lkO1xufVxuaW50ZXJmYWNlIEhpc3Rvcnkge1xuICBwcmV2aW91cz86IHN0cmluZztcbiAgbmV4dD86IHN0cmluZztcbiAgbG9hZGluZz86IGJvb2xlYW47XG4gIGRpcnR5PzogYm9vbGVhbjtcbiAgc2luY2U/OiBzdHJpbmc7XG4gIGd1YXJkPzogUGFnZVsncmVhZEd1YXJkJ107XG4gIHJlYWRpbmc/OiBib29sZWFuO1xuICBwYWdpbmc/OiBib29sZWFuO1xuICByZWNlaXB0PzogUmVjZWlwdDtcbiAgcmVtb3ZlZDogU2V0PHN0cmluZz47XG59XG5jb25zdCB3aW5kb3dTaXplID0gOTA7XG5jb25zdCBzeW1ib2xLZXkgPSAoZW1vamk6IHN0cmluZykgPT4gZW1vamkucmVwbGFjZSgvXFx1RkUwRi9nLCAnJyk7XG5jb25zdCB0b25lczogQ2hhdFBlcnNvblsndG9uZSddW10gPSBbJ3RlYWwnLCAnc2t5JywgJ29yYW5nZScsICdwdXJwbGUnLCAncm9zZScsICdncmVlbiddO1xuY29uc3QgYnlUaW1lID0gKGE6IENoYXRNZXNzYWdlLCBiOiBDaGF0TWVzc2FnZSkgPT4gYS5zZW50QXQgLSBiLnNlbnRBdCB8fCBhLmlkLmxvY2FsZUNvbXBhcmUoYi5pZCk7XG5jb25zdCB1c2VySWQgPSAobmFtZTogc3RyaW5nKSA9PiBuYW1lLnJlcGxhY2UoL15vYy0vLCAnJyk7XG5jb25zdCB0aHJvdHRsZWQgPSAoZTogdW5rbm93bik6IGUgaXMgQXBpRXJyb3IgPT4gZSBpbnN0YW5jZW9mIEFwaUVycm9yICYmIGUuc3RhdHVzID09PSA0Mjk7XG5jb25zdCBkZWxheUZvciA9IChzZWNvbmRzOiBudW1iZXIpID0+IE1hdGgubWluKDM2MDAsIE1hdGgubWF4KDEsIHNlY29uZHMgfHwgNSkpICogMTAwMDtcbmNvbnN0IHJldHJ5YWJsZSA9IChlOiB1bmtub3duKSA9PiAhKGUgaW5zdGFuY2VvZiBBcGlFcnJvcikgfHwgZS5zdGF0dXMgPj0gNTAwIHx8IGUuc3RhdHVzID09PSA0Mjk7XG5cbi8qKiBBbGwgc3RhdGUgaGVyZSBiZWxvbmdzIHRvIGV4YWN0bHkgb25lIHNlcnZlciBzZXNzaW9uLiBOZXZlciByZXVzZSBhY3Jvc3MgaG9zdCB1c2Vycy4gKi9cbmV4cG9ydCBjbGFzcyBMaXZlQ2hhdCB7XG4gIHByaXZhdGUgYXBpOiBMaXZlQXBpO1xuICBwcml2YXRlIHNlc3Npb24hOiBDaGF0U2Vzc2lvbjtcbiAgcHJpdmF0ZSBjdXJyZW50PzogQ2hhdFJvb207XG4gIHByaXZhdGUgaGlzdG9yeSA9IG5ldyBXZWFrTWFwPENoYXRSb29tLCBIaXN0b3J5PigpO1xuICBwcml2YXRlIHNvdXJjZT86IEV2ZW50U291cmNlIHwgUm9vbVNvY2tldDtcbiAgcHJpdmF0ZSB0YWJzPzogQnJvYWRjYXN0Q2hhbm5lbDtcbiAgcHJpdmF0ZSB3YXRjaGRvZz86IG51bWJlcjtcbiAgcHJpdmF0ZSBsYXN0RXZlbnQgPSAwO1xuICBwcml2YXRlIHJvb21zID0gbmV3IE1hcDxzdHJpbmcsIENoYXRSb29tPigpO1xuICBwcml2YXRlIGRpcmVjdCA9IG5ldyBNYXA8c3RyaW5nLCBDaGF0Um9vbT4oKTtcbiAgcHJpdmF0ZSByZXRyaWVzID0gMDtcbiAgcHJpdmF0ZSByZXRyeVRpbWVyPzogbnVtYmVyO1xuICBwcml2YXRlIGxpc3RUaW1lcj86IG51bWJlcjtcbiAgcHJpdmF0ZSByb29tVGltZXI/OiBudW1iZXI7XG4gIHByaXZhdGUgdHlwaW5nVGltZXI/OiBudW1iZXI7XG4gIHByaXZhdGUgdHlwZWRBdCA9IDA7XG4gIHByaXZhdGUgbGFzdFN5bmMgPSAwO1xuICBwcml2YXRlIHJlZnJlc2hBZnRlciA9IDA7XG4gIHByaXZhdGUgcmVjb25uZWN0QWZ0ZXIgPSAwO1xuICBwcml2YXRlIGxhc3RMaXN0ID0gMDtcbiAgcmVhZG9ubHkgaW5ib3g6IExpdmVJbmJveDtcbiAgcHJpdmF0ZSByZXN1bWluZyA9IGZhbHNlO1xuICBwcml2YXRlIGxhc3RSZWFkeSA9IDA7XG4gIHByaXZhdGUgdHlwaW5nVGltZW91dD86IG51bWJlcjtcbiAgcHJpdmF0ZSBsaXN0aW5nID0gZmFsc2U7XG4gIHByaXZhdGUgbGlzdEFnYWluID0gZmFsc2U7XG4gIHByaXZhdGUga2V5cyA9IG5ldyBNYXA8c3RyaW5nLCBzdHJpbmc+KCk7XG4gIHByaXZhdGUgdXBsb2FkcyA9IG5ldyBXZWFrTWFwPEZpbGUsIHsgaWQ6IHN0cmluZzsgZG9uZT86IGJvb2xlYW4gfT4oKTtcbiAgcHJpdmF0ZSBlbW9qaUNvZGVzPzogTWFwPHN0cmluZywgc3RyaW5nPjtcblxuICBjb25zdHJ1Y3RvcihcbiAgICBiYXNlOiBzdHJpbmcsXG4gICAgcHJpdmF0ZSBwZW9wbGU6IE1hcDxzdHJpbmcsIENoYXRQZXJzb24+LFxuICAgIHByaXZhdGUgYXNzZXRzOiBFbW9qaUFzc2V0cyxcbiAgICBwcml2YXRlIGhvb2tzOiBIb29rc1xuICApIHtcbiAgICB0aGlzLmFwaSA9IG5ldyBMaXZlQXBpKGJhc2UsIGhvb2tzLnJldm9rZWQpO1xuICAgIHRoaXMuaW5ib3ggPSBuZXcgTGl2ZUluYm94KHRoaXMuYXBpLCBob29rcy5pbmJveCk7XG4gIH1cbiAgYXN5bmMgc3RhcnQoY29udGV4dDogUmVjb3JkPHN0cmluZywgc3RyaW5nPikge1xuICAgIGNvbnN0IG1lID0gYXdhaXQgdGhpcy5hcGkuc3RhcnQoY29udGV4dCk7XG4gICAgY29uc3Qgc2VsZjogQ2hhdFBlcnNvbiA9IHsgaWQ6IG1lLnVzZXJJZCwgbmFtZTogbWUubmFtZSwgcHJlc2VuY2U6ICdvbmxpbmUnLCB0b25lOiAnYmx1ZScgfTtcbiAgICB0aGlzLnBlb3BsZS5zZXQoc2VsZi5pZCwgc2VsZik7XG4gICAgdGhpcy5zZXNzaW9uID0ge1xuICAgICAgb3JnYW5pemF0aW9uSWQ6IG1lLm9yZ2FuaXphdGlvbklkLFxuICAgICAgc2VsZixcbiAgICAgIGNvbnRhY3RzOiBbXSxcbiAgICAgIHJvb21zOiBbXSxcbiAgICAgIGNhcGFiaWxpdGllczogeyBjYWxsczogZmFsc2UsIGNyZWF0ZVJvb21zOiBmYWxzZSwgbm90aWZpY2F0aW9uczogISFtZS5jYXBhYmlsaXRpZXM/Lm5vdGlmaWNhdGlvbnMgfSxcbiAgICB9O1xuICAgIGF3YWl0IFByb21pc2UuYWxsKFt0aGlzLmNvbnRhY3RzKCksIHRoaXMubGlzdCgpXSk7XG4gICAgdGhpcy5oeWRyYXRlUGVlcnMoKTtcbiAgICB0aGlzLmluYm94LmNvbmZpZ3VyZSghIW1lLmNhcGFiaWxpdGllcz8ubm90aWZpY2F0aW9ucywgbWUubm90aWZ5KTtcbiAgICBpZiAodGhpcy5hcGkuY2xvc2VkKSB0aHJvdyBFcnJvcignQ2xvc2VkJyk7XG4gICAgLy8gT25seSBpbnZhbGlkYXRlIGNhY2hlZCBzdGF0ZS4gRWFjaCB0YWIgcmUtcmVhZHMgdGhyb3VnaCBpdHMgb3duIGF1dGhvcml6ZWQgc2Vzc2lvbi5cbiAgICBpZiAod2luZG93LkJyb2FkY2FzdENoYW5uZWwpIHtcbiAgICAgIHRyeSB7XG4gICAgICAgIHRoaXMudGFicyA9IG5ldyBCcm9hZGNhc3RDaGFubmVsKCdndGFsay1jaGF0OicgKyBKU09OLnN0cmluZ2lmeShbbWUub3JnYW5pemF0aW9uSWQsIG1lLnVzZXJJZF0pKTtcbiAgICAgICAgdGhpcy50YWJzLm9ubWVzc2FnZSA9ICh7IGRhdGEgfSkgPT4ge1xuICAgICAgICAgIGlmIChkYXRhICE9PSAnbGlzdCcgfHwgdGhpcy5hcGkuY2xvc2VkIHx8ICFuYXZpZ2F0b3Iub25MaW5lKSByZXR1cm47XG4gICAgICAgICAgdGhpcy5zY2hlZHVsZUxpc3QoKTtcbiAgICAgICAgfTtcbiAgICAgIH0gY2F0Y2gge1xuICAgICAgICAvLyBTdG9yYWdlLXJlc3RyaWN0ZWQgaG9zdHMgY2FuIHJlbHkgb24gc3RyZWFtIGV2ZW50cyBhbmQgdmlzaWJpbGl0eSByZWZyZXNoZXMuXG4gICAgICB9XG4gICAgfVxuICAgIHdpbmRvdy5hZGRFdmVudExpc3RlbmVyKCdvbmxpbmUnLCB0aGlzLnJlc3VtZSk7XG4gICAgd2luZG93LmFkZEV2ZW50TGlzdGVuZXIoJ29mZmxpbmUnLCB0aGlzLnJldHJ5KTtcbiAgICBkb2N1bWVudC5hZGRFdmVudExpc3RlbmVyKCd2aXNpYmlsaXR5Y2hhbmdlJywgdGhpcy52aXNpYmxlKTtcbiAgICByZXR1cm4gdGhpcy5zZXNzaW9uO1xuICB9XG4gIHByaXZhdGUgYXN5bmMgY29udGFjdHMoKSB7XG4gICAgY29uc3QgeyBjb250YWN0cyB9ID0gYXdhaXQgdGhpcy5hcGkucmVxdWVzdDx7XG4gICAgICBjb250YWN0czogeyB1c2VySWQ6IHN0cmluZzsgbmFtZTogc3RyaW5nOyBkZXBhcnRtZW50Pzogc3RyaW5nIH1bXTtcbiAgICB9PignL2NvbnRhY3RzJyk7XG4gICAgY29uc3QgYWN0aXZlID0gbmV3IFNldChbdGhpcy5zZXNzaW9uLnNlbGYuaWRdKTtcbiAgICB0aGlzLnNlc3Npb24uY29udGFjdHMgPSBjb250YWN0cy5tYXAoKHsgdXNlcklkOiBpZCwgbmFtZSwgZGVwYXJ0bWVudCB9LCBpKSA9PiB7XG4gICAgICBhY3RpdmUuYWRkKGlkKTtcbiAgICAgIGNvbnN0IHBlcnNvbiA9IE9iamVjdC5hc3NpZ24odGhpcy5wZW9wbGUuZ2V0KGlkKSB8fCB7IGlkLCBuYW1lIH0sIHtcbiAgICAgICAgbmFtZSwgZGVzY3JpcHRpb246IGRlcGFydG1lbnQsIHRvbmU6IHRvbmVzW2kgJSB0b25lcy5sZW5ndGhdLFxuICAgICAgfSk7XG4gICAgICB0aGlzLnBlb3BsZS5zZXQoaWQsIHBlcnNvbik7XG4gICAgICByZXR1cm4gcGVyc29uO1xuICAgIH0pO1xuICAgIGZvciAoY29uc3QgaWQgb2YgdGhpcy5wZW9wbGUua2V5cygpKSBpZiAoIWFjdGl2ZS5oYXMoaWQpKSB0aGlzLnBlb3BsZS5kZWxldGUoaWQpO1xuICB9XG4gIHJvb21CeUlkKGlkOiBzdHJpbmcpIHtcbiAgICByZXR1cm4gdGhpcy5yb29tcy5nZXQoaWQpO1xuICB9XG4gIGRpcmVjdFJvb20oaWQ6IHN0cmluZykge1xuICAgIHJldHVybiB0aGlzLmRpcmVjdC5nZXQoaWQpO1xuICB9XG4gIHByaXZhdGUgaHlkcmF0ZVBlZXJzKCkge1xuICAgIGZvciAoY29uc3QgW2lkLCByb29tXSBvZiB0aGlzLmRpcmVjdCkge1xuICAgICAgY29uc3QgcGVlciA9IHRoaXMucGVvcGxlLmdldChpZCk7XG4gICAgICBpZiAocGVlcikge1xuICAgICAgICBwZWVyLnByZXNlbmNlID0gcm9vbS5wcmVzZW5jZTtcbiAgICAgICAgcm9vbS50b25lID0gcGVlci50b25lO1xuICAgICAgfVxuICAgIH1cbiAgfVxuICBhc3luYyByZXNvbHZlKGtpbmQ6ICdkaXJlY3QnIHwgJ2dyb3VwJyB8ICdjaGFubmVsJywgZXh0ZXJuYWxJZDogc3RyaW5nKSB7XG4gICAgdHJ5IHtcbiAgICAgIGNvbnN0IHsgcm9vbUlkIH0gPSBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0PHsgcm9vbUlkOiBzdHJpbmcgfT4oJy9yZXNvbHZlJywgeyBraW5kLCBleHRlcm5hbElkIH0pO1xuICAgICAgaWYgKCF0aGlzLnJvb21zLmhhcyhyb29tSWQpKSBhd2FpdCB0aGlzLmxpc3QoKTtcbiAgICAgIHJldHVybiB0aGlzLnJvb21zLmdldChyb29tSWQpPy5raW5kID09PSBraW5kID8gcm9vbUlkIDogdW5kZWZpbmVkO1xuICAgIH0gY2F0Y2ggKGUpIHtcbiAgICAgIHRoaXMuZXJyb3IoZSk7XG4gICAgICByZXR1cm4gdW5kZWZpbmVkO1xuICAgIH1cbiAgfVxuICBwcml2YXRlIGluZm8ocm9vbTogQ2hhdFJvb20pIHtcbiAgICBsZXQgaCA9IHRoaXMuaGlzdG9yeS5nZXQocm9vbSk7XG4gICAgaWYgKCFoKSB0aGlzLmhpc3Rvcnkuc2V0KHJvb20sIChoID0geyByZW1vdmVkOiBuZXcgU2V0KCkgfSkpO1xuICAgIHJldHVybiBoO1xuICB9XG4gIHByaXZhdGUgYXN5bmMgbGlzdCgpIHtcbiAgICBpZiAodGhpcy5saXN0aW5nKSB7XG4gICAgICB0aGlzLmxpc3RBZ2FpbiA9IHRydWU7XG4gICAgICByZXR1cm47XG4gICAgfVxuICAgIHRoaXMubGlzdGluZyA9IHRydWU7XG4gICAgdHJ5IHtcbiAgICAgIGNvbnN0IGRhdGEgPSBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0PHsgY29udmVyc2F0aW9uczogQ29udmVyc2F0aW9uW10gfT4oJy9jb252ZXJzYXRpb25zJyk7XG4gICAgICB0aGlzLmxhc3RMaXN0ID0gRGF0ZS5ub3coKTtcbiAgICAgIGNvbnN0IG9sZCA9IHRoaXMucm9vbXM7XG4gICAgICBjb25zdCBuZXh0ID0gbmV3IE1hcDxzdHJpbmcsIENoYXRSb29tPigpO1xuICAgICAgY29uc3QgZGlyZWN0ID0gbmV3IE1hcDxzdHJpbmcsIENoYXRSb29tPigpO1xuICAgICAgdGhpcy5zZXNzaW9uLnJvb21zID0gZGF0YS5jb252ZXJzYXRpb25zXG4gICAgICAgIC5zb3J0KChhLCBiKSA9PiBEYXRlLnBhcnNlKGIuYWN0aXZpdHlBdCkgLSBEYXRlLnBhcnNlKGEuYWN0aXZpdHlBdCkpXG4gICAgICAgIC5tYXAoKGl0ZW0pID0+IHtcbiAgICAgICAgICBjb25zdCB7IGlkLCBraW5kLCBwZWVySWQsIGxhc3RNZXNzYWdlOiBsYXN0LCBwZWVyUmVhZFRocm91Z2ggfSA9IGl0ZW07XG4gICAgICAgICAgc2VnbWVudChpZCk7XG4gICAgICAgICAgY29uc3Qgcm9vbTogQ2hhdFJvb20gPSBvbGQuZ2V0KGlkKSB8fCB7IGlkLCBraW5kLCBuYW1lOiBpdGVtLnRpdGxlLCBtZW1iZXJzOiBbXSwgbWVzc2FnZXM6IFtdIH07XG4gICAgICAgICAgbmV4dC5zZXQoaWQsIHJvb20pO1xuICAgICAgICAgIGNvbnN0IHBlZXIgPSBwZWVySWQgPyB0aGlzLnBlb3BsZS5nZXQocGVlcklkKSA6IHVuZGVmaW5lZDtcbiAgICAgICAgICBpZiAoa2luZCA9PT0gJ2RpcmVjdCcgJiYgcGVlcklkKSB7XG4gICAgICAgICAgICByb29tLm1lbWJlcnMgPSBbdGhpcy5zZXNzaW9uLnNlbGYuaWQsIHBlZXJJZF07XG4gICAgICAgICAgICBkaXJlY3Quc2V0KHBlZXJJZCwgcm9vbSk7XG4gICAgICAgICAgfVxuICAgICAgICAgIC8vIEEgZGlyZWN0IHJvb20gd2l0aG91dCBhbiB1cGxvYWRlZCBwaWN0dXJlIHJldHVybnMgYW4gXCJPXCIgZ2VuZXJhdGVkXG4gICAgICAgICAgLy8gZnJvbSB0aGUgaW50ZXJuYWwgb2MtIHVzZXJuYW1lLiBTaG93IHRoZSBjb250YWN0J3MgaW5pdGlhbHMgaW5zdGVhZC5cbiAgICAgICAgICBjb25zdCBhdmF0YXIgPSBpdGVtLmhhc0F2YXRhciAmJiBraW5kICE9PSAnZGlyZWN0JyA/IHRoaXMuYXBpLnVybChyb3V0ZShyb29tKSArICcvYXZhdGFyJykgOiB1bmRlZmluZWQ7XG4gICAgICAgICAgaWYgKHBlZXIpIE9iamVjdC5hc3NpZ24ocGVlciwgeyBwcmVzZW5jZTogaXRlbS5wcmVzZW5jZSwgYXZhdGFyIH0pO1xuICAgICAgICAgIE9iamVjdC5hc3NpZ24ocm9vbSwge1xuICAgICAgICAgICAgbmFtZTogaXRlbS50aXRsZSxcbiAgICAgICAgICAgIGRlc2NyaXB0aW9uOiBpdGVtLmRlc2NyaXB0aW9uLFxuICAgICAgICAgICAgYXZhdGFyLFxuICAgICAgICAgICAgdG9uZTogcGVlcj8udG9uZSB8fCAoa2luZCA9PT0gJ2dyb3VwJyA/ICd0ZWFsJyA6ICdwdXJwbGUnKSxcbiAgICAgICAgICAgIG11dGVkOiBpdGVtLm11dGVkLFxuICAgICAgICAgICAgYXJjaGl2ZWQ6ICFpdGVtLm9wZW4sXG4gICAgICAgICAgICByZWFkT25seTogaXRlbS5yZWFkT25seSB8fCBpdGVtLmJsb2NrZWQgfHwgaXRlbS5lbmNyeXB0ZWQgfHwgaXRlbS5hcmNoaXZlZCxcbiAgICAgICAgICAgIHVucmVhZDogaXRlbS51bnJlYWQsXG4gICAgICAgICAgICBwcmVzZW5jZTogaXRlbS5wcmVzZW5jZSxcbiAgICAgICAgICB9KTtcbiAgICAgICAgICB0aGlzLnJlY2VpcHQocm9vbSwgcGVlclJlYWRUaHJvdWdoKTtcbiAgICAgICAgICByb29tLnByZXZpZXcgPSBsYXN0XG4gICAgICAgICAgICA/IHtcbiAgICAgICAgICAgICAgICBpZDogbGFzdC5pZCxcbiAgICAgICAgICAgICAgICB0ZXh0OiB0aGlzLmRpc3BsYXkobGFzdC50ZXh0KSB8fCAobGFzdC5oYXNBdHRhY2htZW50cyA/ICfZvtuM2YjYs9iqJyA6ICcnKSxcbiAgICAgICAgICAgICAgICBzZW5kZXI6IGxhc3QuaXNPd24gPyB0aGlzLnNlc3Npb24uc2VsZi5pZCA6IHBlZXJJZCB8fCAnJyxcbiAgICAgICAgICAgICAgICBzZW50QXQ6IERhdGUucGFyc2UobGFzdC5zZW50QXQpLFxuICAgICAgICAgICAgICAgIHJlYWQ6IHRoaXMuc2Vlbihyb29tLCBEYXRlLnBhcnNlKGxhc3Quc2VudEF0KSwgbGFzdC5pZCksXG4gICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIDogdW5kZWZpbmVkO1xuICAgICAgICAgIGlmIChcbiAgICAgICAgICAgIHJvb20gPT09IHRoaXMuY3VycmVudCAmJlxuICAgICAgICAgICAgIXJvb20ubmV3ZXIgJiZcbiAgICAgICAgICAgIHJvb20udW5yZWFkICYmXG4gICAgICAgICAgICAhdGhpcy5pbmZvKHJvb20pLmd1YXJkICYmXG4gICAgICAgICAgICAhdGhpcy5pbmZvKHJvb20pLmxvYWRpbmdcbiAgICAgICAgICApXG4gICAgICAgICAgICB0aGlzLnNjaGVkdWxlUm9vbSgpO1xuICAgICAgICAgIHJldHVybiByb29tO1xuICAgICAgICB9KTtcbiAgICAgIHRoaXMucm9vbXMgPSBuZXh0O1xuICAgICAgdGhpcy5kaXJlY3QgPSBkaXJlY3Q7XG4gICAgICBmb3IgKGNvbnN0IFtpZCwgcm9vbV0gb2Ygb2xkKSBpZiAoIW5leHQuaGFzKGlkKSkgdGhpcy5ob29rcy5mb3JnZXQocm9vbSk7XG4gICAgICBpZiAodGhpcy5jdXJyZW50ICYmICFuZXh0Lmhhcyh0aGlzLmN1cnJlbnQuaWQpKSB0aGlzLmhvb2tzLnJlbW92ZWQoKTtcbiAgICAgIHRoaXMuaG9va3MuZW1pdCh0cnVlKTtcbiAgICB9IGZpbmFsbHkge1xuICAgICAgdGhpcy5saXN0aW5nID0gZmFsc2U7XG4gICAgICBpZiAodGhpcy5saXN0QWdhaW4pIHtcbiAgICAgICAgdGhpcy5saXN0QWdhaW4gPSBmYWxzZTtcbiAgICAgICAgdGhpcy5zY2hlZHVsZUxpc3QoKTtcbiAgICAgIH1cbiAgICB9XG4gIH1cbiAgcHJpdmF0ZSBzY2hlZHVsZUxpc3QoKSB7XG4gICAgaWYgKHRoaXMubGlzdFRpbWVyIHx8IHRoaXMuYXBpLmNsb3NlZCkgcmV0dXJuO1xuICAgIHRoaXMubGlzdFRpbWVyID0gd2luZG93LnNldFRpbWVvdXQoXG4gICAgICAoKSA9PiB7XG4gICAgICAgIHRoaXMubGlzdFRpbWVyID0gdW5kZWZpbmVkO1xuICAgICAgICBpZiAoRGF0ZS5ub3coKSA8IHRoaXMucmVmcmVzaEFmdGVyKSByZXR1cm4gdGhpcy5zY2hlZHVsZUxpc3QoKTtcbiAgICAgICAgdm9pZCB0aGlzLmxpc3QoKS5jYXRjaCgoZSkgPT4ge1xuICAgICAgICAgIGlmICh0aHJvdHRsZWQoZSkpIHtcbiAgICAgICAgICAgIHRoaXMucmVmcmVzaEFmdGVyID0gRGF0ZS5ub3coKSArIGRlbGF5Rm9yKGUucmV0cnlBZnRlcik7XG4gICAgICAgICAgICB0aGlzLnNjaGVkdWxlTGlzdCgpO1xuICAgICAgICAgIH0gZWxzZSB0aGlzLnJldHJ5KCk7XG4gICAgICAgIH0pO1xuICAgICAgfSxcbiAgICAgIE1hdGgubWF4KDMwMCwgdGhpcy5yZWZyZXNoQWZ0ZXIgLSBEYXRlLm5vdygpKVxuICAgICk7XG4gIH1cbiAgcHJpdmF0ZSBzZWVuKHJvb206IENoYXRSb29tLCB0aW1lOiBudW1iZXIsIGlkOiBzdHJpbmcpIHtcbiAgICBjb25zdCByID0gdGhpcy5pbmZvKHJvb20pLnJlY2VpcHQ7XG4gICAgcmV0dXJuICEhciAmJiAoRGF0ZS5wYXJzZShyLnRzKSA+IHRpbWUgfHwgKERhdGUucGFyc2Uoci50cykgPT09IHRpbWUgJiYgci5pZCA+PSBpZCkpO1xuICB9XG4gIHByaXZhdGUgcmVjZWlwdChyb29tOiBDaGF0Um9vbSwgcj86IFJlY2VpcHQpIHtcbiAgICBpZiAoIXIpIHJldHVybjtcbiAgICB0aGlzLmluZm8ocm9vbSkucmVjZWlwdCA9IHI7XG4gICAgZm9yIChjb25zdCBtIG9mIHJvb20ubWVzc2FnZXMpIGlmIChtLnNlbmRlciA9PT0gdGhpcy5zZXNzaW9uLnNlbGYuaWQpIG0ucmVhZCA9IHRoaXMuc2Vlbihyb29tLCBtLnNlbnRBdCwgbS5pZCk7XG4gICAgaWYgKHJvb20ucHJldmlldykgcm9vbS5wcmV2aWV3LnJlYWQgPSB0aGlzLnNlZW4ocm9vbSwgcm9vbS5wcmV2aWV3LnNlbnRBdCwgcm9vbS5wcmV2aWV3LmlkKTtcbiAgfVxuICBwcml2YXRlIGRpc3BsYXkodGV4dDogc3RyaW5nKSB7XG4gICAgcmV0dXJuICh0ZXh0IHx8ICcnKS5yZXBsYWNlKFxuICAgICAgLyhAPylvYy0oW2EtZjAtOV17MzJ9KVxcYi9nLFxuICAgICAgKF8sIHByZWZpeCwgaWQpID0+IHByZWZpeCArICh0aGlzLnBlb3BsZS5nZXQoaWQpPy5uYW1lIHx8ICfaqdin2LHYqNixJylcbiAgICApO1xuICB9XG4gIHByaXZhdGUgZW5jb2RlKHJvb206IENoYXRSb29tLCB0ZXh0OiBzdHJpbmcpIHtcbiAgICBpZiAoIXRleHQuaW5jbHVkZXMoJ0AnKSkgcmV0dXJuIHRleHQudHJpbSgpO1xuICAgIGNvbnN0IG1lbnRpb25zID0gcm9vbS5tZW1iZXJzXG4gICAgICAubWFwKChpZCkgPT4gdGhpcy5wZW9wbGUuZ2V0KGlkKSlcbiAgICAgIC5maWx0ZXIoKHApOiBwIGlzIENoYXRQZXJzb24gPT4gISFwKVxuICAgICAgLnNvcnQoKGEsIGIpID0+IGIubmFtZS5sZW5ndGggLSBhLm5hbWUubGVuZ3RoKTtcbiAgICBmb3IgKGNvbnN0IHBlcnNvbiBvZiBtZW50aW9ucykge1xuICAgICAgaWYgKHRleHQuaW5jbHVkZXMoJ0AnICsgcGVyc29uLm5hbWUpKSB0ZXh0ID0gdGV4dC5zcGxpdCgnQCcgKyBwZXJzb24ubmFtZSkuam9pbignQG9jLScgKyBwZXJzb24uaWQpO1xuICAgIH1cbiAgICByZXR1cm4gdGV4dC50cmltKCk7XG4gIH1cbiAgcHJpdmF0ZSBhdHRhY2htZW50KHJvb206IENoYXRSb29tLCBtZXNzYWdlSWQ6IHN0cmluZywgZmlsZTogRmlsZUluZm8pOiBDaGF0QXR0YWNobWVudCB7XG4gICAgY29uc3QgcGF0aCA9XG4gICAgICByb3V0ZShyb29tKSArICcvbWVzc2FnZXMvJyArIHNlZ21lbnQobWVzc2FnZUlkKSArICcvZmlsZXMvJyArIHNlZ21lbnQoZmlsZS5pZCk7XG4gICAgcmV0dXJuIHtcbiAgICAgIG5hbWU6IGZpbGUubmFtZSxcbiAgICAgIHNpemU6IGZpbGUuc2l6ZSxcbiAgICAgIHR5cGU6IGZpbGUudHlwZSxcbiAgICAgIHVybDogdGhpcy5hcGkudXJsKHBhdGgpICsgKGZpbGUubWVkaWEgPT09ICdmaWxlJyA/ICc/ZG93bmxvYWQ9MScgOiAnJyksXG4gICAgfTtcbiAgfVxuICBwcml2YXRlIG1lcmdlKFxuICAgIHJvb206IENoYXRSb29tLFxuICAgIHJvd3M6IE1lc3NhZ2VbXSxcbiAgICBkZWxldGVkOiBzdHJpbmdbXSA9IFtdLFxuICAgIGRpcmVjdGlvbjogJ29sZGVyJyB8ICduZXdlcicgfCAnbGl2ZScgPSAnbGl2ZSdcbiAgKSB7XG4gICAgaWYgKHJvb20gIT09IHRoaXMuY3VycmVudCkgcmV0dXJuO1xuICAgIGNvbnN0IGluZm8gPSB0aGlzLmluZm8ocm9vbSk7XG4gICAgaWYgKCFyb3dzLmxlbmd0aCAmJiAhZGVsZXRlZC5sZW5ndGgpIHJldHVybjtcbiAgICBjb25zdCBpdGVtcyA9IG5ldyBNYXAocm9vbS5tZXNzYWdlcy5tYXAoKG0pID0+IFttLmlkLCBtXSkpO1xuICAgIGZvciAoY29uc3QgaWQgb2YgZGVsZXRlZCkge1xuICAgICAgY29uc3Qgb2xkID0gaXRlbXMuZ2V0KGlkKTtcbiAgICAgIGlmIChvbGQ/LmF0dGFjaG1lbnRzPy5sZW5ndGgpXG4gICAgICAgIHJvb20uZmlsZXMgPSByb29tLmZpbGVzPy5maWx0ZXIoKGYpID0+ICFvbGQuYXR0YWNobWVudHMhLnNvbWUoKGl0ZW0pID0+IGl0ZW0udXJsID09PSBmLnVybCkpO1xuICAgICAgaXRlbXMuZGVsZXRlKGlkKTtcbiAgICAgIGluZm8ucmVtb3ZlZC5hZGQoaWQpO1xuICAgICAgaWYgKGluZm8ucmVtb3ZlZC5zaXplID4gMjAwKSBpbmZvLnJlbW92ZWQuZGVsZXRlKGluZm8ucmVtb3ZlZC52YWx1ZXMoKS5uZXh0KCkudmFsdWUpO1xuICAgICAgaWYgKHJvb20ucGlubmVkUHJldmlldz8uaWQgPT09IGlkKSByb29tLnBpbm5lZFByZXZpZXcgPSB1bmRlZmluZWQ7XG4gICAgICB0aGlzLmhvb2tzLmRlbGV0ZWQocm9vbSwgaWQpO1xuICAgIH1cbiAgICBmb3IgKGNvbnN0IG0gb2Ygcm93cykge1xuICAgICAgaWYgKG0ucm9vbUlkICE9PSByb29tLmlkIHx8IGluZm8ucmVtb3ZlZC5oYXMobS5pZCkpIGNvbnRpbnVlO1xuICAgICAgaWYgKG0uc3lzdGVtRXZlbnQgJiYgbS50eXBlID09PSAnbWVzc2FnZV9waW5uZWQnKSBjb250aW51ZTtcbiAgICAgIGNvbnN0IHByZXZpb3VzID0gaXRlbXMuZ2V0KG0uaWQpO1xuICAgICAgLy8gS2VlcCBvbGQgd2luZG93cyBjb250aWd1b3VzIGV2ZW4gYXMgdGhlIGxhc3QgcGFnZSByZWNlaXZlcyBuZXcgbWVzc2FnZXMuXG4gICAgICBpZiAoIXByZXZpb3VzICYmIGRpcmVjdGlvbiA9PT0gJ2xpdmUnICYmIHJvb20ubmV3ZXIpIGNvbnRpbnVlO1xuICAgICAgaWYgKHByZXZpb3VzPy51cGRhdGVkQXQgJiYgcHJldmlvdXMudXBkYXRlZEF0ID4gRGF0ZS5wYXJzZShtLnVwZGF0ZWRBdCkpIGNvbnRpbnVlO1xuICAgICAgaWYgKCF0aGlzLnBlb3BsZS5oYXMobS5zZW5kZXIuaWQpKSB0aGlzLnBlb3BsZS5zZXQobS5zZW5kZXIuaWQsIG0uc2VuZGVyKTtcbiAgICAgIGNvbnN0IHEgPSBtLnF1b3Rlcz8uWzBdO1xuICAgICAgY29uc3QgbWVzc2FnZTogQ2hhdE1lc3NhZ2UgPSB7XG4gICAgICAgIGlkOiBtLmlkLFxuICAgICAgICB0ZXh0OiB0aGlzLmRpc3BsYXkobS50ZXh0KSxcbiAgICAgICAgc2VudEF0OiBEYXRlLnBhcnNlKG0uc2VudEF0KSxcbiAgICAgICAgdXBkYXRlZEF0OiBEYXRlLnBhcnNlKG0udXBkYXRlZEF0KSxcbiAgICAgICAgc2VuZGVyOiBtLnNlbmRlci5pZCxcbiAgICAgICAgZWRpdGVkOiAhIW0uZWRpdGVkQXQsXG4gICAgICAgIGZvcndhcmRlZEZyb206IG0uZm9yd2FyZGVkPy5hdXRob3IsXG4gICAgICAgIHBpbm5lZDogbS5waW5uZWQsXG4gICAgICAgIHJlYWQ6IHRoaXMuc2Vlbihyb29tLCBEYXRlLnBhcnNlKG0uc2VudEF0KSwgbS5pZCksXG4gICAgICAgIGF0dGFjaG1lbnRzOiBtLmF0dGFjaG1lbnRzPy5tYXAoKGZpbGUpID0+IHRoaXMuYXR0YWNobWVudChyb29tLCBtLmlkLCBmaWxlKSksXG4gICAgICAgIHJlcGx5VG86IHE/Lm1lc3NhZ2VJZCxcbiAgICAgICAgcXVvdGU6IHFcbiAgICAgICAgICA/IHtcbiAgICAgICAgICAgICAgaWQ6IHEubWVzc2FnZUlkLFxuICAgICAgICAgICAgICBzZW5kZXI6IHVzZXJJZChxLm5hbWUpLFxuICAgICAgICAgICAgICBzZW50QXQ6IERhdGUucGFyc2UocS5zZW50QXQpLFxuICAgICAgICAgICAgICB0ZXh0OiB0aGlzLmRpc3BsYXkocS50ZXh0IHx8IHEuYXR0YWNobWVudE5hbWUgfHwgJycpLFxuICAgICAgICAgICAgfVxuICAgICAgICAgIDogdW5kZWZpbmVkLFxuICAgICAgICByZWFjdGlvbnM6IE9iamVjdC5jcmVhdGUobnVsbCksXG4gICAgICAgIHJlYWN0aW9uQ29kZXM6IE9iamVjdC5jcmVhdGUobnVsbCksXG4gICAgICAgIHJlYWN0aW9uQ291bnRzOiBPYmplY3QuY3JlYXRlKG51bGwpLFxuICAgICAgfTtcbiAgICAgIGZvciAoY29uc3QgcmVhY3Rpb24gb2YgbS5yZWFjdGlvbnMgfHwgW10pIHtcbiAgICAgICAgY29uc3QgZW1vamkgPSByZWFjdGlvbi5zeW1ib2wgfHwgcmVhY3Rpb24uZW1vamk7XG4gICAgICAgIGNvbnN0IGlkcyA9IHJlYWN0aW9uLm5hbWVzLm1hcCh1c2VySWQpO1xuICAgICAgICBpZiAocmVhY3Rpb24ucmVhY3RlZCAmJiAhaWRzLmluY2x1ZGVzKHRoaXMuc2Vzc2lvbi5zZWxmLmlkKSkgaWRzLnB1c2godGhpcy5zZXNzaW9uLnNlbGYuaWQpO1xuICAgICAgICBtZXNzYWdlLnJlYWN0aW9ucyFbZW1vamldID0gaWRzO1xuICAgICAgICBtZXNzYWdlLnJlYWN0aW9uQ29kZXMhW2Vtb2ppXSA9IHJlYWN0aW9uLmVtb2ppO1xuICAgICAgICBtZXNzYWdlLnJlYWN0aW9uQ291bnRzIVtlbW9qaV0gPSByZWFjdGlvbi5jb3VudDtcbiAgICAgIH1cbiAgICAgIGlmICghbS5waW5uZWQgJiYgcm9vbS5waW5uZWRQcmV2aWV3Py5pZCA9PT0gbS5pZCkgcm9vbS5waW5uZWRQcmV2aWV3ID0gdW5kZWZpbmVkO1xuICAgICAgaXRlbXMuc2V0KG0uaWQsIHByZXZpb3VzID8gT2JqZWN0LmFzc2lnbihwcmV2aW91cywgbWVzc2FnZSkgOiBtZXNzYWdlKTtcbiAgICB9XG4gICAgZm9yIChjb25zdCByb3cgb2YgaXRlbXMudmFsdWVzKCkpIGlmIChyb3cucmVwbHlUbyAmJiBpbmZvLnJlbW92ZWQuaGFzKHJvdy5yZXBseVRvKSkgcm93LnF1b3RlID0gdW5kZWZpbmVkO1xuICAgIHJvb20ubWVzc2FnZXMgPSBbLi4uaXRlbXMudmFsdWVzKCldLnNvcnQoYnlUaW1lKTtcbiAgICBpZiAocm9vbS5tZXNzYWdlcy5sZW5ndGggPiB3aW5kb3dTaXplKSB7XG4gICAgICAvLyBBIHNlcnZlciBjdXJzb3IgcG9pbnRzIG91dHNpZGUgdGhlIGZvcm1lciBwYWdlLiBSZS1hbmNob3IgYXQgdGhlXG4gICAgICAvLyByZXRhaW5lZCBlZGdlIG9uIHJldmVyc2FsIGluc3RlYWQgb2Ygc2tpcHBpbmcgZGlzY2FyZGVkIG1lc3NhZ2VzLlxuICAgICAgaWYgKGRpcmVjdGlvbiA9PT0gJ29sZGVyJykge1xuICAgICAgICByb29tLm1lc3NhZ2VzLmxlbmd0aCA9IHdpbmRvd1NpemU7XG4gICAgICAgIHJvb20ubmV3ZXIgPSB0cnVlO1xuICAgICAgICBpbmZvLm5leHQgPSB1bmRlZmluZWQ7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICByb29tLm1lc3NhZ2VzID0gcm9vbS5tZXNzYWdlcy5zbGljZSgtd2luZG93U2l6ZSk7XG4gICAgICAgIHJvb20ubW9yZSA9IHRydWU7XG4gICAgICAgIGluZm8ucHJldmlvdXMgPSB1bmRlZmluZWQ7XG4gICAgICB9XG4gICAgfVxuICB9XG4gIHByaXZhdGUgbWVtYmVyUmVxdWVzdHMgPSBuZXcgV2Vha1NldDxDaGF0Um9vbT4oKTtcbiAgcHJpdmF0ZSBmaWxlUmVxdWVzdHMgPSBuZXcgV2Vha1NldDxDaGF0Um9vbT4oKTtcbiAgYXN5bmMgbWVtYmVycyhyb29tOiBDaGF0Um9vbSwgb2Zmc2V0ID0gMCkge1xuICAgIGlmIChyb29tLmtpbmQgPT09ICdkaXJlY3QnIHx8IHRoaXMubWVtYmVyUmVxdWVzdHMuaGFzKHJvb20pKSByZXR1cm47XG4gICAgdGhpcy5tZW1iZXJSZXF1ZXN0cy5hZGQocm9vbSk7XG4gICAgdHJ5IHtcbiAgICAgIGNvbnN0IGRhdGEgPSBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0PHsgaXRlbXM6IENoYXRQZXJzb25bXTsgbmV4dE9mZnNldDogbnVtYmVyIHwgbnVsbDsgdG90YWw6IG51bWJlciB9PihcbiAgICAgICAgcm91dGUocm9vbSkgKyAnL21lbWJlcnM/b2Zmc2V0PScgKyBvZmZzZXRcbiAgICAgICk7XG4gICAgICBpZiAodGhpcy5jdXJyZW50ICE9PSByb29tIHx8IHRoaXMucm9vbXMuZ2V0KHJvb20uaWQpICE9PSByb29tKSByZXR1cm47XG4gICAgICBjb25zdCBpZHMgPSBuZXcgU2V0KG9mZnNldCA/IHJvb20ubWVtYmVycyA6IFtdKTtcbiAgICAgIGZvciAoY29uc3QgeyBpZCwgbmFtZSwgcHJlc2VuY2UgfSBvZiBkYXRhLml0ZW1zKSB7XG4gICAgICAgIGNvbnN0IHBlcnNvbiA9IHRoaXMucGVvcGxlLmdldChpZCkgfHwgeyBpZCwgbmFtZSB9O1xuICAgICAgICB0aGlzLnBlb3BsZS5zZXQoaWQsIE9iamVjdC5hc3NpZ24ocGVyc29uLCB7IG5hbWUsIHByZXNlbmNlIH0pKTtcbiAgICAgICAgaWRzLmFkZChpZCk7XG4gICAgICB9XG4gICAgICByb29tLm1lbWJlckNvdW50ID0gZGF0YS50b3RhbDtcbiAgICAgIHJvb20ubWVtYmVycyA9IFsuLi5pZHNdO1xuICAgICAgcm9vbS5uZXh0TWVtYmVyID0gZGF0YS5uZXh0T2Zmc2V0ICYmIGRhdGEubmV4dE9mZnNldCA+IG9mZnNldCA/IGRhdGEubmV4dE9mZnNldCA6IHVuZGVmaW5lZDtcbiAgICAgIHRoaXMuaG9va3MuZW1pdCgpO1xuICAgIH0gY2F0Y2ggKGUpIHtcbiAgICAgIHRoaXMuZXJyb3IoZSk7XG4gICAgfSBmaW5hbGx5IHtcbiAgICAgIHRoaXMubWVtYmVyUmVxdWVzdHMuZGVsZXRlKHJvb20pO1xuICAgIH1cbiAgfVxuICBhc3luYyBmaWxlcyhyb29tOiBDaGF0Um9vbSwgb2xkZXIgPSBmYWxzZSkge1xuICAgIGlmICh0aGlzLmZpbGVSZXF1ZXN0cy5oYXMocm9vbSkpIHJldHVybjtcbiAgICBjb25zdCBpbmZvID0gdGhpcy5pbmZvKHJvb20pO1xuICAgIHRoaXMuZmlsZVJlcXVlc3RzLmFkZChyb29tKTtcbiAgICB0cnkge1xuICAgICAgY29uc3QgbmV4dDogQ2hhdFJvb21bJ29sZGVyRmlsZXMnXSA9IHt9O1xuICAgICAgY29uc3QgcGFnZXMgPSBhd2FpdCBQcm9taXNlLmFsbChcbiAgICAgICAgKFsnbWVkaWEnLCAnZmlsZXMnXSBhcyBjb25zdCkubWFwKGFzeW5jIChraW5kKSA9PiB7XG4gICAgICAgICAgY29uc3QgY3Vyc29yID0gcm9vbS5vbGRlckZpbGVzPy5ba2luZF07XG4gICAgICAgICAgaWYgKG9sZGVyICYmICFjdXJzb3IpIHJldHVybiBbXTtcbiAgICAgICAgICBjb25zdCBkYXRhID0gYXdhaXQgdGhpcy5hcGkucmVxdWVzdDx7XG4gICAgICAgICAgICBpdGVtczogeyBtZXNzYWdlSWQ6IHN0cmluZzsgZmlsZTogRmlsZUluZm8gfVtdO1xuICAgICAgICAgICAgcHJldmlvdXM/OiBzdHJpbmc7XG4gICAgICAgICAgfT4ocm91dGUocm9vbSkgKyAnL2F0dGFjaG1lbnRzP2tpbmQ9JyArIGtpbmQgKyAob2xkZXIgPyAnJnByZXZpb3VzPScgKyBlbmNvZGVVUklDb21wb25lbnQoY3Vyc29yISkgOiAnJykpO1xuICAgICAgICAgIG5leHRba2luZF0gPSBkYXRhLnByZXZpb3VzO1xuICAgICAgICAgIHJldHVybiBkYXRhLml0ZW1zXG4gICAgICAgICAgICAuZmlsdGVyKChpdGVtKSA9PiAhdGhpcy5pbmZvKHJvb20pLnJlbW92ZWQuaGFzKGl0ZW0ubWVzc2FnZUlkKSlcbiAgICAgICAgICAgIC5tYXAoKGl0ZW0pID0+IHRoaXMuYXR0YWNobWVudChyb29tLCBpdGVtLm1lc3NhZ2VJZCwgaXRlbS5maWxlKSk7XG4gICAgICAgIH0pXG4gICAgICApO1xuICAgICAgaWYgKHRoaXMuY3VycmVudCAhPT0gcm9vbSB8fCB0aGlzLmhpc3RvcnkuZ2V0KHJvb20pICE9PSBpbmZvKSByZXR1cm47XG4gICAgICByb29tLm9sZGVyRmlsZXMgPSBuZXh0O1xuICAgICAgcm9vbS5maWxlcyA9IFsuLi4ob2xkZXIgPyByb29tLmZpbGVzIHx8IFtdIDogW10pLCAuLi5wYWdlcy5mbGF0KCldO1xuICAgICAgdGhpcy5ob29rcy5lbWl0KCk7XG4gICAgfSBjYXRjaCAoZSkge1xuICAgICAgdGhpcy5lcnJvcihlKTtcbiAgICB9IGZpbmFsbHkge1xuICAgICAgdGhpcy5maWxlUmVxdWVzdHMuZGVsZXRlKHJvb20pO1xuICAgIH1cbiAgfVxuICBwcml2YXRlIGhpdHMoZGF0YTogSGl0cykge1xuICAgIHJldHVybiBkYXRhLnJlc3VsdHMubWFwKChtKSA9PiAoe1xuICAgICAgaWQ6IG0uaWQsXG4gICAgICBzZW50QXQ6IERhdGUucGFyc2UobS5zZW50QXQpLFxuICAgICAgc2VuZGVyOiAnJyxcbiAgICAgIHNlbmRlck5hbWU6IG0uc2VuZGVyTmFtZSxcbiAgICAgIHRleHQ6IHRoaXMuZGlzcGxheShtLnNuaXBwZXQpLFxuICAgIH0pKTtcbiAgfVxuICBwcml2YXRlIGFzeW5jIHBpbnMocm9vbTogQ2hhdFJvb20pIHtcbiAgICBjb25zdCBpbmZvID0gdGhpcy5pbmZvKHJvb20pO1xuICAgIGNvbnN0IGRhdGEgPSBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0PEhpdHM+KHJvdXRlKHJvb20pICsgJy9waW5zJyk7XG4gICAgaWYgKHRoaXMuaGlzdG9yeS5nZXQocm9vbSkgIT09IGluZm8gfHwgdGhpcy5jdXJyZW50ICE9PSByb29tKSByZXR1cm47XG4gICAgcm9vbS5waW5uZWRQcmV2aWV3ID0gdGhpcy5oaXRzKGRhdGEpLmZpbmQobSA9PiAhaW5mby5yZW1vdmVkLmhhcyhtLmlkKSk7XG4gICAgdGhpcy5ob29rcy5lbWl0KCk7XG4gIH1cbiAgYXN5bmMgc2VhcmNoKHJvb206IENoYXRSb29tLCBxdWVyeTogc3RyaW5nLCBwcmV2aW91cz86IHN0cmluZykge1xuICAgIGNvbnN0IHBhcmFtcyA9IG5ldyBVUkxTZWFyY2hQYXJhbXMoeyBxOiBxdWVyeSB9KTtcbiAgICBpZiAocHJldmlvdXMpIHBhcmFtcy5zZXQoJ3ByZXZpb3VzJywgcHJldmlvdXMpO1xuICAgIHRyeSB7XG4gICAgICBjb25zdCByZXNwb25zZSA9IGF3YWl0IHRoaXMuYXBpLnJlcXVlc3Q8SGl0cz4ocm91dGUocm9vbSkgKyAnL3NlYXJjaD8nICsgcGFyYW1zKTtcbiAgICAgIHJldHVybiB7IGl0ZW1zOiB0aGlzLmhpdHMocmVzcG9uc2UpLCBwcmV2aW91czogcmVzcG9uc2UucHJldmlvdXMgfTtcbiAgICB9IGNhdGNoIChlKSB7XG4gICAgICB0aGlzLmVycm9yKGUpO1xuICAgICAgcmV0dXJuIHsgaXRlbXM6IFtdLCBwcmV2aW91czogdW5kZWZpbmVkIH07XG4gICAgfVxuICB9XG4gIGFzeW5jIHBhZ2Uocm9vbTogQ2hhdFJvb20sIGFyb3VuZD86IHN0cmluZywgZGlyZWN0aW9uOiAnb2xkZXInIHwgJ25ld2VyJyB8ICdsYXRlc3QnID0gJ29sZGVyJykge1xuICAgIGNvbnN0IGluZm8gPSB0aGlzLmluZm8ocm9vbSk7XG4gICAgaWYgKHRoaXMuY3VycmVudCAhPT0gcm9vbSB8fCBpbmZvLnBhZ2luZykgcmV0dXJuO1xuICAgIGNvbnN0IHJlcGxhY2UgPSAhIWFyb3VuZCB8fCBkaXJlY3Rpb24gPT09ICdsYXRlc3QnO1xuICAgIGNvbnN0IG9sZGVyID0gZGlyZWN0aW9uID09PSAnb2xkZXInO1xuICAgIGNvbnN0IHBhcmFtcyA9IG5ldyBVUkxTZWFyY2hQYXJhbXMoeyBjb3VudDogJzMwJyB9KTtcbiAgICBpZiAoYXJvdW5kKSBwYXJhbXMuc2V0KCdhcm91bmRJZCcsIGFyb3VuZCk7XG4gICAgaWYgKCFyZXBsYWNlKSB7XG4gICAgICBpZiAoIShvbGRlciA/IHJvb20ubW9yZSA6IHJvb20ubmV3ZXIpKSByZXR1cm47XG4gICAgICBjb25zdCBjdXJzb3IgPSBvbGRlciA/IGluZm8ucHJldmlvdXMgOiBpbmZvLm5leHQ7XG4gICAgICBpZiAoY3Vyc29yKSBwYXJhbXMuc2V0KG9sZGVyID8gJ3ByZXZpb3VzJyA6ICduZXh0JywgY3Vyc29yKTtcbiAgICAgIGVsc2Uge1xuICAgICAgICBjb25zdCBlZGdlID0gcm9vbS5tZXNzYWdlc1tvbGRlciA/IDAgOiByb29tLm1lc3NhZ2VzLmxlbmd0aCAtIDFdO1xuICAgICAgICBpZiAoIWVkZ2UpIHJldHVybjtcbiAgICAgICAgcGFyYW1zLnNldCgnYXJvdW5kSWQnLCBlZGdlLmlkKTtcbiAgICAgIH1cbiAgICB9XG4gICAgaW5mby5wYWdpbmcgPSB0cnVlO1xuICAgIHRyeSB7XG4gICAgICBjb25zdCBwYWdlID0gYXdhaXQgdGhpcy5hcGkucmVxdWVzdDxQYWdlPihyb3V0ZShyb29tKSArICcvbWVzc2FnZXM/JyArIHBhcmFtcyk7XG4gICAgICBpZiAodGhpcy5jdXJyZW50ICE9PSByb29tIHx8IHRoaXMuaGlzdG9yeS5nZXQocm9vbSkgIT09IGluZm8pIHJldHVybjtcbiAgICAgIGlmIChyZXBsYWNlKSB7XG4gICAgICAgIHJvb20ubWVzc2FnZXMgPSBbXTtcbiAgICAgICAgaW5mby5zaW5jZSA9IHBhZ2Uuc3luY1NpbmNlO1xuICAgICAgfVxuICAgICAgaWYgKHJlcGxhY2UgfHwgb2xkZXIpIHtcbiAgICAgICAgaW5mby5wcmV2aW91cyA9IHBhZ2UuY3Vyc29yLnByZXZpb3VzO1xuICAgICAgICByb29tLm1vcmUgPSAhIWluZm8ucHJldmlvdXM7XG4gICAgICB9XG4gICAgICBpZiAocmVwbGFjZSB8fCAhb2xkZXIpIHtcbiAgICAgICAgaW5mby5uZXh0ID0gcGFnZS5jdXJzb3IubmV4dDtcbiAgICAgICAgcm9vbS5uZXdlciA9ICEhaW5mby5uZXh0O1xuICAgICAgfVxuICAgICAgdGhpcy5tZXJnZShyb29tLCBwYWdlLm1lc3NhZ2VzLCBbXSwgb2xkZXIgJiYgIXJlcGxhY2UgPyAnb2xkZXInIDogJ25ld2VyJyk7XG4gICAgICBpZiAoIXJvb20ubmV3ZXIgJiYgKHJlcGxhY2UgfHwgIW9sZGVyKSkgdGhpcy5zY2hlZHVsZVJvb20oKTtcbiAgICAgIHRoaXMuaG9va3MuZW1pdCgpO1xuICAgIH0gY2F0Y2ggKGUpIHtcbiAgICAgIGlmICh0aGlzLmN1cnJlbnQgPT09IHJvb20pIHRoaXMuZXJyb3IoZSk7XG4gICAgfSBmaW5hbGx5IHtcbiAgICAgIGluZm8ucGFnaW5nID0gZmFsc2U7XG4gICAgICBpZiAoaW5mby5kaXJ0eSAmJiB0aGlzLmN1cnJlbnQgPT09IHJvb20pIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgfVxuICB9XG4gIHByaXZhdGUgc2NoZWR1bGVSb29tKCkge1xuICAgIGlmICh0aGlzLnJvb21UaW1lciB8fCAhdGhpcy5jdXJyZW50IHx8IHRoaXMuYXBpLmNsb3NlZCkgcmV0dXJuO1xuICAgIHRoaXMucm9vbVRpbWVyID0gd2luZG93LnNldFRpbWVvdXQoXG4gICAgICAoKSA9PiB7XG4gICAgICAgIHRoaXMucm9vbVRpbWVyID0gdW5kZWZpbmVkO1xuICAgICAgICB2b2lkIHRoaXMuc3luYygpO1xuICAgICAgfSxcbiAgICAgIE1hdGgubWF4KDI1MCwgdGhpcy5yZWZyZXNoQWZ0ZXIgLSBEYXRlLm5vdygpKVxuICAgICk7XG4gIH1cbiAgcHJpdmF0ZSBhc3luYyBzeW5jKCkge1xuICAgIGNvbnN0IHJvb20gPSB0aGlzLmN1cnJlbnQ7XG4gICAgaWYgKCFyb29tKSByZXR1cm47XG4gICAgaWYgKERhdGUubm93KCkgPCB0aGlzLnJlZnJlc2hBZnRlcikgcmV0dXJuIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgY29uc3QgaW5mbyA9IHRoaXMuaW5mbyhyb29tKTtcbiAgICBpZiAoaW5mby5sb2FkaW5nIHx8IGluZm8ucGFnaW5nKSB7XG4gICAgICBpbmZvLmRpcnR5ID0gdHJ1ZTtcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgaW5mby5sb2FkaW5nID0gdHJ1ZTtcbiAgICBpbmZvLmRpcnR5ID0gZmFsc2U7XG4gICAgY29uc3Qgc2luY2UgPSBpbmZvLnNpbmNlO1xuICAgIHRyeSB7XG4gICAgICBjb25zdCBwYWdlID0gYXdhaXQgdGhpcy5hcGkucmVxdWVzdDxQYWdlPihcbiAgICAgICAgcm91dGUocm9vbSkgKyAoaW5mby5zaW5jZSA/ICcvdXBkYXRlP3NpbmNlPScgKyBlbmNvZGVVUklDb21wb25lbnQoaW5mby5zaW5jZSkgOiAnL21lc3NhZ2VzJylcbiAgICAgICk7XG4gICAgICBpZiAodGhpcy5jdXJyZW50ICE9PSByb29tIHx8IHRoaXMuaGlzdG9yeS5nZXQocm9vbSkgIT09IGluZm8pIHJldHVybjtcbiAgICAgIGlmIChpbmZvLnBhZ2luZyB8fCBzaW5jZSAhPT0gaW5mby5zaW5jZSkge1xuICAgICAgICBpbmZvLmRpcnR5ID0gdHJ1ZTtcbiAgICAgICAgcmV0dXJuO1xuICAgICAgfVxuICAgICAgaWYgKHBhZ2UucmVzZXQgJiYgIXJvb20ubmV3ZXIpIHtcbiAgICAgICAgcm9vbS5tZXNzYWdlcyA9IFtdO1xuICAgICAgICBpbmZvLnJlbW92ZWQuY2xlYXIoKTtcbiAgICAgIH1cbiAgICAgIGlmICghcm9vbS5uZXdlciAmJiAoIWluZm8uc2luY2UgfHwgcGFnZS5yZXNldCkpIHtcbiAgICAgICAgaW5mby5wcmV2aW91cyA9IHBhZ2UuY3Vyc29yLnByZXZpb3VzO1xuICAgICAgICByb29tLm1vcmUgPSAhIWluZm8ucHJldmlvdXM7XG4gICAgICB9XG4gICAgICBpbmZvLnNpbmNlID0gcGFnZS5zeW5jU2luY2U7XG4gICAgICB0aGlzLmxhc3RTeW5jID0gRGF0ZS5ub3coKTtcbiAgICAgIGluZm8uZ3VhcmQgPSBwYWdlLnJlYWRHdWFyZDtcbiAgICAgIHJvb20ucmVhZFBlbmRpbmcgPSAhIWluZm8uZ3VhcmQ7XG4gICAgICByb29tLmZpcnN0VW5yZWFkID0gcGFnZS5maXJzdFVucmVhZElkO1xuICAgICAgLy8gQW4gZWRpdCB0byBhIG11Y2ggb2xkZXIgbWVzc2FnZSBtdXN0IG5vdCBpbnRyb2R1Y2UgZ2FwcyBpbiB0aGlzIHBhZ2UuXG4gICAgICBjb25zdCBpZHMgPSBuZXcgU2V0KHJvb20ubWVzc2FnZXMubWFwKChtKSA9PiBtLmlkKSk7XG4gICAgICBjb25zdCBmaXJzdCA9IHJvb20ubWVzc2FnZXNbMF0/LnNlbnRBdCA/PyBJbmZpbml0eTtcbiAgICAgIGNvbnN0IHVwZGF0ZXMgPSAocGFnZS51cGRhdGVkIHx8IFtdKS5maWx0ZXIoKG0pID0+IGlkcy5oYXMobS5pZCkgfHwgRGF0ZS5wYXJzZShtLnNlbnRBdCkgPj0gZmlyc3QpO1xuICAgICAgdGhpcy5tZXJnZShyb29tLCBbLi4ucGFnZS5tZXNzYWdlcywgLi4udXBkYXRlc10sIHBhZ2UuZGVsZXRlZCk7XG4gICAgICB0aGlzLnVwZGF0ZVVucmVhZChyb29tLCBwYWdlLnJlYWRHdWFyZD8udW5yZWFkID8/IDApO1xuICAgICAgcm9vbS5mYWlsZWQgPSBmYWxzZTtcbiAgICB9IGNhdGNoIChlKSB7XG4gICAgICBpZiAodGhpcy5jdXJyZW50ID09PSByb29tICYmIHRoaXMuaGlzdG9yeS5nZXQocm9vbSkgPT09IGluZm8gJiYgIXRoaXMuYXBpLmNsb3NlZCkge1xuICAgICAgICBpZiAodGhyb3R0bGVkKGUpKSB7XG4gICAgICAgICAgdGhpcy5yZWZyZXNoQWZ0ZXIgPSBEYXRlLm5vdygpICsgZGVsYXlGb3IoZS5yZXRyeUFmdGVyKTtcbiAgICAgICAgICB0aGlzLnNjaGVkdWxlUm9vbSgpO1xuICAgICAgICAgIHJldHVybjtcbiAgICAgICAgfVxuICAgICAgICByb29tLmZhaWxlZCA9IHRydWU7XG4gICAgICAgIGlmIChyZXRyeWFibGUoZSkpIHRoaXMucmV0cnkoKTtcbiAgICAgICAgZWxzZSB0aGlzLnNjaGVkdWxlTGlzdCgpO1xuICAgICAgfVxuICAgIH0gZmluYWxseSB7XG4gICAgICBpbmZvLmxvYWRpbmcgPSBmYWxzZTtcbiAgICAgIGlmICh0aGlzLmhpc3RvcnkuZ2V0KHJvb20pID09PSBpbmZvKSB7XG4gICAgICAgIHJvb20ubG9hZGluZyA9ICFyb29tLm1lc3NhZ2VzLmxlbmd0aCAmJiBEYXRlLm5vdygpIDwgdGhpcy5yZWZyZXNoQWZ0ZXI7XG4gICAgICAgIHRoaXMuaG9va3MuZW1pdCh0cnVlKTtcbiAgICAgICAgaWYgKGluZm8uZGlydHkpIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgICB9XG4gICAgfVxuICB9XG4gIHByaXZhdGUgdXBkYXRlVW5yZWFkKHJvb206IENoYXRSb29tLCB1bnJlYWQ6IG51bWJlcikge1xuICAgIGlmIChyb29tLnVucmVhZCA9PT0gdW5yZWFkKSByZXR1cm47XG4gICAgcm9vbS51bnJlYWQgPSB1bnJlYWQ7XG4gICAgdGhpcy5zZXNzaW9uLnJvb21zID0gdGhpcy5zZXNzaW9uLnJvb21zLnNsaWNlKCk7XG4gIH1cbiAgYXN5bmMgcmVhZChyb29tOiBDaGF0Um9vbSkge1xuICAgIGNvbnN0IGluZm8gPSB0aGlzLmluZm8ocm9vbSk7XG4gICAgaWYgKCFpbmZvLmd1YXJkIHx8ICFyb29tLnJlYWRQZW5kaW5nIHx8IHJvb20ubmV3ZXIgfHwgaW5mby5wYWdpbmcgfHwgaW5mby5yZWFkaW5nIHx8IHRoaXMuY3VycmVudCAhPT0gcm9vbSlcbiAgICAgIHJldHVybjtcbiAgICBjb25zdCBndWFyZCA9IGluZm8uZ3VhcmQ7XG4gICAgaW5mby5yZWFkaW5nID0gdHJ1ZTtcbiAgICByb29tLnJlYWRQZW5kaW5nID0gZmFsc2U7XG4gICAgdHJ5IHtcbiAgICAgIGNvbnN0IHJlc3VsdCA9IGF3YWl0IHRoaXMuYXBpLnJlcXVlc3Q8eyB1bnJlYWQ6IG51bWJlciB9Pihyb3V0ZShyb29tKSArICcvcmVhZCcsIGd1YXJkKTtcbiAgICAgIGlmICh0aGlzLmhpc3RvcnkuZ2V0KHJvb20pICE9PSBpbmZvKSByZXR1cm47XG4gICAgICBpZiAoaW5mby5ndWFyZCA9PT0gZ3VhcmQpIHtcbiAgICAgICAgdGhpcy51cGRhdGVVbnJlYWQocm9vbSwgcmVzdWx0LnVucmVhZCk7XG4gICAgICAgIGluZm8uZ3VhcmQgPSB1bmRlZmluZWQ7XG4gICAgICB9XG4gICAgICBpZiAoZ3VhcmQudW5yZWFkKSB7XG4gICAgICAgIHRoaXMuaW5ib3gucmVmcmVzaCgpO1xuICAgICAgICB0aGlzLnRhYnM/LnBvc3RNZXNzYWdlKCdsaXN0Jyk7XG4gICAgICB9XG4gICAgfSBjYXRjaCAoZSkge1xuICAgICAgaWYgKHRoaXMuY3VycmVudCAhPT0gcm9vbSkgcmV0dXJuO1xuICAgICAgaWYgKGUgaW5zdGFuY2VvZiBBcGlFcnJvciAmJiBlLnN0YXR1cyA9PT0gNDA5KSB0aGlzLnNjaGVkdWxlUm9vbSgpO1xuICAgICAgZWxzZSBpZiAodGhyb3R0bGVkKGUpKSB7XG4gICAgICAgIHRoaXMucmVmcmVzaEFmdGVyID0gRGF0ZS5ub3coKSArIGRlbGF5Rm9yKGUucmV0cnlBZnRlcik7XG4gICAgICAgIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgICB9IGVsc2UgaWYgKHJldHJ5YWJsZShlKSkgdGhpcy5yZXRyeSgpO1xuICAgIH0gZmluYWxseSB7XG4gICAgICBpbmZvLnJlYWRpbmcgPSBmYWxzZTtcbiAgICAgIHRoaXMuaG9va3MuZW1pdCh0cnVlKTtcbiAgICB9XG4gIH1cblxuICBzZWxlY3Qocm9vbT86IENoYXRSb29tKSB7XG4gICAgaWYgKHRoaXMuY3VycmVudCA9PT0gcm9vbSAmJiB0aGlzLnNvdXJjZSAmJiAhcm9vbT8uZmFpbGVkKSByZXR1cm47XG4gICAgaWYgKHRoaXMuY3VycmVudCkge1xuICAgICAgY29uc3Qgb2xkID0gdGhpcy5jdXJyZW50O1xuICAgICAgdGhpcy50eXBpbmcob2xkLCBmYWxzZSk7XG4gICAgICBvbGQudHlwaW5nID0gdW5kZWZpbmVkO1xuICAgICAgaWYgKG9sZCAhPT0gcm9vbSkge1xuICAgICAgICAvLyBPbmx5IHRoZSBhY3RpdmUgY29udmVyc2F0aW9uIG5lZWRzIGEgd2luZG93LiBQcmV2aWV3cyBhbmQgZHJhZnRzIHN1cnZpdmUuXG4gICAgICAgIGNvbnN0IHJlY2VpcHQgPSB0aGlzLmluZm8ob2xkKS5yZWNlaXB0O1xuICAgICAgICB0aGlzLmhpc3Rvcnkuc2V0KG9sZCwgeyByZW1vdmVkOiBuZXcgU2V0KCksIHJlY2VpcHQgfSk7XG4gICAgICAgIE9iamVjdC5hc3NpZ24ob2xkLCB7XG4gICAgICAgICAgbWVzc2FnZXM6IFtdLFxuICAgICAgICAgIGZpbGVzOiB1bmRlZmluZWQsXG4gICAgICAgICAgb2xkZXJGaWxlczogdW5kZWZpbmVkLFxuICAgICAgICAgIG1vcmU6IGZhbHNlLFxuICAgICAgICAgIG5ld2VyOiBmYWxzZSxcbiAgICAgICAgICBmb2N1c01lc3NhZ2U6IHVuZGVmaW5lZCxcbiAgICAgICAgICByZWFkUGVuZGluZzogZmFsc2UsXG4gICAgICAgICAgZmlyc3RVbnJlYWQ6IHVuZGVmaW5lZCxcbiAgICAgICAgICBsb2FkaW5nOiBmYWxzZSxcbiAgICAgICAgfSk7XG4gICAgICB9XG4gICAgfVxuICAgIGNsZWFyVGltZW91dCh0aGlzLnR5cGluZ1RpbWVvdXQpO1xuICAgIGNsZWFyVGltZW91dCh0aGlzLnJvb21UaW1lcik7XG4gICAgdGhpcy5yb29tVGltZXIgPSB1bmRlZmluZWQ7XG4gICAgdGhpcy5jdXJyZW50ID0gcm9vbTtcbiAgICBpZiAobmF2aWdhdG9yLm9uTGluZSA9PT0gZmFsc2UgfHwgdGhpcy5yZXRyeVRpbWVyIHx8IHRoaXMucmVzdW1pbmcpIHtcbiAgICAgIGlmIChyb29tKSByb29tLmxvYWRpbmcgPSAhcm9vbS5tZXNzYWdlcy5sZW5ndGg7XG4gICAgICBpZiAobmF2aWdhdG9yLm9uTGluZSA9PT0gZmFsc2UpIHRoaXMucmV0cnkoKTtcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgaWYgKHJvb20pIHtcbiAgICAgIHJvb20ubG9hZGluZyA9ICFyb29tLm1lc3NhZ2VzLmxlbmd0aDtcbiAgICAgIHJvb20uZmFpbGVkID0gZmFsc2U7XG4gICAgICB0aGlzLmhvb2tzLmVtaXQoKTtcbiAgICAgIHZvaWQgdGhpcy5zeW5jKCk7XG4gICAgICB2b2lkIHRoaXMubWVtYmVycyhyb29tKTtcbiAgICAgIHZvaWQgdGhpcy5waW5zKHJvb20pLmNhdGNoKCgpID0+IHt9KTtcbiAgICB9XG4gICAgdGhpcy5saXN0ZW4oKTtcbiAgfVxuICBwcml2YXRlIHZpc2libGUgPSAoKSA9PiB7XG4gICAgaWYgKCFkb2N1bWVudC5oaWRkZW4pIHtcbiAgICAgIGlmICghdGhpcy5zb3VyY2UgfHwgRGF0ZS5ub3coKSAtIHRoaXMubGFzdEV2ZW50ID4gMzAwMDApIHtcbiAgICAgICAgdGhpcy5zb3VyY2U/LmNsb3NlKCk7XG4gICAgICAgIHRoaXMuc291cmNlID0gdW5kZWZpbmVkO1xuICAgICAgICB2b2lkIHRoaXMucmVzdW1lKCk7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICB0aGlzLnNjaGVkdWxlTGlzdCgpO1xuICAgICAgICB0aGlzLnNjaGVkdWxlUm9vbSgpO1xuICAgICAgICB0aGlzLmluYm94LnJlZnJlc2goKTtcbiAgICAgIH1cbiAgICB9XG4gIH07XG4gIHByaXZhdGUgcmVzdW1lID0gYXN5bmMgKCkgPT4ge1xuICAgIGlmICh0aGlzLmFwaS5jbG9zZWQgfHwgdGhpcy5yZXN1bWluZyB8fCAhbmF2aWdhdG9yLm9uTGluZSB8fCB0aGlzLnNvdXJjZSkgcmV0dXJuO1xuICAgIGNsZWFyVGltZW91dCh0aGlzLnJldHJ5VGltZXIpO1xuICAgIHRoaXMucmV0cnlUaW1lciA9IHVuZGVmaW5lZDtcbiAgICBpZiAodGhpcy5yZWNvbm5lY3RBZnRlciA+IERhdGUubm93KCkpIHJldHVybiB0aGlzLnJldHJ5KCk7XG4gICAgdGhpcy5yZXN1bWluZyA9IHRydWU7XG4gICAgdHJ5IHtcbiAgICAgIGNvbnN0IG1lID0gYXdhaXQgdGhpcy5hcGkuaWRlbnRpdHkoKTtcbiAgICAgIGlmICh0aGlzLmFwaS5jbG9zZWQpIHJldHVybjtcbiAgICAgIGlmIChtZS51c2VySWQgIT09IHRoaXMuc2Vzc2lvbi5zZWxmLmlkIHx8IG1lLm9yZ2FuaXphdGlvbklkICE9PSB0aGlzLnNlc3Npb24ub3JnYW5pemF0aW9uSWQpIHtcbiAgICAgICAgdGhpcy5ob29rcy5yZXZva2VkKCk7XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cbiAgICAgIHRoaXMuaW5ib3guY29uZmlndXJlKCEhbWUuY2FwYWJpbGl0aWVzPy5ub3RpZmljYXRpb25zLCBtZS5ub3RpZnkpO1xuICAgICAgaWYgKCF0aGlzLnNvdXJjZSkge1xuICAgICAgICBhd2FpdCBQcm9taXNlLmFsbChbdGhpcy5jb250YWN0cygpLCB0aGlzLmxpc3QoKV0pO1xuICAgICAgICBpZiAodGhpcy5hcGkuY2xvc2VkIHx8ICFuYXZpZ2F0b3Iub25MaW5lKSByZXR1cm47XG4gICAgICAgIHRoaXMuaHlkcmF0ZVBlZXJzKCk7XG4gICAgICAgIHRoaXMubGlzdGVuKHRydWUpO1xuICAgICAgfVxuICAgIH0gY2F0Y2ggKGUpIHtcbiAgICAgIGlmICh0aHJvdHRsZWQoZSkpIHRoaXMucmVjb25uZWN0QWZ0ZXIgPSBEYXRlLm5vdygpICsgZGVsYXlGb3IoZS5yZXRyeUFmdGVyKTtcbiAgICAgIHRoaXMucmV0cnkoKTtcbiAgICB9IGZpbmFsbHkge1xuICAgICAgdGhpcy5yZXN1bWluZyA9IGZhbHNlO1xuICAgIH1cbiAgfTtcbiAgcHJpdmF0ZSByZXRyeSA9ICgpID0+IHtcbiAgICBpZiAodGhpcy5hcGkuY2xvc2VkKSByZXR1cm47XG4gICAgY2xlYXJUaW1lb3V0KHRoaXMud2F0Y2hkb2cpO1xuICAgIHRoaXMuc291cmNlPy5jbG9zZSgpO1xuICAgIHRoaXMuc291cmNlID0gdW5kZWZpbmVkO1xuICAgIHRoaXMuaG9va3MuY29ubmVjdGVkKGZhbHNlKTtcbiAgICBpZiAobmF2aWdhdG9yLm9uTGluZSA9PT0gZmFsc2UpIHtcbiAgICAgIGNsZWFyVGltZW91dCh0aGlzLnJldHJ5VGltZXIpO1xuICAgICAgdGhpcy5yZXRyeVRpbWVyID0gdW5kZWZpbmVkO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBpZiAodGhpcy5yZXRyeVRpbWVyKSByZXR1cm47XG4gICAgdGhpcy5yZXRyeVRpbWVyID0gd2luZG93LnNldFRpbWVvdXQoXG4gICAgICB0aGlzLnJlc3VtZSxcbiAgICAgIE1hdGgubWF4KHRoaXMucmVjb25uZWN0QWZ0ZXIgLSBEYXRlLm5vdygpLCBNYXRoLm1pbigzMDAwMCwgODAwICogMiAqKiB0aGlzLnJldHJpZXMrKykpICsgTWF0aC5yYW5kb20oKSAqIDQwMFxuICAgICk7XG4gIH07XG4gIHByaXZhdGUgbGlzdGVuKHJlY292ZXJpbmcgPSBmYWxzZSkge1xuICAgIGlmICh0aGlzLmFwaS5jbG9zZWQpIHJldHVybjtcbiAgICBpZiAobmF2aWdhdG9yLm9uTGluZSA9PT0gZmFsc2UgfHwgRGF0ZS5ub3coKSA8IHRoaXMucmVjb25uZWN0QWZ0ZXIpIHJldHVybiB0aGlzLnJldHJ5KCk7XG4gICAgY2xlYXJUaW1lb3V0KHRoaXMucmV0cnlUaW1lcik7XG4gICAgdGhpcy5yZXRyeVRpbWVyID0gdW5kZWZpbmVkO1xuICAgIHRoaXMuc291cmNlPy5jbG9zZSgpO1xuICAgIHRoaXMubGFzdFJlYWR5ID0gMDtcbiAgICBjb25zdCByb29tID0gdGhpcy5jdXJyZW50O1xuICAgIGNvbnN0IHNvdXJjZSA9IHRoaXMuYXBpLmV2ZW50cyhyb29tPy5pZCwgKCkgPT4ge1xuICAgICAgaWYgKHRoaXMuc291cmNlID09PSBzb3VyY2UgJiYgIXRoaXMuYXBpLmNsb3NlZCkgdGhpcy5saXN0ZW4odHJ1ZSk7XG4gICAgfSk7XG4gICAgdGhpcy5zb3VyY2UgPSBzb3VyY2U7XG4gICAgLy8gVGhlIGhvc3Qgc2VuZHMgYSBub3RpZmljYXRpb24gY291bnQgZXZlcnkgZml2ZSBzZWNvbmRzLCBldmVuIGluIGEgcXVpZXQgcm9vbS5cbiAgICAvLyBBIHN1c3BlbmRlZCBvciBoYWxmLW9wZW4gY29ubmVjdGlvbiBtYXkgbmV2ZXIgZmlyZSBFdmVudFNvdXJjZS5vbmVycm9yLlxuICAgIGNsZWFyVGltZW91dCh0aGlzLndhdGNoZG9nKTtcbiAgICB0aGlzLmxhc3RFdmVudCA9IERhdGUubm93KCk7XG4gICAgY29uc3Qgd2F0Y2ggPSAoKSA9PiB7XG4gICAgICBpZiAodGhpcy5zb3VyY2UgIT09IHNvdXJjZSB8fCB0aGlzLmFwaS5jbG9zZWQpIHJldHVybjtcbiAgICAgIGNvbnN0IHdhaXQgPSAodGhpcy5sYXN0UmVhZHkgPyAzMDAwMCA6IDY1MDAwKSAtIChEYXRlLm5vdygpIC0gdGhpcy5sYXN0RXZlbnQpO1xuICAgICAgaWYgKHdhaXQgPD0gMCkgdGhpcy5yZXRyeSgpO1xuICAgICAgZWxzZSB0aGlzLndhdGNoZG9nID0gd2luZG93LnNldFRpbWVvdXQod2F0Y2gsIHdhaXQpO1xuICAgIH07XG4gICAgdGhpcy53YXRjaGRvZyA9IHdpbmRvdy5zZXRUaW1lb3V0KHdhdGNoLCAzMDAwMCk7XG4gICAgY29uc3Qgb24gPSA8VD4obmFtZTogc3RyaW5nLCBoYW5kbGVyOiAocGF5bG9hZDogVCkgPT4gdm9pZCkgPT4ge1xuICAgICAgaWYgKHNvdXJjZSBpbnN0YW5jZW9mIFJvb21Tb2NrZXQpIHtcbiAgICAgICAgc291cmNlLm9uPFQ+KG5hbWUsIGRhdGEgPT4ge1xuICAgICAgICAgIGlmICh0aGlzLnNvdXJjZSAhPT0gc291cmNlIHx8IHRoaXMuYXBpLmNsb3NlZCkgcmV0dXJuO1xuICAgICAgICAgIHRoaXMubGFzdEV2ZW50ID0gRGF0ZS5ub3coKTtcbiAgICAgICAgICBoYW5kbGVyKGRhdGEpO1xuICAgICAgICB9KTtcbiAgICAgICAgcmV0dXJuO1xuICAgICAgfVxuICAgICAgc291cmNlLmFkZEV2ZW50TGlzdGVuZXIobmFtZSwgKGV2ZW50OiBFdmVudCkgPT4ge1xuICAgICAgICBpZiAodGhpcy5zb3VyY2UgIT09IHNvdXJjZSB8fCB0aGlzLmFwaS5jbG9zZWQpIHJldHVybjtcbiAgICAgICAgbGV0IHBheWxvYWQ7XG4gICAgICAgIHRyeSB7XG4gICAgICAgICAgcGF5bG9hZCA9IEpTT04ucGFyc2UoKGV2ZW50IGFzIE1lc3NhZ2VFdmVudCkuZGF0YSB8fCAne30nKTtcbiAgICAgICAgfSBjYXRjaCB7XG4gICAgICAgICAgcmV0dXJuO1xuICAgICAgICB9XG4gICAgICAgIHRoaXMubGFzdEV2ZW50ID0gRGF0ZS5ub3coKTtcbiAgICAgICAgaGFuZGxlcihwYXlsb2FkKTtcbiAgICAgIH0pO1xuICAgIH07XG4gICAgb24oJ3JlYWR5JywgKCkgPT4ge1xuICAgICAgdGhpcy5yZXRyaWVzID0gMDtcbiAgICAgIHRoaXMuaW5ib3gucmVmcmVzaCgpO1xuICAgICAgdGhpcy5sYXN0UmVhZHkgPSBEYXRlLm5vdygpO1xuICAgICAgdGhpcy5ob29rcy5jb25uZWN0ZWQodHJ1ZSk7XG4gICAgICAvLyBSZWNvbmNpbGUgY2hhbmdlcyBiZXR3ZWVuIHRoZSBpbml0aWFsIEhUVFAgc25hcHNob3QgYW5kIHRoZSBsaXZlIHN1YnNjcmlwdGlvbi5cbiAgICAgIGlmIChyZWNvdmVyaW5nIHx8IERhdGUubm93KCkgLSB0aGlzLmxhc3RMaXN0ID4gMzAwMCkgdGhpcy5zY2hlZHVsZUxpc3QoKTtcbiAgICAgIGlmIChyZWNvdmVyaW5nICYmIHJvb20pIHtcbiAgICAgICAgdm9pZCB0aGlzLm1lbWJlcnMocm9vbSk7XG4gICAgICAgIHZvaWQgdGhpcy5waW5zKHJvb20pLmNhdGNoKCgpID0+IHt9KTtcbiAgICAgIH1cbiAgICAgIGlmIChyb29tKSB0aGlzLnNjaGVkdWxlUm9vbSgpO1xuICAgIH0pO1xuICAgIG9uKCdyZXZva2VkJywgKCkgPT4gdGhpcy5ob29rcy5yZXZva2VkKCkpO1xuICAgIG9uKCdyZWF1dGgnLCB0aGlzLnJldHJ5KTtcbiAgICBvbjx7IHJldHJ5QWZ0ZXI/OiBudW1iZXIgfT4oJ29mZmxpbmUnLCAoc3RhdGUpID0+IHtcbiAgICAgIGlmIChzdGF0ZT8ucmV0cnlBZnRlcikgdGhpcy5yZWNvbm5lY3RBZnRlciA9IERhdGUubm93KCkgKyBkZWxheUZvcihzdGF0ZS5yZXRyeUFmdGVyKTtcbiAgICAgIHRoaXMucmV0cnkoKTtcbiAgICB9KTtcbiAgICBvbignbGlzdCcsICgpID0+IHRoaXMuc2NoZWR1bGVMaXN0KCkpO1xuICAgIG9uPHsgdW5yZWFkOiBudW1iZXIgfT4oJ25vdGlmaWNhdGlvbnMnLCAoZGF0YSkgPT4ge1xuICAgICAgdGhpcy5pbmJveC5yZWZyZXNoKGRhdGEudW5yZWFkKTtcbiAgICAgIC8vIFJlY29uY2lsZSBlZGl0cyBmcm9tIG90aGVyIHdvcmtlcnMgZXZlbiBpZiBhbiB1cHN0cmVhbSBjaGFuZ2UgZXZlbnQgd2FzIGxvc3QuXG4gICAgICBpZiAocm9vbSAmJiAhZG9jdW1lbnQuaGlkZGVuICYmIERhdGUubm93KCkgLSB0aGlzLmxhc3RTeW5jID4gNDUwMDApIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgfSk7XG4gICAgb24oJ3Jvb20nLCAoKSA9PiB7XG4gICAgICB0aGlzLnNjaGVkdWxlUm9vbSgpO1xuICAgICAgdGhpcy5zY2hlZHVsZUxpc3QoKTtcbiAgICB9KTtcbiAgICBvbjxNZXNzYWdlPignbWVzc2FnZScsIChtKSA9PiB7XG4gICAgICBpZiAocm9vbSAmJiBtLnJvb21JZCA9PT0gcm9vbS5pZCAmJiBtLnNlbmRlcikge1xuICAgICAgICB0aGlzLm1lcmdlKHJvb20sIFttXSk7XG4gICAgICAgIGlmIChtLnR5cGUgPT09ICdtZXNzYWdlX3Bpbm5lZCcpIHZvaWQgdGhpcy5waW5zKHJvb20pLmNhdGNoKCgpID0+IHt9KTtcbiAgICAgICAgdGhpcy5ob29rcy5lbWl0KCk7XG4gICAgICB9XG4gICAgICB0aGlzLnNjaGVkdWxlUm9vbSgpO1xuICAgICAgdGhpcy5zY2hlZHVsZUxpc3QoKTtcbiAgICB9KTtcbiAgICBvbjx7IGlkOiBzdHJpbmcgfT4oJ3JlbW92ZWQnLCAoZGF0YSkgPT4ge1xuICAgICAgaWYgKHJvb20gJiYgZGF0YS5pZCkge1xuICAgICAgICB0aGlzLm1lcmdlKHJvb20sIFtdLCBbZGF0YS5pZF0pO1xuICAgICAgICB0aGlzLmhvb2tzLmVtaXQoKTtcbiAgICAgIH1cbiAgICAgIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgICB0aGlzLnNjaGVkdWxlTGlzdCgpO1xuICAgIH0pO1xuICAgIG9uPHsgcm9vbUlkOiBzdHJpbmc7IGFjdGl2ZTogYm9vbGVhbjsgbmFtZTogc3RyaW5nIH0+KCd0eXBpbmcnLCAoZGF0YSkgPT4ge1xuICAgICAgaWYgKCFyb29tIHx8IGRhdGEucm9vbUlkICE9PSByb29tLmlkIHx8ICFkYXRhLm5hbWUpIHJldHVybjtcbiAgICAgIGNvbnN0IHBlcnNvbiA9IHRoaXMucGVvcGxlLmdldCh1c2VySWQoZGF0YS5uYW1lKSk7XG4gICAgICBpZiAocGVyc29uPy5pZCA9PT0gdGhpcy5zZXNzaW9uLnNlbGYuaWQpIHJldHVybjtcbiAgICAgIGNsZWFyVGltZW91dCh0aGlzLnR5cGluZ1RpbWVvdXQpO1xuICAgICAgcm9vbS50eXBpbmcgPSBkYXRhLmFjdGl2ZSA/IHBlcnNvbj8ubmFtZSB8fCAn24zaqSDZhtmB2LEnIDogdW5kZWZpbmVkO1xuICAgICAgdGhpcy5ob29rcy5lbWl0KCk7XG4gICAgICBpZiAoZGF0YS5hY3RpdmUpXG4gICAgICAgIHRoaXMudHlwaW5nVGltZW91dCA9IHdpbmRvdy5zZXRUaW1lb3V0KCgpID0+IHtcbiAgICAgICAgICByb29tLnR5cGluZyA9IHVuZGVmaW5lZDtcbiAgICAgICAgICB0aGlzLmhvb2tzLmVtaXQoKTtcbiAgICAgICAgfSwgNTAwMCk7XG4gICAgfSk7XG4gICAgb248eyBpZDogc3RyaW5nOyBzdGF0dXM6IFByZXNlbmNlIH0+KCdwcmVzZW5jZScsICh7IGlkLCBzdGF0dXMgfSkgPT4ge1xuICAgICAgY29uc3QgcGVyc29uID0gdGhpcy5wZW9wbGUuZ2V0KGlkKTtcbiAgICAgIGlmIChwZXJzb24pIHBlcnNvbi5wcmVzZW5jZSA9IHN0YXR1cztcbiAgICAgIGNvbnN0IGRpcmVjdCA9IHRoaXMuZGlyZWN0LmdldChpZCk7XG4gICAgICBpZiAoZGlyZWN0KSBkaXJlY3QucHJlc2VuY2UgPSBzdGF0dXM7XG4gICAgICB0aGlzLmhvb2tzLmVtaXQoKTtcbiAgICB9KTtcbiAgICBvbjxSZWNlaXB0ICYgeyByb29tSWQ6IHN0cmluZyB9PigncmVjZWlwdCcsIChyZWNlaXB0KSA9PiB7XG4gICAgICBjb25zdCB0YXJnZXQgPSB0aGlzLnJvb21zLmdldChyZWNlaXB0LnJvb21JZCk7XG4gICAgICBpZiAodGFyZ2V0KSB7XG4gICAgICAgIHRoaXMucmVjZWlwdCh0YXJnZXQsIHJlY2VpcHQpO1xuICAgICAgICB0aGlzLmhvb2tzLmVtaXQoKTtcbiAgICAgIH1cbiAgICB9KTtcbiAgICBzb3VyY2Uub25lcnJvciA9ICgpID0+IHtcbiAgICAgIGlmICh0aGlzLnNvdXJjZSAhPT0gc291cmNlKSByZXR1cm47XG4gICAgICAvLyBBIGxvbmctbGl2ZWQgc3RyZWFtIGNhbiByb3RhdGUgZHVyaW5nIHJlbmV3YWwuIFJlY2hlY2sgaWRlbnRpdHkgYmVmb3JlIHJlc3VtaW5nLlxuICAgICAgaWYgKHRoaXMubGFzdFJlYWR5ICYmIERhdGUubm93KCkgLSB0aGlzLmxhc3RSZWFkeSA+PSA4MDAwMCAmJiBuYXZpZ2F0b3Iub25MaW5lKSB7XG4gICAgICAgIHRoaXMubGFzdFJlYWR5ID0gMDtcbiAgICAgICAgc291cmNlLmNsb3NlKCk7XG4gICAgICAgIHRoaXMuc291cmNlID0gdW5kZWZpbmVkO1xuICAgICAgICB0aGlzLnJlc3VtZSgpO1xuICAgICAgfSBlbHNlIHRoaXMucmV0cnkoKTtcbiAgICB9O1xuICB9XG4gIHR5cGluZyhyb29tOiBDaGF0Um9vbSwgYWN0aXZlOiBib29sZWFuKSB7XG4gICAgaWYgKHRoaXMuY3VycmVudCAhPT0gcm9vbSB8fCByb29tLnJlYWRPbmx5IHx8IHRoaXMuYXBpLmNsb3NlZCkgcmV0dXJuO1xuICAgIGNsZWFyVGltZW91dCh0aGlzLnR5cGluZ1RpbWVyKTtcbiAgICBpZiAoYWN0aXZlKSB0aGlzLnR5cGluZ1RpbWVyID0gd2luZG93LnNldFRpbWVvdXQoKCkgPT4gdGhpcy50eXBpbmcocm9vbSwgZmFsc2UpLCAyODAwKTtcbiAgICBpZiAoYWN0aXZlID8gRGF0ZS5ub3coKSAtIHRoaXMudHlwZWRBdCA8IDE4MDAgOiAhdGhpcy50eXBlZEF0KSByZXR1cm47XG4gICAgdGhpcy50eXBlZEF0ID0gYWN0aXZlID8gRGF0ZS5ub3coKSA6IDA7XG4gICAgdm9pZCB0aGlzLmFwaS5yZXF1ZXN0KHJvdXRlKHJvb20pICsgJy90eXBpbmcnLCB7IGFjdGl2ZSB9KS5jYXRjaCgoKSA9PiB7fSk7XG4gIH1cbiAgcHJpdmF0ZSBlcnJvcihlOiB1bmtub3duKSB7XG4gICAgaWYgKHRoaXMuYXBpLmNsb3NlZCkgcmV0dXJuO1xuICAgIGNvbnN0IHN0YXR1cyA9IGUgaW5zdGFuY2VvZiBBcGlFcnJvciA/IGUuc3RhdHVzIDogMDtcbiAgICB0aGlzLmhvb2tzLm5vdGljZShcbiAgICAgIHN0YXR1cyA9PT0gNDAzXG4gICAgICAgID8gJ9io2LHYp9uMINin24zZhiDaqdin2LEg2K/Ys9iq2LHYs9uMINmG2K/Yp9ix24zYry4nXG4gICAgICAgIDogc3RhdHVzID09PSA0MTNcbiAgICAgICAgICA/ICfYrdis2YUg2YHYp9uM2YQg2KjbjNi0INin2LIg2K3YryDZhdis2KfYsiDYp9iz2KouJ1xuICAgICAgICAgIDogc3RhdHVzID09PSA0MjlcbiAgICAgICAgICAgID8gZSBpbnN0YW5jZW9mIEFwaUVycm9yICYmIGUucmV0cnlBZnRlclxuICAgICAgICAgICAgICA/ICfZhNi32YHYp9mLICcgKyBlLnJldHJ5QWZ0ZXIudG9Mb2NhbGVTdHJpbmcoJ2ZhLUlSJykgKyAnINir2KfZhtuM2YfZlCDYr9uM2q/YsSDYr9mI2KjYp9ix2Ycg2KrZhNin2LQg2qnZhtuM2K8uJ1xuICAgICAgICAgICAgICA6ICfZhNi32YHYp9mLINqG2YbYryDZhNit2LjZhyDYqNi52K8g2K/ZiNio2KfYsdmHINiq2YTYp9i0INqp2YbbjNivLidcbiAgICAgICAgICAgIDogc3RhdHVzID09PSA0MTVcbiAgICAgICAgICAgICAgPyAn2YbZiNi5INmB2KfbjNmEINmF2KzYp9iyINmG24zYs9iqLidcbiAgICAgICAgICAgICAgOiBzdGF0dXMgPT09IDQwNFxuICAgICAgICAgICAgICAgID8gJ9in24zZhiDZhdmI2LHYryDYr9uM2q/YsSDYr9ixINiv2LPYqtix2LMg2YbbjNiz2KouJ1xuICAgICAgICAgICAgICAgIDogJ9i52YXZhNuM2KfYqiDYp9mG2KzYp9mFINmG2LTYry4g2K/ZiNio2KfYsdmHINiq2YTYp9i0INqp2YbbjNivLidcbiAgICApO1xuICAgIGlmIChzdGF0dXMgPT09IDQwMyB8fCBzdGF0dXMgPT09IDQwNCkgdGhpcy5zY2hlZHVsZUxpc3QoKTtcbiAgfVxuICBwcml2YXRlIGFzeW5jIHBlcmZvcm0odGFzazogKCkgPT4gUHJvbWlzZTx2b2lkPikge1xuICAgIHRyeSB7XG4gICAgICBhd2FpdCB0YXNrKCk7XG4gICAgICBpZiAodGhpcy5hcGkuY2xvc2VkKSByZXR1cm4gZmFsc2U7XG4gICAgICB0aGlzLmhvb2tzLmVtaXQodHJ1ZSk7XG4gICAgICB0aGlzLnNjaGVkdWxlTGlzdCgpO1xuICAgICAgcmV0dXJuIHRydWU7XG4gICAgfSBjYXRjaCAoZXJyb3IpIHtcbiAgICAgIHRoaXMuZXJyb3IoZXJyb3IpO1xuICAgICAgcmV0dXJuIGZhbHNlO1xuICAgIH1cbiAgfVxuICBwcmVzZW5jZShzdGF0dXM6IFByZXNlbmNlKSB7XG4gICAgcmV0dXJuIHRoaXMucGVyZm9ybShhc3luYyAoKSA9PiB7XG4gICAgICBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0KCcvcHJlc2VuY2UnLCB7IHN0YXR1cyB9KTtcbiAgICAgIHRoaXMuc2Vzc2lvbi5zZWxmLnByZXNlbmNlID0gc3RhdHVzO1xuICAgIH0pO1xuICB9XG4gIHNldHRpbmcocm9vbTogQ2hhdFJvb20sIG9wOiAndmlzaWJpbGl0eScgfCAnbXV0ZScpIHtcbiAgICByZXR1cm4gdGhpcy5wZXJmb3JtKGFzeW5jICgpID0+IHtcbiAgICAgIGNvbnN0IGFyY2hpdmUgPSBvcCA9PT0gJ3Zpc2liaWxpdHknO1xuICAgICAgY29uc3QgbmV4dCA9IGFyY2hpdmUgPyAhcm9vbS5hcmNoaXZlZCA6ICFyb29tLm11dGVkO1xuICAgICAgYXdhaXQgdGhpcy5hcGkucmVxdWVzdChyb3V0ZShyb29tKSArICcvJyArIG9wLCBhcmNoaXZlID8geyBvcGVuOiAhbmV4dCB9IDogeyBtdXRlZDogbmV4dCB9KTtcbiAgICAgIGlmIChhcmNoaXZlKSB7XG4gICAgICAgIHJvb20uYXJjaGl2ZWQgPSBuZXh0O1xuICAgICAgICB0aGlzLnNlc3Npb24ucm9vbXMgPSB0aGlzLnNlc3Npb24ucm9vbXMuc2xpY2UoKTtcbiAgICAgICAgaWYgKHRoaXMuY3VycmVudCA9PT0gcm9vbSkgdGhpcy5ob29rcy5yZW1vdmVkKCk7XG4gICAgICB9IGVsc2Ugcm9vbS5tdXRlZCA9IG5leHQ7XG4gICAgICB0aGlzLnRhYnM/LnBvc3RNZXNzYWdlKCdsaXN0Jyk7XG4gICAgfSk7XG4gIH1cbiAgcHJpdmF0ZSBrZXkoaW50ZW50OiBzdHJpbmcpIHtcbiAgICBjb25zdCB2YWx1ZSA9IHRoaXMua2V5cy5nZXQoaW50ZW50KSB8fCBjcnlwdG8ucmFuZG9tVVVJRCgpO1xuICAgIGlmICh0aGlzLmtleXMuc2l6ZSA+PSA2NCkgdGhpcy5rZXlzLmRlbGV0ZSh0aGlzLmtleXMua2V5cygpLm5leHQoKS52YWx1ZSk7XG4gICAgdGhpcy5rZXlzLnNldChpbnRlbnQsIHZhbHVlKTtcbiAgICByZXR1cm4gdmFsdWU7XG4gIH1cbiAgc2VuZChyb29tOiBDaGF0Um9vbSwgdGV4dDogc3RyaW5nLCBmaWxlczogRmlsZVtdLCByZXBseVRvSWQ/OiBzdHJpbmcpIHtcbiAgICByZXR1cm4gdGhpcy5wZXJmb3JtKGFzeW5jICgpID0+IHtcbiAgICAgIHRoaXMudHlwaW5nKHJvb20sIGZhbHNlKTtcbiAgICAgIHRleHQgPSB0aGlzLmVuY29kZShyb29tLCB0ZXh0KTtcbiAgICAgIGlmICghZmlsZXMubGVuZ3RoKSB7XG4gICAgICAgIGNvbnN0IGludGVudCA9IEpTT04uc3RyaW5naWZ5KFtyb29tLmlkLCB0ZXh0LCByZXBseVRvSWRdKTtcbiAgICAgICAgY29uc3QgZGF0YSA9IGF3YWl0IHRoaXMuYXBpLnJlcXVlc3Q8eyBtZXNzYWdlOiBNZXNzYWdlIH0+KHJvdXRlKHJvb20pICsgJy9tZXNzYWdlcycsIHtcbiAgICAgICAgICB0ZXh0LFxuICAgICAgICAgIHJlcGx5VG9JZCxcbiAgICAgICAgICBjbGllbnRNZXNzYWdlSWQ6IHRoaXMua2V5KGludGVudCksXG4gICAgICAgIH0pO1xuICAgICAgICB0aGlzLmtleXMuZGVsZXRlKGludGVudCk7XG4gICAgICAgIHRoaXMubWVyZ2Uocm9vbSwgW2RhdGEubWVzc2FnZV0pO1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgZm9yIChjb25zdCBbaW5kZXgsIGZpbGVdIG9mIGZpbGVzLmVudHJpZXMoKSkge1xuICAgICAgICAgIGNvbnN0IHBhdGggPSByb3V0ZShyb29tKSArICcvdXBsb2Fkcyc7XG4gICAgICAgICAgbGV0IHVwbG9hZCA9IHRoaXMudXBsb2Fkcy5nZXQoZmlsZSk7XG4gICAgICAgICAgaWYgKHVwbG9hZD8uZG9uZSkgY29udGludWU7XG4gICAgICAgICAgaWYgKCF1cGxvYWQpIHtcbiAgICAgICAgICAgIGNvbnN0IHJlc3VsdCA9IGF3YWl0IHRoaXMuYXBpLnJlcXVlc3Q8eyBmaWxlSWQ6IHN0cmluZyB9PihwYXRoLCBmaWxlKTtcbiAgICAgICAgICAgIHRoaXMudXBsb2Fkcy5zZXQoZmlsZSwgKHVwbG9hZCA9IHsgaWQ6IHJlc3VsdC5maWxlSWQgfSkpO1xuICAgICAgICAgIH1cbiAgICAgICAgICBjb25zdCB0YXJnZXQgPSBwYXRoICsgJy8nICsgc2VnbWVudCh1cGxvYWQuaWQpO1xuICAgICAgICAgIGNvbnN0IGRhdGEgPSBhd2FpdCB0aGlzLmFwaVxuICAgICAgICAgICAgLnJlcXVlc3Q8e1xuICAgICAgICAgICAgICBtZXNzYWdlOiBNZXNzYWdlO1xuICAgICAgICAgICAgfT4odGFyZ2V0LCB7IHRleHQ6IGluZGV4ID8gJycgOiB0ZXh0LCByZXBseVRvSWQ6IGluZGV4ID8gdW5kZWZpbmVkIDogcmVwbHlUb0lkIH0pXG4gICAgICAgICAgICAuY2F0Y2goYXN5bmMgKGUpID0+IHtcbiAgICAgICAgICAgICAgaWYgKCFyZXRyeWFibGUoZSkpIHRocm93IGU7XG4gICAgICAgICAgICAgIGNvbnN0IHN0YXR1cyA9IGF3YWl0IHRoaXMuYXBpLnJlcXVlc3Q8eyBtZXNzYWdlPzogTWVzc2FnZSB9Pih0YXJnZXQpO1xuICAgICAgICAgICAgICBpZiAoIXN0YXR1cy5tZXNzYWdlKSB0aHJvdyBlO1xuICAgICAgICAgICAgICByZXR1cm4geyBtZXNzYWdlOiBzdGF0dXMubWVzc2FnZSB9O1xuICAgICAgICAgICAgfSk7XG4gICAgICAgICAgdXBsb2FkLmRvbmUgPSB0cnVlO1xuICAgICAgICAgIHRoaXMubWVyZ2Uocm9vbSwgW2RhdGEubWVzc2FnZV0pO1xuICAgICAgICAgIHRoaXMuaG9va3MuZW1pdCgpO1xuICAgICAgICB9XG4gICAgICB9XG4gICAgICBpZiAocm9vbS5uZXdlciAmJiB0aGlzLmN1cnJlbnQgPT09IHJvb20pIGF3YWl0IHRoaXMucGFnZShyb29tLCB1bmRlZmluZWQsICdsYXRlc3QnKTtcbiAgICAgIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgfSk7XG4gIH1cbiAgYWN0aW9uKHJvb206IENoYXRSb29tLCBtOiBDaGF0TWVzc2FnZSwgYWN0aW9uOiAnZWRpdCcgfCAnZGVsZXRlJyB8ICdwaW4nIHwgJ3JlYWN0JywgdmFsdWUgPSAnJykge1xuICAgIHJldHVybiB0aGlzLnBlcmZvcm0oYXN5bmMgKCkgPT4ge1xuICAgICAgbGV0IHBhcmFtczogb2JqZWN0ID0ge307XG4gICAgICBpZiAoYWN0aW9uID09PSAnZWRpdCcpIHBhcmFtcyA9IHsgdGV4dDogdGhpcy5lbmNvZGUocm9vbSwgdmFsdWUpIH07XG4gICAgICBpZiAoYWN0aW9uID09PSAncGluJykgcGFyYW1zID0geyBwaW5uZWQ6ICFtLnBpbm5lZCB9O1xuICAgICAgaWYgKGFjdGlvbiA9PT0gJ3JlYWN0Jykge1xuICAgICAgICBjb25zdCBzeW1ib2wgPSBzeW1ib2xLZXkodmFsdWUpO1xuICAgICAgICBjb25zdCBleGlzdGluZyA9IE9iamVjdC5rZXlzKG0ucmVhY3Rpb25Db2RlcyB8fCB7fSkuZmluZCgoaykgPT4gc3ltYm9sS2V5KGspID09PSBzeW1ib2wpO1xuICAgICAgICBpZiAoIWV4aXN0aW5nICYmICF0aGlzLmVtb2ppQ29kZXMpIHtcbiAgICAgICAgICBjb25zdCBlbnRyaWVzID0gYXdhaXQgdGhpcy5hc3NldHMubGlzdCgpO1xuICAgICAgICAgIHRoaXMuZW1vamlDb2RlcyA9IG5ldyBNYXAoZW50cmllcy5tYXAoKGUpID0+IFtzeW1ib2xLZXkoZVsxXSksIGVbMl1dKSk7XG4gICAgICAgICAgdGhpcy5lbW9qaUNvZGVzLnNldCgn8J+RjScsICcrMScpO1xuICAgICAgICB9XG4gICAgICAgIGNvbnN0IGVtb2ppID0gZXhpc3RpbmcgPyBtLnJlYWN0aW9uQ29kZXM/LltleGlzdGluZ10gOiB0aGlzLmVtb2ppQ29kZXM/LmdldChzeW1ib2wpO1xuICAgICAgICBpZiAoIWVtb2ppKSB0aHJvdyBFcnJvcignTWlzc2luZyBlbW9qaScpO1xuICAgICAgICBwYXJhbXMgPSB7IGVtb2ppLCBzaG91bGRSZWFjdDogIWV4aXN0aW5nIHx8ICFtLnJlYWN0aW9ucz8uW2V4aXN0aW5nXT8uaW5jbHVkZXModGhpcy5zZXNzaW9uLnNlbGYuaWQpIH07XG4gICAgICB9XG4gICAgICBjb25zdCByZXN1bHQgPSBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0PHsgbWVzc2FnZT86IE1lc3NhZ2UgfT4ocm91dGUocm9vbSkgKyAnL2FjdGlvbnMnLCB7XG4gICAgICAgIGFjdGlvbixcbiAgICAgICAgbWVzc2FnZUlkOiBtLmlkLFxuICAgICAgICAuLi5wYXJhbXMsXG4gICAgICB9KTtcbiAgICAgIGlmIChhY3Rpb24gPT09ICdkZWxldGUnKSB0aGlzLm1lcmdlKHJvb20sIFtdLCBbbS5pZF0pO1xuICAgICAgZWxzZSBpZiAocmVzdWx0Lm1lc3NhZ2UpIHRoaXMubWVyZ2Uocm9vbSwgW3Jlc3VsdC5tZXNzYWdlXSk7XG4gICAgICBpZiAoYWN0aW9uID09PSAncGluJyB8fCBhY3Rpb24gPT09ICdkZWxldGUnKSB2b2lkIHRoaXMucGlucyhyb29tKS5jYXRjaCgoKSA9PiB7fSk7XG4gICAgICB0aGlzLnNjaGVkdWxlUm9vbSgpO1xuICAgIH0pO1xuICB9XG4gIGZvcndhcmQocm9vbTogQ2hhdFJvb20sIG1lc3NhZ2VzOiBDaGF0TWVzc2FnZVtdLCBkZXN0OiBDaGF0Um9vbSkge1xuICAgIHJldHVybiB0aGlzLnBlcmZvcm0oYXN5bmMgKCkgPT4ge1xuICAgICAgY29uc3Qga2V5cyA9IFtdO1xuICAgICAgZm9yIChjb25zdCBtIG9mIG1lc3NhZ2VzKSB7XG4gICAgICAgIGNvbnN0IGludGVudCA9IEpTT04uc3RyaW5naWZ5KFtyb29tLmlkLCBtLmlkLCBkZXN0LmlkLCAnZm9yd2FyZCddKTtcbiAgICAgICAgYXdhaXQgdGhpcy5hcGkucmVxdWVzdChyb3V0ZShyb29tKSArICcvZm9yd2FyZCcsIHtcbiAgICAgICAgICBtZXNzYWdlSWQ6IG0uaWQsXG4gICAgICAgICAgZGVzdGluYXRpb25JZDogZGVzdC5pZCxcbiAgICAgICAgICByZXF1ZXN0SWQ6IHRoaXMua2V5KGludGVudCksXG4gICAgICAgIH0pO1xuICAgICAgICBrZXlzLnB1c2goaW50ZW50KTtcbiAgICAgIH1cbiAgICAgIGZvciAoY29uc3Qga2V5IG9mIGtleXMpIHRoaXMua2V5cy5kZWxldGUoa2V5KTtcbiAgICB9KTtcbiAgfVxuICBjbG9zZSgpIHtcbiAgICB3aW5kb3cucmVtb3ZlRXZlbnRMaXN0ZW5lcignb25saW5lJywgdGhpcy5yZXN1bWUpO1xuICAgIHdpbmRvdy5yZW1vdmVFdmVudExpc3RlbmVyKCdvZmZsaW5lJywgdGhpcy5yZXRyeSk7XG4gICAgZG9jdW1lbnQucmVtb3ZlRXZlbnRMaXN0ZW5lcigndmlzaWJpbGl0eWNoYW5nZScsIHRoaXMudmlzaWJsZSk7XG4gICAgZm9yIChjb25zdCB0aW1lciBvZiBbdGhpcy5yb29tVGltZXIsIHRoaXMubGlzdFRpbWVyLCB0aGlzLnJldHJ5VGltZXIsIHRoaXMudHlwaW5nVGltZXIsIHRoaXMudHlwaW5nVGltZW91dCwgdGhpcy53YXRjaGRvZ10pXG4gICAgICBjbGVhclRpbWVvdXQodGltZXIpO1xuICAgIHRoaXMuc291cmNlPy5jbG9zZSgpO1xuICAgIHRoaXMudGFicz8uY2xvc2UoKTtcbiAgICB0aGlzLnRhYnMgPSB1bmRlZmluZWQ7XG4gICAgdGhpcy5hcGkuY2xvc2UoKTtcbiAgICB0aGlzLmN1cnJlbnQgPSB1bmRlZmluZWQ7XG4gICAgdGhpcy5rZXlzLmNsZWFyKCk7XG4gIH1cbn1cbiJdfQ==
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
        const source = (this.source = new EventSource(this.api.url('/conversations/events' + (room ? '?roomId=' + encodeURIComponent(room.id) : ''))));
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
            // Opening the room has already started a snapshot. Reconcile after
            // reconnect or a slow handshake, without duplicating every initial read.
            if (Date.now() - this.lastList > 3000)
                this.scheduleList();
            if (recovering && room) {
                void this.members(room);
                void this.pins(room).catch(() => { });
            }
            if (room && (recovering || (!this.info(room).loading && Date.now() - this.lastSync > 3000)))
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
            // The API intentionally rotates healthy streams after 85–95 seconds.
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
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoibGl2ZS1jaGF0LmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsiLi4vLi4vLi4vLi4vcHJvamVjdHMvY2hhdC9zcmMvbGliL2xpdmUtY2hhdC50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiQUFBQSxPQUFPLEVBQUUsU0FBUyxFQUFFLE1BQU0sY0FBYyxDQUFDO0FBVXpDLE9BQU8sRUFBRSxRQUFRLEVBQWdDLE9BQU8sRUFBMEIsS0FBSyxFQUFFLE9BQU8sRUFBRSxNQUFNLFlBQVksQ0FBQztBQXlCckgsTUFBTSxVQUFVLEdBQUcsRUFBRSxDQUFDO0FBQ3RCLE1BQU0sU0FBUyxHQUFHLENBQUMsS0FBYSxFQUFFLEVBQUUsQ0FBQyxLQUFLLENBQUMsT0FBTyxDQUFDLFNBQVMsRUFBRSxFQUFFLENBQUMsQ0FBQztBQUNsRSxNQUFNLEtBQUssR0FBeUIsQ0FBQyxNQUFNLEVBQUUsS0FBSyxFQUFFLFFBQVEsRUFBRSxRQUFRLEVBQUUsTUFBTSxFQUFFLE9BQU8sQ0FBQyxDQUFDO0FBQ3pGLE1BQU0sTUFBTSxHQUFHLENBQUMsQ0FBYyxFQUFFLENBQWMsRUFBRSxFQUFFLENBQUMsQ0FBQyxDQUFDLE1BQU0sR0FBRyxDQUFDLENBQUMsTUFBTSxJQUFJLENBQUMsQ0FBQyxFQUFFLENBQUMsYUFBYSxDQUFDLENBQUMsQ0FBQyxFQUFFLENBQUMsQ0FBQztBQUNuRyxNQUFNLE1BQU0sR0FBRyxDQUFDLElBQVksRUFBRSxFQUFFLENBQUMsSUFBSSxDQUFDLE9BQU8sQ0FBQyxNQUFNLEVBQUUsRUFBRSxDQUFDLENBQUM7QUFDMUQsTUFBTSxTQUFTLEdBQUcsQ0FBQyxDQUFVLEVBQWlCLEVBQUUsQ0FBQyxDQUFDLFlBQVksUUFBUSxJQUFJLENBQUMsQ0FBQyxNQUFNLEtBQUssR0FBRyxDQUFDO0FBQzNGLE1BQU0sUUFBUSxHQUFHLENBQUMsT0FBZSxFQUFFLEVBQUUsQ0FBQyxJQUFJLENBQUMsR0FBRyxDQUFDLElBQUksRUFBRSxJQUFJLENBQUMsR0FBRyxDQUFDLENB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S0FBSztRQUNILE1BQU0sQ0FBQyxtQkFBbUIsQ0FBQyxRQUFRLEVBQUUsSUFBSSxDQUFDLE1BQU0sQ0FBQyxDQUFDO1FBQ2xELE1BQU0sQ0FBQyxtQkFBbUIsQ0FBQyxTQUFTLEVBQUUsSUFBSSxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQ2xELFFBQVEsQ0FBQyxtQkFBbUIsQ0FBQyxrQkFBa0IsRUFBRSxJQUFJLENBQUMsT0FBTyxDQUFDLENBQUM7UUFDL0QsS0FBSyxNQUFNLEtBQUssSUFBSSxDQUFDLElBQUksQ0FBQyxTQUFTLEVBQUUsSUFBSSxDQUFDLFNBQVMsRUFBRSxJQUFJLENBQUMsVUFBVSxFQUFFLElBQUksQ0FBQyxXQUFXLEVBQUUsSUFBSSxDQUFDLGFBQWEsRUFBRSxJQUFJLENBQUMsUUFBUSxDQUFDO1lBQ3hILFlBQVksQ0FBQyxLQUFLLENBQUMsQ0FBQztRQUN0QixJQUFJLENBQUMsTUFBTSxFQUFFLEtBQUssRUFBRSxDQUFDO1FBQ3JCLElBQUksQ0FBQyxJQUFJLEVBQUUsS0FBSyxFQUFFLENBQUM7UUFDbkIsSUFBSSxDQUFDLElBQUksR0FBRyxTQUFTLENBQUM7UUFDdEIsSUFBSSxDQUFDLEdBQUcsQ0FBQyxLQUFLLEVBQUUsQ0FBQztRQUNqQixJQUFJLENBQUMsT0FBTyxHQUFHLFNBQVMsQ0FBQztRQUN6QixJQUFJLENBQUMsSUFBSSxDQUFDLEtBQUssRUFBRSxDQUFDO0lBQ3BCLENBQUM7Q0FDRiIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB7IExpdmVJbmJveCB9IGZyb20gJy4vbGl2ZS1pbmJveCc7XG5pbXBvcnQge1xuICBDaGF0Tm90aWZpY2F0aW9uU3RhdGUsXG4gIENoYXRBdHRhY2htZW50LFxuICBDaGF0TWVzc2FnZSxcbiAgQ2hhdFBlcnNvbixcbiAgQ2hhdFJvb20sXG4gIENoYXRTZXNzaW9uLFxuICBQcmVzZW5jZSxcbn0gZnJvbSAnLi9jaGF0Lm1vZGVscyc7XG5pbXBvcnQgeyBBcGlFcnJvciwgQ29udmVyc2F0aW9uLCBGaWxlSW5mbywgSGl0cywgTGl2ZUFwaSwgTWVzc2FnZSwgUGFnZSwgUmVjZWlwdCwgcm91dGUsIHNlZ21lbnQgfSBmcm9tICcuL2xpdmUtYXBpJztcbmltcG9ydCB7IEVtb2ppQXNzZXRzIH0gZnJvbSAnLi9lbW9qaSc7XG5cbmludGVyZmFjZSBIb29rcyB7XG4gIGVtaXQ6ICh1bnJlYWRDaGFuZ2VkPzogYm9vbGVhbikgPT4gdm9pZDtcbiAgbm90aWNlOiAobWVzc2FnZTogc3RyaW5nKSA9PiB2b2lkO1xuICBjb25uZWN0ZWQ6IChyZWFkeTogYm9vbGVhbikgPT4gdm9pZDtcbiAgaW5ib3g6IChzdGF0ZTogQ2hhdE5vdGlmaWNhdGlvblN0YXRlKSA9PiB2b2lkO1xuICByZXZva2VkOiAoKSA9PiB2b2lkO1xuICByZW1vdmVkOiAoKSA9PiB2b2lkO1xuICBmb3JnZXQ6IChyb29tOiBDaGF0Um9vbSkgPT4gdm9pZDtcbiAgZGVsZXRlZDogKHJvb206IENoYXRSb29tLCBpZDogc3RyaW5nKSA9PiB2b2lkO1xufVxuaW50ZXJmYWNlIEhpc3Rvcnkge1xuICBwcmV2aW91cz86IHN0cmluZztcbiAgbmV4dD86IHN0cmluZztcbiAgbG9hZGluZz86IGJvb2xlYW47XG4gIGRpcnR5PzogYm9vbGVhbjtcbiAgc2luY2U/OiBzdHJpbmc7XG4gIGd1YXJkPzogUGFnZVsncmVhZEd1YXJkJ107XG4gIHJlYWRpbmc/OiBib29sZWFuO1xuICBwYWdpbmc/OiBib29sZWFuO1xuICByZWNlaXB0PzogUmVjZWlwdDtcbiAgcmVtb3ZlZDogU2V0PHN0cmluZz47XG59XG5jb25zdCB3aW5kb3dTaXplID0gOTA7XG5jb25zdCBzeW1ib2xLZXkgPSAoZW1vamk6IHN0cmluZykgPT4gZW1vamkucmVwbGFjZSgvXFx1RkUwRi9nLCAnJyk7XG5jb25zdCB0b25lczogQ2hhdFBlcnNvblsndG9uZSddW10gPSBbJ3RlYWwnLCAnc2t5JywgJ29yYW5nZScsICdwdXJwbGUnLCAncm9zZScsICdncmVlbiddO1xuY29uc3QgYnlUaW1lID0gKGE6IENoYXRNZXNzYWdlLCBiOiBDaGF0TWVzc2FnZSkgPT4gYS5zZW50QXQgLSBiLnNlbnRBdCB8fCBhLmlkLmxvY2FsZUNvbXBhcmUoYi5pZCk7XG5jb25zdCB1c2VySWQgPSAobmFtZTogc3RyaW5nKSA9PiBuYW1lLnJlcGxhY2UoL15vYy0vLCAnJyk7XG5jb25zdCB0aHJvdHRsZWQgPSAoZTogdW5rbm93bik6IGUgaXMgQXBpRXJyb3IgPT4gZSBpbnN0YW5jZW9mIEFwaUVycm9yICYmIGUuc3RhdHVzID09PSA0Mjk7XG5jb25zdCBkZWxheUZvciA9IChzZWNvbmRzOiBudW1iZXIpID0+IE1hdGgubWluKDM2MDAsIE1hdGgubWF4KDEsIHNlY29uZHMgfHwgNSkpICogMTAwMDtcbmNvbnN0IHJldHJ5YWJsZSA9IChlOiB1bmtub3duKSA9PiAhKGUgaW5zdGFuY2VvZiBBcGlFcnJvcikgfHwgZS5zdGF0dXMgPj0gNTAwIHx8IGUuc3RhdHVzID09PSA0Mjk7XG5cbi8qKiBBbGwgc3RhdGUgaGVyZSBiZWxvbmdzIHRvIGV4YWN0bHkgb25lIHNlcnZlciBzZXNzaW9uLiBOZXZlciByZXVzZSBhY3Jvc3MgaG9zdCB1c2Vycy4gKi9cbmV4cG9ydCBjbGFzcyBMaXZlQ2hhdCB7XG4gIHByaXZhdGUgYXBpOiBMaXZlQXBpO1xuICBwcml2YXRlIHNlc3Npb24hOiBDaGF0U2Vzc2lvbjtcbiAgcHJpdmF0ZSBjdXJyZW50PzogQ2hhdFJvb207XG4gIHByaXZhdGUgaGlzdG9yeSA9IG5ldyBXZWFrTWFwPENoYXRSb29tLCBIaXN0b3J5PigpO1xuICBwcml2YXRlIHNvdXJjZT86IEV2ZW50U291cmNlO1xuICBwcml2YXRlIHRhYnM/OiBCcm9hZGNhc3RDaGFubmVsO1xuICBwcml2YXRlIHdhdGNoZG9nPzogbnVtYmVyO1xuICBwcml2YXRlIGxhc3RFdmVudCA9IDA7XG4gIHByaXZhdGUgcm9vbXMgPSBuZXcgTWFwPHN0cmluZywgQ2hhdFJvb20+KCk7XG4gIHByaXZhdGUgZGlyZWN0ID0gbmV3IE1hcDxzdHJpbmcsIENoYXRSb29tPigpO1xuICBwcml2YXRlIHJldHJpZXMgPSAwO1xuICBwcml2YXRlIHJldHJ5VGltZXI/OiBudW1iZXI7XG4gIHByaXZhdGUgbGlzdFRpbWVyPzogbnVtYmVyO1xuICBwcml2YXRlIHJvb21UaW1lcj86IG51bWJlcjtcbiAgcHJpdmF0ZSB0eXBpbmdUaW1lcj86IG51bWJlcjtcbiAgcHJpdmF0ZSB0eXBlZEF0ID0gMDtcbiAgcHJpdmF0ZSBsYXN0U3luYyA9IDA7XG4gIHByaXZhdGUgcmVmcmVzaEFmdGVyID0gMDtcbiAgcHJpdmF0ZSByZWNvbm5lY3RBZnRlciA9IDA7XG4gIHByaXZhdGUgbGFzdExpc3QgPSAwO1xuICByZWFkb25seSBpbmJveDogTGl2ZUluYm94O1xuICBwcml2YXRlIHJlc3VtaW5nID0gZmFsc2U7XG4gIHByaXZhdGUgbGFzdFJlYWR5ID0gMDtcbiAgcHJpdmF0ZSB0eXBpbmdUaW1lb3V0PzogbnVtYmVyO1xuICBwcml2YXRlIGxpc3RpbmcgPSBmYWxzZTtcbiAgcHJpdmF0ZSBsaXN0QWdhaW4gPSBmYWxzZTtcbiAgcHJpdmF0ZSBrZXlzID0gbmV3IE1hcDxzdHJpbmcsIHN0cmluZz4oKTtcbiAgcHJpdmF0ZSB1cGxvYWRzID0gbmV3IFdlYWtNYXA8RmlsZSwgeyBpZDogc3RyaW5nOyBkb25lPzogYm9vbGVhbiB9PigpO1xuICBwcml2YXRlIGVtb2ppQ29kZXM/OiBNYXA8c3RyaW5nLCBzdHJpbmc+O1xuXG4gIGNvbnN0cnVjdG9yKFxuICAgIGJhc2U6IHN0cmluZyxcbiAgICBwcml2YXRlIHBlb3BsZTogTWFwPHN0cmluZywgQ2hhdFBlcnNvbj4sXG4gICAgcHJpdmF0ZSBhc3NldHM6IEVtb2ppQXNzZXRzLFxuICAgIHByaXZhdGUgaG9va3M6IEhvb2tzXG4gICkge1xuICAgIHRoaXMuYXBpID0gbmV3IExpdmVBcGkoYmFzZSwgaG9va3MucmV2b2tlZCk7XG4gICAgdGhpcy5pbmJveCA9IG5ldyBMaXZlSW5ib3godGhpcy5hcGksIGhvb2tzLmluYm94KTtcbiAgfVxuICBhc3luYyBzdGFydChjb250ZXh0OiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+KSB7XG4gICAgY29uc3QgbWUgPSBhd2FpdCB0aGlzLmFwaS5zdGFydChjb250ZXh0KTtcbiAgICBjb25zdCBzZWxmOiBDaGF0UGVyc29uID0geyBpZDogbWUudXNlcklkLCBuYW1lOiBtZS5uYW1lLCBwcmVzZW5jZTogJ29ubGluZScsIHRvbmU6ICdibHVlJyB9O1xuICAgIHRoaXMucGVvcGxlLnNldChzZWxmLmlkLCBzZWxmKTtcbiAgICB0aGlzLnNlc3Npb24gPSB7XG4gICAgICBvcmdhbml6YXRpb25JZDogbWUub3JnYW5pemF0aW9uSWQsXG4gICAgICBzZWxmLFxuICAgICAgY29udGFjdHM6IFtdLFxuICAgICAgcm9vbXM6IFtdLFxuICAgICAgY2FwYWJpbGl0aWVzOiB7IGNhbGxzOiBmYWxzZSwgY3JlYXRlUm9vbXM6IGZhbHNlLCBub3RpZmljYXRpb25zOiAhIW1lLmNhcGFiaWxpdGllcz8ubm90aWZpY2F0aW9ucyB9LFxuICAgIH07XG4gICAgYXdhaXQgUHJvbWlzZS5hbGwoW3RoaXMuY29udGFjdHMoKSwgdGhpcy5saXN0KCldKTtcbiAgICB0aGlzLmh5ZHJhdGVQZWVycygpO1xuICAgIHRoaXMuaW5ib3guY29uZmlndXJlKCEhbWUuY2FwYWJpbGl0aWVzPy5ub3RpZmljYXRpb25zLCBtZS5ub3RpZnkpO1xuICAgIGlmICh0aGlzLmFwaS5jbG9zZWQpIHRocm93IEVycm9yKCdDbG9zZWQnKTtcbiAgICAvLyBPbmx5IGludmFsaWRhdGUgY2FjaGVkIHN0YXRlLiBFYWNoIHRhYiByZS1yZWFkcyB0aHJvdWdoIGl0cyBvd24gYXV0aG9yaXplZCBzZXNzaW9uLlxuICAgIGlmICh3aW5kb3cuQnJvYWRjYXN0Q2hhbm5lbCkge1xuICAgICAgdHJ5IHtcbiAgICAgICAgdGhpcy50YWJzID0gbmV3IEJyb2FkY2FzdENoYW5uZWwoJ2d0YWxrLWNoYXQ6JyArIEpTT04uc3RyaW5naWZ5KFttZS5vcmdhbml6YXRpb25JZCwgbWUudXNlcklkXSkpO1xuICAgICAgICB0aGlzLnRhYnMub25tZXNzYWdlID0gKHsgZGF0YSB9KSA9PiB7XG4gICAgICAgICAgaWYgKGRhdGEgIT09ICdsaXN0JyB8fCB0aGlzLmFwaS5jbG9zZWQgfHwgIW5hdmlnYXRvci5vbkxpbmUpIHJldHVybjtcbiAgICAgICAgICB0aGlzLnNjaGVkdWxlTGlzdCgpO1xuICAgICAgICB9O1xuICAgICAgfSBjYXRjaCB7XG4gICAgICAgIC8vIFN0b3JhZ2UtcmVzdHJpY3RlZCBob3N0cyBjYW4gcmVseSBvbiBzdHJlYW0gZXZlbnRzIGFuZCB2aXNpYmlsaXR5IHJlZnJlc2hlcy5cbiAgICAgIH1cbiAgICB9XG4gICAgd2luZG93LmFkZEV2ZW50TGlzdGVuZXIoJ29ubGluZScsIHRoaXMucmVzdW1lKTtcbiAgICB3aW5kb3cuYWRkRXZlbnRMaXN0ZW5lcignb2ZmbGluZScsIHRoaXMucmV0cnkpO1xuICAgIGRvY3VtZW50LmFkZEV2ZW50TGlzdGVuZXIoJ3Zpc2liaWxpdHljaGFuZ2UnLCB0aGlzLnZpc2libGUpO1xuICAgIHJldHVybiB0aGlzLnNlc3Npb247XG4gIH1cbiAgcHJpdmF0ZSBhc3luYyBjb250YWN0cygpIHtcbiAgICBjb25zdCB7IGNvbnRhY3RzIH0gPSBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0PHtcbiAgICAgIGNvbnRhY3RzOiB7IHVzZXJJZDogc3RyaW5nOyBuYW1lOiBzdHJpbmc7IGRlcGFydG1lbnQ/OiBzdHJpbmcgfVtdO1xuICAgIH0+KCcvY29udGFjdHMnKTtcbiAgICBjb25zdCBhY3RpdmUgPSBuZXcgU2V0KFt0aGlzLnNlc3Npb24uc2VsZi5pZF0pO1xuICAgIHRoaXMuc2Vzc2lvbi5jb250YWN0cyA9IGNvbnRhY3RzLm1hcCgoeyB1c2VySWQ6IGlkLCBuYW1lLCBkZXBhcnRtZW50IH0sIGkpID0+IHtcbiAgICAgIGFjdGl2ZS5hZGQoaWQpO1xuICAgICAgY29uc3QgcGVyc29uID0gT2JqZWN0LmFzc2lnbih0aGlzLnBlb3BsZS5nZXQoaWQpIHx8IHsgaWQsIG5hbWUgfSwge1xuICAgICAgICBuYW1lLCBkZXNjcmlwdGlvbjogZGVwYXJ0bWVudCwgdG9uZTogdG9uZXNbaSAlIHRvbmVzLmxlbmd0aF0sXG4gICAgICB9KTtcbiAgICAgIHRoaXMucGVvcGxlLnNldChpZCwgcGVyc29uKTtcbiAgICAgIHJldHVybiBwZXJzb247XG4gICAgfSk7XG4gICAgZm9yIChjb25zdCBpZCBvZiB0aGlzLnBlb3BsZS5rZXlzKCkpIGlmICghYWN0aXZlLmhhcyhpZCkpIHRoaXMucGVvcGxlLmRlbGV0ZShpZCk7XG4gIH1cbiAgcm9vbUJ5SWQoaWQ6IHN0cmluZykge1xuICAgIHJldHVybiB0aGlzLnJvb21zLmdldChpZCk7XG4gIH1cbiAgZGlyZWN0Um9vbShpZDogc3RyaW5nKSB7XG4gICAgcmV0dXJuIHRoaXMuZGlyZWN0LmdldChpZCk7XG4gIH1cbiAgcHJpdmF0ZSBoeWRyYXRlUGVlcnMoKSB7XG4gICAgZm9yIChjb25zdCBbaWQsIHJvb21dIG9mIHRoaXMuZGlyZWN0KSB7XG4gICAgICBjb25zdCBwZWVyID0gdGhpcy5wZW9wbGUuZ2V0KGlkKTtcbiAgICAgIGlmIChwZWVyKSB7XG4gICAgICAgIHBlZXIucHJlc2VuY2UgPSByb29tLnByZXNlbmNlO1xuICAgICAgICByb29tLnRvbmUgPSBwZWVyLnRvbmU7XG4gICAgICB9XG4gICAgfVxuICB9XG4gIGFzeW5jIHJlc29sdmUoa2luZDogJ2RpcmVjdCcgfCAnZ3JvdXAnIHwgJ2NoYW5uZWwnLCBleHRlcm5hbElkOiBzdHJpbmcpIHtcbiAgICB0cnkge1xuICAgICAgY29uc3QgeyByb29tSWQgfSA9IGF3YWl0IHRoaXMuYXBpLnJlcXVlc3Q8eyByb29tSWQ6IHN0cmluZyB9PignL3Jlc29sdmUnLCB7IGtpbmQsIGV4dGVybmFsSWQgfSk7XG4gICAgICBpZiAoIXRoaXMucm9vbXMuaGFzKHJvb21JZCkpIGF3YWl0IHRoaXMubGlzdCgpO1xuICAgICAgcmV0dXJuIHRoaXMucm9vbXMuZ2V0KHJvb21JZCk/LmtpbmQgPT09IGtpbmQgPyByb29tSWQgOiB1bmRlZmluZWQ7XG4gICAgfSBjYXRjaCAoZSkge1xuICAgICAgdGhpcy5lcnJvcihlKTtcbiAgICAgIHJldHVybiB1bmRlZmluZWQ7XG4gICAgfVxuICB9XG4gIHByaXZhdGUgaW5mbyhyb29tOiBDaGF0Um9vbSkge1xuICAgIGxldCBoID0gdGhpcy5oaXN0b3J5LmdldChyb29tKTtcbiAgICBpZiAoIWgpIHRoaXMuaGlzdG9yeS5zZXQocm9vbSwgKGggPSB7IHJlbW92ZWQ6IG5ldyBTZXQoKSB9KSk7XG4gICAgcmV0dXJuIGg7XG4gIH1cbiAgcHJpdmF0ZSBhc3luYyBsaXN0KCkge1xuICAgIGlmICh0aGlzLmxpc3RpbmcpIHtcbiAgICAgIHRoaXMubGlzdEFnYWluID0gdHJ1ZTtcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgdGhpcy5saXN0aW5nID0gdHJ1ZTtcbiAgICB0cnkge1xuICAgICAgY29uc3QgZGF0YSA9IGF3YWl0IHRoaXMuYXBpLnJlcXVlc3Q8eyBjb252ZXJzYXRpb25zOiBDb252ZXJzYXRpb25bXSB9PignL2NvbnZlcnNhdGlvbnMnKTtcbiAgICAgIHRoaXMubGFzdExpc3QgPSBEYXRlLm5vdygpO1xuICAgICAgY29uc3Qgb2xkID0gdGhpcy5yb29tcztcbiAgICAgIGNvbnN0IG5leHQgPSBuZXcgTWFwPHN0cmluZywgQ2hhdFJvb20+KCk7XG4gICAgICBjb25zdCBkaXJlY3QgPSBuZXcgTWFwPHN0cmluZywgQ2hhdFJvb20+KCk7XG4gICAgICB0aGlzLnNlc3Npb24ucm9vbXMgPSBkYXRhLmNvbnZlcnNhdGlvbnNcbiAgICAgICAgLnNvcnQoKGEsIGIpID0+IERhdGUucGFyc2UoYi5hY3Rpdml0eUF0KSAtIERhdGUucGFyc2UoYS5hY3Rpdml0eUF0KSlcbiAgICAgICAgLm1hcCgoaXRlbSkgPT4ge1xuICAgICAgICAgIGNvbnN0IHsgaWQsIGtpbmQsIHBlZXJJZCwgbGFzdE1lc3NhZ2U6IGxhc3QsIHBlZXJSZWFkVGhyb3VnaCB9ID0gaXRlbTtcbiAgICAgICAgICBzZWdtZW50KGlkKTtcbiAgICAgICAgICBjb25zdCByb29tOiBDaGF0Um9vbSA9IG9sZC5nZXQoaWQpIHx8IHsgaWQsIGtpbmQsIG5hbWU6IGl0ZW0udGl0bGUsIG1lbWJlcnM6IFtdLCBtZXNzYWdlczogW10gfTtcbiAgICAgICAgICBuZXh0LnNldChpZCwgcm9vbSk7XG4gICAgICAgICAgY29uc3QgcGVlciA9IHBlZXJJZCA/IHRoaXMucGVvcGxlLmdldChwZWVySWQpIDogdW5kZWZpbmVkO1xuICAgICAgICAgIGlmIChraW5kID09PSAnZGlyZWN0JyAmJiBwZWVySWQpIHtcbiAgICAgICAgICAgIHJvb20ubWVtYmVycyA9IFt0aGlzLnNlc3Npb24uc2VsZi5pZCwgcGVlcklkXTtcbiAgICAgICAgICAgIGRpcmVjdC5zZXQocGVlcklkLCByb29tKTtcbiAgICAgICAgICB9XG4gICAgICAgICAgLy8gQSBkaXJlY3Qgcm9vbSB3aXRob3V0IGFuIHVwbG9hZGVkIHBpY3R1cmUgcmV0dXJucyBhbiBcIk9cIiBnZW5lcmF0ZWRcbiAgICAgICAgICAvLyBmcm9tIHRoZSBpbnRlcm5hbCBvYy0gdXNlcm5hbWUuIFNob3cgdGhlIGNvbnRhY3QncyBpbml0aWFscyBpbnN0ZWFkLlxuICAgICAgICAgIGNvbnN0IGF2YXRhciA9IGl0ZW0uaGFzQXZhdGFyICYmIGtpbmQgIT09ICdkaXJlY3QnID8gdGhpcy5hcGkudXJsKHJvdXRlKHJvb20pICsgJy9hdmF0YXInKSA6IHVuZGVmaW5lZDtcbiAgICAgICAgICBpZiAocGVlcikgT2JqZWN0LmFzc2lnbihwZWVyLCB7IHByZXNlbmNlOiBpdGVtLnByZXNlbmNlLCBhdmF0YXIgfSk7XG4gICAgICAgICAgT2JqZWN0LmFzc2lnbihyb29tLCB7XG4gICAgICAgICAgICBuYW1lOiBpdGVtLnRpdGxlLFxuICAgICAgICAgICAgZGVzY3JpcHRpb246IGl0ZW0uZGVzY3JpcHRpb24sXG4gICAgICAgICAgICBhdmF0YXIsXG4gICAgICAgICAgICB0b25lOiBwZWVyPy50b25lIHx8IChraW5kID09PSAnZ3JvdXAnID8gJ3RlYWwnIDogJ3B1cnBsZScpLFxuICAgICAgICAgICAgbXV0ZWQ6IGl0ZW0ubXV0ZWQsXG4gICAgICAgICAgICBhcmNoaXZlZDogIWl0ZW0ub3BlbixcbiAgICAgICAgICAgIHJlYWRPbmx5OiBpdGVtLnJlYWRPbmx5IHx8IGl0ZW0uYmxvY2tlZCB8fCBpdGVtLmVuY3J5cHRlZCB8fCBpdGVtLmFyY2hpdmVkLFxuICAgICAgICAgICAgdW5yZWFkOiBpdGVtLnVucmVhZCxcbiAgICAgICAgICAgIHByZXNlbmNlOiBpdGVtLnByZXNlbmNlLFxuICAgICAgICAgIH0pO1xuICAgICAgICAgIHRoaXMucmVjZWlwdChyb29tLCBwZWVyUmVhZFRocm91Z2gpO1xuICAgICAgICAgIHJvb20ucHJldmlldyA9IGxhc3RcbiAgICAgICAgICAgID8ge1xuICAgICAgICAgICAgICAgIGlkOiBsYXN0LmlkLFxuICAgICAgICAgICAgICAgIHRleHQ6IHRoaXMuZGlzcGxheShsYXN0LnRleHQpIHx8IChsYXN0Lmhhc0F0dGFjaG1lbnRzID8gJ9m+24zZiNiz2KonIDogJycpLFxuICAgICAgICAgICAgICAgIHNlbmRlcjogbGFzdC5pc093biA/IHRoaXMuc2Vzc2lvbi5zZWxmLmlkIDogcGVlcklkIHx8ICcnLFxuICAgICAgICAgICAgICAgIHNlbnRBdDogRGF0ZS5wYXJzZShsYXN0LnNlbnRBdCksXG4gICAgICAgICAgICAgICAgcmVhZDogdGhpcy5zZWVuKHJvb20sIERhdGUucGFyc2UobGFzdC5zZW50QXQpLCBsYXN0LmlkKSxcbiAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgOiB1bmRlZmluZWQ7XG4gICAgICAgICAgaWYgKFxuICAgICAgICAgICAgcm9vbSA9PT0gdGhpcy5jdXJyZW50ICYmXG4gICAgICAgICAgICAhcm9vbS5uZXdlciAmJlxuICAgICAgICAgICAgcm9vbS51bnJlYWQgJiZcbiAgICAgICAgICAgICF0aGlzLmluZm8ocm9vbSkuZ3VhcmQgJiZcbiAgICAgICAgICAgICF0aGlzLmluZm8ocm9vbSkubG9hZGluZ1xuICAgICAgICAgIClcbiAgICAgICAgICAgIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgICAgICAgcmV0dXJuIHJvb207XG4gICAgICAgIH0pO1xuICAgICAgdGhpcy5yb29tcyA9IG5leHQ7XG4gICAgICB0aGlzLmRpcmVjdCA9IGRpcmVjdDtcbiAgICAgIGZvciAoY29uc3QgW2lkLCByb29tXSBvZiBvbGQpIGlmICghbmV4dC5oYXMoaWQpKSB0aGlzLmhvb2tzLmZvcmdldChyb29tKTtcbiAgICAgIGlmICh0aGlzLmN1cnJlbnQgJiYgIW5leHQuaGFzKHRoaXMuY3VycmVudC5pZCkpIHRoaXMuaG9va3MucmVtb3ZlZCgpO1xuICAgICAgdGhpcy5ob29rcy5lbWl0KHRydWUpO1xuICAgIH0gZmluYWxseSB7XG4gICAgICB0aGlzLmxpc3RpbmcgPSBmYWxzZTtcbiAgICAgIGlmICh0aGlzLmxpc3RBZ2Fpbikge1xuICAgICAgICB0aGlzLmxpc3RBZ2FpbiA9IGZhbHNlO1xuICAgICAgICB0aGlzLnNjaGVkdWxlTGlzdCgpO1xuICAgICAgfVxuICAgIH1cbiAgfVxuICBwcml2YXRlIHNjaGVkdWxlTGlzdCgpIHtcbiAgICBpZiAodGhpcy5saXN0VGltZXIgfHwgdGhpcy5hcGkuY2xvc2VkKSByZXR1cm47XG4gICAgdGhpcy5saXN0VGltZXIgPSB3aW5kb3cuc2V0VGltZW91dChcbiAgICAgICgpID0+IHtcbiAgICAgICAgdGhpcy5saXN0VGltZXIgPSB1bmRlZmluZWQ7XG4gICAgICAgIGlmIChEYXRlLm5vdygpIDwgdGhpcy5yZWZyZXNoQWZ0ZXIpIHJldHVybiB0aGlzLnNjaGVkdWxlTGlzdCgpO1xuICAgICAgICB2b2lkIHRoaXMubGlzdCgpLmNhdGNoKChlKSA9PiB7XG4gICAgICAgICAgaWYgKHRocm90dGxlZChlKSkge1xuICAgICAgICAgICAgdGhpcy5yZWZyZXNoQWZ0ZXIgPSBEYXRlLm5vdygpICsgZGVsYXlGb3IoZS5yZXRyeUFmdGVyKTtcbiAgICAgICAgICAgIHRoaXMuc2NoZWR1bGVMaXN0KCk7XG4gICAgICAgICAgfSBlbHNlIHRoaXMucmV0cnkoKTtcbiAgICAgICAgfSk7XG4gICAgICB9LFxuICAgICAgTWF0aC5tYXgoMzAwLCB0aGlzLnJlZnJlc2hBZnRlciAtIERhdGUubm93KCkpXG4gICAgKTtcbiAgfVxuICBwcml2YXRlIHNlZW4ocm9vbTogQ2hhdFJvb20sIHRpbWU6IG51bWJlciwgaWQ6IHN0cmluZykge1xuICAgIGNvbnN0IHIgPSB0aGlzLmluZm8ocm9vbSkucmVjZWlwdDtcbiAgICByZXR1cm4gISFyICYmIChEYXRlLnBhcnNlKHIudHMpID4gdGltZSB8fCAoRGF0ZS5wYXJzZShyLnRzKSA9PT0gdGltZSAmJiByLmlkID49IGlkKSk7XG4gIH1cbiAgcHJpdmF0ZSByZWNlaXB0KHJvb206IENoYXRSb29tLCByPzogUmVjZWlwdCkge1xuICAgIGlmICghcikgcmV0dXJuO1xuICAgIHRoaXMuaW5mbyhyb29tKS5yZWNlaXB0ID0gcjtcbiAgICBmb3IgKGNvbnN0IG0gb2Ygcm9vbS5tZXNzYWdlcykgaWYgKG0uc2VuZGVyID09PSB0aGlzLnNlc3Npb24uc2VsZi5pZCkgbS5yZWFkID0gdGhpcy5zZWVuKHJvb20sIG0uc2VudEF0LCBtLmlkKTtcbiAgICBpZiAocm9vbS5wcmV2aWV3KSByb29tLnByZXZpZXcucmVhZCA9IHRoaXMuc2Vlbihyb29tLCByb29tLnByZXZpZXcuc2VudEF0LCByb29tLnByZXZpZXcuaWQpO1xuICB9XG4gIHByaXZhdGUgZGlzcGxheSh0ZXh0OiBzdHJpbmcpIHtcbiAgICByZXR1cm4gKHRleHQgfHwgJycpLnJlcGxhY2UoXG4gICAgICAvKEA/KW9jLShbYS1mMC05XXszMn0pXFxiL2csXG4gICAgICAoXywgcHJlZml4LCBpZCkgPT4gcHJlZml4ICsgKHRoaXMucGVvcGxlLmdldChpZCk/Lm5hbWUgfHwgJ9qp2KfYsdio2LEnKVxuICAgICk7XG4gIH1cbiAgcHJpdmF0ZSBlbmNvZGUocm9vbTogQ2hhdFJvb20sIHRleHQ6IHN0cmluZykge1xuICAgIGlmICghdGV4dC5pbmNsdWRlcygnQCcpKSByZXR1cm4gdGV4dC50cmltKCk7XG4gICAgY29uc3QgbWVudGlvbnMgPSByb29tLm1lbWJlcnNcbiAgICAgIC5tYXAoKGlkKSA9PiB0aGlzLnBlb3BsZS5nZXQoaWQpKVxuICAgICAgLmZpbHRlcigocCk6IHAgaXMgQ2hhdFBlcnNvbiA9PiAhIXApXG4gICAgICAuc29ydCgoYSwgYikgPT4gYi5uYW1lLmxlbmd0aCAtIGEubmFtZS5sZW5ndGgpO1xuICAgIGZvciAoY29uc3QgcGVyc29uIG9mIG1lbnRpb25zKSB7XG4gICAgICBpZiAodGV4dC5pbmNsdWRlcygnQCcgKyBwZXJzb24ubmFtZSkpIHRleHQgPSB0ZXh0LnNwbGl0KCdAJyArIHBlcnNvbi5uYW1lKS5qb2luKCdAb2MtJyArIHBlcnNvbi5pZCk7XG4gICAgfVxuICAgIHJldHVybiB0ZXh0LnRyaW0oKTtcbiAgfVxuICBwcml2YXRlIGF0dGFjaG1lbnQocm9vbTogQ2hhdFJvb20sIG1lc3NhZ2VJZDogc3RyaW5nLCBmaWxlOiBGaWxlSW5mbyk6IENoYXRBdHRhY2htZW50IHtcbiAgICBjb25zdCBwYXRoID1cbiAgICAgIHJvdXRlKHJvb20pICsgJy9tZXNzYWdlcy8nICsgc2VnbWVudChtZXNzYWdlSWQpICsgJy9maWxlcy8nICsgc2VnbWVudChmaWxlLmlkKTtcbiAgICByZXR1cm4ge1xuICAgICAgbmFtZTogZmlsZS5uYW1lLFxuICAgICAgc2l6ZTogZmlsZS5zaXplLFxuICAgICAgdHlwZTogZmlsZS50eXBlLFxuICAgICAgdXJsOiB0aGlzLmFwaS51cmwocGF0aCkgKyAoZmlsZS5tZWRpYSA9PT0gJ2ZpbGUnID8gJz9kb3dubG9hZD0xJyA6ICcnKSxcbiAgICB9O1xuICB9XG4gIHByaXZhdGUgbWVyZ2UoXG4gICAgcm9vbTogQ2hhdFJvb20sXG4gICAgcm93czogTWVzc2FnZVtdLFxuICAgIGRlbGV0ZWQ6IHN0cmluZ1tdID0gW10sXG4gICAgZGlyZWN0aW9uOiAnb2xkZXInIHwgJ25ld2VyJyB8ICdsaXZlJyA9ICdsaXZlJ1xuICApIHtcbiAgICBpZiAocm9vbSAhPT0gdGhpcy5jdXJyZW50KSByZXR1cm47XG4gICAgY29uc3QgaW5mbyA9IHRoaXMuaW5mbyhyb29tKTtcbiAgICBpZiAoIXJvd3MubGVuZ3RoICYmICFkZWxldGVkLmxlbmd0aCkgcmV0dXJuO1xuICAgIGNvbnN0IGl0ZW1zID0gbmV3IE1hcChyb29tLm1lc3NhZ2VzLm1hcCgobSkgPT4gW20uaWQsIG1dKSk7XG4gICAgZm9yIChjb25zdCBpZCBvZiBkZWxldGVkKSB7XG4gICAgICBjb25zdCBvbGQgPSBpdGVtcy5nZXQoaWQpO1xuICAgICAgaWYgKG9sZD8uYXR0YWNobWVudHM/Lmxlbmd0aClcbiAgICAgICAgcm9vbS5maWxlcyA9IHJvb20uZmlsZXM/LmZpbHRlcigoZikgPT4gIW9sZC5hdHRhY2htZW50cyEuc29tZSgoaXRlbSkgPT4gaXRlbS51cmwgPT09IGYudXJsKSk7XG4gICAgICBpdGVtcy5kZWxldGUoaWQpO1xuICAgICAgaW5mby5yZW1vdmVkLmFkZChpZCk7XG4gICAgICBpZiAoaW5mby5yZW1vdmVkLnNpemUgPiAyMDApIGluZm8ucmVtb3ZlZC5kZWxldGUoaW5mby5yZW1vdmVkLnZhbHVlcygpLm5leHQoKS52YWx1ZSk7XG4gICAgICBpZiAocm9vbS5waW5uZWRQcmV2aWV3Py5pZCA9PT0gaWQpIHJvb20ucGlubmVkUHJldmlldyA9IHVuZGVmaW5lZDtcbiAgICAgIHRoaXMuaG9va3MuZGVsZXRlZChyb29tLCBpZCk7XG4gICAgfVxuICAgIGZvciAoY29uc3QgbSBvZiByb3dzKSB7XG4gICAgICBpZiAobS5yb29tSWQgIT09IHJvb20uaWQgfHwgaW5mby5yZW1vdmVkLmhhcyhtLmlkKSkgY29udGludWU7XG4gICAgICBpZiAobS5zeXN0ZW1FdmVudCAmJiBtLnR5cGUgPT09ICdtZXNzYWdlX3Bpbm5lZCcpIGNvbnRpbnVlO1xuICAgICAgY29uc3QgcHJldmlvdXMgPSBpdGVtcy5nZXQobS5pZCk7XG4gICAgICAvLyBLZWVwIG9sZCB3aW5kb3dzIGNvbnRpZ3VvdXMgZXZlbiBhcyB0aGUgbGFzdCBwYWdlIHJlY2VpdmVzIG5ldyBtZXNzYWdlcy5cbiAgICAgIGlmICghcHJldmlvdXMgJiYgZGlyZWN0aW9uID09PSAnbGl2ZScgJiYgcm9vbS5uZXdlcikgY29udGludWU7XG4gICAgICBpZiAocHJldmlvdXM/LnVwZGF0ZWRBdCAmJiBwcmV2aW91cy51cGRhdGVkQXQgPiBEYXRlLnBhcnNlKG0udXBkYXRlZEF0KSkgY29udGludWU7XG4gICAgICBpZiAoIXRoaXMucGVvcGxlLmhhcyhtLnNlbmRlci5pZCkpIHRoaXMucGVvcGxlLnNldChtLnNlbmRlci5pZCwgbS5zZW5kZXIpO1xuICAgICAgY29uc3QgcSA9IG0ucXVvdGVzPy5bMF07XG4gICAgICBjb25zdCBtZXNzYWdlOiBDaGF0TWVzc2FnZSA9IHtcbiAgICAgICAgaWQ6IG0uaWQsXG4gICAgICAgIHRleHQ6IHRoaXMuZGlzcGxheShtLnRleHQpLFxuICAgICAgICBzZW50QXQ6IERhdGUucGFyc2UobS5zZW50QXQpLFxuICAgICAgICB1cGRhdGVkQXQ6IERhdGUucGFyc2UobS51cGRhdGVkQXQpLFxuICAgICAgICBzZW5kZXI6IG0uc2VuZGVyLmlkLFxuICAgICAgICBlZGl0ZWQ6ICEhbS5lZGl0ZWRBdCxcbiAgICAgICAgZm9yd2FyZGVkRnJvbTogbS5mb3J3YXJkZWQ/LmF1dGhvcixcbiAgICAgICAgcGlubmVkOiBtLnBpbm5lZCxcbiAgICAgICAgcmVhZDogdGhpcy5zZWVuKHJvb20sIERhdGUucGFyc2UobS5zZW50QXQpLCBtLmlkKSxcbiAgICAgICAgYXR0YWNobWVudHM6IG0uYXR0YWNobWVudHM/Lm1hcCgoZmlsZSkgPT4gdGhpcy5hdHRhY2htZW50KHJvb20sIG0uaWQsIGZpbGUpKSxcbiAgICAgICAgcmVwbHlUbzogcT8ubWVzc2FnZUlkLFxuICAgICAgICBxdW90ZTogcVxuICAgICAgICAgID8ge1xuICAgICAgICAgICAgICBpZDogcS5tZXNzYWdlSWQsXG4gICAgICAgICAgICAgIHNlbmRlcjogdXNlcklkKHEubmFtZSksXG4gICAgICAgICAgICAgIHNlbnRBdDogRGF0ZS5wYXJzZShxLnNlbnRBdCksXG4gICAgICAgICAgICAgIHRleHQ6IHRoaXMuZGlzcGxheShxLnRleHQgfHwgcS5hdHRhY2htZW50TmFtZSB8fCAnJyksXG4gICAgICAgICAgICB9XG4gICAgICAgICAgOiB1bmRlZmluZWQsXG4gICAgICAgIHJlYWN0aW9uczogT2JqZWN0LmNyZWF0ZShudWxsKSxcbiAgICAgICAgcmVhY3Rpb25Db2RlczogT2JqZWN0LmNyZWF0ZShudWxsKSxcbiAgICAgICAgcmVhY3Rpb25Db3VudHM6IE9iamVjdC5jcmVhdGUobnVsbCksXG4gICAgICB9O1xuICAgICAgZm9yIChjb25zdCByZWFjdGlvbiBvZiBtLnJlYWN0aW9ucyB8fCBbXSkge1xuICAgICAgICBjb25zdCBlbW9qaSA9IHJlYWN0aW9uLnN5bWJvbCB8fCByZWFjdGlvbi5lbW9qaTtcbiAgICAgICAgY29uc3QgaWRzID0gcmVhY3Rpb24ubmFtZXMubWFwKHVzZXJJZCk7XG4gICAgICAgIGlmIChyZWFjdGlvbi5yZWFjdGVkICYmICFpZHMuaW5jbHVkZXModGhpcy5zZXNzaW9uLnNlbGYuaWQpKSBpZHMucHVzaCh0aGlzLnNlc3Npb24uc2VsZi5pZCk7XG4gICAgICAgIG1lc3NhZ2UucmVhY3Rpb25zIVtlbW9qaV0gPSBpZHM7XG4gICAgICAgIG1lc3NhZ2UucmVhY3Rpb25Db2RlcyFbZW1vamldID0gcmVhY3Rpb24uZW1vamk7XG4gICAgICAgIG1lc3NhZ2UucmVhY3Rpb25Db3VudHMhW2Vtb2ppXSA9IHJlYWN0aW9uLmNvdW50O1xuICAgICAgfVxuICAgICAgaWYgKCFtLnBpbm5lZCAmJiByb29tLnBpbm5lZFByZXZpZXc/LmlkID09PSBtLmlkKSByb29tLnBpbm5lZFByZXZpZXcgPSB1bmRlZmluZWQ7XG4gICAgICBpdGVtcy5zZXQobS5pZCwgcHJldmlvdXMgPyBPYmplY3QuYXNzaWduKHByZXZpb3VzLCBtZXNzYWdlKSA6IG1lc3NhZ2UpO1xuICAgIH1cbiAgICBmb3IgKGNvbnN0IHJvdyBvZiBpdGVtcy52YWx1ZXMoKSkgaWYgKHJvdy5yZXBseVRvICYmIGluZm8ucmVtb3ZlZC5oYXMocm93LnJlcGx5VG8pKSByb3cucXVvdGUgPSB1bmRlZmluZWQ7XG4gICAgcm9vbS5tZXNzYWdlcyA9IFsuLi5pdGVtcy52YWx1ZXMoKV0uc29ydChieVRpbWUpO1xuICAgIGlmIChyb29tLm1lc3NhZ2VzLmxlbmd0aCA+IHdpbmRvd1NpemUpIHtcbiAgICAgIC8vIEEgc2VydmVyIGN1cnNvciBwb2ludHMgb3V0c2lkZSB0aGUgZm9ybWVyIHBhZ2UuIFJlLWFuY2hvciBhdCB0aGVcbiAgICAgIC8vIHJldGFpbmVkIGVkZ2Ugb24gcmV2ZXJzYWwgaW5zdGVhZCBvZiBza2lwcGluZyBkaXNjYXJkZWQgbWVzc2FnZXMuXG4gICAgICBpZiAoZGlyZWN0aW9uID09PSAnb2xkZXInKSB7XG4gICAgICAgIHJvb20ubWVzc2FnZXMubGVuZ3RoID0gd2luZG93U2l6ZTtcbiAgICAgICAgcm9vbS5uZXdlciA9IHRydWU7XG4gICAgICAgIGluZm8ubmV4dCA9IHVuZGVmaW5lZDtcbiAgICAgIH0gZWxzZSB7XG4gICAgICAgIHJvb20ubWVzc2FnZXMgPSByb29tLm1lc3NhZ2VzLnNsaWNlKC13aW5kb3dTaXplKTtcbiAgICAgICAgcm9vbS5tb3JlID0gdHJ1ZTtcbiAgICAgICAgaW5mby5wcmV2aW91cyA9IHVuZGVmaW5lZDtcbiAgICAgIH1cbiAgICB9XG4gIH1cbiAgcHJpdmF0ZSBtZW1iZXJSZXF1ZXN0cyA9IG5ldyBXZWFrU2V0PENoYXRSb29tPigpO1xuICBwcml2YXRlIGZpbGVSZXF1ZXN0cyA9IG5ldyBXZWFrU2V0PENoYXRSb29tPigpO1xuICBhc3luYyBtZW1iZXJzKHJvb206IENoYXRSb29tLCBvZmZzZXQgPSAwKSB7XG4gICAgaWYgKHJvb20ua2luZCA9PT0gJ2RpcmVjdCcgfHwgdGhpcy5tZW1iZXJSZXF1ZXN0cy5oYXMocm9vbSkpIHJldHVybjtcbiAgICB0aGlzLm1lbWJlclJlcXVlc3RzLmFkZChyb29tKTtcbiAgICB0cnkge1xuICAgICAgY29uc3QgZGF0YSA9IGF3YWl0IHRoaXMuYXBpLnJlcXVlc3Q8eyBpdGVtczogQ2hhdFBlcnNvbltdOyBuZXh0T2Zmc2V0OiBudW1iZXIgfCBudWxsOyB0b3RhbDogbnVtYmVyIH0+KFxuICAgICAgICByb3V0ZShyb29tKSArICcvbWVtYmVycz9vZmZzZXQ9JyArIG9mZnNldFxuICAgICAgKTtcbiAgICAgIGlmICh0aGlzLmN1cnJlbnQgIT09IHJvb20gfHwgdGhpcy5yb29tcy5nZXQocm9vbS5pZCkgIT09IHJvb20pIHJldHVybjtcbiAgICAgIGNvbnN0IGlkcyA9IG5ldyBTZXQob2Zmc2V0ID8gcm9vbS5tZW1iZXJzIDogW10pO1xuICAgICAgZm9yIChjb25zdCB7IGlkLCBuYW1lLCBwcmVzZW5jZSB9IG9mIGRhdGEuaXRlbXMpIHtcbiAgICAgICAgY29uc3QgcGVyc29uID0gdGhpcy5wZW9wbGUuZ2V0KGlkKSB8fCB7IGlkLCBuYW1lIH07XG4gICAgICAgIHRoaXMucGVvcGxlLnNldChpZCwgT2JqZWN0LmFzc2lnbihwZXJzb24sIHsgbmFtZSwgcHJlc2VuY2UgfSkpO1xuICAgICAgICBpZHMuYWRkKGlkKTtcbiAgICAgIH1cbiAgICAgIHJvb20ubWVtYmVyQ291bnQgPSBkYXRhLnRvdGFsO1xuICAgICAgcm9vbS5tZW1iZXJzID0gWy4uLmlkc107XG4gICAgICByb29tLm5leHRNZW1iZXIgPSBkYXRhLm5leHRPZmZzZXQgJiYgZGF0YS5uZXh0T2Zmc2V0ID4gb2Zmc2V0ID8gZGF0YS5uZXh0T2Zmc2V0IDogdW5kZWZpbmVkO1xuICAgICAgdGhpcy5ob29rcy5lbWl0KCk7XG4gICAgfSBjYXRjaCAoZSkge1xuICAgICAgdGhpcy5lcnJvcihlKTtcbiAgICB9IGZpbmFsbHkge1xuICAgICAgdGhpcy5tZW1iZXJSZXF1ZXN0cy5kZWxldGUocm9vbSk7XG4gICAgfVxuICB9XG4gIGFzeW5jIGZpbGVzKHJvb206IENoYXRSb29tLCBvbGRlciA9IGZhbHNlKSB7XG4gICAgaWYgKHRoaXMuZmlsZVJlcXVlc3RzLmhhcyhyb29tKSkgcmV0dXJuO1xuICAgIGNvbnN0IGluZm8gPSB0aGlzLmluZm8ocm9vbSk7XG4gICAgdGhpcy5maWxlUmVxdWVzdHMuYWRkKHJvb20pO1xuICAgIHRyeSB7XG4gICAgICBjb25zdCBuZXh0OiBDaGF0Um9vbVsnb2xkZXJGaWxlcyddID0ge307XG4gICAgICBjb25zdCBwYWdlcyA9IGF3YWl0IFByb21pc2UuYWxsKFxuICAgICAgICAoWydtZWRpYScsICdmaWxlcyddIGFzIGNvbnN0KS5tYXAoYXN5bmMgKGtpbmQpID0+IHtcbiAgICAgICAgICBjb25zdCBjdXJzb3IgPSByb29tLm9sZGVyRmlsZXM/LltraW5kXTtcbiAgICAgICAgICBpZiAob2xkZXIgJiYgIWN1cnNvcikgcmV0dXJuIFtdO1xuICAgICAgICAgIGNvbnN0IGRhdGEgPSBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0PHtcbiAgICAgICAgICAgIGl0ZW1zOiB7IG1lc3NhZ2VJZDogc3RyaW5nOyBmaWxlOiBGaWxlSW5mbyB9W107XG4gICAgICAgICAgICBwcmV2aW91cz86IHN0cmluZztcbiAgICAgICAgICB9Pihyb3V0ZShyb29tKSArICcvYXR0YWNobWVudHM/a2luZD0nICsga2luZCArIChvbGRlciA/ICcmcHJldmlvdXM9JyArIGVuY29kZVVSSUNvbXBvbmVudChjdXJzb3IhKSA6ICcnKSk7XG4gICAgICAgICAgbmV4dFtraW5kXSA9IGRhdGEucHJldmlvdXM7XG4gICAgICAgICAgcmV0dXJuIGRhdGEuaXRlbXNcbiAgICAgICAgICAgIC5maWx0ZXIoKGl0ZW0pID0+ICF0aGlzLmluZm8ocm9vbSkucmVtb3ZlZC5oYXMoaXRlbS5tZXNzYWdlSWQpKVxuICAgICAgICAgICAgLm1hcCgoaXRlbSkgPT4gdGhpcy5hdHRhY2htZW50KHJvb20sIGl0ZW0ubWVzc2FnZUlkLCBpdGVtLmZpbGUpKTtcbiAgICAgICAgfSlcbiAgICAgICk7XG4gICAgICBpZiAodGhpcy5jdXJyZW50ICE9PSByb29tIHx8IHRoaXMuaGlzdG9yeS5nZXQocm9vbSkgIT09IGluZm8pIHJldHVybjtcbiAgICAgIHJvb20ub2xkZXJGaWxlcyA9IG5leHQ7XG4gICAgICByb29tLmZpbGVzID0gWy4uLihvbGRlciA/IHJvb20uZmlsZXMgfHwgW10gOiBbXSksIC4uLnBhZ2VzLmZsYXQoKV07XG4gICAgICB0aGlzLmhvb2tzLmVtaXQoKTtcbiAgICB9IGNhdGNoIChlKSB7XG4gICAgICB0aGlzLmVycm9yKGUpO1xuICAgIH0gZmluYWxseSB7XG4gICAgICB0aGlzLmZpbGVSZXF1ZXN0cy5kZWxldGUocm9vbSk7XG4gICAgfVxuICB9XG4gIHByaXZhdGUgaGl0cyhkYXRhOiBIaXRzKSB7XG4gICAgcmV0dXJuIGRhdGEucmVzdWx0cy5tYXAoKG0pID0+ICh7XG4gICAgICBpZDogbS5pZCxcbiAgICAgIHNlbnRBdDogRGF0ZS5wYXJzZShtLnNlbnRBdCksXG4gICAgICBzZW5kZXI6ICcnLFxuICAgICAgc2VuZGVyTmFtZTogbS5zZW5kZXJOYW1lLFxuICAgICAgdGV4dDogdGhpcy5kaXNwbGF5KG0uc25pcHBldCksXG4gICAgfSkpO1xuICB9XG4gIHByaXZhdGUgYXN5bmMgcGlucyhyb29tOiBDaGF0Um9vbSkge1xuICAgIGNvbnN0IGluZm8gPSB0aGlzLmluZm8ocm9vbSk7XG4gICAgY29uc3QgZGF0YSA9IGF3YWl0IHRoaXMuYXBpLnJlcXVlc3Q8SGl0cz4ocm91dGUocm9vbSkgKyAnL3BpbnMnKTtcbiAgICBpZiAodGhpcy5oaXN0b3J5LmdldChyb29tKSAhPT0gaW5mbyB8fCB0aGlzLmN1cnJlbnQgIT09IHJvb20pIHJldHVybjtcbiAgICByb29tLnBpbm5lZFByZXZpZXcgPSB0aGlzLmhpdHMoZGF0YSkuZmluZChtID0+ICFpbmZvLnJlbW92ZWQuaGFzKG0uaWQpKTtcbiAgICB0aGlzLmhvb2tzLmVtaXQoKTtcbiAgfVxuICBhc3luYyBzZWFyY2gocm9vbTogQ2hhdFJvb20sIHF1ZXJ5OiBzdHJpbmcsIHByZXZpb3VzPzogc3RyaW5nKSB7XG4gICAgY29uc3QgcGFyYW1zID0gbmV3IFVSTFNlYXJjaFBhcmFtcyh7IHE6IHF1ZXJ5IH0pO1xuICAgIGlmIChwcmV2aW91cykgcGFyYW1zLnNldCgncHJldmlvdXMnLCBwcmV2aW91cyk7XG4gICAgdHJ5IHtcbiAgICAgIGNvbnN0IHJlc3BvbnNlID0gYXdhaXQgdGhpcy5hcGkucmVxdWVzdDxIaXRzPihyb3V0ZShyb29tKSArICcvc2VhcmNoPycgKyBwYXJhbXMpO1xuICAgICAgcmV0dXJuIHsgaXRlbXM6IHRoaXMuaGl0cyhyZXNwb25zZSksIHByZXZpb3VzOiByZXNwb25zZS5wcmV2aW91cyB9O1xuICAgIH0gY2F0Y2ggKGUpIHtcbiAgICAgIHRoaXMuZXJyb3IoZSk7XG4gICAgICByZXR1cm4geyBpdGVtczogW10sIHByZXZpb3VzOiB1bmRlZmluZWQgfTtcbiAgICB9XG4gIH1cbiAgYXN5bmMgcGFnZShyb29tOiBDaGF0Um9vbSwgYXJvdW5kPzogc3RyaW5nLCBkaXJlY3Rpb246ICdvbGRlcicgfCAnbmV3ZXInIHwgJ2xhdGVzdCcgPSAnb2xkZXInKSB7XG4gICAgY29uc3QgaW5mbyA9IHRoaXMuaW5mbyhyb29tKTtcbiAgICBpZiAodGhpcy5jdXJyZW50ICE9PSByb29tIHx8IGluZm8ucGFnaW5nKSByZXR1cm47XG4gICAgY29uc3QgcmVwbGFjZSA9ICEhYXJvdW5kIHx8IGRpcmVjdGlvbiA9PT0gJ2xhdGVzdCc7XG4gICAgY29uc3Qgb2xkZXIgPSBkaXJlY3Rpb24gPT09ICdvbGRlcic7XG4gICAgY29uc3QgcGFyYW1zID0gbmV3IFVSTFNlYXJjaFBhcmFtcyh7IGNvdW50OiAnMzAnIH0pO1xuICAgIGlmIChhcm91bmQpIHBhcmFtcy5zZXQoJ2Fyb3VuZElkJywgYXJvdW5kKTtcbiAgICBpZiAoIXJlcGxhY2UpIHtcbiAgICAgIGlmICghKG9sZGVyID8gcm9vbS5tb3JlIDogcm9vbS5uZXdlcikpIHJldHVybjtcbiAgICAgIGNvbnN0IGN1cnNvciA9IG9sZGVyID8gaW5mby5wcmV2aW91cyA6IGluZm8ubmV4dDtcbiAgICAgIGlmIChjdXJzb3IpIHBhcmFtcy5zZXQob2xkZXIgPyAncHJldmlvdXMnIDogJ25leHQnLCBjdXJzb3IpO1xuICAgICAgZWxzZSB7XG4gICAgICAgIGNvbnN0IGVkZ2UgPSByb29tLm1lc3NhZ2VzW29sZGVyID8gMCA6IHJvb20ubWVzc2FnZXMubGVuZ3RoIC0gMV07XG4gICAgICAgIGlmICghZWRnZSkgcmV0dXJuO1xuICAgICAgICBwYXJhbXMuc2V0KCdhcm91bmRJZCcsIGVkZ2UuaWQpO1xuICAgICAgfVxuICAgIH1cbiAgICBpbmZvLnBhZ2luZyA9IHRydWU7XG4gICAgdHJ5IHtcbiAgICAgIGNvbnN0IHBhZ2UgPSBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0PFBhZ2U+KHJvdXRlKHJvb20pICsgJy9tZXNzYWdlcz8nICsgcGFyYW1zKTtcbiAgICAgIGlmICh0aGlzLmN1cnJlbnQgIT09IHJvb20gfHwgdGhpcy5oaXN0b3J5LmdldChyb29tKSAhPT0gaW5mbykgcmV0dXJuO1xuICAgICAgaWYgKHJlcGxhY2UpIHtcbiAgICAgICAgcm9vbS5tZXNzYWdlcyA9IFtdO1xuICAgICAgICBpbmZvLnNpbmNlID0gcGFnZS5zeW5jU2luY2U7XG4gICAgICB9XG4gICAgICBpZiAocmVwbGFjZSB8fCBvbGRlcikge1xuICAgICAgICBpbmZvLnByZXZpb3VzID0gcGFnZS5jdXJzb3IucHJldmlvdXM7XG4gICAgICAgIHJvb20ubW9yZSA9ICEhaW5mby5wcmV2aW91cztcbiAgICAgIH1cbiAgICAgIGlmIChyZXBsYWNlIHx8ICFvbGRlcikge1xuICAgICAgICBpbmZvLm5leHQgPSBwYWdlLmN1cnNvci5uZXh0O1xuICAgICAgICByb29tLm5ld2VyID0gISFpbmZvLm5leHQ7XG4gICAgICB9XG4gICAgICB0aGlzLm1lcmdlKHJvb20sIHBhZ2UubWVzc2FnZXMsIFtdLCBvbGRlciAmJiAhcmVwbGFjZSA/ICdvbGRlcicgOiAnbmV3ZXInKTtcbiAgICAgIGlmICghcm9vbS5uZXdlciAmJiAocmVwbGFjZSB8fCAhb2xkZXIpKSB0aGlzLnNjaGVkdWxlUm9vbSgpO1xuICAgICAgdGhpcy5ob29rcy5lbWl0KCk7XG4gICAgfSBjYXRjaCAoZSkge1xuICAgICAgaWYgKHRoaXMuY3VycmVudCA9PT0gcm9vbSkgdGhpcy5lcnJvcihlKTtcbiAgICB9IGZpbmFsbHkge1xuICAgICAgaW5mby5wYWdpbmcgPSBmYWxzZTtcbiAgICAgIGlmIChpbmZvLmRpcnR5ICYmIHRoaXMuY3VycmVudCA9PT0gcm9vbSkgdGhpcy5zY2hlZHVsZVJvb20oKTtcbiAgICB9XG4gIH1cbiAgcHJpdmF0ZSBzY2hlZHVsZVJvb20oKSB7XG4gICAgaWYgKHRoaXMucm9vbVRpbWVyIHx8ICF0aGlzLmN1cnJlbnQgfHwgdGhpcy5hcGkuY2xvc2VkKSByZXR1cm47XG4gICAgdGhpcy5yb29tVGltZXIgPSB3aW5kb3cuc2V0VGltZW91dChcbiAgICAgICgpID0+IHtcbiAgICAgICAgdGhpcy5yb29tVGltZXIgPSB1bmRlZmluZWQ7XG4gICAgICAgIHZvaWQgdGhpcy5zeW5jKCk7XG4gICAgICB9LFxuICAgICAgTWF0aC5tYXgoMjUwLCB0aGlzLnJlZnJlc2hBZnRlciAtIERhdGUubm93KCkpXG4gICAgKTtcbiAgfVxuICBwcml2YXRlIGFzeW5jIHN5bmMoKSB7XG4gICAgY29uc3Qgcm9vbSA9IHRoaXMuY3VycmVudDtcbiAgICBpZiAoIXJvb20pIHJldHVybjtcbiAgICBpZiAoRGF0ZS5ub3coKSA8IHRoaXMucmVmcmVzaEFmdGVyKSByZXR1cm4gdGhpcy5zY2hlZHVsZVJvb20oKTtcbiAgICBjb25zdCBpbmZvID0gdGhpcy5pbmZvKHJvb20pO1xuICAgIGlmIChpbmZvLmxvYWRpbmcgfHwgaW5mby5wYWdpbmcpIHtcbiAgICAgIGluZm8uZGlydHkgPSB0cnVlO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBpbmZvLmxvYWRpbmcgPSB0cnVlO1xuICAgIGluZm8uZGlydHkgPSBmYWxzZTtcbiAgICBjb25zdCBzaW5jZSA9IGluZm8uc2luY2U7XG4gICAgdHJ5IHtcbiAgICAgIGNvbnN0IHBhZ2UgPSBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0PFBhZ2U+KFxuICAgICAgICByb3V0ZShyb29tKSArIChpbmZvLnNpbmNlID8gJy91cGRhdGU/c2luY2U9JyArIGVuY29kZVVSSUNvbXBvbmVudChpbmZvLnNpbmNlKSA6ICcvbWVzc2FnZXMnKVxuICAgICAgKTtcbiAgICAgIGlmICh0aGlzLmN1cnJlbnQgIT09IHJvb20gfHwgdGhpcy5oaXN0b3J5LmdldChyb29tKSAhPT0gaW5mbykgcmV0dXJuO1xuICAgICAgaWYgKGluZm8ucGFnaW5nIHx8IHNpbmNlICE9PSBpbmZvLnNpbmNlKSB7XG4gICAgICAgIGluZm8uZGlydHkgPSB0cnVlO1xuICAgICAgICByZXR1cm47XG4gICAgICB9XG4gICAgICBpZiAocGFnZS5yZXNldCAmJiAhcm9vbS5uZXdlcikge1xuICAgICAgICByb29tLm1lc3NhZ2VzID0gW107XG4gICAgICAgIGluZm8ucmVtb3ZlZC5jbGVhcigpO1xuICAgICAgfVxuICAgICAgaWYgKCFyb29tLm5ld2VyICYmICghaW5mby5zaW5jZSB8fCBwYWdlLnJlc2V0KSkge1xuICAgICAgICBpbmZvLnByZXZpb3VzID0gcGFnZS5jdXJzb3IucHJldmlvdXM7XG4gICAgICAgIHJvb20ubW9yZSA9ICEhaW5mby5wcmV2aW91cztcbiAgICAgIH1cbiAgICAgIGluZm8uc2luY2UgPSBwYWdlLnN5bmNTaW5jZTtcbiAgICAgIHRoaXMubGFzdFN5bmMgPSBEYXRlLm5vdygpO1xuICAgICAgaW5mby5ndWFyZCA9IHBhZ2UucmVhZEd1YXJkO1xuICAgICAgcm9vbS5yZWFkUGVuZGluZyA9ICEhaW5mby5ndWFyZDtcbiAgICAgIHJvb20uZmlyc3RVbnJlYWQgPSBwYWdlLmZpcnN0VW5yZWFkSWQ7XG4gICAgICAvLyBBbiBlZGl0IHRvIGEgbXVjaCBvbGRlciBtZXNzYWdlIG11c3Qgbm90IGludHJvZHVjZSBnYXBzIGluIHRoaXMgcGFnZS5cbiAgICAgIGNvbnN0IGlkcyA9IG5ldyBTZXQocm9vbS5tZXNzYWdlcy5tYXAoKG0pID0+IG0uaWQpKTtcbiAgICAgIGNvbnN0IGZpcnN0ID0gcm9vbS5tZXNzYWdlc1swXT8uc2VudEF0ID8/IEluZmluaXR5O1xuICAgICAgY29uc3QgdXBkYXRlcyA9IChwYWdlLnVwZGF0ZWQgfHwgW10pLmZpbHRlcigobSkgPT4gaWRzLmhhcyhtLmlkKSB8fCBEYXRlLnBhcnNlKG0uc2VudEF0KSA+PSBmaXJzdCk7XG4gICAgICB0aGlzLm1lcmdlKHJvb20sIFsuLi5wYWdlLm1lc3NhZ2VzLCAuLi51cGRhdGVzXSwgcGFnZS5kZWxldGVkKTtcbiAgICAgIHRoaXMudXBkYXRlVW5yZWFkKHJvb20sIHBhZ2UucmVhZEd1YXJkPy51bnJlYWQgPz8gMCk7XG4gICAgICByb29tLmZhaWxlZCA9IGZhbHNlO1xuICAgIH0gY2F0Y2ggKGUpIHtcbiAgICAgIGlmICh0aGlzLmN1cnJlbnQgPT09IHJvb20gJiYgdGhpcy5oaXN0b3J5LmdldChyb29tKSA9PT0gaW5mbyAmJiAhdGhpcy5hcGkuY2xvc2VkKSB7XG4gICAgICAgIGlmICh0aHJvdHRsZWQoZSkpIHtcbiAgICAgICAgICB0aGlzLnJlZnJlc2hBZnRlciA9IERhdGUubm93KCkgKyBkZWxheUZvcihlLnJldHJ5QWZ0ZXIpO1xuICAgICAgICAgIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgICAgICAgcmV0dXJuO1xuICAgICAgICB9XG4gICAgICAgIHJvb20uZmFpbGVkID0gdHJ1ZTtcbiAgICAgICAgaWYgKHJldHJ5YWJsZShlKSkgdGhpcy5yZXRyeSgpO1xuICAgICAgICBlbHNlIHRoaXMuc2NoZWR1bGVMaXN0KCk7XG4gICAgICB9XG4gICAgfSBmaW5hbGx5IHtcbiAgICAgIGluZm8ubG9hZGluZyA9IGZhbHNlO1xuICAgICAgaWYgKHRoaXMuaGlzdG9yeS5nZXQocm9vbSkgPT09IGluZm8pIHtcbiAgICAgICAgcm9vbS5sb2FkaW5nID0gIXJvb20ubWVzc2FnZXMubGVuZ3RoICYmIERhdGUubm93KCkgPCB0aGlzLnJlZnJlc2hBZnRlcjtcbiAgICAgICAgdGhpcy5ob29rcy5lbWl0KHRydWUpO1xuICAgICAgICBpZiAoaW5mby5kaXJ0eSkgdGhpcy5zY2hlZHVsZVJvb20oKTtcbiAgICAgIH1cbiAgICB9XG4gIH1cbiAgcHJpdmF0ZSB1cGRhdGVVbnJlYWQocm9vbTogQ2hhdFJvb20sIHVucmVhZDogbnVtYmVyKSB7XG4gICAgaWYgKHJvb20udW5yZWFkID09PSB1bnJlYWQpIHJldHVybjtcbiAgICByb29tLnVucmVhZCA9IHVucmVhZDtcbiAgICB0aGlzLnNlc3Npb24ucm9vbXMgPSB0aGlzLnNlc3Npb24ucm9vbXMuc2xpY2UoKTtcbiAgfVxuICBhc3luYyByZWFkKHJvb206IENoYXRSb29tKSB7XG4gICAgY29uc3QgaW5mbyA9IHRoaXMuaW5mbyhyb29tKTtcbiAgICBpZiAoIWluZm8uZ3VhcmQgfHwgIXJvb20ucmVhZFBlbmRpbmcgfHwgcm9vbS5uZXdlciB8fCBpbmZvLnBhZ2luZyB8fCBpbmZvLnJlYWRpbmcgfHwgdGhpcy5jdXJyZW50ICE9PSByb29tKVxuICAgICAgcmV0dXJuO1xuICAgIGNvbnN0IGd1YXJkID0gaW5mby5ndWFyZDtcbiAgICBpbmZvLnJlYWRpbmcgPSB0cnVlO1xuICAgIHJvb20ucmVhZFBlbmRpbmcgPSBmYWxzZTtcbiAgICB0cnkge1xuICAgICAgY29uc3QgcmVzdWx0ID0gYXdhaXQgdGhpcy5hcGkucmVxdWVzdDx7IHVucmVhZDogbnVtYmVyIH0+KHJvdXRlKHJvb20pICsgJy9yZWFkJywgZ3VhcmQpO1xuICAgICAgaWYgKHRoaXMuaGlzdG9yeS5nZXQocm9vbSkgIT09IGluZm8pIHJldHVybjtcbiAgICAgIGlmIChpbmZvLmd1YXJkID09PSBndWFyZCkge1xuICAgICAgICB0aGlzLnVwZGF0ZVVucmVhZChyb29tLCByZXN1bHQudW5yZWFkKTtcbiAgICAgICAgaW5mby5ndWFyZCA9IHVuZGVmaW5lZDtcbiAgICAgIH1cbiAgICAgIGlmIChndWFyZC51bnJlYWQpIHtcbiAgICAgICAgdGhpcy5pbmJveC5yZWZyZXNoKCk7XG4gICAgICAgIHRoaXMudGFicz8ucG9zdE1lc3NhZ2UoJ2xpc3QnKTtcbiAgICAgIH1cbiAgICB9IGNhdGNoIChlKSB7XG4gICAgICBpZiAoZSBpbnN0YW5jZW9mIEFwaUVycm9yICYmIGUuc3RhdHVzID09PSA0MDkpIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgICBlbHNlIGlmICh0aHJvdHRsZWQoZSkpIHtcbiAgICAgICAgdGhpcy5yZWZyZXNoQWZ0ZXIgPSBEYXRlLm5vdygpICsgZGVsYXlGb3IoZS5yZXRyeUFmdGVyKTtcbiAgICAgICAgdGhpcy5zY2hlZHVsZVJvb20oKTtcbiAgICAgIH0gZWxzZSBpZiAocmV0cnlhYmxlKGUpKSB0aGlzLnJldHJ5KCk7XG4gICAgfSBmaW5hbGx5IHtcbiAgICAgIGluZm8ucmVhZGluZyA9IGZhbHNlO1xuICAgICAgdGhpcy5ob29rcy5lbWl0KHRydWUpO1xuICAgIH1cbiAgfVxuXG4gIHNlbGVjdChyb29tPzogQ2hhdFJvb20pIHtcbiAgICBpZiAodGhpcy5jdXJyZW50ID09PSByb29tICYmIHRoaXMuc291cmNlICYmICFyb29tPy5mYWlsZWQpIHJldHVybjtcbiAgICBpZiAodGhpcy5jdXJyZW50KSB7XG4gICAgICBjb25zdCBvbGQgPSB0aGlzLmN1cnJlbnQ7XG4gICAgICB0aGlzLnR5cGluZyhvbGQsIGZhbHNlKTtcbiAgICAgIG9sZC50eXBpbmcgPSB1bmRlZmluZWQ7XG4gICAgICBpZiAob2xkICE9PSByb29tKSB7XG4gICAgICAgIC8vIE9ubHkgdGhlIGFjdGl2ZSBjb252ZXJzYXRpb24gbmVlZHMgYSB3aW5kb3cuIFByZXZpZXdzIGFuZCBkcmFmdHMgc3Vydml2ZS5cbiAgICAgICAgY29uc3QgcmVjZWlwdCA9IHRoaXMuaW5mbyhvbGQpLnJlY2VpcHQ7XG4gICAgICAgIHRoaXMuaGlzdG9yeS5zZXQob2xkLCB7IHJlbW92ZWQ6IG5ldyBTZXQoKSwgcmVjZWlwdCB9KTtcbiAgICAgICAgT2JqZWN0LmFzc2lnbihvbGQsIHtcbiAgICAgICAgICBtZXNzYWdlczogW10sXG4gICAgICAgICAgZmlsZXM6IHVuZGVmaW5lZCxcbiAgICAgICAgICBvbGRlckZpbGVzOiB1bmRlZmluZWQsXG4gICAgICAgICAgbW9yZTogZmFsc2UsXG4gICAgICAgICAgbmV3ZXI6IGZhbHNlLFxuICAgICAgICAgIGZvY3VzTWVzc2FnZTogdW5kZWZpbmVkLFxuICAgICAgICAgIHJlYWRQZW5kaW5nOiBmYWxzZSxcbiAgICAgICAgICBmaXJzdFVucmVhZDogdW5kZWZpbmVkLFxuICAgICAgICAgIGxvYWRpbmc6IGZhbHNlLFxuICAgICAgICB9KTtcbiAgICAgIH1cbiAgICB9XG4gICAgY2xlYXJUaW1lb3V0KHRoaXMudHlwaW5nVGltZW91dCk7XG4gICAgY2xlYXJUaW1lb3V0KHRoaXMucm9vbVRpbWVyKTtcbiAgICB0aGlzLnJvb21UaW1lciA9IHVuZGVmaW5lZDtcbiAgICB0aGlzLmN1cnJlbnQgPSByb29tO1xuICAgIGlmIChuYXZpZ2F0b3Iub25MaW5lID09PSBmYWxzZSB8fCB0aGlzLnJldHJ5VGltZXIgfHwgdGhpcy5yZXN1bWluZykge1xuICAgICAgaWYgKHJvb20pIHJvb20ubG9hZGluZyA9ICFyb29tLm1lc3NhZ2VzLmxlbmd0aDtcbiAgICAgIGlmIChuYXZpZ2F0b3Iub25MaW5lID09PSBmYWxzZSkgdGhpcy5yZXRyeSgpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBpZiAocm9vbSkge1xuICAgICAgcm9vbS5sb2FkaW5nID0gIXJvb20ubWVzc2FnZXMubGVuZ3RoO1xuICAgICAgcm9vbS5mYWlsZWQgPSBmYWxzZTtcbiAgICAgIHRoaXMuaG9va3MuZW1pdCgpO1xuICAgICAgdm9pZCB0aGlzLnN5bmMoKTtcbiAgICAgIHZvaWQgdGhpcy5tZW1iZXJzKHJvb20pO1xuICAgICAgdm9pZCB0aGlzLnBpbnMocm9vbSkuY2F0Y2goKCkgPT4ge30pO1xuICAgIH1cbiAgICB0aGlzLmxpc3RlbigpO1xuICB9XG4gIHByaXZhdGUgdmlzaWJsZSA9ICgpID0+IHtcbiAgICBpZiAoIWRvY3VtZW50LmhpZGRlbikge1xuICAgICAgaWYgKCF0aGlzLnNvdXJjZSB8fCBEYXRlLm5vdygpIC0gdGhpcy5sYXN0RXZlbnQgPiAzMDAwMCkge1xuICAgICAgICB0aGlzLnNvdXJjZT8uY2xvc2UoKTtcbiAgICAgICAgdGhpcy5zb3VyY2UgPSB1bmRlZmluZWQ7XG4gICAgICAgIHZvaWQgdGhpcy5yZXN1bWUoKTtcbiAgICAgIH0gZWxzZSB7XG4gICAgICAgIHRoaXMuc2NoZWR1bGVMaXN0KCk7XG4gICAgICAgIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgICAgIHRoaXMuaW5ib3gucmVmcmVzaCgpO1xuICAgICAgfVxuICAgIH1cbiAgfTtcbiAgcHJpdmF0ZSByZXN1bWUgPSBhc3luYyAoKSA9PiB7XG4gICAgaWYgKHRoaXMuYXBpLmNsb3NlZCB8fCB0aGlzLnJlc3VtaW5nIHx8ICFuYXZpZ2F0b3Iub25MaW5lIHx8IHRoaXMuc291cmNlKSByZXR1cm47XG4gICAgY2xlYXJUaW1lb3V0KHRoaXMucmV0cnlUaW1lcik7XG4gICAgdGhpcy5yZXRyeVRpbWVyID0gdW5kZWZpbmVkO1xuICAgIGlmICh0aGlzLnJlY29ubmVjdEFmdGVyID4gRGF0ZS5ub3coKSkgcmV0dXJuIHRoaXMucmV0cnkoKTtcbiAgICB0aGlzLnJlc3VtaW5nID0gdHJ1ZTtcbiAgICB0cnkge1xuICAgICAgY29uc3QgbWUgPSBhd2FpdCB0aGlzLmFwaS5pZGVudGl0eSgpO1xuICAgICAgaWYgKHRoaXMuYXBpLmNsb3NlZCkgcmV0dXJuO1xuICAgICAgaWYgKG1lLnVzZXJJZCAhPT0gdGhpcy5zZXNzaW9uLnNlbGYuaWQgfHwgbWUub3JnYW5pemF0aW9uSWQgIT09IHRoaXMuc2Vzc2lvbi5vcmdhbml6YXRpb25JZCkge1xuICAgICAgICB0aGlzLmhvb2tzLnJldm9rZWQoKTtcbiAgICAgICAgcmV0dXJuO1xuICAgICAgfVxuICAgICAgdGhpcy5pbmJveC5jb25maWd1cmUoISFtZS5jYXBhYmlsaXRpZXM/Lm5vdGlmaWNhdGlvbnMsIG1lLm5vdGlmeSk7XG4gICAgICBpZiAoIXRoaXMuc291cmNlKSB7XG4gICAgICAgIGF3YWl0IFByb21pc2UuYWxsKFt0aGlzLmNvbnRhY3RzKCksIHRoaXMubGlzdCgpXSk7XG4gICAgICAgIGlmICh0aGlzLmFwaS5jbG9zZWQgfHwgIW5hdmlnYXRvci5vbkxpbmUpIHJldHVybjtcbiAgICAgICAgdGhpcy5oeWRyYXRlUGVlcnMoKTtcbiAgICAgICAgdGhpcy5saXN0ZW4odHJ1ZSk7XG4gICAgICB9XG4gICAgfSBjYXRjaCAoZSkge1xuICAgICAgaWYgKHRocm90dGxlZChlKSkgdGhpcy5yZWNvbm5lY3RBZnRlciA9IERhdGUubm93KCkgKyBkZWxheUZvcihlLnJldHJ5QWZ0ZXIpO1xuICAgICAgdGhpcy5yZXRyeSgpO1xuICAgIH0gZmluYWxseSB7XG4gICAgICB0aGlzLnJlc3VtaW5nID0gZmFsc2U7XG4gICAgfVxuICB9O1xuICBwcml2YXRlIHJldHJ5ID0gKCkgPT4ge1xuICAgIGlmICh0aGlzLmFwaS5jbG9zZWQpIHJldHVybjtcbiAgICBjbGVhclRpbWVvdXQodGhpcy53YXRjaGRvZyk7XG4gICAgdGhpcy5zb3VyY2U/LmNsb3NlKCk7XG4gICAgdGhpcy5zb3VyY2UgPSB1bmRlZmluZWQ7XG4gICAgdGhpcy5ob29rcy5jb25uZWN0ZWQoZmFsc2UpO1xuICAgIGlmIChuYXZpZ2F0b3Iub25MaW5lID09PSBmYWxzZSkge1xuICAgICAgY2xlYXJUaW1lb3V0KHRoaXMucmV0cnlUaW1lcik7XG4gICAgICB0aGlzLnJldHJ5VGltZXIgPSB1bmRlZmluZWQ7XG4gICAgICByZXR1cm47XG4gICAgfVxuICAgIGlmICh0aGlzLnJldHJ5VGltZXIpIHJldHVybjtcbiAgICB0aGlzLnJldHJ5VGltZXIgPSB3aW5kb3cuc2V0VGltZW91dChcbiAgICAgIHRoaXMucmVzdW1lLFxuICAgICAgTWF0aC5tYXgodGhpcy5yZWNvbm5lY3RBZnRlciAtIERhdGUubm93KCksIE1hdGgubWluKDMwMDAwLCA4MDAgKiAyICoqIHRoaXMucmV0cmllcysrKSkgKyBNYXRoLnJhbmRvbSgpICogNDAwXG4gICAgKTtcbiAgfTtcbiAgcHJpdmF0ZSBsaXN0ZW4ocmVjb3ZlcmluZyA9IGZhbHNlKSB7XG4gICAgaWYgKHRoaXMuYXBpLmNsb3NlZCkgcmV0dXJuO1xuICAgIGlmIChuYXZpZ2F0b3Iub25MaW5lID09PSBmYWxzZSB8fCBEYXRlLm5vdygpIDwgdGhpcy5yZWNvbm5lY3RBZnRlcikgcmV0dXJuIHRoaXMucmV0cnkoKTtcbiAgICBjbGVhclRpbWVvdXQodGhpcy5yZXRyeVRpbWVyKTtcbiAgICB0aGlzLnJldHJ5VGltZXIgPSB1bmRlZmluZWQ7XG4gICAgdGhpcy5zb3VyY2U/LmNsb3NlKCk7XG4gICAgdGhpcy5sYXN0UmVhZHkgPSAwO1xuICAgIGNvbnN0IHJvb20gPSB0aGlzLmN1cnJlbnQ7XG4gICAgY29uc3Qgc291cmNlID0gKHRoaXMuc291cmNlID0gbmV3IEV2ZW50U291cmNlKFxuICAgICAgdGhpcy5hcGkudXJsKCcvY29udmVyc2F0aW9ucy9ldmVudHMnICsgKHJvb20gPyAnP3Jvb21JZD0nICsgZW5jb2RlVVJJQ29tcG9uZW50KHJvb20uaWQpIDogJycpKVxuICAgICkpO1xuICAgIC8vIFRoZSBob3N0IHNlbmRzIGEgbm90aWZpY2F0aW9uIGNvdW50IGV2ZXJ5IGZpdmUgc2Vjb25kcywgZXZlbiBpbiBhIHF1aWV0IHJvb20uXG4gICAgLy8gQSBzdXNwZW5kZWQgb3IgaGFsZi1vcGVuIGNvbm5lY3Rpb24gbWF5IG5ldmVyIGZpcmUgRXZlbnRTb3VyY2Uub25lcnJvci5cbiAgICBjbGVhclRpbWVvdXQodGhpcy53YXRjaGRvZyk7XG4gICAgdGhpcy5sYXN0RXZlbnQgPSBEYXRlLm5vdygpO1xuICAgIGNvbnN0IHdhdGNoID0gKCkgPT4ge1xuICAgICAgaWYgKHRoaXMuc291cmNlICE9PSBzb3VyY2UgfHwgdGhpcy5hcGkuY2xvc2VkKSByZXR1cm47XG4gICAgICBjb25zdCB3YWl0ID0gKHRoaXMubGFzdFJlYWR5ID8gMzAwMDAgOiA2NTAwMCkgLSAoRGF0ZS5ub3coKSAtIHRoaXMubGFzdEV2ZW50KTtcbiAgICAgIGlmICh3YWl0IDw9IDApIHRoaXMucmV0cnkoKTtcbiAgICAgIGVsc2UgdGhpcy53YXRjaGRvZyA9IHdpbmRvdy5zZXRUaW1lb3V0KHdhdGNoLCB3YWl0KTtcbiAgICB9O1xuICAgIHRoaXMud2F0Y2hkb2cgPSB3aW5kb3cuc2V0VGltZW91dCh3YXRjaCwgMzAwMDApO1xuICAgIGNvbnN0IG9uID0gPFQ+KG5hbWU6IHN0cmluZywgaGFuZGxlcjogKHBheWxvYWQ6IFQpID0+IHZvaWQpID0+IHtcbiAgICAgIHNvdXJjZS5hZGRFdmVudExpc3RlbmVyKG5hbWUsIChldmVudDogRXZlbnQpID0+IHtcbiAgICAgICAgaWYgKHRoaXMuc291cmNlICE9PSBzb3VyY2UgfHwgdGhpcy5hcGkuY2xvc2VkKSByZXR1cm47XG4gICAgICAgIGxldCBwYXlsb2FkO1xuICAgICAgICB0cnkge1xuICAgICAgICAgIHBheWxvYWQgPSBKU09OLnBhcnNlKChldmVudCBhcyBNZXNzYWdlRXZlbnQpLmRhdGEgfHwgJ3t9Jyk7XG4gICAgICAgIH0gY2F0Y2gge1xuICAgICAgICAgIHJldHVybjtcbiAgICAgICAgfVxuICAgICAgICB0aGlzLmxhc3RFdmVudCA9IERhdGUubm93KCk7XG4gICAgICAgIGhhbmRsZXIocGF5bG9hZCk7XG4gICAgICB9KTtcbiAgICB9O1xuICAgIG9uKCdyZWFkeScsICgpID0+IHtcbiAgICAgIHRoaXMucmV0cmllcyA9IDA7XG4gICAgICB0aGlzLmluYm94LnJlZnJlc2goKTtcbiAgICAgIHRoaXMubGFzdFJlYWR5ID0gRGF0ZS5ub3coKTtcbiAgICAgIHRoaXMuaG9va3MuY29ubmVjdGVkKHRydWUpO1xuICAgICAgLy8gT3BlbmluZyB0aGUgcm9vbSBoYXMgYWxyZWFkeSBzdGFydGVkIGEgc25hcHNob3QuIFJlY29uY2lsZSBhZnRlclxuICAgICAgLy8gcmVjb25uZWN0IG9yIGEgc2xvdyBoYW5kc2hha2UsIHdpdGhvdXQgZHVwbGljYXRpbmcgZXZlcnkgaW5pdGlhbCByZWFkLlxuICAgICAgaWYgKERhdGUubm93KCkgLSB0aGlzLmxhc3RMaXN0ID4gMzAwMCkgdGhpcy5zY2hlZHVsZUxpc3QoKTtcbiAgICAgIGlmIChyZWNvdmVyaW5nICYmIHJvb20pIHtcbiAgICAgICAgdm9pZCB0aGlzLm1lbWJlcnMocm9vbSk7XG4gICAgICAgIHZvaWQgdGhpcy5waW5zKHJvb20pLmNhdGNoKCgpID0+IHt9KTtcbiAgICAgIH1cbiAgICAgIGlmIChyb29tICYmIChyZWNvdmVyaW5nIHx8ICghdGhpcy5pbmZvKHJvb20pLmxvYWRpbmcgJiYgRGF0ZS5ub3coKSAtIHRoaXMubGFzdFN5bmMgPiAzMDAwKSkpXG4gICAgICAgIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgfSk7XG4gICAgb24oJ3Jldm9rZWQnLCAoKSA9PiB0aGlzLmhvb2tzLnJldm9rZWQoKSk7XG4gICAgb24oJ3JlYXV0aCcsIHRoaXMucmV0cnkpO1xuICAgIG9uPHsgcmV0cnlBZnRlcj86IG51bWJlciB9Pignb2ZmbGluZScsIChzdGF0ZSkgPT4ge1xuICAgICAgaWYgKHN0YXRlPy5yZXRyeUFmdGVyKSB0aGlzLnJlY29ubmVjdEFmdGVyID0gRGF0ZS5ub3coKSArIGRlbGF5Rm9yKHN0YXRlLnJldHJ5QWZ0ZXIpO1xuICAgICAgdGhpcy5yZXRyeSgpO1xuICAgIH0pO1xuICAgIG9uKCdsaXN0JywgKCkgPT4gdGhpcy5zY2hlZHVsZUxpc3QoKSk7XG4gICAgb248eyB1bnJlYWQ6IG51bWJlciB9Pignbm90aWZpY2F0aW9ucycsIChkYXRhKSA9PiB7XG4gICAgICB0aGlzLmluYm94LnJlZnJlc2goZGF0YS51bnJlYWQpO1xuICAgICAgLy8gUmVjb25jaWxlIGVkaXRzIGZyb20gb3RoZXIgd29ya2VycyBldmVuIGlmIGFuIHVwc3RyZWFtIGNoYW5nZSBldmVudCB3YXMgbG9zdC5cbiAgICAgIGlmIChyb29tICYmICFkb2N1bWVudC5oaWRkZW4gJiYgRGF0ZS5ub3coKSAtIHRoaXMubGFzdFN5bmMgPiA0NTAwMCkgdGhpcy5zY2hlZHVsZVJvb20oKTtcbiAgICB9KTtcbiAgICBvbigncm9vbScsICgpID0+IHtcbiAgICAgIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgICB0aGlzLnNjaGVkdWxlTGlzdCgpO1xuICAgIH0pO1xuICAgIG9uPE1lc3NhZ2U+KCdtZXNzYWdlJywgKG0pID0+IHtcbiAgICAgIGlmIChyb29tICYmIG0ucm9vbUlkID09PSByb29tLmlkICYmIG0uc2VuZGVyKSB7XG4gICAgICAgIHRoaXMubWVyZ2Uocm9vbSwgW21dKTtcbiAgICAgICAgaWYgKG0udHlwZSA9PT0gJ21lc3NhZ2VfcGlubmVkJykgdm9pZCB0aGlzLnBpbnMocm9vbSkuY2F0Y2goKCkgPT4ge30pO1xuICAgICAgICB0aGlzLmhvb2tzLmVtaXQoKTtcbiAgICAgIH1cbiAgICAgIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgICB0aGlzLnNjaGVkdWxlTGlzdCgpO1xuICAgIH0pO1xuICAgIG9uPHsgaWQ6IHN0cmluZyB9PigncmVtb3ZlZCcsIChkYXRhKSA9PiB7XG4gICAgICBpZiAocm9vbSAmJiBkYXRhLmlkKSB7XG4gICAgICAgIHRoaXMubWVyZ2Uocm9vbSwgW10sIFtkYXRhLmlkXSk7XG4gICAgICAgIHRoaXMuaG9va3MuZW1pdCgpO1xuICAgICAgfVxuICAgICAgdGhpcy5zY2hlZHVsZVJvb20oKTtcbiAgICAgIHRoaXMuc2NoZWR1bGVMaXN0KCk7XG4gICAgfSk7XG4gICAgb248eyByb29tSWQ6IHN0cmluZzsgYWN0aXZlOiBib29sZWFuOyBuYW1lOiBzdHJpbmcgfT4oJ3R5cGluZycsIChkYXRhKSA9PiB7XG4gICAgICBpZiAoIXJvb20gfHwgZGF0YS5yb29tSWQgIT09IHJvb20uaWQgfHwgIWRhdGEubmFtZSkgcmV0dXJuO1xuICAgICAgY29uc3QgcGVyc29uID0gdGhpcy5wZW9wbGUuZ2V0KHVzZXJJZChkYXRhLm5hbWUpKTtcbiAgICAgIGlmIChwZXJzb24/LmlkID09PSB0aGlzLnNlc3Npb24uc2VsZi5pZCkgcmV0dXJuO1xuICAgICAgY2xlYXJUaW1lb3V0KHRoaXMudHlwaW5nVGltZW91dCk7XG4gICAgICByb29tLnR5cGluZyA9IGRhdGEuYWN0aXZlID8gcGVyc29uPy5uYW1lIHx8ICfbjNqpINmG2YHYsScgOiB1bmRlZmluZWQ7XG4gICAgICB0aGlzLmhvb2tzLmVtaXQoKTtcbiAgICAgIGlmIChkYXRhLmFjdGl2ZSlcbiAgICAgICAgdGhpcy50eXBpbmdUaW1lb3V0ID0gd2luZG93LnNldFRpbWVvdXQoKCkgPT4ge1xuICAgICAgICAgIHJvb20udHlwaW5nID0gdW5kZWZpbmVkO1xuICAgICAgICAgIHRoaXMuaG9va3MuZW1pdCgpO1xuICAgICAgICB9LCA1MDAwKTtcbiAgICB9KTtcbiAgICBvbjx7IGlkOiBzdHJpbmc7IHN0YXR1czogUHJlc2VuY2UgfT4oJ3ByZXNlbmNlJywgKHsgaWQsIHN0YXR1cyB9KSA9PiB7XG4gICAgICBjb25zdCBwZXJzb24gPSB0aGlzLnBlb3BsZS5nZXQoaWQpO1xuICAgICAgaWYgKHBlcnNvbikgcGVyc29uLnByZXNlbmNlID0gc3RhdHVzO1xuICAgICAgY29uc3QgZGlyZWN0ID0gdGhpcy5kaXJlY3QuZ2V0KGlkKTtcbiAgICAgIGlmIChkaXJlY3QpIGRpcmVjdC5wcmVzZW5jZSA9IHN0YXR1cztcbiAgICAgIHRoaXMuaG9va3MuZW1pdCgpO1xuICAgIH0pO1xuICAgIG9uPFJlY2VpcHQgJiB7IHJvb21JZDogc3RyaW5nIH0+KCdyZWNlaXB0JywgKHJlY2VpcHQpID0+IHtcbiAgICAgIGNvbnN0IHRhcmdldCA9IHRoaXMucm9vbXMuZ2V0KHJlY2VpcHQucm9vbUlkKTtcbiAgICAgIGlmICh0YXJnZXQpIHtcbiAgICAgICAgdGhpcy5yZWNlaXB0KHRhcmdldCwgcmVjZWlwdCk7XG4gICAgICAgIHRoaXMuaG9va3MuZW1pdCgpO1xuICAgICAgfVxuICAgIH0pO1xuICAgIHNvdXJjZS5vbmVycm9yID0gKCkgPT4ge1xuICAgICAgaWYgKHRoaXMuc291cmNlICE9PSBzb3VyY2UpIHJldHVybjtcbiAgICAgIC8vIFRoZSBBUEkgaW50ZW50aW9uYWxseSByb3RhdGVzIGhlYWx0aHkgc3RyZWFtcyBhZnRlciA4NeKAkzk1IHNlY29uZHMuXG4gICAgICBpZiAodGhpcy5sYXN0UmVhZHkgJiYgRGF0ZS5ub3coKSAtIHRoaXMubGFzdFJlYWR5ID49IDgwMDAwICYmIG5hdmlnYXRvci5vbkxpbmUpIHtcbiAgICAgICAgdGhpcy5sYXN0UmVhZHkgPSAwO1xuICAgICAgICBzb3VyY2UuY2xvc2UoKTtcbiAgICAgICAgdGhpcy5zb3VyY2UgPSB1bmRlZmluZWQ7XG4gICAgICAgIHRoaXMucmVzdW1lKCk7XG4gICAgICB9IGVsc2UgdGhpcy5yZXRyeSgpO1xuICAgIH07XG4gIH1cbiAgdHlwaW5nKHJvb206IENoYXRSb29tLCBhY3RpdmU6IGJvb2xlYW4pIHtcbiAgICBpZiAodGhpcy5jdXJyZW50ICE9PSByb29tIHx8IHJvb20ucmVhZE9ubHkgfHwgdGhpcy5hcGkuY2xvc2VkKSByZXR1cm47XG4gICAgY2xlYXJUaW1lb3V0KHRoaXMudHlwaW5nVGltZXIpO1xuICAgIGlmIChhY3RpdmUpIHRoaXMudHlwaW5nVGltZXIgPSB3aW5kb3cuc2V0VGltZW91dCgoKSA9PiB0aGlzLnR5cGluZyhyb29tLCBmYWxzZSksIDI4MDApO1xuICAgIGlmIChhY3RpdmUgPyBEYXRlLm5vdygpIC0gdGhpcy50eXBlZEF0IDwgMTgwMCA6ICF0aGlzLnR5cGVkQXQpIHJldHVybjtcbiAgICB0aGlzLnR5cGVkQXQgPSBhY3RpdmUgPyBEYXRlLm5vdygpIDogMDtcbiAgICB2b2lkIHRoaXMuYXBpLnJlcXVlc3Qocm91dGUocm9vbSkgKyAnL3R5cGluZycsIHsgYWN0aXZlIH0pLmNhdGNoKCgpID0+IHt9KTtcbiAgfVxuICBwcml2YXRlIGVycm9yKGU6IHVua25vd24pIHtcbiAgICBpZiAodGhpcy5hcGkuY2xvc2VkKSByZXR1cm47XG4gICAgY29uc3Qgc3RhdHVzID0gZSBpbnN0YW5jZW9mIEFwaUVycm9yID8gZS5zdGF0dXMgOiAwO1xuICAgIHRoaXMuaG9va3Mubm90aWNlKFxuICAgICAgc3RhdHVzID09PSA0MDNcbiAgICAgICAgPyAn2KjYsdin24wg2KfbjNmGINqp2KfYsSDYr9iz2KrYsdiz24wg2YbYr9in2LHbjNivLidcbiAgICAgICAgOiBzdGF0dXMgPT09IDQxM1xuICAgICAgICAgID8gJ9it2KzZhSDZgdin24zZhCDYqNuM2LQg2KfYsiDYrdivINmF2KzYp9iyINin2LPYqi4nXG4gICAgICAgICAgOiBzdGF0dXMgPT09IDQyOVxuICAgICAgICAgICAgPyBlIGluc3RhbmNlb2YgQXBpRXJyb3IgJiYgZS5yZXRyeUFmdGVyXG4gICAgICAgICAgICAgID8gJ9mE2LfZgdin2YsgJyArIGUucmV0cnlBZnRlci50b0xvY2FsZVN0cmluZygnZmEtSVInKSArICcg2KvYp9mG24zZh9mUINiv24zar9ixINiv2YjYqNin2LHZhyDYqtmE2KfYtCDaqdmG24zYry4nXG4gICAgICAgICAgICAgIDogJ9mE2LfZgdin2Ysg2obZhtivINmE2K3YuNmHINio2LnYryDYr9mI2KjYp9ix2Ycg2KrZhNin2LQg2qnZhtuM2K8uJ1xuICAgICAgICAgICAgOiBzdGF0dXMgPT09IDQxNVxuICAgICAgICAgICAgICA/ICfZhtmI2Lkg2YHYp9uM2YQg2YXYrNin2LIg2YbbjNiz2KouJ1xuICAgICAgICAgICAgICA6IHN0YXR1cyA9PT0gNDA0XG4gICAgICAgICAgICAgICAgPyAn2KfbjNmGINmF2YjYsdivINiv24zar9ixINiv2LEg2K/Ys9iq2LHYsyDZhtuM2LPYqi4nXG4gICAgICAgICAgICAgICAgOiAn2LnZhdmE24zYp9iqINin2YbYrNin2YUg2YbYtNivLiDYr9mI2KjYp9ix2Ycg2KrZhNin2LQg2qnZhtuM2K8uJ1xuICAgICk7XG4gICAgaWYgKHN0YXR1cyA9PT0gNDAzIHx8IHN0YXR1cyA9PT0gNDA0KSB0aGlzLnNjaGVkdWxlTGlzdCgpO1xuICB9XG4gIHByaXZhdGUgYXN5bmMgcGVyZm9ybSh0YXNrOiAoKSA9PiBQcm9taXNlPHZvaWQ+KSB7XG4gICAgdHJ5IHtcbiAgICAgIGF3YWl0IHRhc2soKTtcbiAgICAgIGlmICh0aGlzLmFwaS5jbG9zZWQpIHJldHVybiBmYWxzZTtcbiAgICAgIHRoaXMuaG9va3MuZW1pdCh0cnVlKTtcbiAgICAgIHRoaXMuc2NoZWR1bGVMaXN0KCk7XG4gICAgICByZXR1cm4gdHJ1ZTtcbiAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgdGhpcy5lcnJvcihlcnJvcik7XG4gICAgICByZXR1cm4gZmFsc2U7XG4gICAgfVxuICB9XG4gIHByZXNlbmNlKHN0YXR1czogUHJlc2VuY2UpIHtcbiAgICByZXR1cm4gdGhpcy5wZXJmb3JtKGFzeW5jICgpID0+IHtcbiAgICAgIGF3YWl0IHRoaXMuYXBpLnJlcXVlc3QoJy9wcmVzZW5jZScsIHsgc3RhdHVzIH0pO1xuICAgICAgdGhpcy5zZXNzaW9uLnNlbGYucHJlc2VuY2UgPSBzdGF0dXM7XG4gICAgfSk7XG4gIH1cbiAgc2V0dGluZyhyb29tOiBDaGF0Um9vbSwgb3A6ICd2aXNpYmlsaXR5JyB8ICdtdXRlJykge1xuICAgIHJldHVybiB0aGlzLnBlcmZvcm0oYXN5bmMgKCkgPT4ge1xuICAgICAgY29uc3QgYXJjaGl2ZSA9IG9wID09PSAndmlzaWJpbGl0eSc7XG4gICAgICBjb25zdCBuZXh0ID0gYXJjaGl2ZSA/ICFyb29tLmFyY2hpdmVkIDogIXJvb20ubXV0ZWQ7XG4gICAgICBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0KHJvdXRlKHJvb20pICsgJy8nICsgb3AsIGFyY2hpdmUgPyB7IG9wZW46ICFuZXh0IH0gOiB7IG11dGVkOiBuZXh0IH0pO1xuICAgICAgaWYgKGFyY2hpdmUpIHtcbiAgICAgICAgcm9vbS5hcmNoaXZlZCA9IG5leHQ7XG4gICAgICAgIHRoaXMuc2Vzc2lvbi5yb29tcyA9IHRoaXMuc2Vzc2lvbi5yb29tcy5zbGljZSgpO1xuICAgICAgICBpZiAodGhpcy5jdXJyZW50ID09PSByb29tKSB0aGlzLmhvb2tzLnJlbW92ZWQoKTtcbiAgICAgIH0gZWxzZSByb29tLm11dGVkID0gbmV4dDtcbiAgICAgIHRoaXMudGFicz8ucG9zdE1lc3NhZ2UoJ2xpc3QnKTtcbiAgICB9KTtcbiAgfVxuICBwcml2YXRlIGtleShpbnRlbnQ6IHN0cmluZykge1xuICAgIGNvbnN0IHZhbHVlID0gdGhpcy5rZXlzLmdldChpbnRlbnQpIHx8IGNyeXB0by5yYW5kb21VVUlEKCk7XG4gICAgaWYgKHRoaXMua2V5cy5zaXplID49IDY0KSB0aGlzLmtleXMuZGVsZXRlKHRoaXMua2V5cy5rZXlzKCkubmV4dCgpLnZhbHVlKTtcbiAgICB0aGlzLmtleXMuc2V0KGludGVudCwgdmFsdWUpO1xuICAgIHJldHVybiB2YWx1ZTtcbiAgfVxuICBzZW5kKHJvb206IENoYXRSb29tLCB0ZXh0OiBzdHJpbmcsIGZpbGVzOiBGaWxlW10sIHJlcGx5VG9JZD86IHN0cmluZykge1xuICAgIHJldHVybiB0aGlzLnBlcmZvcm0oYXN5bmMgKCkgPT4ge1xuICAgICAgdGhpcy50eXBpbmcocm9vbSwgZmFsc2UpO1xuICAgICAgdGV4dCA9IHRoaXMuZW5jb2RlKHJvb20sIHRleHQpO1xuICAgICAgaWYgKCFmaWxlcy5sZW5ndGgpIHtcbiAgICAgICAgY29uc3QgaW50ZW50ID0gSlNPTi5zdHJpbmdpZnkoW3Jvb20uaWQsIHRleHQsIHJlcGx5VG9JZF0pO1xuICAgICAgICBjb25zdCBkYXRhID0gYXdhaXQgdGhpcy5hcGkucmVxdWVzdDx7IG1lc3NhZ2U6IE1lc3NhZ2UgfT4ocm91dGUocm9vbSkgKyAnL21lc3NhZ2VzJywge1xuICAgICAgICAgIHRleHQsXG4gICAgICAgICAgcmVwbHlUb0lkLFxuICAgICAgICAgIGNsaWVudE1lc3NhZ2VJZDogdGhpcy5rZXkoaW50ZW50KSxcbiAgICAgICAgfSk7XG4gICAgICAgIHRoaXMua2V5cy5kZWxldGUoaW50ZW50KTtcbiAgICAgICAgdGhpcy5tZXJnZShyb29tLCBbZGF0YS5tZXNzYWdlXSk7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBmb3IgKGNvbnN0IFtpbmRleCwgZmlsZV0gb2YgZmlsZXMuZW50cmllcygpKSB7XG4gICAgICAgICAgY29uc3QgcGF0aCA9IHJvdXRlKHJvb20pICsgJy91cGxvYWRzJztcbiAgICAgICAgICBsZXQgdXBsb2FkID0gdGhpcy51cGxvYWRzLmdldChmaWxlKTtcbiAgICAgICAgICBpZiAodXBsb2FkPy5kb25lKSBjb250aW51ZTtcbiAgICAgICAgICBpZiAoIXVwbG9hZCkge1xuICAgICAgICAgICAgY29uc3QgcmVzdWx0ID0gYXdhaXQgdGhpcy5hcGkucmVxdWVzdDx7IGZpbGVJZDogc3RyaW5nIH0+KHBhdGgsIGZpbGUpO1xuICAgICAgICAgICAgdGhpcy51cGxvYWRzLnNldChmaWxlLCAodXBsb2FkID0geyBpZDogcmVzdWx0LmZpbGVJZCB9KSk7XG4gICAgICAgICAgfVxuICAgICAgICAgIGNvbnN0IHRhcmdldCA9IHBhdGggKyAnLycgKyBzZWdtZW50KHVwbG9hZC5pZCk7XG4gICAgICAgICAgY29uc3QgZGF0YSA9IGF3YWl0IHRoaXMuYXBpXG4gICAgICAgICAgICAucmVxdWVzdDx7XG4gICAgICAgICAgICAgIG1lc3NhZ2U6IE1lc3NhZ2U7XG4gICAgICAgICAgICB9Pih0YXJnZXQsIHsgdGV4dDogaW5kZXggPyAnJyA6IHRleHQsIHJlcGx5VG9JZDogaW5kZXggPyB1bmRlZmluZWQgOiByZXBseVRvSWQgfSlcbiAgICAgICAgICAgIC5jYXRjaChhc3luYyAoZSkgPT4ge1xuICAgICAgICAgICAgICBpZiAoIXJldHJ5YWJsZShlKSkgdGhyb3cgZTtcbiAgICAgICAgICAgICAgY29uc3Qgc3RhdHVzID0gYXdhaXQgdGhpcy5hcGkucmVxdWVzdDx7IG1lc3NhZ2U/OiBNZXNzYWdlIH0+KHRhcmdldCk7XG4gICAgICAgICAgICAgIGlmICghc3RhdHVzLm1lc3NhZ2UpIHRocm93IGU7XG4gICAgICAgICAgICAgIHJldHVybiB7IG1lc3NhZ2U6IHN0YXR1cy5tZXNzYWdlIH07XG4gICAgICAgICAgICB9KTtcbiAgICAgICAgICB1cGxvYWQuZG9uZSA9IHRydWU7XG4gICAgICAgICAgdGhpcy5tZXJnZShyb29tLCBbZGF0YS5tZXNzYWdlXSk7XG4gICAgICAgICAgdGhpcy5ob29rcy5lbWl0KCk7XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICAgIGlmIChyb29tLm5ld2VyICYmIHRoaXMuY3VycmVudCA9PT0gcm9vbSkgYXdhaXQgdGhpcy5wYWdlKHJvb20sIHVuZGVmaW5lZCwgJ2xhdGVzdCcpO1xuICAgICAgdGhpcy5zY2hlZHVsZVJvb20oKTtcbiAgICB9KTtcbiAgfVxuICBhY3Rpb24ocm9vbTogQ2hhdFJvb20sIG06IENoYXRNZXNzYWdlLCBhY3Rpb246ICdlZGl0JyB8ICdkZWxldGUnIHwgJ3BpbicgfCAncmVhY3QnLCB2YWx1ZSA9ICcnKSB7XG4gICAgcmV0dXJuIHRoaXMucGVyZm9ybShhc3luYyAoKSA9PiB7XG4gICAgICBsZXQgcGFyYW1zOiBvYmplY3QgPSB7fTtcbiAgICAgIGlmIChhY3Rpb24gPT09ICdlZGl0JykgcGFyYW1zID0geyB0ZXh0OiB0aGlzLmVuY29kZShyb29tLCB2YWx1ZSkgfTtcbiAgICAgIGlmIChhY3Rpb24gPT09ICdwaW4nKSBwYXJhbXMgPSB7IHBpbm5lZDogIW0ucGlubmVkIH07XG4gICAgICBpZiAoYWN0aW9uID09PSAncmVhY3QnKSB7XG4gICAgICAgIGNvbnN0IHN5bWJvbCA9IHN5bWJvbEtleSh2YWx1ZSk7XG4gICAgICAgIGNvbnN0IGV4aXN0aW5nID0gT2JqZWN0LmtleXMobS5yZWFjdGlvbkNvZGVzIHx8IHt9KS5maW5kKChrKSA9PiBzeW1ib2xLZXkoaykgPT09IHN5bWJvbCk7XG4gICAgICAgIGlmICghZXhpc3RpbmcgJiYgIXRoaXMuZW1vamlDb2Rlcykge1xuICAgICAgICAgIGNvbnN0IGVudHJpZXMgPSBhd2FpdCB0aGlzLmFzc2V0cy5saXN0KCk7XG4gICAgICAgICAgdGhpcy5lbW9qaUNvZGVzID0gbmV3IE1hcChlbnRyaWVzLm1hcCgoZSkgPT4gW3N5bWJvbEtleShlWzFdKSwgZVsyXV0pKTtcbiAgICAgICAgICB0aGlzLmVtb2ppQ29kZXMuc2V0KCfwn5GNJywgJysxJyk7XG4gICAgICAgIH1cbiAgICAgICAgY29uc3QgZW1vamkgPSBleGlzdGluZyA/IG0ucmVhY3Rpb25Db2Rlcz8uW2V4aXN0aW5nXSA6IHRoaXMuZW1vamlDb2Rlcz8uZ2V0KHN5bWJvbCk7XG4gICAgICAgIGlmICghZW1vamkpIHRocm93IEVycm9yKCdNaXNzaW5nIGVtb2ppJyk7XG4gICAgICAgIHBhcmFtcyA9IHsgZW1vamksIHNob3VsZFJlYWN0OiAhZXhpc3RpbmcgfHwgIW0ucmVhY3Rpb25zPy5bZXhpc3RpbmddPy5pbmNsdWRlcyh0aGlzLnNlc3Npb24uc2VsZi5pZCkgfTtcbiAgICAgIH1cbiAgICAgIGNvbnN0IHJlc3VsdCA9IGF3YWl0IHRoaXMuYXBpLnJlcXVlc3Q8eyBtZXNzYWdlPzogTWVzc2FnZSB9Pihyb3V0ZShyb29tKSArICcvYWN0aW9ucycsIHtcbiAgICAgICAgYWN0aW9uLFxuICAgICAgICBtZXNzYWdlSWQ6IG0uaWQsXG4gICAgICAgIC4uLnBhcmFtcyxcbiAgICAgIH0pO1xuICAgICAgaWYgKGFjdGlvbiA9PT0gJ2RlbGV0ZScpIHRoaXMubWVyZ2Uocm9vbSwgW10sIFttLmlkXSk7XG4gICAgICBlbHNlIGlmIChyZXN1bHQubWVzc2FnZSkgdGhpcy5tZXJnZShyb29tLCBbcmVzdWx0Lm1lc3NhZ2VdKTtcbiAgICAgIGlmIChhY3Rpb24gPT09ICdwaW4nIHx8IGFjdGlvbiA9PT0gJ2RlbGV0ZScpIHZvaWQgdGhpcy5waW5zKHJvb20pLmNhdGNoKCgpID0+IHt9KTtcbiAgICAgIHRoaXMuc2NoZWR1bGVSb29tKCk7XG4gICAgfSk7XG4gIH1cbiAgZm9yd2FyZChyb29tOiBDaGF0Um9vbSwgbWVzc2FnZXM6IENoYXRNZXNzYWdlW10sIGRlc3Q6IENoYXRSb29tKSB7XG4gICAgcmV0dXJuIHRoaXMucGVyZm9ybShhc3luYyAoKSA9PiB7XG4gICAgICBjb25zdCBrZXlzID0gW107XG4gICAgICBmb3IgKGNvbnN0IG0gb2YgbWVzc2FnZXMpIHtcbiAgICAgICAgY29uc3QgaW50ZW50ID0gSlNPTi5zdHJpbmdpZnkoW3Jvb20uaWQsIG0uaWQsIGRlc3QuaWQsICdmb3J3YXJkJ10pO1xuICAgICAgICBhd2FpdCB0aGlzLmFwaS5yZXF1ZXN0KHJvdXRlKHJvb20pICsgJy9mb3J3YXJkJywge1xuICAgICAgICAgIG1lc3NhZ2VJZDogbS5pZCxcbiAgICAgICAgICBkZXN0aW5hdGlvbklkOiBkZXN0LmlkLFxuICAgICAgICAgIHJlcXVlc3RJZDogdGhpcy5rZXkoaW50ZW50KSxcbiAgICAgICAgfSk7XG4gICAgICAgIGtleXMucHVzaChpbnRlbnQpO1xuICAgICAgfVxuICAgICAgZm9yIChjb25zdCBrZXkgb2Yga2V5cykgdGhpcy5rZXlzLmRlbGV0ZShrZXkpO1xuICAgIH0pO1xuICB9XG4gIGNsb3NlKCkge1xuICAgIHdpbmRvdy5yZW1vdmVFdmVudExpc3RlbmVyKCdvbmxpbmUnLCB0aGlzLnJlc3VtZSk7XG4gICAgd2luZG93LnJlbW92ZUV2ZW50TGlzdGVuZXIoJ29mZmxpbmUnLCB0aGlzLnJldHJ5KTtcbiAgICBkb2N1bWVudC5yZW1vdmVFdmVudExpc3RlbmVyKCd2aXNpYmlsaXR5Y2hhbmdlJywgdGhpcy52aXNpYmxlKTtcbiAgICBmb3IgKGNvbnN0IHRpbWVyIG9mIFt0aGlzLnJvb21UaW1lciwgdGhpcy5saXN0VGltZXIsIHRoaXMucmV0cnlUaW1lciwgdGhpcy50eXBpbmdUaW1lciwgdGhpcy50eXBpbmdUaW1lb3V0LCB0aGlzLndhdGNoZG9nXSlcbiAgICAgIGNsZWFyVGltZW91dCh0aW1lcik7XG4gICAgdGhpcy5zb3VyY2U/LmNsb3NlKCk7XG4gICAgdGhpcy50YWJzPy5jbG9zZSgpO1xuICAgIHRoaXMudGFicyA9IHVuZGVmaW5lZDtcbiAgICB0aGlzLmFwaS5jbG9zZSgpO1xuICAgIHRoaXMuY3VycmVudCA9IHVuZGVmaW5lZDtcbiAgICB0aGlzLmtleXMuY2xlYXIoKTtcbiAgfVxufVxuIl19
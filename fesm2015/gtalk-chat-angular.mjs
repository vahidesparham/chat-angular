import * as i0 from '@angular/core';
import { InjectionToken, Injectable, Inject, Component, ChangeDetectionStrategy, Input, EventEmitter, Directive, Output, HostListener, ViewChild, ViewEncapsulation, NgModule } from '@angular/core';
import * as i2 from '@angular/common';
import { CommonModule } from '@angular/common';
import * as i3 from '@angular/forms';
import { FormsModule } from '@angular/forms';
import { BehaviorSubject, Subject, Subscription } from 'rxjs';
import { __awaiter } from 'tslib';

const GTALK_CHAT_CONFIG = new InjectionToken('GTalk chat', {
    providedIn: 'root',
    factory: () => ({}),
});

const emptyInbox = () => ({
    available: false,
    enabled: false,
    items: [],
    unread: 0,
    busy: false,
    error: false,
});
/** Serialize reads with preference and receipt writes. The live stream carries counts only. */
class LiveInbox {
    constructor(api, publish) {
        this.api = api;
        this.publish = publish;
        this.state = emptyInbox();
        this.queue = Promise.resolve();
        this.pending = 0;
        this.refreshQueued = false;
        this.lastSync = 0;
    }
    configure(available, enabled) {
        if (!available)
            this.refreshQueued = false;
        this.update(available ? { available, enabled } : emptyInbox());
    }
    update(patch) {
        if (this.api.closed)
            return;
        this.state = Object.assign(Object.assign({}, this.state), patch);
        this.publish(this.state);
    }
    enqueue(task) {
        if (!this.state.available || this.api.closed)
            return;
        this.pending++;
        this.update({ busy: true, error: false });
        this.queue = this.queue
            .then(() => __awaiter(this, void 0, void 0, function* () {
            if (this.api.closed || !this.state.available)
                return;
            yield task();
        }))
            .catch(() => this.update({ error: true }))
            .finally(() => {
            if (!--this.pending)
                this.update({ busy: false });
        });
        return this.queue;
    }
    load() {
        return __awaiter(this, void 0, void 0, function* () {
            const data = yield this.api.request('/notifications');
            if (!this.state.available)
                return;
            this.lastSync = Date.now();
            this.update({ items: data.items, unread: data.unread });
        });
    }
    refresh(count) {
        if (this.refreshQueued || !this.state.available)
            return;
        if (count === this.state.unread && Date.now() - this.lastSync < 30000)
            return;
        this.refreshQueued = true;
        return this.enqueue(() => {
            this.refreshQueued = false;
            return this.load();
        });
    }
    read(id) {
        if (!this.state.items.some((n) => n.id === id && !n.seenAt))
            return;
        return this.enqueue(() => __awaiter(this, void 0, void 0, function* () {
            yield this.api.request('/notifications/read', { id });
            yield this.load();
        }));
    }
    setEnabled(notify) {
        return this.enqueue(() => __awaiter(this, void 0, void 0, function* () {
            const result = yield this.api.request('/notifications/preferences', { notify });
            this.update({ enabled: result.notify });
            yield this.load();
        }));
    }
}

class ApiError extends Error {
    constructor(status, code, retryAfter = 0) {
        super(code);
        this.status = status;
        this.retryAfter = retryAfter;
    }
}
/** One host path and one selected room. Never replay a command after send(). */
class RoomSocket {
    constructor(path, roomId, fallback) {
        this.roomId = roomId;
        this.fallback = fallback;
        this.pending = new Map();
        this.listeners = new Map();
        this.ready = false;
        this.closed = false;
        this.opened = false;
        this.seq = 0;
        const url = new URL(path, location.origin);
        if (url.origin !== location.origin)
            throw Error('Invalid chat socket');
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        const socket = (this.socket = new WebSocket(url.href));
        this.timer = window.setTimeout(() => this.fail(), 16000);
        socket.onopen = () => {
            clearTimeout(this.timer);
            this.timer = window.setTimeout(() => this.fail(), 62000);
        };
        socket.onmessage = ({ data }) => {
            var _a, _b, _c;
            if (this.closed)
                return;
            let frame;
            try {
                frame = JSON.parse(data);
            }
            catch (_d) {
                return this.fail();
            }
            if (typeof (frame === null || frame === void 0 ? void 0 : frame.event) === 'string') {
                if (frame.event === 'ready') {
                    clearTimeout(this.timer);
                    this.ready = this.opened = true;
                }
                if (['revoked', 'reauth', 'offline'].includes(frame.event))
                    this.ready = false;
                (_a = this.listeners.get(frame.event)) === null || _a === void 0 ? void 0 : _a((_b = frame.data) !== null && _b !== void 0 ? _b : {});
                return;
            }
            const request = this.pending.get(frame === null || frame === void 0 ? void 0 : frame.id);
            if (!request)
                return;
            this.pending.delete(frame.id);
            clearTimeout(request.timer);
            if (frame.ok === true)
                request.resolve(frame.data);
            else
                request.reject(new ApiError(frame.status || 503, frame.code || 'CHAT_REQUEST_FAILED', frame.retryAfter));
            if (frame.status === 401)
                (_c = this.listeners.get('reauth')) === null || _c === void 0 ? void 0 : _c({});
        };
        // A failed HTTP Upgrade produces error then close. Only handle close once.
        socket.onclose = ({ code }) => {
            var _a, _b;
            if (this.closed)
                return;
            if (code === 4403)
                (_a = this.listeners.get('revoked')) === null || _a === void 0 ? void 0 : _a({});
            else if (code === 4401)
                (_b = this.listeners.get('reauth')) === null || _b === void 0 ? void 0 : _b({});
            else
                this.fail();
        };
    }
    on(name, handler) {
        this.listeners.set(name, handler);
    }
    request(path, body) {
        if (!this.ready || this.closed || this.socket.readyState !== WebSocket.OPEN)
            return;
        const match = /^\/conversations\/([^/]+)\/(messages|read|typing)$/.exec(path);
        if (path !== '/presence' && (!match || match[1] !== this.roomId))
            return;
        const action = !match ? 'presence' : match[2] === 'messages' ? 'send' : match[2];
        if (this.pending.size >= 8 || this.socket.bufferedAmount > 131072)
            return Promise.reject(new ApiError(429, 'CHAT_RATE_LIMITED', 1));
        const id = String(++this.seq);
        const frame = JSON.stringify({ id, action, roomId: match === null || match === void 0 ? void 0 : match[1], body });
        return new Promise((resolve, reject) => {
            const timer = window.setTimeout(() => {
                this.pending.delete(id);
                reject(new ApiError(504, 'CHAT_ACK_TIMEOUT'));
                this.fail();
            }, 25000);
            this.pending.set(id, { timer, resolve: value => resolve(value), reject });
            try {
                this.socket.send(frame);
            }
            catch (_a) {
                this.fail();
            }
        });
    }
    fail() {
        var _a;
        if (this.closed)
            return;
        this.close();
        if (!this.opened)
            this.fallback();
        else
            (_a = this.onerror) === null || _a === void 0 ? void 0 : _a.call(this);
    }
    close() {
        if (this.closed)
            return;
        this.closed = true;
        clearTimeout(this.timer);
        this.socket.onopen = this.socket.onmessage = this.socket.onclose = null;
        this.socket.close();
        this.listeners.clear();
        for (const request of this.pending.values()) {
            clearTimeout(request.timer);
            request.reject(new ApiError(503, 'CHAT_ACK_INTERRUPTED'));
        }
        this.pending.clear();
    }
}

function segment(id) {
    if (typeof id !== 'string' || !/^[\w-][\w.-]{0,127}$/.test(id))
        throw Error('Invalid chat identifier');
    return id;
}
const route = (r) => '/conversations/' + segment(r.id);
const postHeaders = { 'Content-Type': 'application/json', 'X-GTalk-Chat': '1' };
/** The embedding application's same-origin backend owns the proof cookie and renews its upstream grant. */
class LiveApi {
    constructor(endpoint, expired) {
        this.expired = expired;
        this.path = '';
        this.websocket = false;
        this.retrySocketAt = 0;
        this.requests = new Set();
        this.closed = false;
        const base = new URL(endpoint, location.origin);
        if (!/^https?:$/.test(base.protocol) || base.origin !== location.origin || base.username || base.password ||
            base.search || base.hash || base.pathname.includes('//') || /%2f|%5c/i.test(base.pathname))
            throw Error('Invalid chat host');
        this.base = base.pathname.replace(/\/$/, '');
    }
    start(context) {
        return __awaiter(this, void 0, void 0, function* () {
            const { path, organizationId, websocket } = yield this.request('/connect', context);
            if (!organizationId || typeof path !== 'string' || !path.startsWith(this.base + '/') ||
                !/^[a-z0-9_-]+$/i.test(path.slice(this.base.length + 1)))
                throw Error('Invalid session path');
            this.path = path;
            this.websocket = websocket === true;
            const me = yield this.identity();
            if (me.organizationId !== organizationId || !me.userId)
                throw Error('Invalid chat scope');
            return me;
        });
    }
    identity() {
        return this.request('/session');
    }
    url(path) {
        if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\'))
            throw Error('Invalid chat path');
        return (this.path || this.base) + path;
    }
    events(roomId, fallback) {
        var _a;
        const query = roomId ? '?roomId=' + segment(roomId) : '';
        (_a = this.socket) === null || _a === void 0 ? void 0 : _a.close();
        this.socket = undefined;
        if (this.websocket && typeof WebSocket !== 'undefined' && Date.now() >= this.retrySocketAt) {
            try {
                const socket = new RoomSocket(this.url('/ws' + query), roomId, () => {
                    if (this.closed || socket !== this.socket)
                        return;
                    this.retrySocketAt = Date.now() + 120000;
                    fallback();
                });
                this.socket = socket;
                return socket;
            }
            catch (_b) {
                this.retrySocketAt = Date.now() + 120000;
            }
        }
        return new EventSource(this.url('/conversations/events' + query));
    }
    request(path, body) {
        var _a, _b;
        return __awaiter(this, void 0, void 0, function* () {
            if (this.closed)
                throw Error('Closed');
            const command = body && ((_a = this.socket) === null || _a === void 0 ? void 0 : _a.request(path, body));
            if (command)
                return command;
            const control = new AbortController();
            this.requests.add(control);
            const file = body instanceof File ? body : undefined;
            const timer = setTimeout(() => control.abort(), file || path.endsWith('/forward') ? 180000 : path.includes('/uploads/') ? 55000 : 25000);
            try {
                const result = yield fetch(this.url(path), {
                    method: body ? 'POST' : 'GET',
                    signal: control.signal,
                    credentials: 'same-origin',
                    mode: 'same-origin',
                    referrerPolicy: 'origin',
                    cache: 'no-store',
                    redirect: 'error',
                    headers: file
                        ? {
                            'X-GTalk-Chat': '1',
                            'Content-Type': 'application/octet-stream',
                            'X-File-Name': encodeURIComponent(file.name),
                            'X-File-Size': String(file.size),
                            'X-File-Type': file.type || 'application/octet-stream',
                        }
                        : body
                            ? postHeaders
                            : {},
                    body: file || (body ? JSON.stringify(body) : undefined),
                });
                if (this.path && (result.status === 401 || (path === '/session' && result.status === 403)))
                    this.expired();
                const payload = yield result.json().catch(() => null);
                if (this.closed)
                    throw Error('Closed');
                if (!result.ok || !(payload === null || payload === void 0 ? void 0 : payload.ok)) {
                    const delay = (_b = result.headers) === null || _b === void 0 ? void 0 : _b.get('Retry-After');
                    const seconds = delay && !/^\d+$/.test(delay) ? Math.ceil((Date.parse(delay) - Date.now()) / 1000) : Number(delay);
                    throw new ApiError(result.ok && !payload ? 502 : result.status, (payload === null || payload === void 0 ? void 0 : payload.code) || 'CHAT_REQUEST_FAILED', seconds || 0);
                }
                return payload.data;
            }
            finally {
                clearTimeout(timer);
                this.requests.delete(control);
            }
        });
    }
    close() {
        var _a;
        if (this.closed)
            return;
        this.closed = true;
        (_a = this.socket) === null || _a === void 0 ? void 0 : _a.close();
        for (const request of this.requests)
            request.abort();
        if (this.path)
            void fetch(this.url('/logout'), {
                method: 'POST',
                headers: postHeaders,
                body: '{}',
                keepalive: true,
                credentials: 'same-origin',
                mode: 'same-origin',
                referrerPolicy: 'origin',
                redirect: 'error',
            }).catch(() => { });
    }
}

const windowSize = 90;
const symbolKey = (emoji) => emoji.replace(/\uFE0F/g, '');
const tones = ['teal', 'sky', 'orange', 'purple', 'rose', 'green'];
const byTime = (a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id);
const userId = (name) => name.replace(/^oc-/, '');
const throttled = (e) => e instanceof ApiError && e.status === 429;
const delayFor = (seconds) => Math.min(3600, Math.max(1, seconds || 5)) * 1000;
const retryable = (e) => !(e instanceof ApiError) || e.status >= 500 || e.status === 429;
/** All state here belongs to exactly one server session. Never reuse across host users. */
class LiveChat {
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
            var _a;
            if (!document.hidden) {
                if (!this.source || Date.now() - this.lastEvent > 30000) {
                    (_a = this.source) === null || _a === void 0 ? void 0 : _a.close();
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
        this.resume = () => __awaiter(this, void 0, void 0, function* () {
            var _a;
            if (this.api.closed || this.resuming || !navigator.onLine || this.source)
                return;
            clearTimeout(this.retryTimer);
            this.retryTimer = undefined;
            if (this.reconnectAfter > Date.now())
                return this.retry();
            this.resuming = true;
            try {
                const me = yield this.api.identity();
                if (this.api.closed)
                    return;
                if (me.userId !== this.session.self.id || me.organizationId !== this.session.organizationId) {
                    this.hooks.revoked();
                    return;
                }
                this.inbox.configure(!!((_a = me.capabilities) === null || _a === void 0 ? void 0 : _a.notifications), me.notify);
                if (!this.source) {
                    yield Promise.all([this.contacts(), this.list()]);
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
        });
        this.retry = () => {
            var _a;
            if (this.api.closed)
                return;
            clearTimeout(this.watchdog);
            (_a = this.source) === null || _a === void 0 ? void 0 : _a.close();
            this.source = undefined;
            this.hooks.connected(false);
            if (navigator.onLine === false) {
                clearTimeout(this.retryTimer);
                this.retryTimer = undefined;
                return;
            }
            if (this.retryTimer)
                return;
            this.retryTimer = window.setTimeout(this.resume, Math.max(this.reconnectAfter - Date.now(), Math.min(30000, 800 * Math.pow(2, this.retries++))) + Math.random() * 400);
        };
        this.api = new LiveApi(base, hooks.revoked);
        this.inbox = new LiveInbox(this.api, hooks.inbox);
    }
    start(context) {
        var _a, _b;
        return __awaiter(this, void 0, void 0, function* () {
            const me = yield this.api.start(context);
            const self = { id: me.userId, name: me.name, presence: 'online', tone: 'blue' };
            this.people.set(self.id, self);
            this.session = {
                organizationId: me.organizationId,
                self,
                contacts: [],
                rooms: [],
                capabilities: { calls: false, createRooms: false, notifications: !!((_a = me.capabilities) === null || _a === void 0 ? void 0 : _a.notifications) },
            };
            yield Promise.all([this.contacts(), this.list()]);
            this.hydratePeers();
            this.inbox.configure(!!((_b = me.capabilities) === null || _b === void 0 ? void 0 : _b.notifications), me.notify);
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
                catch (_c) {
                    // Storage-restricted hosts can rely on stream events and visibility refreshes.
                }
            }
            window.addEventListener('online', this.resume);
            window.addEventListener('offline', this.retry);
            document.addEventListener('visibilitychange', this.visible);
            return this.session;
        });
    }
    contacts() {
        return __awaiter(this, void 0, void 0, function* () {
            const { contacts } = yield this.api.request('/contacts');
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
        });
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
    resolve(kind, externalId) {
        var _a;
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const { roomId } = yield this.api.request('/resolve', { kind, externalId });
                if (!this.rooms.has(roomId))
                    yield this.list();
                return ((_a = this.rooms.get(roomId)) === null || _a === void 0 ? void 0 : _a.kind) === kind ? roomId : undefined;
            }
            catch (e) {
                this.error(e);
                return undefined;
            }
        });
    }
    info(room) {
        let h = this.history.get(room);
        if (!h)
            this.history.set(room, (h = { removed: new Set() }));
        return h;
    }
    list() {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.listing) {
                this.listAgain = true;
                return;
            }
            this.listing = true;
            try {
                const data = yield this.api.request('/conversations');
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
                        tone: (peer === null || peer === void 0 ? void 0 : peer.tone) || (kind === 'group' ? 'teal' : 'purple'),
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
        });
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
        return (text || '').replace(/(@?)oc-([a-f0-9]{32})\b/g, (_, prefix, id) => { var _a; return prefix + (((_a = this.people.get(id)) === null || _a === void 0 ? void 0 : _a.name) || 'کاربر'); });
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
        var _a, _b, _c, _d, _e, _f, _g;
        if (room !== this.current)
            return;
        const info = this.info(room);
        if (!rows.length && !deleted.length)
            return;
        const items = new Map(room.messages.map((m) => [m.id, m]));
        for (const id of deleted) {
            const old = items.get(id);
            if ((_a = old === null || old === void 0 ? void 0 : old.attachments) === null || _a === void 0 ? void 0 : _a.length)
                room.files = (_b = room.files) === null || _b === void 0 ? void 0 : _b.filter((f) => !old.attachments.some((item) => item.url === f.url));
            items.delete(id);
            info.removed.add(id);
            if (info.removed.size > 200)
                info.removed.delete(info.removed.values().next().value);
            if (((_c = room.pinnedPreview) === null || _c === void 0 ? void 0 : _c.id) === id)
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
            if ((previous === null || previous === void 0 ? void 0 : previous.updatedAt) && previous.updatedAt > Date.parse(m.updatedAt))
                continue;
            if (!this.people.has(m.sender.id))
                this.people.set(m.sender.id, m.sender);
            const q = (_d = m.quotes) === null || _d === void 0 ? void 0 : _d[0];
            const message = {
                id: m.id,
                text: this.display(m.text),
                sentAt: Date.parse(m.sentAt),
                updatedAt: Date.parse(m.updatedAt),
                sender: m.sender.id,
                edited: !!m.editedAt,
                forwardedFrom: (_e = m.forwarded) === null || _e === void 0 ? void 0 : _e.author,
                pinned: m.pinned,
                read: this.seen(room, Date.parse(m.sentAt), m.id),
                attachments: (_f = m.attachments) === null || _f === void 0 ? void 0 : _f.map((file) => this.attachment(room, m.id, file)),
                replyTo: q === null || q === void 0 ? void 0 : q.messageId,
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
            if (!m.pinned && ((_g = room.pinnedPreview) === null || _g === void 0 ? void 0 : _g.id) === m.id)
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
    members(room, offset = 0) {
        return __awaiter(this, void 0, void 0, function* () {
            if (room.kind === 'direct' || this.memberRequests.has(room))
                return;
            this.memberRequests.add(room);
            try {
                const data = yield this.api.request(route(room) + '/members?offset=' + offset);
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
        });
    }
    files(room, older = false) {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.fileRequests.has(room))
                return;
            const info = this.info(room);
            this.fileRequests.add(room);
            try {
                const next = {};
                const pages = yield Promise.all(['media', 'files'].map((kind) => __awaiter(this, void 0, void 0, function* () {
                    var _a;
                    const cursor = (_a = room.olderFiles) === null || _a === void 0 ? void 0 : _a[kind];
                    if (older && !cursor)
                        return [];
                    const data = yield this.api.request(route(room) + '/attachments?kind=' + kind + (older ? '&previous=' + encodeURIComponent(cursor) : ''));
                    next[kind] = data.previous;
                    return data.items
                        .filter((item) => !this.info(room).removed.has(item.messageId))
                        .map((item) => this.attachment(room, item.messageId, item.file));
                })));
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
        });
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
    pins(room) {
        return __awaiter(this, void 0, void 0, function* () {
            const info = this.info(room);
            const data = yield this.api.request(route(room) + '/pins');
            if (this.history.get(room) !== info || this.current !== room)
                return;
            room.pinnedPreview = this.hits(data).find(m => !info.removed.has(m.id));
            this.hooks.emit();
        });
    }
    search(room, query, previous) {
        return __awaiter(this, void 0, void 0, function* () {
            const params = new URLSearchParams({ q: query });
            if (previous)
                params.set('previous', previous);
            try {
                const response = yield this.api.request(route(room) + '/search?' + params);
                return { items: this.hits(response), previous: response.previous };
            }
            catch (e) {
                this.error(e);
                return { items: [], previous: undefined };
            }
        });
    }
    page(room, around, direction = 'older') {
        return __awaiter(this, void 0, void 0, function* () {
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
                const page = yield this.api.request(route(room) + '/messages?' + params);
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
        });
    }
    scheduleRoom() {
        if (this.roomTimer || !this.current || this.api.closed)
            return;
        this.roomTimer = window.setTimeout(() => {
            this.roomTimer = undefined;
            void this.sync();
        }, Math.max(250, this.refreshAfter - Date.now()));
    }
    sync() {
        var _a, _b, _c, _d;
        return __awaiter(this, void 0, void 0, function* () {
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
                const page = yield this.api.request(route(room) + (info.since ? '/update?since=' + encodeURIComponent(info.since) : '/messages'));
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
                const first = (_b = (_a = room.messages[0]) === null || _a === void 0 ? void 0 : _a.sentAt) !== null && _b !== void 0 ? _b : Infinity;
                const updates = (page.updated || []).filter((m) => ids.has(m.id) || Date.parse(m.sentAt) >= first);
                this.merge(room, [...page.messages, ...updates], page.deleted);
                this.updateUnread(room, (_d = (_c = page.readGuard) === null || _c === void 0 ? void 0 : _c.unread) !== null && _d !== void 0 ? _d : 0);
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
        });
    }
    updateUnread(room, unread) {
        if (room.unread === unread)
            return;
        room.unread = unread;
        this.session.rooms = this.session.rooms.slice();
    }
    read(room) {
        var _a;
        return __awaiter(this, void 0, void 0, function* () {
            const info = this.info(room);
            if (!info.guard || !room.readPending || room.newer || info.paging || info.reading || this.current !== room)
                return;
            const guard = info.guard;
            info.reading = true;
            room.readPending = false;
            try {
                const result = yield this.api.request(route(room) + '/read', guard);
                if (this.history.get(room) !== info)
                    return;
                if (info.guard === guard) {
                    this.updateUnread(room, result.unread);
                    info.guard = undefined;
                }
                if (guard.unread) {
                    this.inbox.refresh();
                    (_a = this.tabs) === null || _a === void 0 ? void 0 : _a.postMessage('list');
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
        });
    }
    select(room) {
        if (this.current === room && this.source && !(room === null || room === void 0 ? void 0 : room.failed))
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
        var _a;
        if (this.api.closed)
            return;
        if (navigator.onLine === false || Date.now() < this.reconnectAfter)
            return this.retry();
        clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
        (_a = this.source) === null || _a === void 0 ? void 0 : _a.close();
        this.lastReady = 0;
        const room = this.current;
        const source = this.api.events(room === null || room === void 0 ? void 0 : room.id, () => {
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
                catch (_a) {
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
            if (state === null || state === void 0 ? void 0 : state.retryAfter)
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
            if ((person === null || person === void 0 ? void 0 : person.id) === this.session.self.id)
                return;
            clearTimeout(this.typingTimeout);
            room.typing = data.active ? (person === null || person === void 0 ? void 0 : person.name) || 'یک نفر' : undefined;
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
    perform(task) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield task();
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
        });
    }
    presence(status) {
        return this.perform(() => __awaiter(this, void 0, void 0, function* () {
            yield this.api.request('/presence', { status });
            this.session.self.presence = status;
        }));
    }
    setting(room, op) {
        return this.perform(() => __awaiter(this, void 0, void 0, function* () {
            var _a;
            const archive = op === 'visibility';
            const next = archive ? !room.archived : !room.muted;
            yield this.api.request(route(room) + '/' + op, archive ? { open: !next } : { muted: next });
            if (archive) {
                room.archived = next;
                this.session.rooms = this.session.rooms.slice();
                if (this.current === room)
                    this.hooks.removed();
            }
            else
                room.muted = next;
            (_a = this.tabs) === null || _a === void 0 ? void 0 : _a.postMessage('list');
        }));
    }
    key(intent) {
        const value = this.keys.get(intent) || crypto.randomUUID();
        if (this.keys.size >= 64)
            this.keys.delete(this.keys.keys().next().value);
        this.keys.set(intent, value);
        return value;
    }
    send(room, text, files, replyToId) {
        return this.perform(() => __awaiter(this, void 0, void 0, function* () {
            this.typing(room, false);
            text = this.encode(room, text);
            if (!files.length) {
                const intent = JSON.stringify([room.id, text, replyToId]);
                const data = yield this.api.request(route(room) + '/messages', {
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
                    if (upload === null || upload === void 0 ? void 0 : upload.done)
                        continue;
                    if (!upload) {
                        const result = yield this.api.request(path, file);
                        this.uploads.set(file, (upload = { id: result.fileId }));
                    }
                    const target = path + '/' + segment(upload.id);
                    const data = yield this.api
                        .request(target, { text: index ? '' : text, replyToId: index ? undefined : replyToId })
                        .catch((e) => __awaiter(this, void 0, void 0, function* () {
                        if (!retryable(e))
                            throw e;
                        const status = yield this.api.request(target);
                        if (!status.message)
                            throw e;
                        return { message: status.message };
                    }));
                    upload.done = true;
                    this.merge(room, [data.message]);
                    this.hooks.emit();
                }
            }
            if (room.newer && this.current === room)
                yield this.page(room, undefined, 'latest');
            this.scheduleRoom();
        }));
    }
    action(room, m, action, value = '') {
        return this.perform(() => __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d;
            let params = {};
            if (action === 'edit')
                params = { text: this.encode(room, value) };
            if (action === 'pin')
                params = { pinned: !m.pinned };
            if (action === 'react') {
                const symbol = symbolKey(value);
                const existing = Object.keys(m.reactionCodes || {}).find((k) => symbolKey(k) === symbol);
                if (!existing && !this.emojiCodes) {
                    const entries = yield this.assets.list();
                    this.emojiCodes = new Map(entries.map((e) => [symbolKey(e[1]), e[2]]));
                    this.emojiCodes.set('👍', '+1');
                }
                const emoji = existing ? (_a = m.reactionCodes) === null || _a === void 0 ? void 0 : _a[existing] : (_b = this.emojiCodes) === null || _b === void 0 ? void 0 : _b.get(symbol);
                if (!emoji)
                    throw Error('Missing emoji');
                params = { emoji, shouldReact: !existing || !((_d = (_c = m.reactions) === null || _c === void 0 ? void 0 : _c[existing]) === null || _d === void 0 ? void 0 : _d.includes(this.session.self.id)) };
            }
            const result = yield this.api.request(route(room) + '/actions', Object.assign({ action, messageId: m.id }, params));
            if (action === 'delete')
                this.merge(room, [], [m.id]);
            else if (result.message)
                this.merge(room, [result.message]);
            if (action === 'pin' || action === 'delete')
                void this.pins(room).catch(() => { });
            this.scheduleRoom();
        }));
    }
    forward(room, messages, dest) {
        return this.perform(() => __awaiter(this, void 0, void 0, function* () {
            const keys = [];
            for (const m of messages) {
                const intent = JSON.stringify([room.id, m.id, dest.id, 'forward']);
                yield this.api.request(route(room) + '/forward', {
                    messageId: m.id,
                    destinationId: dest.id,
                    requestId: this.key(intent),
                });
                keys.push(intent);
            }
            for (const key of keys)
                this.keys.delete(key);
        }));
    }
    close() {
        var _a, _b;
        window.removeEventListener('online', this.resume);
        window.removeEventListener('offline', this.retry);
        document.removeEventListener('visibilitychange', this.visible);
        for (const timer of [this.roomTimer, this.listTimer, this.retryTimer, this.typingTimer, this.typingTimeout, this.watchdog])
            clearTimeout(timer);
        (_a = this.source) === null || _a === void 0 ? void 0 : _a.close();
        (_b = this.tabs) === null || _b === void 0 ? void 0 : _b.close();
        this.tabs = undefined;
        this.api.close();
        this.current = undefined;
        this.keys.clear();
    }
}

const presenceLabels = {
    online: 'آنلاین',
    away: 'دور از دسترس',
    busy: 'مشغول',
    offline: 'آفلاین',
};
const fa = (value) => value.toLocaleString('fa-IR');
function normalize(value) {
    return value
        .trim()
        .toLowerCase()
        .replace(/ي/g, 'ی')
        .replace(/ك/g, 'ک')
        .replace(/[\u200c\s]+/g, ' ');
}
function initials(person) {
    return person.name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0])
        .join(' ')
        .toUpperCase();
}
const clock = new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const date = new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'long' });
const time = (ms) => clock.format(ms);
function day(ms) {
    const d = new Date();
    const today = d.setHours(0, 0, 0, 0);
    const yesterday = d.setDate(d.getDate() - 1);
    return ms >= today ? 'امروز' : ms >= yesterday ? 'دیروز' : date.format(ms);
}
function brief(message) {
    var _a, _b;
    return (message === null || message === void 0 ? void 0 : message.text) || ((_b = (_a = message === null || message === void 0 ? void 0 : message.attachments) === null || _a === void 0 ? void 0 : _a[0]) === null || _b === void 0 ? void 0 : _b.name) || '';
}
function roomStatus(room) {
    var _a;
    if (room.typing)
        return room.typing + ' در حال نوشتن است…';
    if (room.kind === 'saved')
        return 'فضای شخصی شما';
    if (room.kind === 'direct')
        return presenceLabels[room.presence || 'offline'];
    return fa((_a = room.memberCount) !== null && _a !== void 0 ? _a : room.members.length) + ' عضو';
}
function sizeLabel(bytes) {
    return bytes >= 1048576
        ? fa(Math.round(bytes / 104857.6) / 10) + ' مگابایت'
        : fa(Math.ceil(bytes / 1024)) + ' کیلوبایت';
}
const keyFor = (_, entry) => entry.id;
const fileType = (type) => {
    if (/^image\/(jpeg|gif|png|webp|avif|bmp)$/i.test(type))
        return 'image';
    if (type.startsWith('video/'))
        return 'video';
    if (type.startsWith('audio/'))
        return 'audio';
    return 'file';
};

class Assets {
    constructor(config) {
        this.root = (config.assetsBaseUrl || 'assets/gtalk-chat').replace(/\/+$/, '') + '/';
    }
    wallpaper(file) {
        return 'url("' + encodeURI(this.root + 'telegram-web-k-' + file) + '")';
    }
}
Assets.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: Assets, deps: [{ token: GTALK_CHAT_CONFIG }], target: i0.ɵɵFactoryTarget.Injectable });
Assets.ɵprov = i0.ɵɵngDeclareInjectable({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: Assets, providedIn: 'root' });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: Assets, decorators: [{
            type: Injectable,
            args: [{ providedIn: 'root' }]
        }], ctorParameters: function () {
        return [{ type: undefined, decorators: [{
                        type: Inject,
                        args: [GTALK_CHAT_CONFIG]
                    }] }];
    } });
class IconComponent {
    constructor(assets) {
        this.assets = assets;
        this.gtIcon = '';
    }
}
IconComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: IconComponent, deps: [{ token: Assets }], target: i0.ɵɵFactoryTarget.Component });
IconComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: IconComponent, selector: "i[gtIcon]", inputs: { gtIcon: "gtIcon" }, host: { attributes: { "aria-hidden": "true" }, classAttribute: "gtIcon" }, ngImport: i0, template: '<svg fill="currentColor" width="1em" height="1em" focusable="false"><use [attr.href]="assets.root + \'icons.svg#\' + gtIcon"></use></svg>', isInline: true, changeDetection: i0.ChangeDetectionStrategy.OnPush });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: IconComponent, decorators: [{
            type: Component,
            args: [{
                    selector: 'i[gtIcon]',
                    changeDetection: ChangeDetectionStrategy.OnPush,
                    host: { class: 'gtIcon', 'aria-hidden': 'true' },
                    template: '<svg fill="currentColor" width="1em" height="1em" focusable="false"><use [attr.href]="assets.root + \'icons.svg#\' + gtIcon"></use></svg>',
                }]
        }], ctorParameters: function () { return [{ type: Assets }]; }, propDecorators: { gtIcon: [{
                type: Input
            }] } });
class AvatarComponent {
    constructor() {
        this.saved = false;
        this.self = false;
        this.initials = initials;
    }
}
AvatarComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: AvatarComponent, deps: [], target: i0.ɵɵFactoryTarget.Component });
AvatarComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: AvatarComponent, selector: "span[gtAvatar]", inputs: { gtAvatar: "gtAvatar", saved: "saved", self: "self" }, host: { attributes: { "aria-hidden": "true" }, properties: { "class": "gtAvatar.tone || \"blue\"" }, classAttribute: "avatar" }, ngImport: i0, template: "<i *ngIf=\"saved\" gtIcon=\"bookmark-simple\"></i><ng-container *ngIf=\"!saved\">{{ initials(gtAvatar) }}</ng-container><img class=\"avatarImage\" *ngIf=\"gtAvatar.avatar && gtAvatar.avatar !== missing\" [src]=\"gtAvatar.avatar\" alt=\"\" (error)=\"missing=gtAvatar.avatar\"><span *ngIf=\"gtAvatar.presence === 'online' || (self && gtAvatar.presence !== 'offline')\" class=\"onlineDot\" [attr.data-presence]=\"gtAvatar.presence\"></span>", isInline: true, dependencies: [{ kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "component", type: IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }] });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: AvatarComponent, decorators: [{
            type: Component,
            args: [{
                    selector: 'span[gtAvatar]',
                    host: { 'aria-hidden': 'true', class: 'avatar', '[class]': 'gtAvatar.tone || "blue"' },
                    template: '<i *ngIf="saved" gtIcon="bookmark-simple"></i><ng-container *ngIf="!saved">{{ initials(gtAvatar) }}</ng-container>' +
                        '<img class="avatarImage" *ngIf="gtAvatar.avatar && gtAvatar.avatar !== missing" [src]="gtAvatar.avatar" alt="" (error)="missing=gtAvatar.avatar">' +
                        '<span *ngIf="gtAvatar.presence === \'online\' || (self && gtAvatar.presence !== \'offline\')" class="onlineDot" [attr.data-presence]="gtAvatar.presence"></span>',
                }]
        }], propDecorators: { gtAvatar: [{
                type: Input
            }], saved: [{
                type: Input
            }], self: [{
                type: Input
            }] } });
class DismissDirective {
    constructor(element) {
        this.element = element;
        this.gtDismiss = new EventEmitter();
    }
    outside(event) {
        if (!event.composedPath().includes(this.element.nativeElement))
            this.gtDismiss.emit();
    }
    escape(event) {
        event.stopPropagation();
        this.gtDismiss.emit();
    }
}
DismissDirective.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: DismissDirective, deps: [{ token: i0.ElementRef }], target: i0.ɵɵFactoryTarget.Directive });
DismissDirective.ɵdir = i0.ɵɵngDeclareDirective({ minVersion: "14.0.0", version: "14.0.7", type: DismissDirective, selector: "[gtDismiss]", outputs: { gtDismiss: "gtDismiss" }, host: { listeners: { "document:pointerdown": "outside($event)", "keydown.escape": "escape($event)" } }, ngImport: i0 });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: DismissDirective, decorators: [{
            type: Directive,
            args: [{ selector: '[gtDismiss]' }]
        }], ctorParameters: function () { return [{ type: i0.ElementRef }]; }, propDecorators: { gtDismiss: [{
                type: Output
            }], outside: [{
                type: HostListener,
                args: ['document:pointerdown', ['$event']]
            }], escape: [{
                type: HostListener,
                args: ['keydown.escape', ['$event']]
            }] } });
/** Context menus stay inside the component even when embedded in a narrow host. */
class ContextDirective {
    constructor() {
        this.gtContext = new EventEmitter();
        this.held = false;
    }
    menu(event) {
        event.preventDefault();
        event.stopPropagation();
        this.cancel();
        if (!this.held)
            this.gtContext.emit(event);
    }
    press(event) {
        this.held = false;
        this.cancel();
        if (event.pointerType === 'touch')
            this.timer = setTimeout(() => {
                this.held = true;
                this.gtContext.emit(event);
            }, 500);
    }
    click(event) {
        if (this.held) {
            event.preventDefault();
            event.stopPropagation();
            this.held = false;
        }
    }
    cancel() {
        clearTimeout(this.timer);
    }
    ngOnDestroy() {
        this.cancel();
    }
}
ContextDirective.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: ContextDirective, deps: [], target: i0.ɵɵFactoryTarget.Directive });
ContextDirective.ɵdir = i0.ɵɵngDeclareDirective({ minVersion: "14.0.0", version: "14.0.7", type: ContextDirective, selector: "[gtContext]", outputs: { gtContext: "gtContext" }, host: { listeners: { "contextmenu": "menu($event)", "pointerdown": "press($event)", "click": "click($event)", "pointerup": "cancel()", "pointercancel": "cancel()", "touchmove": "cancel()" } }, ngImport: i0 });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: ContextDirective, decorators: [{
            type: Directive,
            args: [{ selector: '[gtContext]' }]
        }], propDecorators: { gtContext: [{
                type: Output
            }], menu: [{
                type: HostListener,
                args: ['contextmenu', ['$event']]
            }], press: [{
                type: HostListener,
                args: ['pointerdown', ['$event']]
            }], click: [{
                type: HostListener,
                args: ['click', ['$event']]
            }], cancel: [{
                type: HostListener,
                args: ['pointerup']
            }, {
                type: HostListener,
                args: ['pointercancel']
            }, {
                type: HostListener,
                args: ['touchmove']
            }] } });
class PositionDirective {
    constructor(element) {
        this.element = element;
    }
    ngAfterViewInit() {
        var _a, _b;
        const menu = this.element.nativeElement;
        const rect = menu.offsetParent.getBoundingClientRect();
        const event = this.gtPosition;
        const trigger = (_a = event.target) === null || _a === void 0 ? void 0 : _a.getBoundingClientRect();
        const x = (event.clientX || (trigger === null || trigger === void 0 ? void 0 : trigger.right) || 0) - rect.left;
        const y = (event.clientY || (trigger === null || trigger === void 0 ? void 0 : trigger.bottom) || 0) - rect.top;
        menu.style.left = Math.max(6, Math.min(rect.width - menu.offsetWidth - 6, x - menu.offsetWidth)) + 'px';
        menu.style.top = Math.max(6, Math.min(rect.height - menu.offsetHeight - 6, y)) + 'px';
        (_b = menu.querySelector('button')) === null || _b === void 0 ? void 0 : _b.focus({ preventScroll: true });
    }
}
PositionDirective.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: PositionDirective, deps: [{ token: i0.ElementRef }], target: i0.ɵɵFactoryTarget.Directive });
PositionDirective.ɵdir = i0.ɵɵngDeclareDirective({ minVersion: "14.0.0", version: "14.0.7", type: PositionDirective, selector: "[gtPosition]", inputs: { gtPosition: "gtPosition" }, ngImport: i0 });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: PositionDirective, decorators: [{
            type: Directive,
            args: [{ selector: '[gtPosition]' }]
        }], ctorParameters: function () { return [{ type: i0.ElementRef }]; }, propDecorators: { gtPosition: [{
                type: Input
            }] } });
class FocusDirective {
    constructor(element) {
        this.element = element;
    }
    ngAfterViewInit() {
        this.element.nativeElement.focus({ preventScroll: true });
    }
}
FocusDirective.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: FocusDirective, deps: [{ token: i0.ElementRef }], target: i0.ɵɵFactoryTarget.Directive });
FocusDirective.ɵdir = i0.ɵɵngDeclareDirective({ minVersion: "14.0.0", version: "14.0.7", type: FocusDirective, selector: "[gtFocus]", ngImport: i0 });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: FocusDirective, decorators: [{
            type: Directive,
            args: [{ selector: '[gtFocus]' }]
        }], ctorParameters: function () { return [{ type: i0.ElementRef }]; } });

const code = (symbol) => symbol.replace(/\uFE0F/g, '');
const keywords = {
    '😀': 'لبخند خنده',
    '😄': 'خنده شادی',
    '😊': 'لبخند خوشحال',
    '😂': 'خنده اشک',
    '🤣': 'قهقهه خنده',
    '😍': 'عشق',
    '❤': 'عشق قلب قرمز',
    '💙': 'قلب آبی',
    '👍': 'تایید عالی لایک',
    '👎': 'دیسلایک',
    '🙏': 'تشکر ممنون',
    '👋': 'سلام خداحافظ',
    '👏': 'تشویق',
    '😢': 'گریه غم',
    '🔥': 'آتش',
    '🎉': 'جشن تبریک',
    '⚽': 'فوتبال',
    '🍎': 'سیب',
    '🐱': 'گربه',
    '☕': 'قهوه چای',
    '🚗': 'ماشین',
    '🇮🇷': 'ایران',
    '✅': 'تیک تایید',
    '💡': 'لامپ ایده',
};
class EmojiAssets {
    constructor(assets) {
        this.assets = assets;
        this.sprites = new Map();
        this.animations = new Map();
    }
    json(name) {
        return __awaiter(this, void 0, void 0, function* () {
            const response = yield fetch(this.assets.root + name, { credentials: 'same-origin' });
            if (!response.ok)
                throw new Error('Emoji asset unavailable');
            return response.json();
        });
    }
    list() {
        return (this.catalog || (this.catalog = this.json('emoji-catalog.json').catch((error) => {
            this.catalog = undefined;
            throw error;
        })));
    }
    load() {
        return (this.loading || (this.loading = this.json('emoji-assets.json')
            .then((index) => {
            const n = index.columns, root = this.assets.root + 'emoji/assets/';
            for (const [file, names] of index.sheets)
                names.split(' ').forEach((symbol, i) => {
                    this.sprites.set(symbol, {
                        backgroundImage: 'url("' + root + file + '")',
                        backgroundSize: n * 100 + '% ' + n * 100 + '%',
                        backgroundPosition: ((i % n) * 100) / (n - 1) + '% ' + (Math.floor(i / n) * 100) / (n - 1) + '%',
                    });
                });
            for (const [symbol, [file]] of Object.entries(index.animations))
                this.animations.set(symbol, root + file);
        })
            .catch(() => {
            this.loading = undefined;
        })));
    }
}
EmojiAssets.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: EmojiAssets, deps: [{ token: Assets }], target: i0.ɵɵFactoryTarget.Injectable });
EmojiAssets.ɵprov = i0.ɵɵngDeclareInjectable({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: EmojiAssets, providedIn: 'root' });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: EmojiAssets, decorators: [{
            type: Injectable,
            args: [{ providedIn: 'root' }]
        }], ctorParameters: function () { return [{ type: Assets }]; } });
class EmojiComponent {
    constructor(assets, cd) {
        this.assets = assets;
        this.cd = cd;
        this.symbol = '';
        this.disposed = false;
    }
    ngOnChanges() {
        this.style = this.assets.sprites.get(code(this.symbol));
        if (!this.assets.sprites.size)
            this.assets.load().then(() => {
                if (this.disposed)
                    return;
                this.style = this.assets.sprites.get(code(this.symbol));
                this.cd.markForCheck();
            });
    }
    play() {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches)
            return;
        this.playing = this.assets.animations.get(code(this.symbol));
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            this.playing = undefined;
            this.cd.markForCheck();
        }, 3000);
    }
    ngOnDestroy() {
        this.disposed = true;
        clearTimeout(this.timer);
    }
}
EmojiComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: EmojiComponent, deps: [{ token: EmojiAssets }, { token: i0.ChangeDetectorRef }], target: i0.ɵɵFactoryTarget.Component });
EmojiComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: EmojiComponent, selector: "gt-emoji", inputs: { symbol: "symbol" }, usesOnChanges: true, ngImport: i0, template: "<span *ngIf=\"style; else unicode\" class=\"fluentEmoji\" role=\"img\" [attr.aria-label]=\"symbol\" [ngStyle]=\"style\"><span class=\"srOnly\">{{symbol}}</span></span><ng-template #unicode>{{symbol}}</ng-template><img *ngIf=\"playing\" class=\"animated\" [src]=\"playing\" alt=\"\">", isInline: true, dependencies: [{ kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "directive", type: i2.NgStyle, selector: "[ngStyle]", inputs: ["ngStyle"] }], changeDetection: i0.ChangeDetectionStrategy.OnPush });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: EmojiComponent, decorators: [{
            type: Component,
            args: [{
                    selector: 'gt-emoji',
                    changeDetection: ChangeDetectionStrategy.OnPush,
                    template: '<span *ngIf="style; else unicode" class="fluentEmoji" role="img" [attr.aria-label]="symbol" [ngStyle]="style"><span class="srOnly">{{symbol}}</span></span>' +
                        '<ng-template #unicode>{{symbol}}</ng-template><img *ngIf="playing" class="animated" [src]="playing" alt="">',
                }]
        }], ctorParameters: function () { return [{ type: EmojiAssets }, { type: i0.ChangeDetectorRef }]; }, propDecorators: { symbol: [{
                type: Input
            }] } });
const parts = /((?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})\uFE0F?\p{Emoji_Modifier}?(?:\u200D(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})\uFE0F?\p{Emoji_Modifier}?)*)|https?:\/\/[^\s<>]+)/gu;
function emojiCount(text) {
    const match = text.match(parts);
    return match &&
        match.length <= 7 &&
        !match.some((item) => item.startsWith('http')) &&
        !text.replace(parts, '').trim()
        ? match.length
        : null;
}
class TextComponent {
    constructor() {
        this.links = true;
        this.pieces = [];
    }
    set text(value) {
        this.pieces = value
            .split(parts)
            .map((part, i) => i % 2 === 0 ? { plain: part } : part.startsWith('http') ? { url: part } : { emoji: part });
    }
}
TextComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: TextComponent, deps: [], target: i0.ɵɵFactoryTarget.Component });
TextComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: TextComponent, selector: "gt-text", inputs: { links: "links", text: "text" }, ngImport: i0, template: "<ng-container *ngFor=\"let p of pieces\"><a *ngIf=\"p.url && links\" [href]=\"p.url\" target=\"_blank\" rel=\"noopener noreferrer\" dir=\"ltr\">{{p.url}}</a><bdi *ngIf=\"p.url && !links\">{{p.url}}</bdi><gt-emoji #glyph *ngIf=\"p.emoji\" [symbol]=\"p.emoji\" (click)=\"glyph.play()\"></gt-emoji>{{p.plain}}</ng-container>", isInline: true, dependencies: [{ kind: "directive", type: i2.NgForOf, selector: "[ngFor][ngForOf]", inputs: ["ngForOf", "ngForTrackBy", "ngForTemplate"] }, { kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "component", type: EmojiComponent, selector: "gt-emoji", inputs: ["symbol"] }], changeDetection: i0.ChangeDetectionStrategy.OnPush });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: TextComponent, decorators: [{
            type: Component,
            args: [{
                    selector: 'gt-text',
                    changeDetection: ChangeDetectionStrategy.OnPush,
                    template: '<ng-container *ngFor="let p of pieces"><a *ngIf="p.url && links" [href]="p.url" target="_blank" rel="noopener noreferrer" dir="ltr">{{p.url}}</a><bdi *ngIf="p.url && !links">{{p.url}}</bdi>' +
                        '<gt-emoji #glyph *ngIf="p.emoji" [symbol]="p.emoji" (click)="glyph.play()"></gt-emoji>{{p.plain}}</ng-container>',
                }]
        }], propDecorators: { links: [{
                type: Input
            }], text: [{
                type: Input
            }] } });
class PickerComponent {
    constructor(assets, cd) {
        this.assets = assets;
        this.cd = cd;
        this.pick = new EventEmitter();
        this.recent = [];
        this.groups = [
            ['recent', 'اخیر', '🕒'],
            ['people', 'چهره‌ها و افراد', '😊'],
            ['nature', 'حیوانات و طبیعت', '🐱'],
            ['food', 'خوراکی‌ها', '🍎'],
            ['activity', 'فعالیت‌ها', '⚽'],
            ['travel', 'سفر و مکان‌ها', '🚗'],
            ['objects', 'اشیا', '💡'],
            ['symbols', 'نمادها', '❤️'],
            ['flags', 'پرچم‌ها', '🏁'],
        ];
        this.labels = ['پیش‌فرض', 'خیلی روشن', 'روشن', 'متوسط', 'تیره', 'خیلی تیره'];
        this.query = '';
        this.category = this.groups[1];
        this.tone = '0';
        this.limit = 84;
        this.failed = false;
        this.results = [];
        this.load();
    }
    load() {
        this.failed = false;
        this.assets
            .list()
            .then((rows) => {
            this.entries = rows;
            this.filter();
        })
            .catch(() => (this.failed = true))
            .finally(() => this.cd.markForCheck());
    }
    filter() {
        const q = normalize(this.query);
        this.limit = 84;
        const list = this.entries || [];
        if (!q && this.category[0] === 'recent') {
            this.results = this.recent.map((symbol) => ['recent', symbol, symbol, symbol, '', {}]);
        }
        else
            this.results = list.filter(([group, symbol, name, label, tags]) => q
                ? normalize([name, symbol, label, tags, keywords[code(symbol)]].join(' ')).includes(q)
                : group === this.category[0]);
    }
    symbol(entry) {
        var _a;
        return ((_a = entry[5][this.tone]) === null || _a === void 0 ? void 0 : _a[0]) || entry[1];
    }
}
PickerComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: PickerComponent, deps: [{ token: EmojiAssets }, { token: i0.ChangeDetectorRef }], target: i0.ɵɵFactoryTarget.Component });
PickerComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: PickerComponent, selector: "gt-picker", inputs: { recent: "recent" }, outputs: { pick: "pick" }, ngImport: i0, template: "<div class=\"emojiPicker\">\n  <div class=\"emojiSearch\">\n    <i gtIcon=\"magnifying-glass\"></i>\n    <input gtFocus placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0634\u06A9\u0644\u06A9\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0634\u06A9\u0644\u06A9\" [(ngModel)]=\"query\" (input)=\"filter(); list.scrollTop=0\">\n  </div>\n  <div class=\"emojiCategories\">\n    <button *ngFor=\"let g of groups\" [title]=\"g[1]\" [attr.aria-label]=\"g[1]\" [attr.aria-pressed]=\"!query && g === category\"\n      (click)=\"category=g;query='';filter();list.scrollTop=0\"><gt-emoji [symbol]=\"g[2]\"></gt-emoji></button>\n  </div>\n  <div class=\"emojiGroupHeading\">{{query ? '\u0646\u062A\u0627\u06CC\u062C \u062C\u0633\u062A\u200C\u0648\u062C\u0648' : category[1]}}\n    <select aria-label=\"\u0631\u0646\u06AF \u067E\u0648\u0633\u062A\" [(ngModel)]=\"tone\"><option *ngFor=\"let label of labels; index as i\" [value]=\"i\">{{label}}</option></select>\n  </div>\n  <div class=\"emojiResults\" #list (scroll)=\"list.scrollHeight-list.scrollTop-list.clientHeight < 70 && limit < results.length && (limit=limit+84)\">\n    <div class=\"emojiGrid\">\n      <button *ngFor=\"let e of results | slice:0:limit\" [title]=\"e[3]\" [attr.aria-label]=\"symbol(e)\" (click)=\"pick.emit(symbol(e))\">\n        <gt-emoji [symbol]=\"symbol(e)\"></gt-emoji>\n      </button>\n    </div>\n    <p *ngIf=\"!entries && !failed\">\u062F\u0631 \u062D\u0627\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A \u0634\u06A9\u0644\u06A9\u200C\u0647\u0627\u2026</p>\n    <p *ngIf=\"entries && !results.length\">\u0634\u06A9\u0644\u06A9\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.</p>\n    <button *ngIf=\"failed\" (click)=\"load()\">\u062A\u0644\u0627\u0634 \u062F\u0648\u0628\u0627\u0631\u0647</button>\n    <button class=\"emojiMore\" *ngIf=\"limit < results.length\" (click)=\"limit=limit+84\">\u0646\u0645\u0627\u06CC\u0634 \u0628\u06CC\u0634\u062A\u0631</button>\n  </div>\n</div>\n", dependencies: [{ kind: "directive", type: i2.NgForOf, selector: "[ngFor][ngForOf]", inputs: ["ngForOf", "ngForTrackBy", "ngForTemplate"] }, { kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "directive", type: i3.NgSelectOption, selector: "option", inputs: ["ngValue", "value"] }, { kind: "directive", type: i3.ɵNgSelectMultipleOption, selector: "option", inputs: ["ngValue", "value"] }, { kind: "directive", type: i3.DefaultValueAccessor, selector: "input:not([type=checkbox])[formControlName],textarea[formControlName],input:not([type=checkbox])[formControl],textarea[formControl],input:not([type=checkbox])[ngModel],textarea[ngModel],[ngDefaultControl]" }, { kind: "directive", type: i3.SelectControlValueAccessor, selector: "select:not([multiple])[formControlName],select:not([multiple])[formControl],select:not([multiple])[ngModel]", inputs: ["compareWith"] }, { kind: "directive", type: i3.NgControlStatus, selector: "[formControlName],[ngModel],[formControl]" }, { kind: "directive", type: i3.NgModel, selector: "[ngModel]:not([formControlName]):not([formControl])", inputs: ["name", "disabled", "ngModel", "ngModelOptions"], outputs: ["ngModelChange"], exportAs: ["ngModel"] }, { kind: "component", type: IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }, { kind: "directive", type: FocusDirective, selector: "[gtFocus]" }, { kind: "component", type: EmojiComponent, selector: "gt-emoji", inputs: ["symbol"] }, { kind: "pipe", type: i2.SlicePipe, name: "slice" }], changeDetection: i0.ChangeDetectionStrategy.OnPush });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: PickerComponent, decorators: [{
            type: Component,
            args: [{ selector: 'gt-picker', changeDetection: ChangeDetectionStrategy.OnPush, template: "<div class=\"emojiPicker\">\n  <div class=\"emojiSearch\">\n    <i gtIcon=\"magnifying-glass\"></i>\n    <input gtFocus placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0634\u06A9\u0644\u06A9\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0634\u06A9\u0644\u06A9\" [(ngModel)]=\"query\" (input)=\"filter(); list.scrollTop=0\">\n  </div>\n  <div class=\"emojiCategories\">\n    <button *ngFor=\"let g of groups\" [title]=\"g[1]\" [attr.aria-label]=\"g[1]\" [attr.aria-pressed]=\"!query && g === category\"\n      (click)=\"category=g;query='';filter();list.scrollTop=0\"><gt-emoji [symbol]=\"g[2]\"></gt-emoji></button>\n  </div>\n  <div class=\"emojiGroupHeading\">{{query ? '\u0646\u062A\u0627\u06CC\u062C \u062C\u0633\u062A\u200C\u0648\u062C\u0648' : category[1]}}\n    <select aria-label=\"\u0631\u0646\u06AF \u067E\u0648\u0633\u062A\" [(ngModel)]=\"tone\"><option *ngFor=\"let label of labels; index as i\" [value]=\"i\">{{label}}</option></select>\n  </div>\n  <div class=\"emojiResults\" #list (scroll)=\"list.scrollHeight-list.scrollTop-list.clientHeight < 70 && limit < results.length && (limit=limit+84)\">\n    <div class=\"emojiGrid\">\n      <button *ngFor=\"let e of results | slice:0:limit\" [title]=\"e[3]\" [attr.aria-label]=\"symbol(e)\" (click)=\"pick.emit(symbol(e))\">\n        <gt-emoji [symbol]=\"symbol(e)\"></gt-emoji>\n      </button>\n    </div>\n    <p *ngIf=\"!entries && !failed\">\u062F\u0631 \u062D\u0627\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A \u0634\u06A9\u0644\u06A9\u200C\u0647\u0627\u2026</p>\n    <p *ngIf=\"entries && !results.length\">\u0634\u06A9\u0644\u06A9\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.</p>\n    <button *ngIf=\"failed\" (click)=\"load()\">\u062A\u0644\u0627\u0634 \u062F\u0648\u0628\u0627\u0631\u0647</button>\n    <button class=\"emojiMore\" *ngIf=\"limit < results.length\" (click)=\"limit=limit+84\">\u0646\u0645\u0627\u06CC\u0634 \u0628\u06CC\u0634\u062A\u0631</button>\n  </div>\n</div>\n" }]
        }], ctorParameters: function () { return [{ type: EmojiAssets }, { type: i0.ChangeDetectorRef }]; }, propDecorators: { pick: [{
                type: Output
            }], recent: [{
                type: Input
            }] } });

/** One chat session per Angular injector. The server authorizes every live operation. */
class GtalkChatService {
    constructor(config, emoji, zone) {
        this.config = config;
        this.emoji = emoji;
        this.zone = zone;
        this.navigation = 0;
        this.state = new BehaviorSubject({ connection: 'ended', session: null, room: null, unread: 0 });
        this.drafts = new Map();
        this.resources = new Set();
        this.members = new Map();
        this.inbox = new BehaviorSubject(emptyInbox());
        this.notifications$ = this.inbox.asObservable();
        this.actions = new Subject();
        this.view$ = this.state.asObservable();
        this.notices$ = this.actions.asObservable();
    }
    get onlineMode() {
        return !!this.live;
    }
    /** Production hosts derive identity from their authenticated user. Context is only a selection hint. */
    connectLive(context = {}, initialRoomId) {
        return __awaiter(this, void 0, void 0, function* () {
            this.disconnect('loading');
            let client;
            const active = () => !!client && client === this.live;
            try {
                client = new LiveChat(this.config.apiBaseUrl || '/api/chat', this.members, this.emoji, {
                    emit: (unreadChanged) => {
                        if (active() && this.session)
                            this.zone.run(() => this.emit(this.view, !!unreadChanged));
                    },
                    connected: (ready) => {
                        const connection = ready ? 'ready' : 'offline';
                        if (active() && this.view.connection !== connection)
                            this.zone.run(() => this.emit(Object.assign(Object.assign({}, this.view), { connection }), false));
                    },
                    notice: (message) => {
                        if (active())
                            this.zone.run(() => this.notify(message));
                    },
                    inbox: (state) => {
                        if (active())
                            this.zone.run(() => this.inbox.next(state));
                    },
                    revoked: () => {
                        if (active())
                            this.zone.run(() => this.disconnect('offline'));
                    },
                    removed: () => {
                        if (active())
                            this.zone.run(() => this.closeConversation());
                    },
                    forget: (room) => {
                        if (active())
                            this.drafts.delete(room.id);
                    },
                    deleted: (room, id) => {
                        var _a;
                        if (active() && ((_a = this.drafts.get(room.id)) === null || _a === void 0 ? void 0 : _a.replyTo) === id)
                            this.drafts.get(room.id).replyTo = undefined;
                    },
                });
                this.live = client;
                const session = yield client.start(context);
                if (!active())
                    return false;
                const room = typeof initialRoomId === 'string' ? session.rooms.find((r) => r.id === initialRoomId) || null : null;
                this.zone.run(() => this.emit({ session, room, connection: 'loading', unread: 0 }));
                if (active())
                    client.select(this.view.room || undefined);
                if (active() && initialRoomId && typeof initialRoomId !== 'string')
                    yield this.openTarget(initialRoomId);
                return active();
            }
            catch (_a) {
                if (!client || active())
                    this.zone.run(() => this.disconnect('offline'));
                return false;
            }
        });
    }
    typing(room, active) {
        var _a;
        (_a = this.live) === null || _a === void 0 ? void 0 : _a.typing(room, active);
    }
    fetchFiles(room, older = false) {
        var _a;
        return this.allowed(room) ? (_a = this.live) === null || _a === void 0 ? void 0 : _a.files(room, older) : undefined;
    }
    fetchMembers(room) {
        var _a;
        return this.allowed(room) ? (_a = this.live) === null || _a === void 0 ? void 0 : _a.members(room, room.nextMember) : undefined;
    }
    fetchPage(room, around, direction) {
        var _a;
        return this.allowed(room) ? (_a = this.live) === null || _a === void 0 ? void 0 : _a.page(room, around, direction) : undefined;
    }
    search(room, term, cursor) {
        var _a;
        return this.allowed(room) ? (_a = this.live) === null || _a === void 0 ? void 0 : _a.search(room, term, cursor) : undefined;
    }
    refreshNotifications() {
        var _a;
        return (_a = this.live) === null || _a === void 0 ? void 0 : _a.inbox.refresh();
    }
    setNotificationsEnabled(enabled) {
        var _a;
        return (_a = this.live) === null || _a === void 0 ? void 0 : _a.inbox.setEnabled(enabled);
    }
    markNotificationRead(id) {
        var _a;
        return (_a = this.live) === null || _a === void 0 ? void 0 : _a.inbox.read(id);
    }
    openNotification(id) {
        const item = this.inbox.value.items.find((n) => n.id === id);
        if (!item || !this.live || !this.session)
            return false;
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
    get view() {
        return this.state.value;
    }
    get session() {
        return this.view.session;
    }
    get selfId() {
        var _a;
        return (_a = this.session) === null || _a === void 0 ? void 0 : _a.self.id;
    }
    /** Replacing a session discards previous messages, drafts, selections and temporary files. */
    connect(session, initialRoomId) {
        this.clear();
        const data = Object.assign(Object.assign({}, session), { self: Object.assign({}, session.self), contacts: session.contacts.map((c) => (Object.assign({}, c))), rooms: session.rooms.map((room) => (Object.assign(Object.assign({}, room), { members: [...room.members], messages: room.messages.map((m) => {
                    var _a;
                    return (Object.assign(Object.assign({}, m), { attachments: (_a = m.attachments) === null || _a === void 0 ? void 0 : _a.map((a) => (Object.assign({}, a))), reactions: Object.fromEntries(Object.entries(m.reactions || {}).map(([emoji, ids]) => [emoji, [...ids]])) }));
                }) }))) });
        for (const member of [data.self, ...data.contacts])
            this.members.set(member.id, member);
        this.emit({
            session: data,
            room: data.rooms.find((r) => r.id === initialRoomId) || null,
            connection: 'ready',
            unread: 0,
        });
    }
    disconnect(reason = 'ended') {
        this.clear();
        this.state.next({ session: null, room: null, connection: reason, unread: 0 });
    }
    clear() {
        var _a;
        this.navigation++;
        (_a = this.live) === null || _a === void 0 ? void 0 : _a.close();
        this.live = undefined;
        this.inbox.next(emptyInbox());
        this.resources.forEach((url) => URL.revokeObjectURL(url));
        this.resources.clear();
        this.drafts.clear();
        this.members = new Map();
    }
    emit(view = this.view, recount = true) {
        var _a;
        const unread = recount
            ? ((_a = view.session) === null || _a === void 0 ? void 0 : _a.rooms.reduce((sum, r) => sum + (r.archived || r.muted ? 0 : r.unread || 0), 0)) || 0
            : view.unread;
        this.state.next(Object.assign(Object.assign({}, view), { unread }));
    }
    allowed(room) {
        return this.roomById(room.id) === room;
    }
    roomById(id) {
        if (!this.session)
            return undefined;
        return this.live ? this.live.roomById(id) : this.session.rooms.find(r => r.id === id);
    }
    directRoom(id) {
        if (!this.session)
            return undefined;
        return this.live ? this.live.directRoom(id) : this.session.rooms.find(r => r.kind === 'direct' && r.members.includes(id));
    }
    person(id) {
        return this.members.get(id);
    }
    name(id) {
        var _a;
        return ((_a = this.person(id)) === null || _a === void 0 ? void 0 : _a.name) || 'کاربر';
    }
    notify(message) {
        this.actions.next(message);
    }
    openTarget(target) {
        var _a;
        return __awaiter(this, void 0, void 0, function* () {
            const session = this.session;
            const live = this.live;
            const request = ++this.navigation;
            if (!session || (target.organizationId !== undefined && target.organizationId !== session.organizationId))
                return false;
            if (target.kind === 'room')
                return this.openConversation(target.roomId, target.messageId);
            if (!live || !target.externalId)
                return false;
            const id = yield live.resolve(target.kind, target.externalId);
            if (request !== this.navigation || session !== this.session || !id || ((_a = this.roomById(id)) === null || _a === void 0 ? void 0 : _a.kind) !== target.kind)
                return false;
            return this.openConversation(id, target.messageId);
        });
    }
    openConversation(id, messageId) {
        var _a;
        this.navigation++;
        const room = this.roomById(id);
        if (!room)
            return false;
        room.focusMessage = messageId;
        this.emit(Object.assign(Object.assign({}, this.view), { room }), false);
        (_a = this.live) === null || _a === void 0 ? void 0 : _a.select(room);
        return true;
    }
    closeConversation() {
        var _a;
        this.navigation++;
        if (!this.view.room)
            return;
        this.emit(Object.assign(Object.assign({}, this.view), { room: null }), false);
        (_a = this.live) === null || _a === void 0 ? void 0 : _a.select();
    }
    openContact(memberId) {
        var _a, _b;
        if (memberId === this.selfId || !this.members.has(memberId))
            return false;
        const direct = this.directRoom(memberId);
        if (direct)
            return this.openConversation(direct.id);
        if (!((_b = (_a = this.session) === null || _a === void 0 ? void 0 : _a.capabilities) === null || _b === void 0 ? void 0 : _b.createRooms))
            return false;
        const person = this.person(memberId);
        if (!person)
            return false;
        return this.createRoom('direct', person.name, [memberId]);
    }
    createRoom(kind, name, ids) {
        var _a;
        const session = this.session;
        if (!((_a = session === null || session === void 0 ? void 0 : session.capabilities) === null || _a === void 0 ? void 0 : _a.createRooms) ||
            !name.trim() ||
            !ids.length ||
            ids.some((id) => !this.members.has(id)))
            return false;
        const person = this.person(ids[0]);
        const room = Object.assign(Object.assign({}, (kind === 'direct' ? person : { tone: 'teal' })), { id: crypto.randomUUID(), kind, name: name.trim(), messages: [], members: [...new Set([session.self.id, ...ids])] });
        session.rooms = [room, ...session.rooms];
        this.emit();
        return this.openConversation(room.id);
    }
    setPresence(status) {
        if (!this.session)
            return;
        if (this.live)
            return void this.live.presence(status);
        this.session.self.presence = status;
        this.emit();
    }
    archive(room) {
        if (!this.allowed(room))
            return;
        if (this.live)
            return void this.live.setting(room, 'visibility');
        room.archived = !room.archived;
        this.session.rooms = this.session.rooms.slice();
        if (this.view.room === room)
            this.closeConversation();
        else
            this.emit();
    }
    mute(room) {
        if (!this.allowed(room))
            return;
        if (this.live)
            return void this.live.setting(room, 'mute');
        room.muted = !room.muted;
        this.emit();
    }
    markRead(room) {
        if (room !== this.view.room || (!room.unread && !room.readPending))
            return;
        if (this.live)
            return void this.live.read(room);
        room.unread = 0;
        this.session.rooms = this.session.rooms.slice();
        this.emit();
    }
    draft(room) {
        if (!this.allowed(room))
            return { text: '' };
        let draft = this.drafts.get(room.id);
        if (!draft)
            this.drafts.set(room.id, (draft = { text: '' }));
        return draft;
    }
    draftText(room) {
        var _a;
        return this.allowed(room) ? (_a = this.drafts.get(room.id)) === null || _a === void 0 ? void 0 : _a.text : undefined;
    }
    send(room, text, files = [], replyTo) {
        if (!this.allowed(room) || room.readOnly || (!text.trim() && !files.length) || text.length > 5000)
            return;
        if (this.live)
            return this.live.send(room, text, files, replyTo);
        const attachments = files.map((file) => {
            const url = URL.createObjectURL(file);
            this.resources.add(url);
            return { url, name: file.name, size: file.size, type: file.type };
        });
        this.append(room, { text: text.trim(), replyTo, attachments });
        return true;
    }
    append(room, data) {
        const session = this.session;
        room.messages.push(Object.assign(Object.assign({}, data), { id: crypto.randomUUID(), sentAt: Date.now(), sender: session.self.id }));
        room.archived = false;
        session.rooms = [room, ...session.rooms.filter((r) => r !== room)];
        this.emit();
    }
    forward(source, messages, destination) {
        if (!this.allowed(source) || !this.allowed(destination) || destination.readOnly)
            return;
        if (this.live)
            return this.live.forward(source, messages, destination).then((ok) => {
                if (ok && this.view.room === source && this.allowed(destination))
                    this.openConversation(destination.id);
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
    edit(room, m, text) {
        if (this.allowed(room) &&
            !room.readOnly &&
            room.messages.includes(m) &&
            m.sender === this.selfId &&
            !m.forwardedFrom &&
            text.trim() &&
            text.length <= 5000) {
            if (this.live)
                return this.live.action(room, m, 'edit', text);
            m.text = text.trim();
            m.edited = true;
            this.emit();
            return true;
        }
        return false;
    }
    remove(room, m) {
        var _a;
        if (!this.allowed(room) || room.readOnly || m.sender !== this.selfId || !room.messages.includes(m))
            return;
        if (this.live)
            return void this.live.action(room, m, 'delete');
        room.messages.splice(room.messages.indexOf(m), 1);
        if (this.draft(room).replyTo === m.id)
            this.draft(room).replyTo = undefined;
        for (const f of m.attachments || []) {
            if (this.resources.has(f.url) &&
                !((_a = this.session) === null || _a === void 0 ? void 0 : _a.rooms.some((r) => r.messages.some((msg) => { var _a; return (_a = msg.attachments) === null || _a === void 0 ? void 0 : _a.some((a) => a.url === f.url); })))) {
                URL.revokeObjectURL(f.url);
                this.resources.delete(f.url);
            }
        }
        this.emit();
    }
    react(room, message, emoji) {
        if (!this.allowed(room) || !room.messages.includes(message))
            return;
        if (this.live)
            return void this.live.action(room, message, 'react', emoji);
        const reactions = (message.reactions || (message.reactions = {}));
        const users = reactions[emoji] || [];
        const self = this.selfId;
        reactions[emoji] = users.includes(self) ? users.filter((id) => id !== self) : [...users, self];
        if (!reactions[emoji].length)
            delete reactions[emoji];
        message.reactions = Object.assign({}, reactions);
        this.emit();
    }
    pin(room, message) {
        if (this.live &&
            this.allowed(room) &&
            !room.readOnly &&
            (room.messages.includes(message) || room.pinnedPreview === message))
            return void this.live.action(room, message, 'pin');
        if (!this.allowed(room) || room.readOnly || !room.messages.includes(message))
            return;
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
GtalkChatService.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatService, deps: [{ token: GTALK_CHAT_CONFIG }, { token: EmojiAssets }, { token: i0.NgZone }], target: i0.ɵɵFactoryTarget.Injectable });
GtalkChatService.ɵprov = i0.ɵɵngDeclareInjectable({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatService, providedIn: 'root' });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatService, decorators: [{
            type: Injectable,
            args: [{ providedIn: 'root' }]
        }], ctorParameters: function () {
        return [{ type: undefined, decorators: [{
                        type: Inject,
                        args: [GTALK_CHAT_CONFIG]
                    }] }, { type: EmojiAssets }, { type: i0.NgZone }];
    } });

class SidebarComponent {
    constructor(chat) {
        this.chat = chat;
        this.active = null;
        this.tabs = [
            ['all', 'همه'],
            ['unread', 'خوانده‌نشده'],
            ['group', 'گروه‌ها'],
            ['channel', 'کانال‌ها'],
            ['archive', 'آرشیو'],
        ];
        this.modes = [
            ['direct', 'چت شخصی', 'chat-circle'],
            ['group', 'گروه جدید', 'users'],
            ['channel', 'کانال جدید', 'megaphone'],
        ];
        this.statuses = Object.keys(presenceLabels);
        this.labels = presenceLabels;
        this.tab = 'all';
        this.query = '';
        this.peopleSearch = '';
        this.selected = new Set();
        this.roomName = '';
        this.fa = fa;
        this.keyFor = keyFor;
        this.contactLimit = 40;
        this.start = 0;
        this.count = 36;
    }
    onScroll() {
        this.context = undefined;
        const list = this.list.nativeElement;
        this.start = Math.max(0, Math.floor(list.scrollTop / SidebarComponent.rowHeight) - 6);
        this.count = Math.max(36, Math.ceil(list.clientHeight / SidebarComponent.rowHeight) + 12);
    }
    tabKey(event, index) {
        var _a;
        const n = this.tabs.length;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? n - 1 :
            event.key === 'ArrowLeft' ? (index + 1) % n : event.key === 'ArrowRight' ? (index + n - 1) % n : -1;
        if (next < 0)
            return;
        event.preventDefault();
        const button = (_a = event.currentTarget.parentElement) === null || _a === void 0 ? void 0 : _a.querySelectorAll('button')[next];
        button === null || button === void 0 ? void 0 : button.focus();
        button === null || button === void 0 ? void 0 : button.click();
    }
    resetScroll() {
        this.list.nativeElement.scrollTop = 0;
        this.start = 0;
    }
    ngAfterViewChecked() {
        if (this.active !== this.previousActive) {
            this.previousActive = this.active;
            if (this.active && this.session.rooms.length > this.count) {
                const rooms = this.rooms;
                const index = rooms.indexOf(this.active);
                const list = this.list.nativeElement;
                const top = index * SidebarComponent.rowHeight;
                if (index >= 0 && (top < list.scrollTop || top + SidebarComponent.rowHeight > list.scrollTop + list.clientHeight)) {
                    list.scrollTop = Math.max(0, top - list.clientHeight / 2);
                }
            }
        }
    }
    get windowed() {
        const rooms = this.rooms;
        const from = Math.min(this.start, Math.max(0, rooms.length - this.count));
        const end = Math.min(from + this.count, rooms.length);
        return { before: from * SidebarComponent.rowHeight, after: (rooms.length - end) * SidebarComponent.rowHeight,
            items: rooms.slice(from, end), total: rooms.length };
    }
    get rooms() {
        const term = normalize(this.query);
        const rooms = this.session.rooms;
        const cached = this.cachedRooms;
        if ((cached === null || cached === void 0 ? void 0 : cached.rooms) === rooms && cached.term === term && cached.tab === this.tab)
            return cached.results;
        const results = rooms.filter((room) => {
            if (!!room.archived !== (this.tab === 'archive'))
                return false;
            if (this.tab === 'unread' && !room.unread)
                return false;
            if ((this.tab === 'group' || this.tab === 'channel') && room.kind !== this.tab)
                return false;
            return !term || normalize(room.name + ' ' + this.preview(room)).includes(term);
        });
        this.cachedRooms = { rooms, term, tab: this.tab, results };
        return results;
    }
    get matchingPeople() {
        var _a;
        const term = normalize(this.query);
        if (!term || this.tab !== 'all' || !((_a = this.session.capabilities) === null || _a === void 0 ? void 0 : _a.createRooms))
            return [];
        const existing = new Set(this.session.rooms.filter((room) => room.kind === 'direct').flatMap((room) => room.members));
        return this.session.contacts
            .filter((p) => !existing.has(p.id) && normalize(p.name).includes(term))
            .slice(0, 40);
    }
    get contacts() {
        const term = normalize(this.peopleSearch);
        const { rooms, contacts: people, capabilities } = this.session;
        const cached = this.cachedContacts;
        if ((cached === null || cached === void 0 ? void 0 : cached.people) === people && cached.term === term && cached.rooms === rooms)
            return cached.results;
        const results = people.filter(p => ((capabilities === null || capabilities === void 0 ? void 0 : capabilities.createRooms) || !!this.chat.directRoom(p.id)) &&
            (!term || normalize(p.name).includes(term)));
        this.cachedContacts = { rooms, term, people, results };
        return results;
    }
    last(room) {
        var _a;
        const last = room.messages[room.messages.length - 1];
        return this.chat.onlineMode && ((_a = room.preview) === null || _a === void 0 ? void 0 : _a.id) !== (last === null || last === void 0 ? void 0 : last.id) ? room.preview : last;
    }
    preview(room) {
        const msg = this.last(room);
        return (brief(msg) || (room.kind === 'saved' ? 'یادداشت‌ها، لینک‌ها و فایل‌های شما' : 'هنوز پیامی ثبت نشده است.'));
    }
    stamp(ms) {
        return day(ms) === 'امروز' ? time(ms) : day(ms);
    }
    showMenu(event, room) {
        this.menu = undefined;
        this.context = { event, room };
    }
    compose(mode) {
        this.menu = undefined;
        this.contactLimit = 40;
        this.peopleSearch = '';
        this.selected.clear();
        this.roomName = '';
        this.dialog = mode;
    }
    selectContact(id) {
        var _a;
        if (((_a = this.dialog) === null || _a === void 0 ? void 0 : _a[0]) === 'direct') {
            if (this.chat.openContact(id))
                this.dialog = undefined;
            else
                this.chat.notify('این گفت‌وگو در دسترس نیست.');
        }
        else if (this.selected.has(id))
            this.selected.delete(id);
        else
            this.selected.add(id);
    }
    create() {
        if (this.dialog && this.chat.createRoom(this.dialog[0], this.roomName, [...this.selected])) {
            this.dialog = undefined;
            this.tab = 'all';
            this.query = '';
        }
    }
    esc(e) {
        if (!this.menu && !this.dialog && !this.context && !this.query)
            return;
        e.stopPropagation();
        if (this.dialog || this.menu || this.context) {
            this.dialog = undefined;
            this.menu = undefined;
            this.context = undefined;
        }
        else
            this.query = '';
    }
}
SidebarComponent.rowHeight = 72;
SidebarComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: SidebarComponent, deps: [{ token: GtalkChatService }], target: i0.ɵɵFactoryTarget.Component });
SidebarComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: SidebarComponent, selector: "aside[gtSidebar]", inputs: { session: "session", active: "active" }, host: { listeners: { "keydown.escape": "esc($event)" } }, viewQueries: [{ propertyName: "list", first: true, predicate: ["list"], descendants: true, static: true }], ngImport: i0, template: "<div class=\"sidebarTop\">\n  <div class=\"contextMenu presenceMenu\" (gtDismiss)=\"menu==='presence' && (menu=undefined)\">\n    <button class=\"iconButton\" title=\"\u0648\u0636\u0639\u06CC\u062A \u062D\u0636\u0648\u0631 \u0634\u0645\u0627\" aria-label=\"\u0648\u0636\u0639\u06CC\u062A \u062D\u0636\u0648\u0631 \u0634\u0645\u0627\" [attr.aria-expanded]=\"menu==='presence'\"\n      (click)=\"menu=menu==='presence' ? undefined : 'presence'\"><span [gtAvatar]=\"session.self\" [self]=\"true\" class=\"selfAvatar\"></span></button>\n    <div *ngIf=\"menu==='presence'\" class=\"menuItems\">\n      <button *ngFor=\"let p of statuses\" (click)=\"chat.setPresence(p);menu=undefined\">\n        <span class=\"presenceSwatch\" [attr.data-presence]=\"p\"></span>{{labels[p]}}<i gtIcon=\"check\" *ngIf=\"session.self.presence===p\"></i>\n      </button>\n    </div>\n  </div>\n  <div class=\"searchField\"><i gtIcon=\"magnifying-glass\"></i>\n    <input placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648 \u062F\u0631 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u0647\u0627 \u0648 \u0645\u062E\u0627\u0637\u0628\u0627\u0646\" autocomplete=\"off\" maxlength=\"80\" [(ngModel)]=\"query\" (ngModelChange)=\"resetScroll()\">\n    <button *ngIf=\"query\" aria-label=\"\u067E\u0627\u06A9 \u06A9\u0631\u062F\u0646 \u062C\u0633\u062A\u200C\u0648\u062C\u0648\" (click)=\"query='';resetScroll()\"><i gtIcon=\"x\"></i></button>\n  </div>\n</div>\n<div class=\"chatTabs\" role=\"tablist\" aria-label=\"\u062F\u0633\u062A\u0647\u200C\u0628\u0646\u062F\u06CC \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u0647\u0627\">\n  <button *ngFor=\"let item of tabs; index as i\" role=\"tab\" [attr.aria-selected]=\"tab===item[0]\" [tabIndex]=\"tab===item[0]?0:-1\"\n    (keydown)=\"tabKey($event,i)\" (click)=\"tab=item[0];query='';resetScroll()\">\n    {{item[1]}}<span *ngIf=\"item[0]==='unread' && chat.view.unread\"><bdi>{{fa(chat.view.unread)}}</bdi></span>\n  </button>\n</div>\n<div class=\"chatList\" #list (scroll)=\"onScroll()\" role=\"tabpanel\">\n  <ng-container *ngIf=\"windowed as visible\">\n    <div [style.height.px]=\"visible.before\" aria-hidden=\"true\"></div>\n    <button *ngFor=\"let r of visible.items;trackBy:keyFor\" class=\"chatItem\" [class.selectedChat]=\"active===r\" [attr.aria-current]=\"active===r\"\n      (click)=\"!context && chat.openConversation(r.id)\" (gtContext)=\"showMenu($event,r)\" aria-haspopup=\"menu\">\n      <span [gtAvatar]=\"r\" [saved]=\"r.kind==='saved'\"></span>\n      <span class=\"chatItemContent\">\n        <span class=\"chatItemTop\">\n          <i *ngIf=\"r.kind==='group' || r.kind==='channel'\" [gtIcon]=\"r.kind==='group' ? 'users' : 'megaphone'\"></i>\n          <strong><bdi>{{r.name}}</bdi></strong>\n          <i gtIcon=\"bell-slash\" *ngIf=\"r.muted\"></i>\n          <span class=\"chatTime\" *ngIf=\"last(r) as m\"><span class=\"messageReceipt\" *ngIf=\"m.sender===session.self.id && r.kind!=='saved'\">\n            <i [gtIcon]=\"m.read?'checks':'check'\"></i></span>{{stamp(m.sentAt)}}</span>\n        </span>\n        <span class=\"chatItemBottom\">\n          <span class=\"chatPreview\">\n            <ng-container *ngIf=\"r.typing; else normal\">{{r.typing}} \u062F\u0631 \u062D\u0627\u0644 \u0646\u0648\u0634\u062A\u0646 \u0627\u0633\u062A\u2026</ng-container>\n            <ng-template #normal>\n              <ng-container *ngIf=\"active!==r && chat.draftText(r) as draft;else latest\"><b class=\"draftLabel\">\u067E\u06CC\u0634\u200C\u0646\u0648\u06CC\u0633\u200C </b>{{draft}}</ng-container>\n              <ng-template #latest><ng-container *ngIf=\"last(r) as m\">{{m.sender===session.self.id && r.kind!=='saved'?'\u0634\u0645\u0627: ':r.kind==='group' && m.sender ? chat.name(m.sender)+'\u200C: ':''}}</ng-container><gt-text [links]=\"false\" [text]=\"preview(r)\"></gt-text></ng-template>\n            </ng-template>\n          </span>\n          <span class=\"unreadBadge\" [class.mutedBadge]=\"r.muted\" *ngIf=\"r.unread\"><bdi>{{fa(r.unread)}}</bdi></span>\n        </span>\n      </span>\n    </button>\n    <div [style.height.px]=\"visible.after\" aria-hidden=\"true\"></div>\n    <ng-container *ngIf=\"matchingPeople as people\">\n      <h3 class=\"sidebarSearchHeading\" *ngIf=\"people.length\">\u0645\u062E\u0627\u0637\u0628\u0627\u0646</h3>\n      <button *ngFor=\"let p of people; trackBy:keyFor\" class=\"choice\" (click)=\"chat.openContact(p.id);query=''\">\n        <span [gtAvatar]=\"p\" class=\"avatar_sm\"></span>{{p.name}}\n      </button>\n      <div class=\"listEmpty\" *ngIf=\"!visible.total && !people.length\" role=\"status\"><i [gtIcon]=\"query?'magnifying-glass':tab==='unread'?'checks':'chats-circle'\"></i>{{query ? '\u0646\u062A\u06CC\u062C\u0647\u200C\u0627\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.' : tab==='unread' ? '\u0647\u0645\u0647\u0654 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627 \u0631\u0627 \u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0627\u06CC\u062F.' : '\u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u06CC\u06CC \u062F\u0631 \u0627\u06CC\u0646 \u0628\u062E\u0634 \u0646\u06CC\u0633\u062A.'}}</div>\n    </ng-container>\n  </ng-container>\n</div>\n<div class=\"composeControl\" (gtDismiss)=\"menu==='compose' && (menu=undefined)\">\n  <button class=\"iconButton composeNew\" aria-label=\"\u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u06CC \u062C\u062F\u06CC\u062F\" title=\"\u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u06CC \u062C\u062F\u06CC\u062F\"\n    (click)=\"session.capabilities?.createRooms ? menu=(menu==='compose'?undefined:'compose') : compose(modes[0])\"><i gtIcon=\"pencil-simple\"></i></button>\n  <div *ngIf=\"menu==='compose'\" class=\"menuItems composeMenu\">\n    <button *ngFor=\"let mode of modes\" (click)=\"compose(mode)\"><i [gtIcon]=\"mode[2]\"></i>{{mode[1]}}</button>\n  </div>\n</div>\n<div class=\"messageActions chatRowMenu\" role=\"menu\" *ngIf=\"context as ctx\" [gtPosition]=\"ctx.event\" (gtDismiss)=\"context=undefined\">\n  <div class=\"messageMenuList\">\n    <button class=\"messageMenuItem\" role=\"menuitem\" (click)=\"chat.archive(ctx.room);context=undefined\">\n      <i [gtIcon]=\"ctx.room.archived?'eye':'archive'\"></i>{{ctx.room.archived?'\u0628\u0627\u0632\u06AF\u0631\u062F\u0627\u0646\u062F\u0646 \u0628\u0647 \u0641\u0647\u0631\u0633\u062A':'\u062D\u0630\u0641 \u0627\u0632 \u0641\u0647\u0631\u0633\u062A'}}\n    </button>\n  </div>\n</div>\n<div class=\"dialogLayer\" *ngIf=\"dialog as mode\" (click)=\"dialog=undefined\">\n  <section class=\"dialog\" role=\"dialog\" [attr.aria-label]=\"mode[1]\" (click)=\"$event.stopPropagation()\">\n    <header><i [gtIcon]=\"mode[2]\"></i><strong>{{mode[1]}}</strong><button class=\"iconButton\" aria-label=\"\u0628\u0633\u062A\u0646\" (click)=\"dialog=undefined\"><i gtIcon=\"x\"></i></button></header>\n    <input *ngIf=\"mode[0]!=='direct'\" class=\"field\" placeholder=\"\u0646\u0627\u0645\" [(ngModel)]=\"roomName\" maxlength=\"80\">\n    <input gtFocus class=\"field\" placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0645\u062E\u0627\u0637\u0628\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0645\u062E\u0627\u0637\u0628\" [(ngModel)]=\"peopleSearch\" (ngModelChange)=\"contactLimit=40\">\n    <div class=\"choices\" *ngIf=\"contacts as results\">\n      <button *ngFor=\"let p of results | slice:0:contactLimit;trackBy:keyFor\" class=\"choice\" (click)=\"selectContact(p.id)\">\n        <span [gtAvatar]=\"p\" class=\"avatar_sm\"></span>{{p.name}}<i *ngIf=\"selected.has(p.id)\" gtIcon=\"check-circle\"></i>\n      </button>\n      <button *ngIf=\"results.length>contactLimit\" class=\"moreItems\" (click)=\"contactLimit=contactLimit+40\">\u0645\u062E\u0627\u0637\u0628\u0627\u0646 \u0628\u06CC\u0634\u062A\u0631</button>\n      <p *ngIf=\"!results.length\">\u0645\u062E\u0627\u0637\u0628\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.</p>\n    </div>\n    <footer *ngIf=\"mode[0]!=='direct'\"><button class=\"primary\" [disabled]=\"!selected.size || !roomName.trim()\" (click)=\"create()\">\u0627\u06CC\u062C\u0627\u062F</button></footer>\n  </section>\n</div>\n", dependencies: [{ kind: "directive", type: i2.NgForOf, selector: "[ngFor][ngForOf]", inputs: ["ngForOf", "ngForTrackBy", "ngForTemplate"] }, { kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "directive", type: i3.DefaultValueAccessor, selector: "input:not([type=checkbox])[formControlName],textarea[formControlName],input:not([type=checkbox])[formControl],textarea[formControl],input:not([type=checkbox])[ngModel],textarea[ngModel],[ngDefaultControl]" }, { kind: "directive", type: i3.NgControlStatus, selector: "[formControlName],[ngModel],[formControl]" }, { kind: "directive", type: i3.MaxLengthValidator, selector: "[maxlength][formControlName],[maxlength][formControl],[maxlength][ngModel]", inputs: ["maxlength"] }, { kind: "directive", type: i3.NgModel, selector: "[ngModel]:not([formControlName]):not([formControl])", inputs: ["name", "disabled", "ngModel", "ngModelOptions"], outputs: ["ngModelChange"], exportAs: ["ngModel"] }, { kind: "component", type: IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }, { kind: "component", type: AvatarComponent, selector: "span[gtAvatar]", inputs: ["gtAvatar", "saved", "self"] }, { kind: "directive", type: FocusDirective, selector: "[gtFocus]" }, { kind: "directive", type: DismissDirective, selector: "[gtDismiss]", outputs: ["gtDismiss"] }, { kind: "directive", type: ContextDirective, selector: "[gtContext]", outputs: ["gtContext"] }, { kind: "directive", type: PositionDirective, selector: "[gtPosition]", inputs: ["gtPosition"] }, { kind: "component", type: TextComponent, selector: "gt-text", inputs: ["links", "text"] }, { kind: "pipe", type: i2.SlicePipe, name: "slice" }] });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: SidebarComponent, decorators: [{
            type: Component,
            args: [{ selector: 'aside[gtSidebar]', template: "<div class=\"sidebarTop\">\n  <div class=\"contextMenu presenceMenu\" (gtDismiss)=\"menu==='presence' && (menu=undefined)\">\n    <button class=\"iconButton\" title=\"\u0648\u0636\u0639\u06CC\u062A \u062D\u0636\u0648\u0631 \u0634\u0645\u0627\" aria-label=\"\u0648\u0636\u0639\u06CC\u062A \u062D\u0636\u0648\u0631 \u0634\u0645\u0627\" [attr.aria-expanded]=\"menu==='presence'\"\n      (click)=\"menu=menu==='presence' ? undefined : 'presence'\"><span [gtAvatar]=\"session.self\" [self]=\"true\" class=\"selfAvatar\"></span></button>\n    <div *ngIf=\"menu==='presence'\" class=\"menuItems\">\n      <button *ngFor=\"let p of statuses\" (click)=\"chat.setPresence(p);menu=undefined\">\n        <span class=\"presenceSwatch\" [attr.data-presence]=\"p\"></span>{{labels[p]}}<i gtIcon=\"check\" *ngIf=\"session.self.presence===p\"></i>\n      </button>\n    </div>\n  </div>\n  <div class=\"searchField\"><i gtIcon=\"magnifying-glass\"></i>\n    <input placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648 \u062F\u0631 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u0647\u0627 \u0648 \u0645\u062E\u0627\u0637\u0628\u0627\u0646\" autocomplete=\"off\" maxlength=\"80\" [(ngModel)]=\"query\" (ngModelChange)=\"resetScroll()\">\n    <button *ngIf=\"query\" aria-label=\"\u067E\u0627\u06A9 \u06A9\u0631\u062F\u0646 \u062C\u0633\u062A\u200C\u0648\u062C\u0648\" (click)=\"query='';resetScroll()\"><i gtIcon=\"x\"></i></button>\n  </div>\n</div>\n<div class=\"chatTabs\" role=\"tablist\" aria-label=\"\u062F\u0633\u062A\u0647\u200C\u0628\u0646\u062F\u06CC \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u0647\u0627\">\n  <button *ngFor=\"let item of tabs; index as i\" role=\"tab\" [attr.aria-selected]=\"tab===item[0]\" [tabIndex]=\"tab===item[0]?0:-1\"\n    (keydown)=\"tabKey($event,i)\" (click)=\"tab=item[0];query='';resetScroll()\">\n    {{item[1]}}<span *ngIf=\"item[0]==='unread' && chat.view.unread\"><bdi>{{fa(chat.view.unread)}}</bdi></span>\n  </button>\n</div>\n<div class=\"chatList\" #list (scroll)=\"onScroll()\" role=\"tabpanel\">\n  <ng-container *ngIf=\"windowed as visible\">\n    <div [style.height.px]=\"visible.before\" aria-hidden=\"true\"></div>\n    <button *ngFor=\"let r of visible.items;trackBy:keyFor\" class=\"chatItem\" [class.selectedChat]=\"active===r\" [attr.aria-current]=\"active===r\"\n      (click)=\"!context && chat.openConversation(r.id)\" (gtContext)=\"showMenu($event,r)\" aria-haspopup=\"menu\">\n      <span [gtAvatar]=\"r\" [saved]=\"r.kind==='saved'\"></span>\n      <span class=\"chatItemContent\">\n        <span class=\"chatItemTop\">\n          <i *ngIf=\"r.kind==='group' || r.kind==='channel'\" [gtIcon]=\"r.kind==='group' ? 'users' : 'megaphone'\"></i>\n          <strong><bdi>{{r.name}}</bdi></strong>\n          <i gtIcon=\"bell-slash\" *ngIf=\"r.muted\"></i>\n          <span class=\"chatTime\" *ngIf=\"last(r) as m\"><span class=\"messageReceipt\" *ngIf=\"m.sender===session.self.id && r.kind!=='saved'\">\n            <i [gtIcon]=\"m.read?'checks':'check'\"></i></span>{{stamp(m.sentAt)}}</span>\n        </span>\n        <span class=\"chatItemBottom\">\n          <span class=\"chatPreview\">\n            <ng-container *ngIf=\"r.typing; else normal\">{{r.typing}} \u062F\u0631 \u062D\u0627\u0644 \u0646\u0648\u0634\u062A\u0646 \u0627\u0633\u062A\u2026</ng-container>\n            <ng-template #normal>\n              <ng-container *ngIf=\"active!==r && chat.draftText(r) as draft;else latest\"><b class=\"draftLabel\">\u067E\u06CC\u0634\u200C\u0646\u0648\u06CC\u0633\u200C </b>{{draft}}</ng-container>\n              <ng-template #latest><ng-container *ngIf=\"last(r) as m\">{{m.sender===session.self.id && r.kind!=='saved'?'\u0634\u0645\u0627: ':r.kind==='group' && m.sender ? chat.name(m.sender)+'\u200C: ':''}}</ng-container><gt-text [links]=\"false\" [text]=\"preview(r)\"></gt-text></ng-template>\n            </ng-template>\n          </span>\n          <span class=\"unreadBadge\" [class.mutedBadge]=\"r.muted\" *ngIf=\"r.unread\"><bdi>{{fa(r.unread)}}</bdi></span>\n        </span>\n      </span>\n    </button>\n    <div [style.height.px]=\"visible.after\" aria-hidden=\"true\"></div>\n    <ng-container *ngIf=\"matchingPeople as people\">\n      <h3 class=\"sidebarSearchHeading\" *ngIf=\"people.length\">\u0645\u062E\u0627\u0637\u0628\u0627\u0646</h3>\n      <button *ngFor=\"let p of people; trackBy:keyFor\" class=\"choice\" (click)=\"chat.openContact(p.id);query=''\">\n        <span [gtAvatar]=\"p\" class=\"avatar_sm\"></span>{{p.name}}\n      </button>\n      <div class=\"listEmpty\" *ngIf=\"!visible.total && !people.length\" role=\"status\"><i [gtIcon]=\"query?'magnifying-glass':tab==='unread'?'checks':'chats-circle'\"></i>{{query ? '\u0646\u062A\u06CC\u062C\u0647\u200C\u0627\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.' : tab==='unread' ? '\u0647\u0645\u0647\u0654 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627 \u0631\u0627 \u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0627\u06CC\u062F.' : '\u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u06CC\u06CC \u062F\u0631 \u0627\u06CC\u0646 \u0628\u062E\u0634 \u0646\u06CC\u0633\u062A.'}}</div>\n    </ng-container>\n  </ng-container>\n</div>\n<div class=\"composeControl\" (gtDismiss)=\"menu==='compose' && (menu=undefined)\">\n  <button class=\"iconButton composeNew\" aria-label=\"\u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u06CC \u062C\u062F\u06CC\u062F\" title=\"\u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u06CC \u062C\u062F\u06CC\u062F\"\n    (click)=\"session.capabilities?.createRooms ? menu=(menu==='compose'?undefined:'compose') : compose(modes[0])\"><i gtIcon=\"pencil-simple\"></i></button>\n  <div *ngIf=\"menu==='compose'\" class=\"menuItems composeMenu\">\n    <button *ngFor=\"let mode of modes\" (click)=\"compose(mode)\"><i [gtIcon]=\"mode[2]\"></i>{{mode[1]}}</button>\n  </div>\n</div>\n<div class=\"messageActions chatRowMenu\" role=\"menu\" *ngIf=\"context as ctx\" [gtPosition]=\"ctx.event\" (gtDismiss)=\"context=undefined\">\n  <div class=\"messageMenuList\">\n    <button class=\"messageMenuItem\" role=\"menuitem\" (click)=\"chat.archive(ctx.room);context=undefined\">\n      <i [gtIcon]=\"ctx.room.archived?'eye':'archive'\"></i>{{ctx.room.archived?'\u0628\u0627\u0632\u06AF\u0631\u062F\u0627\u0646\u062F\u0646 \u0628\u0647 \u0641\u0647\u0631\u0633\u062A':'\u062D\u0630\u0641 \u0627\u0632 \u0641\u0647\u0631\u0633\u062A'}}\n    </button>\n  </div>\n</div>\n<div class=\"dialogLayer\" *ngIf=\"dialog as mode\" (click)=\"dialog=undefined\">\n  <section class=\"dialog\" role=\"dialog\" [attr.aria-label]=\"mode[1]\" (click)=\"$event.stopPropagation()\">\n    <header><i [gtIcon]=\"mode[2]\"></i><strong>{{mode[1]}}</strong><button class=\"iconButton\" aria-label=\"\u0628\u0633\u062A\u0646\" (click)=\"dialog=undefined\"><i gtIcon=\"x\"></i></button></header>\n    <input *ngIf=\"mode[0]!=='direct'\" class=\"field\" placeholder=\"\u0646\u0627\u0645\" [(ngModel)]=\"roomName\" maxlength=\"80\">\n    <input gtFocus class=\"field\" placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0645\u062E\u0627\u0637\u0628\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0645\u062E\u0627\u0637\u0628\" [(ngModel)]=\"peopleSearch\" (ngModelChange)=\"contactLimit=40\">\n    <div class=\"choices\" *ngIf=\"contacts as results\">\n      <button *ngFor=\"let p of results | slice:0:contactLimit;trackBy:keyFor\" class=\"choice\" (click)=\"selectContact(p.id)\">\n        <span [gtAvatar]=\"p\" class=\"avatar_sm\"></span>{{p.name}}<i *ngIf=\"selected.has(p.id)\" gtIcon=\"check-circle\"></i>\n      </button>\n      <button *ngIf=\"results.length>contactLimit\" class=\"moreItems\" (click)=\"contactLimit=contactLimit+40\">\u0645\u062E\u0627\u0637\u0628\u0627\u0646 \u0628\u06CC\u0634\u062A\u0631</button>\n      <p *ngIf=\"!results.length\">\u0645\u062E\u0627\u0637\u0628\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.</p>\n    </div>\n    <footer *ngIf=\"mode[0]!=='direct'\"><button class=\"primary\" [disabled]=\"!selected.size || !roomName.trim()\" (click)=\"create()\">\u0627\u06CC\u062C\u0627\u062F</button></footer>\n  </section>\n</div>\n" }]
        }], ctorParameters: function () { return [{ type: GtalkChatService }]; }, propDecorators: { session: [{
                type: Input
            }], active: [{
                type: Input
            }], list: [{
                type: ViewChild,
                args: ['list', { static: true }]
            }], esc: [{
                type: HostListener,
                args: ['keydown.escape', ['$event']]
            }] } });

class RecorderComponent {
    constructor(chat, cd) {
        this.chat = chat;
        this.cd = cd;
        this.recorded = new EventEmitter();
        this.video = false;
        this.status = '';
        this.seconds = 0;
        this.fa = fa;
        this.generation = 0;
    }
    get label() {
        return 'برای ضبط ' + (this.video ? 'ویدیو' : 'صدا') + ' نگه دارید، برای تغییر حالت کلیک کنید';
    }
    keyboard(e) {
        if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            if (!e.repeat)
                this.start();
        }
    }
    press(event) {
        if (event.button !== 0 || !event.isPrimary)
            return;
        event.currentTarget.setPointerCapture(event.pointerId);
        this.start();
    }
    start() {
        if (this.wait || this.status)
            return;
        this.wait = setTimeout(() => {
            this.wait = undefined;
            void this.capture(++this.generation);
        }, 300);
    }
    capture(id) {
        return __awaiter(this, void 0, void 0, function* () {
            this.status = 'در انتظار دسترسی…';
            this.cd.markForCheck();
            try {
                if (!window.MediaRecorder)
                    throw new Error();
                const stream = yield navigator.mediaDevices.getUserMedia({ audio: true, video: this.video });
                if (id !== this.generation) {
                    stream.getTracks().forEach((t) => t.stop());
                    return;
                }
                this.stream = stream;
                const recorder = (this.recorder = new MediaRecorder(stream));
                const chunks = [];
                recorder.ondataavailable = (e) => {
                    if (e.data.size)
                        chunks.push(e.data);
                };
                recorder.onstop = () => {
                    if (id !== this.generation)
                        return;
                    this.stopTracks();
                    const type = recorder.mimeType.split(';')[0];
                    if (chunks.length)
                        this.recorded.emit(new File(chunks, (this.video ? 'video' : 'voice') + (type.includes('mp4') ? '.mp4' : '.webm'), { type }));
                };
                recorder.onerror = () => {
                    if (id === this.generation) {
                        this.cancel();
                        this.chat.notify('ضبط متوقف شد.');
                    }
                };
                recorder.start();
                this.status = this.video ? 'در حال ضبط ویدیو' : 'در حال ضبط صدا';
                this.seconds = 0;
                this.cd.markForCheck();
                this.clock = setInterval(() => {
                    if (++this.seconds >= 300)
                        this.release();
                    this.cd.markForCheck();
                }, 1000);
            }
            catch (_a) {
                if (id === this.generation) {
                    this.cancel();
                    this.chat.notify('دسترسی به دستگاه ضبط امکان‌پذیر نیست.');
                }
            }
        });
    }
    release() {
        var _a;
        if (this.wait) {
            clearTimeout(this.wait);
            this.wait = undefined;
            this.video = !this.video;
            return;
        }
        if (((_a = this.recorder) === null || _a === void 0 ? void 0 : _a.state) === 'recording')
            this.recorder.stop();
        else if (!this.stream)
            this.cancel();
    }
    stopTracks() {
        var _a;
        clearInterval(this.clock);
        (_a = this.stream) === null || _a === void 0 ? void 0 : _a.getTracks().forEach((t) => t.stop());
        this.stream = undefined;
        this.status = '';
        this.cd.markForCheck();
        this.recorder = undefined;
    }
    cancel() {
        var _a;
        this.generation++;
        clearTimeout(this.wait);
        this.wait = undefined;
        if (((_a = this.recorder) === null || _a === void 0 ? void 0 : _a.state) === 'recording')
            this.recorder.stop();
        this.stopTracks();
    }
    ngOnDestroy() {
        this.cancel();
    }
}
RecorderComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: RecorderComponent, deps: [{ token: GtalkChatService }, { token: i0.ChangeDetectorRef }], target: i0.ɵɵFactoryTarget.Component });
RecorderComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: RecorderComponent, selector: "gt-recorder", outputs: { recorded: "recorded" }, ngImport: i0, template: `
    <div class="recordingStatus" *ngIf="status">
      <div class="recordingStatusRow" role="status">{{status}} <bdi>{{fa(seconds)}} ثانیه</bdi>
        <button class="iconButton" aria-label="لغو ضبط" (click)="cancel()"><i gtIcon="x"></i></button>
      </div>
      <video *ngIf="video && stream" [srcObject]="stream" autoplay playsinline muted class="liveCamera"></video>
    </div>
    <button class="iconButton sendButton recordButton" [title]="label" [attr.aria-label]="label" [attr.data-recording]="!!stream"
      (pointerdown)="press($event)" (pointerup)="release()" (pointercancel)="cancel()"
      (contextmenu)="$event.preventDefault()" (keydown)="keyboard($event)" (keyup.space)="release()" (keyup.enter)="release()"
      (keydown.escape)="cancel();$event.stopPropagation()">
      <i [gtIcon]="video ? 'video-camera' : 'microphone'"></i>
    </button>`, isInline: true, dependencies: [{ kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "component", type: IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }] });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: RecorderComponent, decorators: [{
            type: Component,
            args: [{
                    selector: 'gt-recorder',
                    template: `
    <div class="recordingStatus" *ngIf="status">
      <div class="recordingStatusRow" role="status">{{status}} <bdi>{{fa(seconds)}} ثانیه</bdi>
        <button class="iconButton" aria-label="لغو ضبط" (click)="cancel()"><i gtIcon="x"></i></button>
      </div>
      <video *ngIf="video && stream" [srcObject]="stream" autoplay playsinline muted class="liveCamera"></video>
    </div>
    <button class="iconButton sendButton recordButton" [title]="label" [attr.aria-label]="label" [attr.data-recording]="!!stream"
      (pointerdown)="press($event)" (pointerup)="release()" (pointercancel)="cancel()"
      (contextmenu)="$event.preventDefault()" (keydown)="keyboard($event)" (keyup.space)="release()" (keyup.enter)="release()"
      (keydown.escape)="cancel();$event.stopPropagation()">
      <i [gtIcon]="video ? 'video-camera' : 'microphone'"></i>
    </button>`,
                }]
        }], ctorParameters: function () { return [{ type: GtalkChatService }, { type: i0.ChangeDetectorRef }]; }, propDecorators: { recorded: [{
                type: Output
            }] } });

class ComposerComponent {
    constructor(chat, cd, root) {
        this.chat = chat;
        this.cd = cd;
        this.root = root;
        this.sent = new EventEmitter();
        this.recent = [];
        this.files = [];
        this.kind = fileType;
        this.size = sizeLabel;
        this.brief = brief;
        this.mention = '';
        this.sending = false;
        this.destroyed = false;
    }
    ngOnInit() {
        this.draft = this.chat.draft(this.room);
    }
    ngAfterViewInit() {
        this.resize();
        this.observer = new ResizeObserver(() => {
            var _a;
            const node = this.root.nativeElement;
            (_a = node.closest('section')) === null || _a === void 0 ? void 0 : _a.style.setProperty('--thread-bottom-inset', node.offsetHeight + 'px');
        });
        this.observer.observe(this.root.nativeElement);
    }
    get replyMessage() {
        return this.draft.replyTo ? this.room.messages.find((m) => m.id === this.draft.replyTo) : undefined;
    }
    get suggestions() {
        if (!this.mention || this.room.kind !== 'group')
            return [];
        const term = normalize(this.mention.slice(1));
        const matches = [];
        for (const id of this.room.members) {
            const person = this.chat.person(id);
            if (person && id !== this.chat.selfId && normalize(person.name).includes(term))
                matches.push(person);
            if (matches.length === 6)
                break;
        }
        return matches;
    }
    resize() {
        if (!this.field)
            return;
        const node = this.field.nativeElement;
        node.style.height = '24px';
        node.style.height = Math.min(144, node.scrollHeight) + 'px';
    }
    input(event) {
        var _a;
        const node = event.target;
        this.draft.text = node.value;
        this.chat.typing(this.room, !!node.value.trim());
        this.mention = ((_a = /(?:^|\s)(@[^@\s]*)$/u.exec(node.value.slice(0, node.selectionStart))) === null || _a === void 0 ? void 0 : _a[1]) || '';
        this.resize();
    }
    insert(text, mention = false) {
        if (this.sending)
            return;
        const field = this.field.nativeElement;
        const start = Math.max(0, field.selectionStart - (mention ? this.mention.length : 0));
        if (field.value.length - (field.selectionEnd - start) + text.length > 5000)
            return;
        field.setRangeText(text, start, field.selectionEnd, 'end');
        this.draft.text = field.value;
        if (!mention)
            this.recent = [text, ...this.recent.filter((e) => e !== text)].slice(0, 24);
        this.mention = '';
        this.popup = undefined;
        this.resize();
        field.focus({ preventScroll: true });
    }
    reply(m) {
        if (this.sending)
            return;
        this.cancelMode();
        this.draft.replyTo = m.id;
        this.field.nativeElement.focus();
    }
    edit(m) {
        if (this.sending)
            return;
        this.editing = m;
        this.draft = { text: m.text };
        this.refocus();
    }
    cancelMode() {
        if (this.sending && !this.editing)
            return;
        if (this.editing) {
            this.editing = undefined;
            this.draft = this.chat.draft(this.room);
            this.refocus();
        }
        else
            this.draft.replyTo = undefined;
    }
    refocus() {
        const field = this.field.nativeElement;
        field.value = this.draft.text;
        this.resize();
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
    }
    key(event) {
        if (event.isComposing || event.shiftKey)
            return;
        if (event.key === 'Enter') {
            event.preventDefault();
            if (this.suggestions.length)
                this.insert('@' + this.suggestions[0].name + ' ', true);
            else
                this.send();
        }
        else if (event.key === 'ArrowUp' && !this.draft.text && !this.files.length && !this.editing) {
            const message = [...this.room.messages]
                .reverse()
                .find((m) => m.sender === this.chat.selfId && !m.forwardedFrom && m.text);
            if (message) {
                event.preventDefault();
                this.edit(message);
            }
        }
    }
    send() {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.sending || this.draft.text.length > 5000 || (!this.draft.text.trim() && !this.files.length))
                return;
            this.sending = true;
            try {
                this.popup = undefined;
                this.mention = '';
                if (this.editing) {
                    if ((yield this.chat.edit(this.room, this.editing, this.draft.text)) && !this.destroyed)
                        this.cancelMode();
                    return;
                }
                const draft = this.draft;
                const { text, replyTo } = draft;
                if (!(yield this.chat.send(this.room, text, this.files.map((f) => f.file), replyTo)))
                    return;
                if (draft.text === text)
                    draft.text = '';
                if (draft.replyTo === replyTo)
                    draft.replyTo = undefined;
                if (this.destroyed)
                    return;
                this.sending = false;
                this.resetFiles();
                this.refocus();
                this.sent.emit();
            }
            finally {
                this.sending = false;
                if (!this.destroyed)
                    this.cd.markForCheck();
            }
        });
    }
    addFiles(files) {
        this.popup = undefined;
        if (!files || this.sending || this.editing || this.room.readOnly)
            return;
        for (const file of Array.from(files)) {
            if (this.chat.onlineMode && (!file.size || file.size > 25 * 1024 * 1024)) {
                this.chat.notify('فایل نباید خالی یا بزرگ‌تر از ۲۵ مگابایت باشد.');
                continue;
            }
            if (this.files.length >= 10) {
                this.chat.notify('حداکثر ۱۰ پیوست در هر پیام');
                break;
            }
            this.files.push({ file, url: URL.createObjectURL(file) });
        }
    }
    paste(event) {
        var _a;
        if ((_a = event.clipboardData) === null || _a === void 0 ? void 0 : _a.files.length) {
            event.preventDefault();
            this.addFiles(event.clipboardData.files);
        }
    }
    remove(i) {
        if (this.sending)
            return;
        URL.revokeObjectURL(this.files.splice(i, 1)[0].url);
    }
    resetFiles() {
        if (this.sending && !this.destroyed)
            return;
        this.files.forEach((f) => URL.revokeObjectURL(f.url));
        this.files = [];
    }
    esc(e) {
        if (!this.popup && !this.mention && !this.editing && !this.draft.replyTo && !this.files.length)
            return;
        e.stopPropagation();
        if (this.popup)
            this.popup = undefined;
        else if (this.mention)
            this.mention = '';
        else if (this.files.length)
            this.resetFiles();
        else
            this.cancelMode();
    }
    ngOnDestroy() {
        var _a;
        this.destroyed = true;
        (_a = this.observer) === null || _a === void 0 ? void 0 : _a.disconnect();
        this.resetFiles();
    }
}
ComposerComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: ComposerComponent, deps: [{ token: GtalkChatService }, { token: i0.ChangeDetectorRef }, { token: i0.ElementRef }], target: i0.ɵɵFactoryTarget.Component });
ComposerComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: ComposerComponent, selector: "div[gtComposer]", inputs: { room: "room" }, outputs: { sent: "sent" }, host: { listeners: { "keydown.escape": "esc($event)" } }, viewQueries: [{ propertyName: "field", first: true, predicate: ["field"], descendants: true }], ngImport: i0, template: "<div *ngIf=\"room.readOnly; else editable\" class=\"channelFooter\"><i gtIcon=\"lock-simple\"></i>\u0641\u0642\u0637 \u0645\u062F\u06CC\u0631\u0627\u0646 \u0645\u06CC\u200C\u062A\u0648\u0627\u0646\u0646\u062F \u067E\u06CC\u0627\u0645 \u0628\u0641\u0631\u0633\u062A\u0646\u062F.</div>\n<ng-template #editable>\n  <div class=\"composerWrap\">\n    <div class=\"composer\">\n      <div class=\"composerReply\" *ngIf=\"editing || replyMessage as msg\">\n        <i [gtIcon]=\"editing?'pencil-simple':'arrow-bend-up-right'\"></i>\n        <span><strong>{{editing?'\u0648\u06CC\u0631\u0627\u06CC\u0634 \u067E\u06CC\u0627\u0645':chat.name(msg.sender)}}</strong><small>{{brief(msg)}}</small></span>\n        <button class=\"iconButton\" aria-label=\"\u0627\u0646\u0635\u0631\u0627\u0641\" (click)=\"cancelMode()\"><i gtIcon=\"x\"></i></button>\n      </div>\n      <div class=\"composerLine\">\n        <div class=\"contextMenu emojiMenu\" (gtDismiss)=\"popup==='emoji' && (popup=undefined)\">\n          <button class=\"iconButton\" [attr.aria-expanded]=\"popup==='emoji'\" aria-label=\"\u0627\u0646\u062A\u062E\u0627\u0628 \u0634\u06A9\u0644\u06A9\" title=\"\u0634\u06A9\u0644\u06A9\"\n            (click)=\"popup=popup==='emoji'?undefined:'emoji'\"><i gtIcon=\"smiley\"></i></button>\n          <div class=\"emojiPanel\" *ngIf=\"popup==='emoji'\"><gt-picker [recent]=\"recent\" (pick)=\"insert($event)\"></gt-picker></div>\n        </div>\n        <textarea #field aria-label=\"\u0645\u062A\u0646 \u067E\u06CC\u0627\u0645\" placeholder=\"\u067E\u06CC\u0627\u0645 \u0628\u0646\u0648\u06CC\u0633\u06CC\u062F\u2026\" [value]=\"draft.text\" maxlength=\"5000\" [readOnly]=\"sending\" (blur)=\"chat.typing(room,false)\"\n          [attr.dir]=\"draft.text ? 'auto' : 'rtl'\" rows=\"1\" (paste)=\"paste($event)\" (input)=\"input($event)\" (keydown)=\"key($event)\"></textarea>\n        <div class=\"contextMenu attachmentMenu\" *ngIf=\"!editing\" (gtDismiss)=\"popup==='attach' && (popup=undefined)\">\n          <button class=\"iconButton\" aria-label=\"\u067E\u06CC\u0648\u0633\u062A\" title=\"\u067E\u06CC\u0648\u0633\u062A\" (click)=\"popup=popup==='attach'?undefined:'attach'\"><i gtIcon=\"paperclip\"></i></button>\n          <input #photos type=\"file\" hidden accept=\"image/*,video/*\" multiple (change)=\"addFiles(photos.files);photos.value=''\">\n          <input #documents type=\"file\" hidden multiple (change)=\"addFiles(documents.files);documents.value=''\">\n          <div *ngIf=\"popup==='attach'\" class=\"menuItems\">\n            <button (click)=\"photos.click();popup=undefined\"><i gtIcon=\"image\"></i>\u0639\u06A9\u0633 \u0648 \u0648\u06CC\u062F\u06CC\u0648</button>\n            <button (click)=\"documents.click();popup=undefined\"><i gtIcon=\"file\"></i>\u0641\u0627\u06CC\u0644</button>\n          </div>\n        </div>\n      </div>\n      <div *ngIf=\"suggestions.length\" class=\"menuItems mentions\">\n        <ng-container *ngFor=\"let p of suggestions\"><button *ngIf=\"p\" (click)=\"insert('@'+p.name+' ',true)\"><span [gtAvatar]=\"p\" class=\"avatar_sm\"></span>{{p.name}}</button></ng-container>\n      </div>\n    </div>\n    <button *ngIf=\"draft.text.trim() || editing;else record\" class=\"iconButton sendButton\" [class.save]=\"editing\"\n      [disabled]=\"sending || !draft.text.trim()\" [attr.aria-label]=\"editing?'\u0630\u062E\u06CC\u0631\u0647\u0654 \u0648\u06CC\u0631\u0627\u06CC\u0634':'\u0627\u0631\u0633\u0627\u0644 \u067E\u06CC\u0627\u0645'\" (click)=\"send()\">\n      <i [gtIcon]=\"editing?'check':'paper-plane-right'\"></i></button>\n    <ng-template #record><gt-recorder class=\"recorder\" (recorded)=\"addFiles([$event])\"></gt-recorder></ng-template>\n  </div>\n  <div class=\"dialogLayer attachDialog\" *ngIf=\"files.length\" (click)=\"resetFiles()\">\n    <section class=\"dialog\" role=\"dialog\" aria-label=\"\u0627\u0631\u0633\u0627\u0644 \u067E\u06CC\u0648\u0633\u062A\" (click)=\"$event.stopPropagation()\">\n      <header><i gtIcon=\"paperclip\"></i><strong>\u0627\u0631\u0633\u0627\u0644 \u067E\u06CC\u0648\u0633\u062A</strong><button class=\"iconButton\" aria-label=\"\u0628\u0633\u062A\u0646\" (click)=\"resetFiles()\"><i gtIcon=\"x\"></i></button></header>\n      <div class=\"choices\">\n        <div class=\"preview\" *ngFor=\"let f of files;index as i\">\n          <ng-container [ngSwitch]=\"kind(f.file.type)\">\n            <img *ngSwitchCase=\"'image'\" [src]=\"f.url\" alt=\"\">\n            <video *ngSwitchCase=\"'video'\" [src]=\"f.url\" controls playsinline></video>\n            <audio *ngSwitchCase=\"'audio'\" [src]=\"f.url\" controls></audio>\n          </ng-container>\n          <div><bdi>{{f.file.name}}</bdi><small>{{size(f.file.size)}}</small>\n            <button class=\"iconButton\" aria-label=\"\u062D\u0630\u0641 \u067E\u06CC\u0648\u0633\u062A\" (click)=\"remove(i)\"><i gtIcon=\"trash\"></i></button>\n          </div>\n        </div>\n      </div>\n      <input gtFocus class=\"field\" placeholder=\"\u062A\u0648\u0636\u06CC\u062D\u0627\u062A\" maxlength=\"5000\" [readOnly]=\"sending\" [(ngModel)]=\"draft.text\" (keydown.enter)=\"send()\">\n      <footer><button class=\"primary\" [disabled]=\"sending\" (click)=\"send()\">{{sending?'\u062F\u0631 \u062D\u0627\u0644 \u0627\u0631\u0633\u0627\u0644\u2026':'\u0627\u0631\u0633\u0627\u0644'}}</button></footer>\n    </section>\n  </div>\n</ng-template>\n", dependencies: [{ kind: "directive", type: i2.NgForOf, selector: "[ngFor][ngForOf]", inputs: ["ngForOf", "ngForTrackBy", "ngForTemplate"] }, { kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "directive", type: i2.NgSwitch, selector: "[ngSwitch]", inputs: ["ngSwitch"] }, { kind: "directive", type: i2.NgSwitchCase, selector: "[ngSwitchCase]", inputs: ["ngSwitchCase"] }, { kind: "directive", type: i3.DefaultValueAccessor, selector: "input:not([type=checkbox])[formControlName],textarea[formControlName],input:not([type=checkbox])[formControl],textarea[formControl],input:not([type=checkbox])[ngModel],textarea[ngModel],[ngDefaultControl]" }, { kind: "directive", type: i3.NgControlStatus, selector: "[formControlName],[ngModel],[formControl]" }, { kind: "directive", type: i3.MaxLengthValidator, selector: "[maxlength][formControlName],[maxlength][formControl],[maxlength][ngModel]", inputs: ["maxlength"] }, { kind: "directive", type: i3.NgModel, selector: "[ngModel]:not([formControlName]):not([formControl])", inputs: ["name", "disabled", "ngModel", "ngModelOptions"], outputs: ["ngModelChange"], exportAs: ["ngModel"] }, { kind: "component", type: RecorderComponent, selector: "gt-recorder", outputs: ["recorded"] }, { kind: "component", type: IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }, { kind: "component", type: AvatarComponent, selector: "span[gtAvatar]", inputs: ["gtAvatar", "saved", "self"] }, { kind: "directive", type: FocusDirective, selector: "[gtFocus]" }, { kind: "directive", type: DismissDirective, selector: "[gtDismiss]", outputs: ["gtDismiss"] }, { kind: "component", type: PickerComponent, selector: "gt-picker", inputs: ["recent"], outputs: ["pick"] }] });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: ComposerComponent, decorators: [{
            type: Component,
            args: [{ selector: 'div[gtComposer]', template: "<div *ngIf=\"room.readOnly; else editable\" class=\"channelFooter\"><i gtIcon=\"lock-simple\"></i>\u0641\u0642\u0637 \u0645\u062F\u06CC\u0631\u0627\u0646 \u0645\u06CC\u200C\u062A\u0648\u0627\u0646\u0646\u062F \u067E\u06CC\u0627\u0645 \u0628\u0641\u0631\u0633\u062A\u0646\u062F.</div>\n<ng-template #editable>\n  <div class=\"composerWrap\">\n    <div class=\"composer\">\n      <div class=\"composerReply\" *ngIf=\"editing || replyMessage as msg\">\n        <i [gtIcon]=\"editing?'pencil-simple':'arrow-bend-up-right'\"></i>\n        <span><strong>{{editing?'\u0648\u06CC\u0631\u0627\u06CC\u0634 \u067E\u06CC\u0627\u0645':chat.name(msg.sender)}}</strong><small>{{brief(msg)}}</small></span>\n        <button class=\"iconButton\" aria-label=\"\u0627\u0646\u0635\u0631\u0627\u0641\" (click)=\"cancelMode()\"><i gtIcon=\"x\"></i></button>\n      </div>\n      <div class=\"composerLine\">\n        <div class=\"contextMenu emojiMenu\" (gtDismiss)=\"popup==='emoji' && (popup=undefined)\">\n          <button class=\"iconButton\" [attr.aria-expanded]=\"popup==='emoji'\" aria-label=\"\u0627\u0646\u062A\u062E\u0627\u0628 \u0634\u06A9\u0644\u06A9\" title=\"\u0634\u06A9\u0644\u06A9\"\n            (click)=\"popup=popup==='emoji'?undefined:'emoji'\"><i gtIcon=\"smiley\"></i></button>\n          <div class=\"emojiPanel\" *ngIf=\"popup==='emoji'\"><gt-picker [recent]=\"recent\" (pick)=\"insert($event)\"></gt-picker></div>\n        </div>\n        <textarea #field aria-label=\"\u0645\u062A\u0646 \u067E\u06CC\u0627\u0645\" placeholder=\"\u067E\u06CC\u0627\u0645 \u0628\u0646\u0648\u06CC\u0633\u06CC\u062F\u2026\" [value]=\"draft.text\" maxlength=\"5000\" [readOnly]=\"sending\" (blur)=\"chat.typing(room,false)\"\n          [attr.dir]=\"draft.text ? 'auto' : 'rtl'\" rows=\"1\" (paste)=\"paste($event)\" (input)=\"input($event)\" (keydown)=\"key($event)\"></textarea>\n        <div class=\"contextMenu attachmentMenu\" *ngIf=\"!editing\" (gtDismiss)=\"popup==='attach' && (popup=undefined)\">\n          <button class=\"iconButton\" aria-label=\"\u067E\u06CC\u0648\u0633\u062A\" title=\"\u067E\u06CC\u0648\u0633\u062A\" (click)=\"popup=popup==='attach'?undefined:'attach'\"><i gtIcon=\"paperclip\"></i></button>\n          <input #photos type=\"file\" hidden accept=\"image/*,video/*\" multiple (change)=\"addFiles(photos.files);photos.value=''\">\n          <input #documents type=\"file\" hidden multiple (change)=\"addFiles(documents.files);documents.value=''\">\n          <div *ngIf=\"popup==='attach'\" class=\"menuItems\">\n            <button (click)=\"photos.click();popup=undefined\"><i gtIcon=\"image\"></i>\u0639\u06A9\u0633 \u0648 \u0648\u06CC\u062F\u06CC\u0648</button>\n            <button (click)=\"documents.click();popup=undefined\"><i gtIcon=\"file\"></i>\u0641\u0627\u06CC\u0644</button>\n          </div>\n        </div>\n      </div>\n      <div *ngIf=\"suggestions.length\" class=\"menuItems mentions\">\n        <ng-container *ngFor=\"let p of suggestions\"><button *ngIf=\"p\" (click)=\"insert('@'+p.name+' ',true)\"><span [gtAvatar]=\"p\" class=\"avatar_sm\"></span>{{p.name}}</button></ng-container>\n      </div>\n    </div>\n    <button *ngIf=\"draft.text.trim() || editing;else record\" class=\"iconButton sendButton\" [class.save]=\"editing\"\n      [disabled]=\"sending || !draft.text.trim()\" [attr.aria-label]=\"editing?'\u0630\u062E\u06CC\u0631\u0647\u0654 \u0648\u06CC\u0631\u0627\u06CC\u0634':'\u0627\u0631\u0633\u0627\u0644 \u067E\u06CC\u0627\u0645'\" (click)=\"send()\">\n      <i [gtIcon]=\"editing?'check':'paper-plane-right'\"></i></button>\n    <ng-template #record><gt-recorder class=\"recorder\" (recorded)=\"addFiles([$event])\"></gt-recorder></ng-template>\n  </div>\n  <div class=\"dialogLayer attachDialog\" *ngIf=\"files.length\" (click)=\"resetFiles()\">\n    <section class=\"dialog\" role=\"dialog\" aria-label=\"\u0627\u0631\u0633\u0627\u0644 \u067E\u06CC\u0648\u0633\u062A\" (click)=\"$event.stopPropagation()\">\n      <header><i gtIcon=\"paperclip\"></i><strong>\u0627\u0631\u0633\u0627\u0644 \u067E\u06CC\u0648\u0633\u062A</strong><button class=\"iconButton\" aria-label=\"\u0628\u0633\u062A\u0646\" (click)=\"resetFiles()\"><i gtIcon=\"x\"></i></button></header>\n      <div class=\"choices\">\n        <div class=\"preview\" *ngFor=\"let f of files;index as i\">\n          <ng-container [ngSwitch]=\"kind(f.file.type)\">\n            <img *ngSwitchCase=\"'image'\" [src]=\"f.url\" alt=\"\">\n            <video *ngSwitchCase=\"'video'\" [src]=\"f.url\" controls playsinline></video>\n            <audio *ngSwitchCase=\"'audio'\" [src]=\"f.url\" controls></audio>\n          </ng-container>\n          <div><bdi>{{f.file.name}}</bdi><small>{{size(f.file.size)}}</small>\n            <button class=\"iconButton\" aria-label=\"\u062D\u0630\u0641 \u067E\u06CC\u0648\u0633\u062A\" (click)=\"remove(i)\"><i gtIcon=\"trash\"></i></button>\n          </div>\n        </div>\n      </div>\n      <input gtFocus class=\"field\" placeholder=\"\u062A\u0648\u0636\u06CC\u062D\u0627\u062A\" maxlength=\"5000\" [readOnly]=\"sending\" [(ngModel)]=\"draft.text\" (keydown.enter)=\"send()\">\n      <footer><button class=\"primary\" [disabled]=\"sending\" (click)=\"send()\">{{sending?'\u062F\u0631 \u062D\u0627\u0644 \u0627\u0631\u0633\u0627\u0644\u2026':'\u0627\u0631\u0633\u0627\u0644'}}</button></footer>\n    </section>\n  </div>\n</ng-template>\n" }]
        }], ctorParameters: function () { return [{ type: GtalkChatService }, { type: i0.ChangeDetectorRef }, { type: i0.ElementRef }]; }, propDecorators: { room: [{
                type: Input
            }], sent: [{
                type: Output
            }], field: [{
                type: ViewChild,
                args: ['field']
            }], esc: [{
                type: HostListener,
                args: ['keydown.escape', ['$event']]
            }] } });

class ThreadComponent {
    constructor(chat, cd) {
        this.chat = chat;
        this.cd = cd;
        this.showDetails = new EventEmitter();
        this.callRequest = new EventEmitter();
        this.menu = false;
        this.searching = false;
        this.query = '';
        this.remoteResults = [];
        this.pending = false;
        this.epoch = 0;
        this.destroyed = false;
        this.paging = false;
        this.forwardingNow = false;
        this.limit = 45;
        this.away = false;
        this.dragging = false;
        this.highlighted = '';
        this.selecting = new Set();
        this.forwarding = [];
        this.destination = '';
        this.targetLimit = 40;
        this.quick = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏'];
        this.time = time;
        this.day = day;
        this.fa = fa;
        this.brief = brief;
        this.fileType = fileType;
        this.size = sizeLabel;
        this.keyFor = keyFor;
        this.status = roomStatus;
        this.emojiCount = emojiCount;
        this.frame = 0;
    }
    ngDoCheck() {
        if (this.room.loading || !this.chat.onlineMode)
            return;
        if (this.room.focusMessage && this.scroller && !this.paging) {
            const id = this.room.focusMessage;
            this.room.focusMessage = undefined;
            this.away = true;
            queueMicrotask(() => {
                if (!this.destroyed)
                    void this.jump(id);
            });
        }
        else if (this.room.readPending)
            this.read();
    }
    ngOnInit() {
        var _a;
        this.initialUnread = this.room.unread
            ? (_a = this.room.messages[this.room.messages.length - this.room.unread]) === null || _a === void 0 ? void 0 : _a.id
            : undefined;
    }
    ngAfterViewInit() {
        const top = this.top.nativeElement;
        this.observer = new ResizeObserver(() => {
            var _a;
            (_a = top.parentElement) === null || _a === void 0 ? void 0 : _a.style.setProperty('--thread-top-inset', top.offsetHeight + 'px');
            if (!this.away && !this.paging && !this.room.newer && !this.room.focusMessage)
                this.bottom();
        });
        this.observer.observe(top);
        this.observer.observe(this.scroller.nativeElement.firstElementChild);
        if (!this.room.focusMessage)
            this.bottom();
        else
            this.cd.markForCheck();
    }
    get visible() {
        return this.chat.onlineMode ? this.room.messages : this.room.messages.slice(-this.limit);
    }
    get pinned() {
        const messages = this.room.messages;
        for (let i = messages.length - 1; i >= 0; i--) {
            if (messages[i].pinned)
                return messages[i];
        }
        return this.room.pinnedPreview;
    }
    get results() {
        if (this.chat.onlineMode)
            return this.remoteResults;
        const q = normalize(this.query);
        return q ? this.room.messages.filter((m) => normalize(brief(m)).includes(q)).reverse() : [];
    }
    search(value) {
        this.query = value;
        if (!this.chat.onlineMode)
            return;
        clearTimeout(this.debounce);
        this.epoch++;
        this.nextSearch = undefined;
        this.remoteResults = [];
        this.pending = value.trim().length >= 2;
        if (this.pending)
            this.debounce = window.setTimeout(() => void this.loadResults(), 300);
    }
    loadResults() {
        return __awaiter(this, void 0, void 0, function* () {
            const epoch = this.epoch;
            this.pending = true;
            const data = yield this.chat.search(this.room, this.query.trim(), this.nextSearch);
            if (this.destroyed || epoch !== this.epoch)
                return;
            this.pending = false;
            this.cd.markForCheck();
            if (!data)
                return;
            this.remoteResults = [...this.remoteResults, ...data.items];
            this.nextSearch = data.previous;
        });
    }
    get targets() {
        const term = normalize(this.destination);
        const items = [];
        for (const room of this.session.rooms) {
            if (room.readOnly || (term && !normalize(room.name).includes(term)))
                continue;
            if (items.length === this.targetLimit)
                return { items, more: true };
            items.push(room);
        }
        return { items, more: false };
    }
    get unreadId() {
        return this.room.unread && (this.room.firstUnread || this.initialUnread);
    }
    get calls() {
        var _a;
        return this.room.kind === 'direct' && ((_a = this.session.capabilities) === null || _a === void 0 ? void 0 : _a.calls);
    }
    quote(id) {
        return id && this.room.messages.find((m) => m.id === id);
    }
    names(ids) {
        return ids.map((id) => this.chat.name(id)).join('، ');
    }
    read() {
        var _a;
        if (!this.away &&
            !this.room.newer &&
            !this.room.focusMessage &&
            !this.paging &&
            !document.hidden &&
            document.hasFocus() &&
            ((_a = this.scroller) === null || _a === void 0 ? void 0 : _a.nativeElement.clientHeight) &&
            !this.searching)
            this.chat.markRead(this.room);
    }
    afterPaint(fn) {
        cancelAnimationFrame(this.frame);
        this.frame = requestAnimationFrame(fn);
    }
    bottom() {
        this.away = false;
        this.afterPaint(() => {
            const el = this.scroller.nativeElement;
            el.scrollTop = el.scrollHeight;
            this.read();
        });
    }
    latest() {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.paging)
                return;
            this.paging = true;
            if (this.room.newer)
                yield this.chat.fetchPage(this.room, undefined, 'latest');
            this.paging = false;
            if (!this.destroyed && !this.room.newer)
                this.bottom();
        });
    }
    scroll() {
        if (this.paging)
            return;
        const el = this.scroller.nativeElement;
        const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= 45;
        this.away = !nearEnd || !!this.room.newer;
        if (el.scrollTop < 52 &&
            !nearEnd &&
            ((!this.chat.onlineMode && this.limit < this.room.messages.length) || this.room.more))
            void this.older();
        else if (nearEnd && this.room.newer)
            void this.older('newer');
        this.read();
    }
    older(direction = 'older') {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.paging)
                return;
            this.paging = true;
            const el = this.scroller.nativeElement;
            const rect = el.getBoundingClientRect();
            const rows = () => Array.from(el.querySelectorAll('[data-message-id]'));
            const anchor = rows().find((row) => row.getBoundingClientRect().bottom > rect.top);
            const y = anchor === null || anchor === void 0 ? void 0 : anchor.getBoundingClientRect().top;
            if (this.chat.onlineMode)
                yield this.chat.fetchPage(this.room, undefined, direction);
            else
                this.limit += 40;
            if (this.destroyed)
                return;
            this.cd.markForCheck();
            this.afterPaint(() => {
                const row = anchor && rows().find((item) => item.dataset['messageId'] === anchor.dataset['messageId']);
                if (row && y !== undefined)
                    el.scrollTop += row.getBoundingClientRect().top - y;
                this.paging = false;
                this.cd.markForCheck();
            });
        });
    }
    jump(id) {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.paging)
                return;
            this.searching = false;
            this.search('');
            if (!this.room.messages.some((m) => m.id === id))
                yield this.chat.fetchPage(this.room, id);
            if (this.destroyed)
                return;
            const index = this.room.messages.findIndex((m) => m.id === id);
            if (index < 0) {
                if (!this.room.newer)
                    this.bottom();
                return;
            }
            this.limit = Math.max(this.limit, this.room.messages.length - index + 5);
            this.away = true;
            this.cd.markForCheck();
            this.afterPaint(() => {
                const rows = this.scroller.nativeElement.querySelectorAll('[data-message-id]');
                const target = Array.from(rows).find((el) => el.dataset['messageId'] === id);
                target === null || target === void 0 ? void 0 : target.scrollIntoView({ block: 'center', behavior: 'auto' });
                const el = this.scroller.nativeElement;
                this.away = !!this.room.newer || el.scrollHeight - el.scrollTop - el.clientHeight > 45;
                this.read();
                this.highlighted = id;
                this.cd.markForCheck();
                clearTimeout(this.timer);
                this.timer = setTimeout(() => {
                    this.highlighted = '';
                    this.cd.markForCheck();
                }, 1500);
            });
        });
    }
    openContext(event, m) {
        this.menu = false;
        this.context = { event, m };
    }
    react(m, symbol) {
        this.chat.react(this.room, m, symbol);
        this.context = undefined;
        this.reacting = undefined;
    }
    toggleSelect(m) {
        this.context = undefined;
        if (this.selecting.has(m.id))
            this.selecting.delete(m.id);
        else
            this.selecting.add(m.id);
    }
    startForward(m) {
        this.context = undefined;
        this.destination = '';
        this.targetLimit = 40;
        this.forwarding = m ? [m] : this.room.messages.filter((item) => this.selecting.has(item.id));
    }
    forward(target) {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.forwardingNow)
                return;
            this.forwardingNow = true;
            const ok = yield this.chat.forward(this.room, this.forwarding, target);
            this.forwardingNow = false;
            if (!ok || this.destroyed)
                return;
            this.forwarding = [];
            this.selecting.clear();
            this.bottom();
        });
    }
    copy(m) {
        return __awaiter(this, void 0, void 0, function* () {
            this.context = undefined;
            try {
                yield navigator.clipboard.writeText(brief(m));
                if (this.chat.session === this.session)
                    this.chat.notify('متن پیام کپی شد.');
            }
            catch (_a) {
                if (this.chat.session === this.session)
                    this.chat.notify('کپی متن در این مرورگر امکان‌پذیر نیست.');
            }
        });
    }
    drag(event) {
        var _a;
        if ((_a = event.dataTransfer) === null || _a === void 0 ? void 0 : _a.types.includes('Files')) {
            event.preventDefault();
            this.dragging = !this.room.readOnly;
        }
    }
    leave(event) {
        if (!event.currentTarget.contains(event.relatedTarget))
            this.dragging = false;
    }
    drop(event) {
        var _a;
        if (!((_a = event.dataTransfer) === null || _a === void 0 ? void 0 : _a.files.length))
            return;
        event.preventDefault();
        this.dragging = false;
        this.composer.addFiles(event.dataTransfer.files);
    }
    escape(event) {
        if (this.context || this.menu) {
            this.context = undefined;
            this.menu = false;
        }
        else if (this.deleting || this.image || this.reacting || this.forwarding.length) {
            this.deleting = undefined;
            this.image = undefined;
            this.reacting = undefined;
            this.forwarding = [];
        }
        else if (this.selecting.size)
            this.selecting.clear();
        else if (this.searching) {
            this.searching = false;
            this.search('');
        }
        else
            return;
        event.stopPropagation();
    }
    ngOnDestroy() {
        var _a, _b;
        this.destroyed = true;
        clearTimeout(this.debounce);
        cancelAnimationFrame(this.frame);
        clearTimeout(this.timer);
        (_a = this.observer) === null || _a === void 0 ? void 0 : _a.disconnect();
        (_b = this.scroller) === null || _b === void 0 ? void 0 : _b.nativeElement.querySelectorAll('audio,video').forEach((media) => {
            media.pause();
            media.removeAttribute('src');
            media.load();
        });
    }
}
ThreadComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: ThreadComponent, deps: [{ token: GtalkChatService }, { token: i0.ChangeDetectorRef }], target: i0.ɵɵFactoryTarget.Component });
ThreadComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: ThreadComponent, selector: "section[gtThread]", inputs: { room: "room", session: "session" }, outputs: { showDetails: "showDetails", callRequest: "callRequest" }, host: { listeners: { "document:visibilitychange": "read()", "window:focus": "read()", "dragover": "drag($event)", "dragleave": "leave($event)", "drop": "drop($event)", "keydown.escape": "escape($event)" } }, viewQueries: [{ propertyName: "scroller", first: true, predicate: ["scroller"], descendants: true }, { propertyName: "top", first: true, predicate: ["top"], descendants: true }, { propertyName: "composer", first: true, predicate: ComposerComponent, descendants: true }], ngImport: i0, template: "<div class=\"threadTop\" #top>\n  <header class=\"threadHeader\" [attr.data-search-open]=\"searching\">\n    <div class=\"threadHeaderMain\" *ngIf=\"!searching\">\n      <button class=\"iconButton mobileBack\" aria-label=\"\u0628\u0627\u0632\u06AF\u0634\u062A \u0628\u0647 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u0647\u0627\" (click)=\"chat.closeConversation()\"><i gtIcon=\"arrow-right\"></i></button>\n      <button class=\"threadIdentity\" (click)=\"showDetails.emit()\" [attr.aria-label]=\"'\u0627\u0637\u0644\u0627\u0639\u0627\u062A '+room.name\">\n        <span [gtAvatar]=\"room\" [saved]=\"room.kind==='saved'\" class=\"avatar_sm\"></span>\n        <span><strong><bdi>{{room.name}}</bdi></strong><small [class.onlineStatus]=\"room.presence==='online' || room.typing\">{{status(room)}}</small></span>\n      </button>\n      <div class=\"threadTools\">\n        <ng-container *ngIf=\"calls\">\n          <button class=\"iconButton\" title=\"\u062A\u0645\u0627\u0633 \u0635\u0648\u062A\u06CC\" aria-label=\"\u062A\u0645\u0627\u0633 \u0635\u0648\u062A\u06CC\" (click)=\"callRequest.emit({roomId:room.id,kind:'audio'})\"><i gtIcon=\"phone\"></i></button>\n          <button class=\"iconButton\" title=\"\u062A\u0645\u0627\u0633 \u062A\u0635\u0648\u06CC\u0631\u06CC\" aria-label=\"\u062A\u0645\u0627\u0633 \u062A\u0635\u0648\u06CC\u0631\u06CC\" (click)=\"callRequest.emit({roomId:room.id,kind:'video'})\"><i gtIcon=\"video-camera\"></i></button>\n        </ng-container>\n        <button class=\"iconButton\" title=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648 \u062F\u0631 \u0627\u06CC\u0646 \u06AF\u0641\u062A\u06AF\u0648\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648 \u062F\u0631 \u0627\u06CC\u0646 \u06AF\u0641\u062A\u06AF\u0648\" (click)=\"searching=true\"><i gtIcon=\"magnifying-glass\"></i></button>\n        <div class=\"contextMenu\" (gtDismiss)=\"menu=false\">\n          <button class=\"iconButton\" aria-label=\"\u06AF\u0632\u06CC\u0646\u0647\u200C\u0647\u0627\u06CC \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\" [attr.aria-expanded]=\"menu\" (click)=\"menu=!menu\"><i gtIcon=\"dots-three-vertical\"></i></button>\n          <div class=\"menuItems\" *ngIf=\"menu\">\n            <button (click)=\"menu=false;showDetails.emit()\"><i gtIcon=\"info\"></i>\u0627\u0637\u0644\u0627\u0639\u0627\u062A \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648</button>\n            <button *ngIf=\"room.kind!=='saved'\" (click)=\"chat.mute(room);menu=false\"><i [gtIcon]=\"room.muted?'bell':'bell-slash'\"></i>{{room.muted?'\u0641\u0639\u0627\u0644 \u06A9\u0631\u062F\u0646 \u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627':'\u0628\u06CC\u200C\u0635\u062F\u0627 \u06A9\u0631\u062F\u0646'}}</button>\n            <button (click)=\"chat.archive(room);menu=false\"><i gtIcon=\"archive\"></i>{{room.archived?'\u0628\u0627\u0632\u06AF\u0631\u062F\u0627\u0646\u062F\u0646 \u0628\u0647 \u0641\u0647\u0631\u0633\u062A':'\u062D\u0630\u0641 \u0627\u0632 \u0641\u0647\u0631\u0633\u062A'}}</button>\n            <button (click)=\"chat.closeConversation()\"><i gtIcon=\"x\"></i>\u0628\u0633\u062A\u0646 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648</button>\n          </div>\n        </div>\n      </div>\n    </div>\n    <div class=\"threadSearch\" *ngIf=\"searching\">\n      <div class=\"threadSearchField\"><i gtIcon=\"magnifying-glass\"></i><input gtFocus maxlength=\"120\" placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648 \u062F\u0631 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648 \u062F\u0631 \u062A\u0627\u0631\u06CC\u062E\u0686\u0647\u0654 \u06AF\u0641\u062A\u06AF\u0648\" [ngModel]=\"query\" (ngModelChange)=\"search($event)\"></div>\n      <button class=\"iconButton\" aria-label=\"\u0628\u0633\u062A\u0646 \u062C\u0633\u062A\u200C\u0648\u062C\u0648\" (click)=\"searching=false;search('')\"><i gtIcon=\"x\"></i></button>\n    </div>\n  </header>\n  <ng-container *ngIf=\"!searching\">\n    <div class=\"pinnedMessage\" *ngIf=\"pinned as pin\">\n      <i gtIcon=\"push-pin\"></i>\n      <button (click)=\"jump(pin.id)\"><strong>\u067E\u06CC\u0627\u0645 \u0633\u0646\u062C\u0627\u0642\u200C\u0634\u062F\u0647</strong><span>{{brief(pin)}}</span></button>\n      <button *ngIf=\"!room.readOnly\" class=\"iconButton\" aria-label=\"\u0628\u0631\u062F\u0627\u0634\u062A\u0646 \u0633\u0646\u062C\u0627\u0642\" (click)=\"chat.pin(room,pin)\"><i gtIcon=\"x\"></i></button>\n    </div>\n  </ng-container>\n</div>\n<div class=\"threadBody\">\n  <div class=\"messagesScroll\" #scroller (scroll)=\"scroll()\" [attr.data-searching]=\"searching?'':null\">\n    <div class=\"messages\" role=\"log\" [attr.aria-label]=\"'\u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC '+room.name\">\n      <div class=\"threadEmpty\" *ngIf=\"!room.messages.length\" role=\"status\"><i [gtIcon]=\"room.failed?'wifi-slash':'chat-circle'\"></i>{{room.loading?'\u062F\u0631 \u062D\u0627\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A \u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u2026':room.failed?'\u062F\u0631\u06CC\u0627\u0641\u062A \u067E\u06CC\u0627\u0645\u200C\u0647\u0627 \u0627\u0646\u062C\u0627\u0645 \u0646\u0634\u062F.':'\u0647\u0646\u0648\u0632 \u067E\u06CC\u0627\u0645\u06CC \u062F\u0631 \u0627\u06CC\u0646 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648 \u0646\u06CC\u0633\u062A.'}}\n        <button class=\"primary\" *ngIf=\"room.failed && !room.loading\" (click)=\"chat.openConversation(room.id)\">\u062A\u0644\u0627\u0634 \u062F\u0648\u0628\u0627\u0631\u0647</button></div>\n      <button class=\"datePill\" *ngIf=\"room.more\" (click)=\"older()\">\u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u0642\u062F\u06CC\u0645\u06CC\u200C\u062A\u0631</button>\n      <ng-container *ngIf=\"visible as rows\">\n        <ng-container *ngFor=\"let m of rows; index as idx; trackBy:keyFor\">\n          <div class=\"datePill\" *ngIf=\"!idx || day(m.sentAt)!==day(rows[idx-1].sentAt)\">{{day(m.sentAt)}}</div>\n          <div class=\"unreadDivider\" *ngIf=\"m.id===unreadId\">\u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0646\u0634\u062F\u0647</div>\n          <div class=\"messageRow\" [class.outgoing]=\"m.sender===session.self.id\" [class.incoming]=\"m.sender!==session.self.id\"\n            [class.highlighted]=\"highlighted===m.id\" [attr.data-message-id]=\"m.id\" [attr.data-selected]=\"selecting.has(m.id)\"\n            tabindex=\"0\" (keydown.enter)=\"$event.target===$event.currentTarget && openContext($any($event),m)\" (gtContext)=\"openContext($event,m)\"\n            (click)=\"selecting.size && toggleSelect(m)\">\n            <button class=\"selection\" *ngIf=\"selecting.size\" [attr.aria-pressed]=\"selecting.has(m.id)\" aria-label=\"\u0627\u0646\u062A\u062E\u0627\u0628 \u067E\u06CC\u0627\u0645\"><i gtIcon=\"check-circle\"></i></button>\n            <ng-container *ngIf=\"room.kind==='group' && m.sender!==session.self.id\">\n              <span class=\"avatar_sm messageAvatar\" *ngIf=\"chat.person(m.sender) as person\" [gtAvatar]=\"person\"></span>\n            </ng-container>\n            <article class=\"bubble\" [attr.data-emoji-size]=\"!m.attachments?.length && !m.replyTo && !m.forwardedFrom ? emojiCount(m.text) : null\"\n              (dblclick)=\"!selecting.size && react(m,'\u2764\uFE0F')\">\n              <strong class=\"author\" *ngIf=\"room.kind==='group' && m.sender!==session.self.id\">{{chat.name(m.sender)}}</strong>\n              <div *ngIf=\"m.forwardedFrom\" class=\"forwardedAuthor\"><i gtIcon=\"arrow-bend-up-left\"></i>\u0627\u0631\u0633\u0627\u0644\u200C\u0634\u062F\u0647 \u0627\u0632 {{m.forwardedFrom}}</div>\n              <button *ngIf=\"quote(m.replyTo) || m.quote as q\" class=\"messageQuote\" (click)=\"jump(q.id)\"><strong>{{chat.name(q.sender)}}</strong><span>{{brief(q)}}</span></button>\n              <ng-container *ngFor=\"let f of m.attachments\">\n                <ng-container [ngSwitch]=\"fileType(f.type)\">\n                  <button class=\"picture\" *ngSwitchCase=\"'image'\" (click)=\"image=f\"><img loading=\"lazy\" decoding=\"async\" [src]=\"f.url\" [alt]=\"f.name\"></button>\n                  <video *ngSwitchCase=\"'video'\" controls playsinline preload=\"none\" [src]=\"f.url\"></video>\n                  <audio *ngSwitchCase=\"'audio'\" controls preload=\"none\" [src]=\"f.url\"></audio>\n                  <a *ngSwitchDefault class=\"doc\" [href]=\"f.url\" [download]=\"f.name\">\n                    <i gtIcon=\"file-text\"></i><span><bdi>{{f.name}}</bdi><small>{{size(f.size)}}</small></span><i gtIcon=\"download-simple\"></i>\n                  </a>\n                </ng-container>\n              </ng-container>\n              <p *ngIf=\"m.text\" class=\"messageText\" [class.standaloneEmoji]=\"!!emojiCount(m.text)\" dir=\"auto\"><gt-text [text]=\"m.text\"></gt-text></p>\n              <div class=\"messageBottom\">\n                <button *ngFor=\"let r of m.reactions | keyvalue\" class=\"reaction\" [class.reactionActive]=\"r.value.includes(session.self.id)\"\n                  [title]=\"names(r.value)\" [attr.aria-label]=\"r.key+' '+names(r.value)\" (click)=\"react(m,r.key)\">\n                  <span class=\"reactionEmoji\"><gt-emoji [symbol]=\"r.key\"></gt-emoji></span>\n                  <span *ngIf=\"chat.person(r.value[0]) as p\" [gtAvatar]=\"p\" class=\"reactionAvatar\"></span>\n                  <small *ngIf=\"(m.reactionCounts?.[r.key] || r.value.length)>1\">{{fa(m.reactionCounts?.[r.key] || r.value.length)}}</small>\n                </button>\n                <span class=\"messageTime\">\n                  <i gtIcon=\"push-pin\" *ngIf=\"m.pinned\"></i><small *ngIf=\"m.edited\">\u0648\u06CC\u0631\u0627\u06CC\u0634\u200C\u0634\u062F\u0647</small>\n                  <bdi>{{time(m.sentAt)}}</bdi><span class=\"messageReceipt\" [title]=\"m.read?'\u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0634\u062F\u0647':'\u0627\u0631\u0633\u0627\u0644\u200C\u0634\u062F\u0647'\" *ngIf=\"m.sender===session.self.id && room.kind!=='saved'\">\n                    <i [gtIcon]=\"m.read?'checks':'check'\"></i></span>\n                </span>\n              </div>\n            </article>\n          </div>\n        </ng-container>\n      </ng-container>\n      <button class=\"datePill\" *ngIf=\"room.newer\" (click)=\"older('newer')\">\u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u062C\u062F\u06CC\u062F\u062A\u0631</button>\n    </div>\n  </div>\n  <div class=\"threadSearchResults\" *ngIf=\"searching\">\n    <ul class=\"searchResults\" *ngIf=\"results as matches\">\n      <li *ngFor=\"let m of matches; trackBy:keyFor\"><button (click)=\"jump(m.id)\">\n        <strong>{{m.senderName || chat.name(m.sender)}}</strong><time>{{day(m.sentAt)}} \u00B7 {{time(m.sentAt)}}</time>\n        <span>{{brief(m)}}</span></button></li>\n      <li *ngIf=\"pending\" class=\"searchNotice\">\u062F\u0631 \u062D\u0627\u0644 \u062C\u0633\u062A\u200C\u0648\u062C\u0648\u2026</li>\n      <li *ngIf=\"nextSearch && !pending\"><button (click)=\"loadResults()\">\u0646\u062A\u0627\u06CC\u062C \u0628\u06CC\u0634\u062A\u0631</button></li>\n      <li *ngIf=\"query && !matches.length && !pending\" class=\"searchNotice\">{{chat.onlineMode && query.trim().length<2?'\u062D\u062F\u0627\u0642\u0644 \u062F\u0648 \u062D\u0631\u0641 \u0628\u0646\u0648\u06CC\u0633\u06CC\u062F.':'\u067E\u06CC\u0627\u0645\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.'}}</li>\n    </ul>\n  </div>\n</div>\n<button *ngIf=\"(away || room.newer) && !searching\" class=\"iconButton down\" title=\"\u0622\u062E\u0631\u06CC\u0646 \u067E\u06CC\u0627\u0645\" aria-label=\"\u0622\u062E\u0631\u06CC\u0646 \u067E\u06CC\u0627\u0645\" (click)=\"latest()\"><i gtIcon=\"arrow-down\"></i></button>\n<div class=\"threadBottom\" gtComposer [room]=\"room\" (sent)=\"bottom()\" [hidden]=\"!!selecting.size || searching\"></div>\n<div *ngIf=\"selecting.size\" class=\"threadBottom\">\n  <div class=\"channelFooter\">\n    <button class=\"iconButton\" aria-label=\"\u0644\u063A\u0648 \u0627\u0646\u062A\u062E\u0627\u0628\" (click)=\"selecting.clear()\"><i gtIcon=\"x\"></i></button>\n    {{fa(selecting.size)}} \u067E\u06CC\u0627\u0645 \u0627\u0646\u062A\u062E\u0627\u0628 \u0634\u062F\n    <button class=\"primary\" (click)=\"startForward()\">\u0627\u0631\u0633\u0627\u0644 \u0645\u062C\u062F\u062F</button>\n  </div>\n</div>\n<div class=\"fileDropOverlay\" *ngIf=\"dragging\"><div class=\"fileDropHint\"><i gtIcon=\"paperclip\"></i>\u0641\u0627\u06CC\u0644\u200C\u0647\u0627 \u0631\u0627 \u0627\u06CC\u0646\u062C\u0627 \u0631\u0647\u0627 \u06A9\u0646\u06CC\u062F</div></div>\n<div *ngIf=\"context as ctx\" class=\"messageActions\" [gtPosition]=\"ctx.event\" role=\"menu\" (gtDismiss)=\"context=undefined\">\n  <div class=\"messageMenuReactions\">\n    <button *ngFor=\"let symbol of quick\" [attr.aria-label]=\"'\u0648\u0627\u06A9\u0646\u0634 '+symbol\" (click)=\"react(ctx.m,symbol)\"><gt-emoji [symbol]=\"symbol\"></gt-emoji></button>\n    <button aria-label=\"\u0647\u0645\u0647\u0654 \u0648\u0627\u06A9\u0646\u0634\u200C\u0647\u0627\" (click)=\"reacting=ctx.m;context=undefined\"><i gtIcon=\"plus\"></i></button>\n  </div>\n  <div class=\"messageMenuList\">\n    <button role=\"menuitem\" class=\"messageMenuItem\" *ngIf=\"!room.readOnly\" (click)=\"composer.reply(ctx.m);context=undefined\"><i gtIcon=\"arrow-bend-up-right\"></i>\u067E\u0627\u0633\u062E</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" *ngIf=\"ctx.m.sender===session.self.id && !ctx.m.forwardedFrom && ctx.m.text && !room.readOnly\" (click)=\"composer.edit(ctx.m);context=undefined\"><i gtIcon=\"pencil-simple\"></i>\u0648\u06CC\u0631\u0627\u06CC\u0634</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" (click)=\"copy(ctx.m)\"><i gtIcon=\"copy\"></i>\u06A9\u067E\u06CC \u0645\u062A\u0646</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" *ngIf=\"!room.readOnly\" (click)=\"chat.pin(room,ctx.m);context=undefined\"><i gtIcon=\"push-pin\"></i>{{ctx.m.pinned?'\u0628\u0631\u062F\u0627\u0634\u062A\u0646 \u0633\u0646\u062C\u0627\u0642':'\u0633\u0646\u062C\u0627\u0642\u200C\u06A9\u0631\u062F\u0646'}}</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" (click)=\"startForward(ctx.m)\"><i gtIcon=\"arrow-bend-up-left\"></i>\u0627\u0631\u0633\u0627\u0644 \u0645\u062C\u062F\u062F</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" (click)=\"toggleSelect(ctx.m)\"><i gtIcon=\"check-circle\"></i>\u0627\u0646\u062A\u062E\u0627\u0628</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" data-danger=\"true\" *ngIf=\"ctx.m.sender===session.self.id && !room.readOnly\" (click)=\"deleting=ctx.m;context=undefined\"><i gtIcon=\"trash\"></i>\u062D\u0630\u0641</button>\n  </div>\n</div>\n<div class=\"dialogLayer\" *ngIf=\"deleting as m\" (click)=\"deleting=undefined\">\n  <section class=\"dialog\" role=\"alertdialog\" aria-label=\"\u062D\u0630\u0641 \u067E\u06CC\u0627\u0645\" (click)=\"$event.stopPropagation()\">\n    <header><i gtIcon=\"trash\"></i><strong>\u062D\u0630\u0641 \u067E\u06CC\u0627\u0645</strong></header>\n    <p>\u0627\u06CC\u0646 \u067E\u06CC\u0627\u0645 \u0627\u0632 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648 \u062D\u0630\u0641 \u0634\u0648\u062F\u061F</p>\n    <footer><button gtFocus class=\"secondary\" (click)=\"deleting=undefined\">\u0627\u0646\u0635\u0631\u0627\u0641</button>\n      <button class=\"primary danger\" (click)=\"chat.remove(room,m);deleting=undefined\">\u062D\u0630\u0641 \u067E\u06CC\u0627\u0645</button></footer>\n  </section>\n</div>\n<div class=\"dialogLayer\" *ngIf=\"forwarding.length\" (click)=\"forwarding=[]\">\n  <section class=\"dialog\" role=\"dialog\" aria-label=\"\u0627\u0631\u0633\u0627\u0644 \u0645\u062C\u062F\u062F\" (click)=\"$event.stopPropagation()\">\n    <header><i gtIcon=\"arrow-bend-up-left\"></i><strong>\u0627\u0631\u0633\u0627\u0644 \u0645\u062C\u062F\u062F</strong><button class=\"iconButton\" aria-label=\"\u0628\u0633\u062A\u0646\" (click)=\"forwarding=[]\"><i gtIcon=\"x\"></i></button></header>\n    <input gtFocus class=\"field\" placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0645\u0642\u0635\u062F\" [(ngModel)]=\"destination\" (ngModelChange)=\"targetLimit=40\">\n    <div class=\"choices\" *ngIf=\"targets as matches\"><button *ngFor=\"let r of matches.items; trackBy:keyFor\" class=\"choice\" (click)=\"forward(r)\">\n      <span class=\"avatar_sm\" [gtAvatar]=\"r\" [saved]=\"r.kind==='saved'\"></span>{{r.name}}</button>\n      <button *ngIf=\"matches.more\" class=\"choice\" (click)=\"targetLimit=targetLimit+40\">\u0646\u0645\u0627\u06CC\u0634 \u0628\u06CC\u0634\u062A\u0631</button>\n      <p *ngIf=\"!matches.items.length\">\u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u06CC\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.</p>\n    </div>\n  </section>\n</div>\n<div class=\"dialogLayer\" *ngIf=\"reacting as message\" (click)=\"reacting=undefined\">\n  <section class=\"dialog\" role=\"dialog\" aria-label=\"\u0627\u0646\u062A\u062E\u0627\u0628 \u0648\u0627\u06A9\u0646\u0634\" (click)=\"$event.stopPropagation()\">\n    <gt-picker (pick)=\"react(message,$event)\"></gt-picker>\n  </section>\n</div>\n<div class=\"dialogLayer lightbox\" *ngIf=\"image as f\" (click)=\"image=undefined\">\n  <img [src]=\"f.url\" [alt]=\"f.name\"><a class=\"primary\" [href]=\"f.url\" [download]=\"f.name\">\u062F\u0627\u0646\u0644\u0648\u062F \u062A\u0635\u0648\u06CC\u0631</a>\n</div>\n", dependencies: [{ kind: "directive", type: i2.NgForOf, selector: "[ngFor][ngForOf]", inputs: ["ngForOf", "ngForTrackBy", "ngForTemplate"] }, { kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "directive", type: i2.NgSwitch, selector: "[ngSwitch]", inputs: ["ngSwitch"] }, { kind: "directive", type: i2.NgSwitchCase, selector: "[ngSwitchCase]", inputs: ["ngSwitchCase"] }, { kind: "directive", type: i2.NgSwitchDefault, selector: "[ngSwitchDefault]" }, { kind: "directive", type: i3.DefaultValueAccessor, selector: "input:not([type=checkbox])[formControlName],textarea[formControlName],input:not([type=checkbox])[formControl],textarea[formControl],input:not([type=checkbox])[ngModel],textarea[ngModel],[ngDefaultControl]" }, { kind: "directive", type: i3.NgControlStatus, selector: "[formControlName],[ngModel],[formControl]" }, { kind: "directive", type: i3.MaxLengthValidator, selector: "[maxlength][formControlName],[maxlength][formControl],[maxlength][ngModel]", inputs: ["maxlength"] }, { kind: "directive", type: i3.NgModel, selector: "[ngModel]:not([formControlName]):not([formControl])", inputs: ["name", "disabled", "ngModel", "ngModelOptions"], outputs: ["ngModelChange"], exportAs: ["ngModel"] }, { kind: "component", type: ComposerComponent, selector: "div[gtComposer]", inputs: ["room"], outputs: ["sent"] }, { kind: "component", type: IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }, { kind: "component", type: AvatarComponent, selector: "span[gtAvatar]", inputs: ["gtAvatar", "saved", "self"] }, { kind: "directive", type: FocusDirective, selector: "[gtFocus]" }, { kind: "directive", type: DismissDirective, selector: "[gtDismiss]", outputs: ["gtDismiss"] }, { kind: "directive", type: ContextDirective, selector: "[gtContext]", outputs: ["gtContext"] }, { kind: "directive", type: PositionDirective, selector: "[gtPosition]", inputs: ["gtPosition"] }, { kind: "component", type: EmojiComponent, selector: "gt-emoji", inputs: ["symbol"] }, { kind: "component", type: TextComponent, selector: "gt-text", inputs: ["links", "text"] }, { kind: "component", type: PickerComponent, selector: "gt-picker", inputs: ["recent"], outputs: ["pick"] }, { kind: "pipe", type: i2.KeyValuePipe, name: "keyvalue" }] });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: ThreadComponent, decorators: [{
            type: Component,
            args: [{ selector: 'section[gtThread]', template: "<div class=\"threadTop\" #top>\n  <header class=\"threadHeader\" [attr.data-search-open]=\"searching\">\n    <div class=\"threadHeaderMain\" *ngIf=\"!searching\">\n      <button class=\"iconButton mobileBack\" aria-label=\"\u0628\u0627\u0632\u06AF\u0634\u062A \u0628\u0647 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u0647\u0627\" (click)=\"chat.closeConversation()\"><i gtIcon=\"arrow-right\"></i></button>\n      <button class=\"threadIdentity\" (click)=\"showDetails.emit()\" [attr.aria-label]=\"'\u0627\u0637\u0644\u0627\u0639\u0627\u062A '+room.name\">\n        <span [gtAvatar]=\"room\" [saved]=\"room.kind==='saved'\" class=\"avatar_sm\"></span>\n        <span><strong><bdi>{{room.name}}</bdi></strong><small [class.onlineStatus]=\"room.presence==='online' || room.typing\">{{status(room)}}</small></span>\n      </button>\n      <div class=\"threadTools\">\n        <ng-container *ngIf=\"calls\">\n          <button class=\"iconButton\" title=\"\u062A\u0645\u0627\u0633 \u0635\u0648\u062A\u06CC\" aria-label=\"\u062A\u0645\u0627\u0633 \u0635\u0648\u062A\u06CC\" (click)=\"callRequest.emit({roomId:room.id,kind:'audio'})\"><i gtIcon=\"phone\"></i></button>\n          <button class=\"iconButton\" title=\"\u062A\u0645\u0627\u0633 \u062A\u0635\u0648\u06CC\u0631\u06CC\" aria-label=\"\u062A\u0645\u0627\u0633 \u062A\u0635\u0648\u06CC\u0631\u06CC\" (click)=\"callRequest.emit({roomId:room.id,kind:'video'})\"><i gtIcon=\"video-camera\"></i></button>\n        </ng-container>\n        <button class=\"iconButton\" title=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648 \u062F\u0631 \u0627\u06CC\u0646 \u06AF\u0641\u062A\u06AF\u0648\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648 \u062F\u0631 \u0627\u06CC\u0646 \u06AF\u0641\u062A\u06AF\u0648\" (click)=\"searching=true\"><i gtIcon=\"magnifying-glass\"></i></button>\n        <div class=\"contextMenu\" (gtDismiss)=\"menu=false\">\n          <button class=\"iconButton\" aria-label=\"\u06AF\u0632\u06CC\u0646\u0647\u200C\u0647\u0627\u06CC \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\" [attr.aria-expanded]=\"menu\" (click)=\"menu=!menu\"><i gtIcon=\"dots-three-vertical\"></i></button>\n          <div class=\"menuItems\" *ngIf=\"menu\">\n            <button (click)=\"menu=false;showDetails.emit()\"><i gtIcon=\"info\"></i>\u0627\u0637\u0644\u0627\u0639\u0627\u062A \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648</button>\n            <button *ngIf=\"room.kind!=='saved'\" (click)=\"chat.mute(room);menu=false\"><i [gtIcon]=\"room.muted?'bell':'bell-slash'\"></i>{{room.muted?'\u0641\u0639\u0627\u0644 \u06A9\u0631\u062F\u0646 \u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627':'\u0628\u06CC\u200C\u0635\u062F\u0627 \u06A9\u0631\u062F\u0646'}}</button>\n            <button (click)=\"chat.archive(room);menu=false\"><i gtIcon=\"archive\"></i>{{room.archived?'\u0628\u0627\u0632\u06AF\u0631\u062F\u0627\u0646\u062F\u0646 \u0628\u0647 \u0641\u0647\u0631\u0633\u062A':'\u062D\u0630\u0641 \u0627\u0632 \u0641\u0647\u0631\u0633\u062A'}}</button>\n            <button (click)=\"chat.closeConversation()\"><i gtIcon=\"x\"></i>\u0628\u0633\u062A\u0646 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648</button>\n          </div>\n        </div>\n      </div>\n    </div>\n    <div class=\"threadSearch\" *ngIf=\"searching\">\n      <div class=\"threadSearchField\"><i gtIcon=\"magnifying-glass\"></i><input gtFocus maxlength=\"120\" placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648 \u062F\u0631 \u067E\u06CC\u0627\u0645\u200C\u0647\u0627\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648 \u062F\u0631 \u062A\u0627\u0631\u06CC\u062E\u0686\u0647\u0654 \u06AF\u0641\u062A\u06AF\u0648\" [ngModel]=\"query\" (ngModelChange)=\"search($event)\"></div>\n      <button class=\"iconButton\" aria-label=\"\u0628\u0633\u062A\u0646 \u062C\u0633\u062A\u200C\u0648\u062C\u0648\" (click)=\"searching=false;search('')\"><i gtIcon=\"x\"></i></button>\n    </div>\n  </header>\n  <ng-container *ngIf=\"!searching\">\n    <div class=\"pinnedMessage\" *ngIf=\"pinned as pin\">\n      <i gtIcon=\"push-pin\"></i>\n      <button (click)=\"jump(pin.id)\"><strong>\u067E\u06CC\u0627\u0645 \u0633\u0646\u062C\u0627\u0642\u200C\u0634\u062F\u0647</strong><span>{{brief(pin)}}</span></button>\n      <button *ngIf=\"!room.readOnly\" class=\"iconButton\" aria-label=\"\u0628\u0631\u062F\u0627\u0634\u062A\u0646 \u0633\u0646\u062C\u0627\u0642\" (click)=\"chat.pin(room,pin)\"><i gtIcon=\"x\"></i></button>\n    </div>\n  </ng-container>\n</div>\n<div class=\"threadBody\">\n  <div class=\"messagesScroll\" #scroller (scroll)=\"scroll()\" [attr.data-searching]=\"searching?'':null\">\n    <div class=\"messages\" role=\"log\" [attr.aria-label]=\"'\u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC '+room.name\">\n      <div class=\"threadEmpty\" *ngIf=\"!room.messages.length\" role=\"status\"><i [gtIcon]=\"room.failed?'wifi-slash':'chat-circle'\"></i>{{room.loading?'\u062F\u0631 \u062D\u0627\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A \u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u2026':room.failed?'\u062F\u0631\u06CC\u0627\u0641\u062A \u067E\u06CC\u0627\u0645\u200C\u0647\u0627 \u0627\u0646\u062C\u0627\u0645 \u0646\u0634\u062F.':'\u0647\u0646\u0648\u0632 \u067E\u06CC\u0627\u0645\u06CC \u062F\u0631 \u0627\u06CC\u0646 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648 \u0646\u06CC\u0633\u062A.'}}\n        <button class=\"primary\" *ngIf=\"room.failed && !room.loading\" (click)=\"chat.openConversation(room.id)\">\u062A\u0644\u0627\u0634 \u062F\u0648\u0628\u0627\u0631\u0647</button></div>\n      <button class=\"datePill\" *ngIf=\"room.more\" (click)=\"older()\">\u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u0642\u062F\u06CC\u0645\u06CC\u200C\u062A\u0631</button>\n      <ng-container *ngIf=\"visible as rows\">\n        <ng-container *ngFor=\"let m of rows; index as idx; trackBy:keyFor\">\n          <div class=\"datePill\" *ngIf=\"!idx || day(m.sentAt)!==day(rows[idx-1].sentAt)\">{{day(m.sentAt)}}</div>\n          <div class=\"unreadDivider\" *ngIf=\"m.id===unreadId\">\u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0646\u0634\u062F\u0647</div>\n          <div class=\"messageRow\" [class.outgoing]=\"m.sender===session.self.id\" [class.incoming]=\"m.sender!==session.self.id\"\n            [class.highlighted]=\"highlighted===m.id\" [attr.data-message-id]=\"m.id\" [attr.data-selected]=\"selecting.has(m.id)\"\n            tabindex=\"0\" (keydown.enter)=\"$event.target===$event.currentTarget && openContext($any($event),m)\" (gtContext)=\"openContext($event,m)\"\n            (click)=\"selecting.size && toggleSelect(m)\">\n            <button class=\"selection\" *ngIf=\"selecting.size\" [attr.aria-pressed]=\"selecting.has(m.id)\" aria-label=\"\u0627\u0646\u062A\u062E\u0627\u0628 \u067E\u06CC\u0627\u0645\"><i gtIcon=\"check-circle\"></i></button>\n            <ng-container *ngIf=\"room.kind==='group' && m.sender!==session.self.id\">\n              <span class=\"avatar_sm messageAvatar\" *ngIf=\"chat.person(m.sender) as person\" [gtAvatar]=\"person\"></span>\n            </ng-container>\n            <article class=\"bubble\" [attr.data-emoji-size]=\"!m.attachments?.length && !m.replyTo && !m.forwardedFrom ? emojiCount(m.text) : null\"\n              (dblclick)=\"!selecting.size && react(m,'\u2764\uFE0F')\">\n              <strong class=\"author\" *ngIf=\"room.kind==='group' && m.sender!==session.self.id\">{{chat.name(m.sender)}}</strong>\n              <div *ngIf=\"m.forwardedFrom\" class=\"forwardedAuthor\"><i gtIcon=\"arrow-bend-up-left\"></i>\u0627\u0631\u0633\u0627\u0644\u200C\u0634\u062F\u0647 \u0627\u0632 {{m.forwardedFrom}}</div>\n              <button *ngIf=\"quote(m.replyTo) || m.quote as q\" class=\"messageQuote\" (click)=\"jump(q.id)\"><strong>{{chat.name(q.sender)}}</strong><span>{{brief(q)}}</span></button>\n              <ng-container *ngFor=\"let f of m.attachments\">\n                <ng-container [ngSwitch]=\"fileType(f.type)\">\n                  <button class=\"picture\" *ngSwitchCase=\"'image'\" (click)=\"image=f\"><img loading=\"lazy\" decoding=\"async\" [src]=\"f.url\" [alt]=\"f.name\"></button>\n                  <video *ngSwitchCase=\"'video'\" controls playsinline preload=\"none\" [src]=\"f.url\"></video>\n                  <audio *ngSwitchCase=\"'audio'\" controls preload=\"none\" [src]=\"f.url\"></audio>\n                  <a *ngSwitchDefault class=\"doc\" [href]=\"f.url\" [download]=\"f.name\">\n                    <i gtIcon=\"file-text\"></i><span><bdi>{{f.name}}</bdi><small>{{size(f.size)}}</small></span><i gtIcon=\"download-simple\"></i>\n                  </a>\n                </ng-container>\n              </ng-container>\n              <p *ngIf=\"m.text\" class=\"messageText\" [class.standaloneEmoji]=\"!!emojiCount(m.text)\" dir=\"auto\"><gt-text [text]=\"m.text\"></gt-text></p>\n              <div class=\"messageBottom\">\n                <button *ngFor=\"let r of m.reactions | keyvalue\" class=\"reaction\" [class.reactionActive]=\"r.value.includes(session.self.id)\"\n                  [title]=\"names(r.value)\" [attr.aria-label]=\"r.key+' '+names(r.value)\" (click)=\"react(m,r.key)\">\n                  <span class=\"reactionEmoji\"><gt-emoji [symbol]=\"r.key\"></gt-emoji></span>\n                  <span *ngIf=\"chat.person(r.value[0]) as p\" [gtAvatar]=\"p\" class=\"reactionAvatar\"></span>\n                  <small *ngIf=\"(m.reactionCounts?.[r.key] || r.value.length)>1\">{{fa(m.reactionCounts?.[r.key] || r.value.length)}}</small>\n                </button>\n                <span class=\"messageTime\">\n                  <i gtIcon=\"push-pin\" *ngIf=\"m.pinned\"></i><small *ngIf=\"m.edited\">\u0648\u06CC\u0631\u0627\u06CC\u0634\u200C\u0634\u062F\u0647</small>\n                  <bdi>{{time(m.sentAt)}}</bdi><span class=\"messageReceipt\" [title]=\"m.read?'\u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0634\u062F\u0647':'\u0627\u0631\u0633\u0627\u0644\u200C\u0634\u062F\u0647'\" *ngIf=\"m.sender===session.self.id && room.kind!=='saved'\">\n                    <i [gtIcon]=\"m.read?'checks':'check'\"></i></span>\n                </span>\n              </div>\n            </article>\n          </div>\n        </ng-container>\n      </ng-container>\n      <button class=\"datePill\" *ngIf=\"room.newer\" (click)=\"older('newer')\">\u067E\u06CC\u0627\u0645\u200C\u0647\u0627\u06CC \u062C\u062F\u06CC\u062F\u062A\u0631</button>\n    </div>\n  </div>\n  <div class=\"threadSearchResults\" *ngIf=\"searching\">\n    <ul class=\"searchResults\" *ngIf=\"results as matches\">\n      <li *ngFor=\"let m of matches; trackBy:keyFor\"><button (click)=\"jump(m.id)\">\n        <strong>{{m.senderName || chat.name(m.sender)}}</strong><time>{{day(m.sentAt)}} \u00B7 {{time(m.sentAt)}}</time>\n        <span>{{brief(m)}}</span></button></li>\n      <li *ngIf=\"pending\" class=\"searchNotice\">\u062F\u0631 \u062D\u0627\u0644 \u062C\u0633\u062A\u200C\u0648\u062C\u0648\u2026</li>\n      <li *ngIf=\"nextSearch && !pending\"><button (click)=\"loadResults()\">\u0646\u062A\u0627\u06CC\u062C \u0628\u06CC\u0634\u062A\u0631</button></li>\n      <li *ngIf=\"query && !matches.length && !pending\" class=\"searchNotice\">{{chat.onlineMode && query.trim().length<2?'\u062D\u062F\u0627\u0642\u0644 \u062F\u0648 \u062D\u0631\u0641 \u0628\u0646\u0648\u06CC\u0633\u06CC\u062F.':'\u067E\u06CC\u0627\u0645\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.'}}</li>\n    </ul>\n  </div>\n</div>\n<button *ngIf=\"(away || room.newer) && !searching\" class=\"iconButton down\" title=\"\u0622\u062E\u0631\u06CC\u0646 \u067E\u06CC\u0627\u0645\" aria-label=\"\u0622\u062E\u0631\u06CC\u0646 \u067E\u06CC\u0627\u0645\" (click)=\"latest()\"><i gtIcon=\"arrow-down\"></i></button>\n<div class=\"threadBottom\" gtComposer [room]=\"room\" (sent)=\"bottom()\" [hidden]=\"!!selecting.size || searching\"></div>\n<div *ngIf=\"selecting.size\" class=\"threadBottom\">\n  <div class=\"channelFooter\">\n    <button class=\"iconButton\" aria-label=\"\u0644\u063A\u0648 \u0627\u0646\u062A\u062E\u0627\u0628\" (click)=\"selecting.clear()\"><i gtIcon=\"x\"></i></button>\n    {{fa(selecting.size)}} \u067E\u06CC\u0627\u0645 \u0627\u0646\u062A\u062E\u0627\u0628 \u0634\u062F\n    <button class=\"primary\" (click)=\"startForward()\">\u0627\u0631\u0633\u0627\u0644 \u0645\u062C\u062F\u062F</button>\n  </div>\n</div>\n<div class=\"fileDropOverlay\" *ngIf=\"dragging\"><div class=\"fileDropHint\"><i gtIcon=\"paperclip\"></i>\u0641\u0627\u06CC\u0644\u200C\u0647\u0627 \u0631\u0627 \u0627\u06CC\u0646\u062C\u0627 \u0631\u0647\u0627 \u06A9\u0646\u06CC\u062F</div></div>\n<div *ngIf=\"context as ctx\" class=\"messageActions\" [gtPosition]=\"ctx.event\" role=\"menu\" (gtDismiss)=\"context=undefined\">\n  <div class=\"messageMenuReactions\">\n    <button *ngFor=\"let symbol of quick\" [attr.aria-label]=\"'\u0648\u0627\u06A9\u0646\u0634 '+symbol\" (click)=\"react(ctx.m,symbol)\"><gt-emoji [symbol]=\"symbol\"></gt-emoji></button>\n    <button aria-label=\"\u0647\u0645\u0647\u0654 \u0648\u0627\u06A9\u0646\u0634\u200C\u0647\u0627\" (click)=\"reacting=ctx.m;context=undefined\"><i gtIcon=\"plus\"></i></button>\n  </div>\n  <div class=\"messageMenuList\">\n    <button role=\"menuitem\" class=\"messageMenuItem\" *ngIf=\"!room.readOnly\" (click)=\"composer.reply(ctx.m);context=undefined\"><i gtIcon=\"arrow-bend-up-right\"></i>\u067E\u0627\u0633\u062E</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" *ngIf=\"ctx.m.sender===session.self.id && !ctx.m.forwardedFrom && ctx.m.text && !room.readOnly\" (click)=\"composer.edit(ctx.m);context=undefined\"><i gtIcon=\"pencil-simple\"></i>\u0648\u06CC\u0631\u0627\u06CC\u0634</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" (click)=\"copy(ctx.m)\"><i gtIcon=\"copy\"></i>\u06A9\u067E\u06CC \u0645\u062A\u0646</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" *ngIf=\"!room.readOnly\" (click)=\"chat.pin(room,ctx.m);context=undefined\"><i gtIcon=\"push-pin\"></i>{{ctx.m.pinned?'\u0628\u0631\u062F\u0627\u0634\u062A\u0646 \u0633\u0646\u062C\u0627\u0642':'\u0633\u0646\u062C\u0627\u0642\u200C\u06A9\u0631\u062F\u0646'}}</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" (click)=\"startForward(ctx.m)\"><i gtIcon=\"arrow-bend-up-left\"></i>\u0627\u0631\u0633\u0627\u0644 \u0645\u062C\u062F\u062F</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" (click)=\"toggleSelect(ctx.m)\"><i gtIcon=\"check-circle\"></i>\u0627\u0646\u062A\u062E\u0627\u0628</button>\n    <button role=\"menuitem\" class=\"messageMenuItem\" data-danger=\"true\" *ngIf=\"ctx.m.sender===session.self.id && !room.readOnly\" (click)=\"deleting=ctx.m;context=undefined\"><i gtIcon=\"trash\"></i>\u062D\u0630\u0641</button>\n  </div>\n</div>\n<div class=\"dialogLayer\" *ngIf=\"deleting as m\" (click)=\"deleting=undefined\">\n  <section class=\"dialog\" role=\"alertdialog\" aria-label=\"\u062D\u0630\u0641 \u067E\u06CC\u0627\u0645\" (click)=\"$event.stopPropagation()\">\n    <header><i gtIcon=\"trash\"></i><strong>\u062D\u0630\u0641 \u067E\u06CC\u0627\u0645</strong></header>\n    <p>\u0627\u06CC\u0646 \u067E\u06CC\u0627\u0645 \u0627\u0632 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648 \u062D\u0630\u0641 \u0634\u0648\u062F\u061F</p>\n    <footer><button gtFocus class=\"secondary\" (click)=\"deleting=undefined\">\u0627\u0646\u0635\u0631\u0627\u0641</button>\n      <button class=\"primary danger\" (click)=\"chat.remove(room,m);deleting=undefined\">\u062D\u0630\u0641 \u067E\u06CC\u0627\u0645</button></footer>\n  </section>\n</div>\n<div class=\"dialogLayer\" *ngIf=\"forwarding.length\" (click)=\"forwarding=[]\">\n  <section class=\"dialog\" role=\"dialog\" aria-label=\"\u0627\u0631\u0633\u0627\u0644 \u0645\u062C\u062F\u062F\" (click)=\"$event.stopPropagation()\">\n    <header><i gtIcon=\"arrow-bend-up-left\"></i><strong>\u0627\u0631\u0633\u0627\u0644 \u0645\u062C\u062F\u062F</strong><button class=\"iconButton\" aria-label=\"\u0628\u0633\u062A\u0646\" (click)=\"forwarding=[]\"><i gtIcon=\"x\"></i></button></header>\n    <input gtFocus class=\"field\" placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0645\u0642\u0635\u062F\" [(ngModel)]=\"destination\" (ngModelChange)=\"targetLimit=40\">\n    <div class=\"choices\" *ngIf=\"targets as matches\"><button *ngFor=\"let r of matches.items; trackBy:keyFor\" class=\"choice\" (click)=\"forward(r)\">\n      <span class=\"avatar_sm\" [gtAvatar]=\"r\" [saved]=\"r.kind==='saved'\"></span>{{r.name}}</button>\n      <button *ngIf=\"matches.more\" class=\"choice\" (click)=\"targetLimit=targetLimit+40\">\u0646\u0645\u0627\u06CC\u0634 \u0628\u06CC\u0634\u062A\u0631</button>\n      <p *ngIf=\"!matches.items.length\">\u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u06CC\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.</p>\n    </div>\n  </section>\n</div>\n<div class=\"dialogLayer\" *ngIf=\"reacting as message\" (click)=\"reacting=undefined\">\n  <section class=\"dialog\" role=\"dialog\" aria-label=\"\u0627\u0646\u062A\u062E\u0627\u0628 \u0648\u0627\u06A9\u0646\u0634\" (click)=\"$event.stopPropagation()\">\n    <gt-picker (pick)=\"react(message,$event)\"></gt-picker>\n  </section>\n</div>\n<div class=\"dialogLayer lightbox\" *ngIf=\"image as f\" (click)=\"image=undefined\">\n  <img [src]=\"f.url\" [alt]=\"f.name\"><a class=\"primary\" [href]=\"f.url\" [download]=\"f.name\">\u062F\u0627\u0646\u0644\u0648\u062F \u062A\u0635\u0648\u06CC\u0631</a>\n</div>\n" }]
        }], ctorParameters: function () { return [{ type: GtalkChatService }, { type: i0.ChangeDetectorRef }]; }, propDecorators: { room: [{
                type: Input
            }], session: [{
                type: Input
            }], showDetails: [{
                type: Output
            }], callRequest: [{
                type: Output
            }], scroller: [{
                type: ViewChild,
                args: ['scroller']
            }], top: [{
                type: ViewChild,
                args: ['top']
            }], composer: [{
                type: ViewChild,
                args: [ComposerComponent]
            }], read: [{
                type: HostListener,
                args: ['document:visibilitychange']
            }, {
                type: HostListener,
                args: ['window:focus']
            }], drag: [{
                type: HostListener,
                args: ['dragover', ['$event']]
            }], leave: [{
                type: HostListener,
                args: ['dragleave', ['$event']]
            }], drop: [{
                type: HostListener,
                args: ['drop', ['$event']]
            }], escape: [{
                type: HostListener,
                args: ['keydown.escape', ['$event']]
            }] } });

class DetailsComponent {
    constructor(chat) {
        this.chat = chat;
        this.close = new EventEmitter();
        this.tabs = ['رسانه', 'فایل‌ها', 'صدا'];
        this.tab = this.tabs[0];
        this.labels = presenceLabels;
        this.status = roomStatus;
        this.size = sizeLabel;
        this.type = fileType;
    }
    canContact(id) {
        return (id !== this.chat.selfId &&
            (!this.chat.onlineMode || !!this.chat.directRoom(id)));
    }
    ngOnInit() {
        this.chat.fetchFiles(this.room);
        if (this.room.kind === 'group' || this.room.kind === 'channel') {
            this.tabs.unshift('اعضا');
            this.tab = this.tabs[0];
        }
    }
    get files() {
        const files = this.room.messages.flatMap((m) => m.attachments || []);
        const all = new Map([...(this.room.files || []).slice().reverse(), ...files].map((f) => [f.url, f]));
        return [...all.values()]
            .filter((file) => {
            const kind = fileType(file.type);
            return this.tab === (kind === 'file' ? 'فایل‌ها' : kind === 'audio' ? 'صدا' : 'رسانه');
        })
            .reverse();
    }
}
DetailsComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: DetailsComponent, deps: [{ token: GtalkChatService }], target: i0.ɵɵFactoryTarget.Component });
DetailsComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: DetailsComponent, selector: "aside[gtDetails]", inputs: { room: "room" }, outputs: { close: "close" }, ngImport: i0, template: `
  <div class="details">
    <header class="detailsHeader">
      <button class="iconButton" gtFocus aria-label="بستن اطلاعات" (click)="close.emit()"><i gtIcon="x"></i></button>
      <h2>{{room.kind==='group'?'اطلاعات گروه':room.kind==='channel'?'اطلاعات کانال':'اطلاعات گفت‌وگو'}}</h2>
    </header>
    <div class="detailsScroll">
      <div class="detailsProfile">
        <span [gtAvatar]="room" [saved]="room.kind==='saved'" class="avatar_xl"></span>
        <h3>{{room.name}}</h3><p [class.onlineStatus]="room.presence==='online'">{{status(room)}}</p>
      </div>
      <div class="infoRows">
        <div *ngIf="room.description"><i gtIcon="info"></i><span><p>{{room.description}}</p><small>درباره</small></span></div>
        <button *ngIf="room.kind!=='saved'" role="switch" [attr.aria-checked]="!room.muted" (click)="chat.mute(room)">
          <i [gtIcon]="room.muted?'bell-slash':'bell'"></i>اعلان‌ها<span class="toggle" [attr.data-on]="!room.muted"></span>
        </button>
      </div>
      <div class="detailsTabs" role="tablist">
        <button *ngFor="let section of tabs" role="tab" [attr.aria-selected]="tab===section" (click)="tab=section">{{section}}</button>
      </div>
      <div class="detailsContent">
        <ul *ngIf="tab==='اعضا'" class="memberList">
          <li *ngFor="let id of room.members">
            <ng-container *ngIf="chat.person(id) as p">
              <button class="memberIdentity" [disabled]="!canContact(id)" (click)="chat.openContact(id) && close.emit()">
                <span [gtAvatar]="p" class="avatar_sm"></span>
                <span><strong>{{p.name}}{{id===chat.selfId?' (شما)':''}}</strong><small>{{labels[p.presence || 'offline']}}</small></span>
              </button>
            </ng-container>
          </li>
        </ul>
        <button class="moreItems" *ngIf="tab==='اعضا' && room.nextMember" (click)="chat.fetchMembers(room)">نمایش اعضای بیشتر</button>
        <ng-container *ngIf="tab!=='اعضا'">
          <a *ngFor="let file of files" class="doc" [href]="file.url" [download]="file.name">
            <img *ngIf="type(file.type)==='image'; else doc" loading="lazy" decoding="async" [src]="file.url" alt=""><ng-template #doc><i gtIcon="file-text"></i></ng-template>
            <span><bdi>{{file.name}}</bdi><small>{{size(file.size)}}</small></span><i gtIcon="download-simple"></i>
          </a>
          <button class="moreItems" *ngIf="room.olderFiles?.media || room.olderFiles?.files" (click)="chat.fetchFiles(room,true)">نمایش پیوست‌های قدیمی‌تر</button>
          <div class="detailsEmpty" *ngIf="!files.length && !room.olderFiles?.media && !room.olderFiles?.files"><i gtIcon="images"></i>هنوز موردی در این بخش نیست.</div>
        </ng-container>
      </div>
    </div>
  </div>`, isInline: true, dependencies: [{ kind: "directive", type: i2.NgForOf, selector: "[ngFor][ngForOf]", inputs: ["ngForOf", "ngForTrackBy", "ngForTemplate"] }, { kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "component", type: IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }, { kind: "component", type: AvatarComponent, selector: "span[gtAvatar]", inputs: ["gtAvatar", "saved", "self"] }, { kind: "directive", type: FocusDirective, selector: "[gtFocus]" }] });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: DetailsComponent, decorators: [{
            type: Component,
            args: [{
                    selector: 'aside[gtDetails]',
                    template: `
  <div class="details">
    <header class="detailsHeader">
      <button class="iconButton" gtFocus aria-label="بستن اطلاعات" (click)="close.emit()"><i gtIcon="x"></i></button>
      <h2>{{room.kind==='group'?'اطلاعات گروه':room.kind==='channel'?'اطلاعات کانال':'اطلاعات گفت‌وگو'}}</h2>
    </header>
    <div class="detailsScroll">
      <div class="detailsProfile">
        <span [gtAvatar]="room" [saved]="room.kind==='saved'" class="avatar_xl"></span>
        <h3>{{room.name}}</h3><p [class.onlineStatus]="room.presence==='online'">{{status(room)}}</p>
      </div>
      <div class="infoRows">
        <div *ngIf="room.description"><i gtIcon="info"></i><span><p>{{room.description}}</p><small>درباره</small></span></div>
        <button *ngIf="room.kind!=='saved'" role="switch" [attr.aria-checked]="!room.muted" (click)="chat.mute(room)">
          <i [gtIcon]="room.muted?'bell-slash':'bell'"></i>اعلان‌ها<span class="toggle" [attr.data-on]="!room.muted"></span>
        </button>
      </div>
      <div class="detailsTabs" role="tablist">
        <button *ngFor="let section of tabs" role="tab" [attr.aria-selected]="tab===section" (click)="tab=section">{{section}}</button>
      </div>
      <div class="detailsContent">
        <ul *ngIf="tab==='اعضا'" class="memberList">
          <li *ngFor="let id of room.members">
            <ng-container *ngIf="chat.person(id) as p">
              <button class="memberIdentity" [disabled]="!canContact(id)" (click)="chat.openContact(id) && close.emit()">
                <span [gtAvatar]="p" class="avatar_sm"></span>
                <span><strong>{{p.name}}{{id===chat.selfId?' (شما)':''}}</strong><small>{{labels[p.presence || 'offline']}}</small></span>
              </button>
            </ng-container>
          </li>
        </ul>
        <button class="moreItems" *ngIf="tab==='اعضا' && room.nextMember" (click)="chat.fetchMembers(room)">نمایش اعضای بیشتر</button>
        <ng-container *ngIf="tab!=='اعضا'">
          <a *ngFor="let file of files" class="doc" [href]="file.url" [download]="file.name">
            <img *ngIf="type(file.type)==='image'; else doc" loading="lazy" decoding="async" [src]="file.url" alt=""><ng-template #doc><i gtIcon="file-text"></i></ng-template>
            <span><bdi>{{file.name}}</bdi><small>{{size(file.size)}}</small></span><i gtIcon="download-simple"></i>
          </a>
          <button class="moreItems" *ngIf="room.olderFiles?.media || room.olderFiles?.files" (click)="chat.fetchFiles(room,true)">نمایش پیوست‌های قدیمی‌تر</button>
          <div class="detailsEmpty" *ngIf="!files.length && !room.olderFiles?.media && !room.olderFiles?.files"><i gtIcon="images"></i>هنوز موردی در این بخش نیست.</div>
        </ng-container>
      </div>
    </div>
  </div>`,
                }]
        }], ctorParameters: function () { return [{ type: GtalkChatService }]; }, propDecorators: { room: [{
                type: Input
            }], close: [{
                type: Output
            }] } });

class GtalkChatComponent {
    constructor(chat, assets, cd, config) {
        this.chat = chat;
        this.assets = assets;
        this.cd = cd;
        this.config = config;
        this.theme = this.config.theme || 'system';
        this.roomChange = new EventEmitter(true);
        this.unreadCountChange = new EventEmitter(true);
        this.connectionChange = new EventEmitter(true);
        this.sessionEnded = new EventEmitter(true);
        this.retry = new EventEmitter();
        this.callRequest = new EventEmitter();
        this.view = this.chat.view;
        this.details = false;
        this.toast = '';
        this.systemDark = matchMedia('(prefers-color-scheme: dark)').matches;
        this.background = {
            '--gtalk-classic': this.assets.wallpaper('classic.png'),
            '--gtalk-night': this.assets.wallpaper('night.png'),
            '--gtalk-pattern': this.assets.wallpaper('pattern.svg'),
        };
        this.subscriptions = new Subscription();
        this.destroyed = false;
    }
    set target(value) {
        this.pendingTarget = value || undefined;
        if (this.chat.session)
            this.followTarget();
    }
    followTarget() {
        const target = this.pendingTarget;
        const session = this.chat.session;
        if (!target || !session)
            return;
        queueMicrotask(() => {
            if (this.destroyed || this.pendingTarget !== target || this.chat.session !== session)
                return;
            this.pendingTarget = undefined;
            void this.chat.openTarget(target);
        });
    }
    ngOnInit() {
        const media = matchMedia('(prefers-color-scheme: dark)');
        const sync = () => {
            this.systemDark = media.matches;
            this.cd.markForCheck();
        };
        media.addEventListener('change', sync);
        this.subscriptions.add(() => media.removeEventListener('change', sync));
        if (this.initialRoomId && !this.pendingTarget)
            this.pendingTarget = { kind: 'room', roomId: this.initialRoomId };
        let first = true;
        this.subscriptions.add(this.chat.view$.subscribe((next) => {
            var _a;
            const prev = this.view;
            const switched = prev.session !== next.session;
            this.view = next;
            if (!next.session && (prev.session || next.connection === 'ended' && !first))
                this.pendingTarget = undefined;
            if ((first || switched) && next.session)
                this.followTarget();
            if (switched || next.room !== prev.room) {
                this.details = false;
                this.toast = '';
            }
            if (first || switched || prev.unread !== next.unread)
                this.unreadCountChange.emit(next.unread);
            if (first || switched || prev.room !== next.room)
                this.roomChange.emit(((_a = next.room) === null || _a === void 0 ? void 0 : _a.id) || null);
            if (first || prev.connection !== next.connection)
                this.connectionChange.emit(next.connection);
            if (!first &&
                ((next.connection === 'ended' && prev.connection !== 'ended') ||
                    (prev.session && !next.session && next.connection === 'offline')))
                this.sessionEnded.emit();
            first = false;
            this.cd.markForCheck();
        }));
        this.subscriptions.add(this.chat.notices$.subscribe((text) => {
            this.toast = text;
            this.cd.markForCheck();
            clearTimeout(this.timer);
            this.timer = setTimeout(() => {
                this.toast = '';
                this.cd.markForCheck();
            }, 2400);
        }));
    }
    back() {
        if (this.details)
            this.details = false;
        else
            this.chat.closeConversation();
    }
    ngOnDestroy() {
        this.destroyed = true;
        this.subscriptions.unsubscribe();
        clearTimeout(this.timer);
    }
}
GtalkChatComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatComponent, deps: [{ token: GtalkChatService }, { token: Assets }, { token: i0.ChangeDetectorRef }, { token: GTALK_CHAT_CONFIG }], target: i0.ɵɵFactoryTarget.Component });
GtalkChatComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: GtalkChatComponent, selector: "gtalk-chat", inputs: { theme: "theme", initialRoomId: "initialRoomId", target: "target" }, outputs: { roomChange: "roomChange", unreadCountChange: "unreadCountChange", connectionChange: "connectionChange", sessionEnded: "sessionEnded", retry: "retry", callRequest: "callRequest" }, host: { listeners: { "keydown.escape": "back()" } }, ngImport: i0, template: "<div class=\"shell\" dir=\"rtl\" lang=\"fa\" [class.dark]=\"theme === 'dark' || (theme === 'system' && systemDark)\" [ngStyle]=\"background\">\n  <div class=\"page\">\n    <div class=\"workspace\" [attr.data-info-open]=\"details\" [attr.data-chat-open]=\"!!view.room\">\n      <ng-container *ngIf=\"view.session as session; else status\">\n        <span *ngIf=\"view.connection==='offline'\" class=\"connectionWarning\" role=\"status\">\n          <i gtIcon=\"wifi-slash\"></i>\u0627\u0631\u062A\u0628\u0627\u0637 \u0642\u0637\u0639 \u0634\u062F. \u062F\u0631 \u062D\u0627\u0644 \u0627\u062A\u0635\u0627\u0644 \u062F\u0648\u0628\u0627\u0631\u0647\u2026\n        </span>\n        <ng-container *ngFor=\"let current of [session]\">\n          <aside gtSidebar class=\"sidebar\" [session]=\"current\" [active]=\"view.room\" aria-label=\"\u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u0647\u0627\"></aside>\n          <ng-container *ngIf=\"view.room as selected; else idle\">\n            <section gtThread class=\"thread\" *ngFor=\"let room of [selected]\" [room]=\"room\" [session]=\"current\"\n              (showDetails)=\"details=!details\" (callRequest)=\"callRequest.emit($event)\"></section>\n            <aside gtDetails class=\"detailsSlot\" *ngIf=\"details\" [room]=\"selected\" (close)=\"details=false\"></aside>\n          </ng-container>\n          <ng-template #idle>\n            <section class=\"thread\"><div class=\"threadBody idleBody\"><div class=\"idleNotice\">\n              <i gtIcon=\"chats-circle\"></i><p>\u0628\u0631\u0627\u06CC \u0634\u0631\u0648\u0639\u060C \u06CC\u06A9 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648 \u0631\u0627 \u0627\u0646\u062A\u062E\u0627\u0628 \u06A9\u0646\u06CC\u062F.</p>\n            </div></div></section>\n          </ng-template>\n        </ng-container>\n      </ng-container>\n      <ng-template #status>\n        <aside class=\"sidebar placeholders\" *ngIf=\"view.connection==='loading'\" aria-hidden=\"true\">\n          <div class=\"placeholderSearch\"></div>\n          <div class=\"placeholderRow\" *ngFor=\"let n of [1,2,3,4,5,6,7]\"><span></span></div>\n        </aside>\n        <section class=\"state\" [class.connecting]=\"view.connection==='loading'\" role=\"status\">\n          <div class=\"threadEmpty\"><i [gtIcon]=\"view.connection==='offline' ? 'wifi-slash' : 'chats-circle'\"></i>\n            <strong>{{view.connection==='offline' ? '\u0627\u062A\u0635\u0627\u0644 \u0628\u0647 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648 \u0628\u0631\u0642\u0631\u0627\u0631 \u0646\u0634\u062F' : view.connection==='loading' ? '\u062F\u0631 \u062D\u0627\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u0647\u0627\u2026' : '\u0646\u0634\u0633\u062A \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648 \u0641\u0639\u0627\u0644 \u0646\u06CC\u0633\u062A.'}}</strong>\n            <button type=\"button\" class=\"primary\" *ngIf=\"view.connection==='offline'\" (click)=\"retry.emit()\">\u062A\u0644\u0627\u0634 \u062F\u0648\u0628\u0627\u0631\u0647</button>\n          </div>\n        </section>\n      </ng-template>\n      <div *ngIf=\"toast\" class=\"toast\" role=\"status\">{{toast}}</div>\n    </div>\n  </div>\n</div>\n", styles: [".shell{--ui-canvas: #fff;--ui-surface: #fff;--ui-surface-raised: #fff;--ui-soft: #f7f9fc;--ui-surface-hover: #f0f4fb;--ui-text: #29354a;--ui-text-strong: #222b3d;--ui-muted: #626f82;--ui-disabled-text: #8793a6;--ui-border: #e1e6ee;--ui-primary: #2760df;--ui-primary-soft: #edf3ff;--ui-primary-solid: var(--ui-primary);--ui-success: #22715b;--ui-danger: #b33c43;--ui-danger-solid: var(--ui-danger);--ui-on-danger: #fff;--ui-shadow-popover: 0 12px 32px #26345124}.dark{--ui-canvas: #101722;--ui-surface: #172131;--ui-surface-raised: #1e2b3d;--ui-soft: #1b2738;--ui-surface-hover: #25354b;--ui-text: #e0e7f2;--ui-text-strong: #f3f6fc;--ui-muted: #a6b3c6;--ui-disabled-text: #7e8da4;--ui-border: #314057;--ui-primary: #90b3ff;--ui-primary-soft: #243959;--ui-primary-solid: #3568d0;--ui-success: #83d6b5;--ui-danger: #ff9da7;--ui-danger-solid: #b54050;--ui-shadow-popover: 0 16px 40px #0006}\n", ".page{--chat-accent: var(--gtalk-accent, #3390ec);--chat-ink: #202731;--chat-muted: #87929c;--chat-line: #edf0f2;--chat-outgoing: #e3ffc9;--chat-presence-online: #1eaa50;--chat-presence-offline: #555d67;--chat-reaction-notice: var(--theme-danger, #c53563);container:conversations / size;flex:1;min-width:0;min-height:0;position:relative;color:var(--chat-ink);background:#fff;font-family:var(--gtalk-font, inherit);font-size:14px}.page button,.page input,.page textarea{font:inherit}.page button{cursor:pointer;-webkit-tap-highlight-color:transparent}.page button:disabled{cursor:default;opacity:.45}.page :is(button,input,textarea,summary,[tabindex]):focus-visible{outline:2px solid var(--chat-accent);outline-offset:-3px}.page button{border:0}.page [data-overlay-close]{border-radius:50%}.page :is(input,textarea){min-width:0}.workspace{--chat-control-gutter: 12px;--chat-control-shadow: 0 1px 5px #253d3929;--chat-sidebar-width: 340px;--chat-details-width: 310px;--chat-wallpaper-pattern: var(--gtalk-pattern);--chat-wallpaper-pattern-height:calc(500px + 40dvh);display:grid;grid-template-columns:var(--chat-sidebar-width) minmax(0,1fr) var(--chat-details-space, 0px);height:100%;min-height:0;overflow:hidden;overflow:clip;--chat-visible-height: 100cqh;position:relative;isolation:isolate;background:#a7c18e}.workspace:before,.workspace:after{content:\"\";position:absolute;inset:0;z-index:-1;pointer-events:none}.workspace:before{inset-block:-25%;background:var(--gtalk-classic) center / cover no-repeat}.workspace:after{background:var(--chat-wallpaper-pattern) left center / auto var(--chat-wallpaper-pattern-height) repeat;opacity:.5;mix-blend-mode:soft-light}@container conversations (width > 1150px){.workspace[data-info-open=true]{--chat-details-space: var(--chat-details-width)}}.srOnly{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden;white-space:nowrap}.page .iconButton{width:44px;height:44px;min-width:44px;min-height:44px;padding:0;color:#8a929a;background:transparent;border:0;border-radius:50%;box-shadow:none}.page .iconButton:hover{background:#f2f4f5;color:var(--chat-ink)}.page .iconButton>i{font-size:24px}.avatar{display:inline-flex;position:relative;align-items:center;justify-content:center;width:54px;height:54px;border-radius:50%;color:#fff;font-size:21px;font-weight:500;flex:0 0 auto;white-space:nowrap}.avatar>i{font-size:28px}.avatarImage{object-fit:cover;border-radius:inherit}.avatar_sm{width:40px;height:40px;font-size:15px}.avatar_xl{width:116px;height:116px;font-size:45px}.avatar_xl>i{font-size:56px}.blue{background:linear-gradient(145deg,#72b4f6,#3589dc)}.peach{background:linear-gradient(145deg,#f0b17d,#e7837e)}.teal{background:linear-gradient(145deg,#78d6c7,#3bafab)}.purple{background:linear-gradient(145deg,#bda1f2,#8c7bd7)}.rose{background:linear-gradient(145deg,#f0a4bc,#df739c)}.sky{background:linear-gradient(145deg,#6fd4eb,#50a5d7)}.orange{background:linear-gradient(145deg,#f5bd6d,#ef9a57)}.green{background:linear-gradient(145deg,#9dd390,#65af80)}.onlineDot,.presenceSwatch{background:var(--chat-presence-online);border-radius:50%}:is(.onlineDot,.presenceSwatch)[data-presence=away]{background:#e3a545}:is(.onlineDot,.presenceSwatch)[data-presence=busy]{background:#e46a63}.presenceSwatch[data-presence=offline]{background:var(--chat-presence-offline)}.onlineDot{position:absolute;box-sizing:border-box;width:12px;height:12px;right:1px;bottom:1px;border:2px solid var(--chat-item-surface, var(--ui-surface));transition:border-color .12s}.sidebar{grid-column:1;grid-row:1;position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;margin:var(--chat-control-gutter);overflow:hidden;border-radius:24px;background:var(--ui-surface);box-shadow:var(--chat-control-shadow);z-index:2}.sidebarTop{display:flex;flex-shrink:0;align-items:center;gap:8px;min-height:56px;padding:6px 12px}.searchField{display:flex;flex:1;gap:10px;align-items:center;min-width:0;height:44px;padding:0 14px;border-radius:24px;background:#f1f3f5;color:#939ca5;border:1px solid transparent}.searchField:focus-within{background:#fff;border-color:var(--chat-accent);box-shadow:inset 0 0 0 1px var(--chat-accent)}.searchField>i{font-size:22px;flex-shrink:0}.searchField input{width:100%;border:0;background:transparent;outline:none!important;color:var(--chat-ink);height:100%;font-size:13px}.searchField input::placeholder{color:#9a9fa6}.searchField>button{padding:4px;display:flex;background:transparent;color:#8f969d}.chatTabs{display:flex;flex-shrink:0;justify-content:space-around;gap:4px;padding-inline:8px;border-bottom:1px solid var(--chat-line);overflow-x:auto;scrollbar-width:none}.chatTabs>button{display:flex;align-items:center;justify-content:center;position:relative;gap:6px;padding:13px 4px 15px;color:#8a929a;background:none;font-size:12px;font-weight:500;white-space:nowrap}.chatTabs>button[aria-selected=true]{color:var(--chat-accent)}.chatTabs>button[aria-selected=true]:after{content:\"\";position:absolute;inset-inline:0;bottom:0;height:3px;border-radius:3px 3px 0 0;background:var(--chat-accent)}.chatTabs>button>span{min-width:19px;height:19px;display:inline-flex;align-items:center;justify-content:center;padding-inline:5px;background:#c4c9ce;color:#fff;font-size:10px;border-radius:10px}.chatTabs>button[aria-selected=true]>span{background:var(--chat-accent)}.chatList{flex:1;overflow-y:auto;overscroll-behavior-y:contain;padding:7px 8px 88px;min-height:0;scrollbar-width:thin;scrollbar-color:#d5dadd transparent}.chatItem{--chat-item-surface: var(--ui-surface);display:flex;gap:10px;align-items:center;min-height:72px;width:100%;padding:8px 10px;background:var(--chat-item-surface);border-radius:12px;text-align:start;color:var(--chat-ink);transition:none}.chatList>.chatItem{content-visibility:auto;contain-intrinsic-block-size:auto 0px}.chatItem[aria-haspopup=menu]{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}.chatItem:hover{--chat-item-surface: #f4f5f6}.chatItem .avatar{width:48px;height:48px;font-size:19px}.chatItem .avatar>i{font-size:24px}.chatItemContent{flex:1;min-width:0;display:grid;gap:4px}.chatItemTop,.chatItemBottom{display:flex;align-items:center;min-width:0;gap:5px;line-height:1.5}.chatItemTop>strong{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.chatItemTop>i{color:#a8afb6;font-size:14px}.chatTime{margin-inline-start:auto;display:inline-flex;align-items:center;gap:3px;flex-shrink:0;color:#98a0a8;font-size:10px;white-space:nowrap}.messageReceipt{display:inline-flex;align-items:center}:is(.messageReceipt > i,.chatTabs > button > span > bdi,.unreadBadge > bdi){animation:chatCounterIn var(--ui-motion-fast, .15s) ease-out}@keyframes chatCounterIn{0%{opacity:.55;transform:translateY(2px)}}.chatTime .messageReceipt{font-size:17px;color:#69b267}.chatPreview{display:block;min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#89939d;font-size:12px;font-weight:400}.draftLabel{color:var(--ui-danger);font-weight:600}.unreadBadge{display:inline-flex;min-width:21px;height:21px;align-items:center;justify-content:center;padding-inline:5px;background:#55b56c;color:#fff;font-size:11px;font-weight:500;border-radius:12px}.reactionBadge{display:inline-flex;align-items:center;justify-content:center;gap:3px;flex:none;min-height:21px;padding-inline:5px;border-radius:12px;background:var(--ui-danger-solid);color:var(--ui-on-danger);font-size:11px}.reactionBadge>i{font-size:13px}.mutedBadge{background:#c4c9cd}.pinIcon{color:#b2b8be;font-size:17px;transform:rotate(-35deg)}.selectedChat,.selectedChat:hover{--chat-item-surface: var(--chat-accent);color:#fff}.selectedChat .onlineDot{border-color:#fff}.selectedChat :is(.chatTime,.chatPreview,.pinIcon,.chatItemTop > i,.messageReceipt){color:#e3f1ff}.selectedChat .draftLabel{color:inherit}.selectedChat .unreadBadge{background:#fff;color:var(--chat-accent)}.selectedChat .avatar{box-shadow:0 0 0 1px #ffffff38}:is(.composeControl,.page .addMemberButton){position:absolute;inset-inline-end:20px;inset-block-end:22px;z-index:2}.page :is(.composeNew,.addMemberButton){width:56px;height:56px;color:#fff;background:var(--chat-accent);box-shadow:0 4px 12px #1974b845}.page :is(.composeNew,.addMemberButton):hover{background:#2786df;color:#fff}.listEmpty{display:flex;flex-direction:column;align-items:center;padding:54px 12px;gap:12px;color:#9ba4ac;text-align:center}.listEmpty>i{font-size:38px}.listEmpty strong{font-size:14px;color:#697580}.listEmpty>span{font-size:12px}.sidebarSearchHeading,.sidebarSearchStatus{margin:0;padding:8px 10px;color:var(--ui-muted);font-size:12px}.sidebarSearchStatus[role=alert]{color:var(--ui-danger)}.thread{--chat-control-width: min(840px, calc(100cqi - 2 * var(--chat-control-gutter)));--chat-bar-height: 48px;--thread-top-inset: calc(var(--chat-control-gutter) + var(--chat-bar-height));--thread-bottom-inset: calc(max(var(--chat-control-gutter), env(safe-area-inset-bottom)) + var(--chat-bar-height));container-type:inline-size;grid-column:2;grid-row:1;position:relative;display:flex;flex-direction:column;min-width:0;min-height:0}.fileDropOverlay{position:absolute;inset:var(--chat-control-gutter, 12px);z-index:12;display:grid;place-items:center;padding:18px;border-radius:20px;background:color-mix(in srgb,var(--ui-surface-raised) 94%,transparent);box-shadow:var(--chat-control-shadow);pointer-events:none;text-align:center}.fileDropOverlay[hidden]{display:none}.fileDropHint{align-self:stretch;justify-self:stretch;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:12px;border:2px dashed var(--chat-accent);border-radius:14px;color:var(--ui-text)}.fileDropHint>i{color:var(--chat-accent);font-size:40px}.fileDropHint>strong{font-size:15px}.fileDropHint>span{color:var(--ui-muted);font-size:12px}.threadTop,.threadBottom{position:absolute;inset-inline:0;pointer-events:none}.threadTop{inset-block-start:0;display:grid;gap:6px;padding-block-start:var(--chat-control-gutter);z-index:3}.threadBottom{inset-block-end:0;padding-block-end:max(var(--chat-control-gutter),env(safe-area-inset-bottom));z-index:2}.threadTop>*,.threadBottom>*{pointer-events:auto}.page .reactionJump{position:absolute;inset-inline-end:calc((100% - var(--chat-control-width)) / 2);inset-block-end:calc(100% + 8px);display:grid;place-items:center;inline-size:44px;block-size:44px;padding:0;border-radius:50%;background:var(--ui-surface);color:var(--chat-reaction-notice);box-shadow:var(--chat-control-shadow)}.page .reactionJump:hover{background:var(--ui-surface-raised)}.reactionJump>i{font-size:22px}.reactionJump>bdi{position:absolute;inset-block-start:-5px;inset-inline-end:0;display:grid;place-items:center;min-inline-size:18px;block-size:18px;padding-inline:4px;border-radius:12px;background:var(--ui-danger-solid);color:var(--ui-on-danger);font-size:10px;font-weight:600;line-height:1}.threadBody.idleBody{display:grid;place-items:center;padding:24px}.idleNotice{display:flex;align-items:center;gap:10px;max-width:100%;padding:12px 20px;border-radius:24px;background:#3e5e3bd9;color:#fff;backdrop-filter:blur(12px);text-align:center}.idleNotice>i{font-size:22px;flex-shrink:0}.idleNotice>p{margin:0;font-size:13px;line-height:1.8}:is(.threadHeader,.pinnedMessage,.composerWrap,.channelFooter){inline-size:var(--chat-control-width);margin-inline:auto;flex-shrink:0}:is(.threadHeader,.pinnedMessage,.composer,.channelFooter){background:var(--ui-surface);box-shadow:var(--chat-control-shadow)}.threadHeader{--thread-header-motion: var(--ui-motion-fast, .15s);display:grid;align-items:center;padding-inline:10px;min-block-size:var(--chat-bar-height);border-radius:24px;z-index:1}.threadHeader .avatar_sm{width:36px;height:36px}.threadHeaderMain,.threadSearch{grid-area:1 / 1;display:flex;align-items:center;gap:10px;min-inline-size:0;transition:opacity var(--thread-header-motion),transform var(--thread-header-motion) var(--ui-ease, ease-out),visibility 0s linear var(--thread-header-motion)}.threadHeader[data-search-open=true] .threadHeaderMain,.threadHeader[data-search-open=false] .threadSearch{visibility:hidden;opacity:0}.threadHeader[data-search-open=true] .threadHeaderMain{transform:translate(8px)}.threadHeader[data-search-open=false] .threadSearch{transform:translate(-8px) scaleX(.97)}.threadHeaderMain:not([inert]),.threadSearch:not([inert]){transition-delay:0s}.threadIdentity{display:inline-flex;gap:11px;min-width:0;align-items:center;background:transparent;text-align:start;padding:0;color:var(--chat-ink)}.threadIdentity>span:last-child{display:grid;row-gap:3px;min-width:0}.threadIdentity strong{font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.threadIdentity small{font-size:11px;color:var(--chat-muted)}.onlineStatus{color:var(--chat-accent)!important}.threadIdentity .typingStatus{display:flex;align-items:center;min-width:0;gap:4px;color:var(--chat-accent);white-space:nowrap}.typingStatus>bdi{overflow:hidden;text-overflow:ellipsis}.typingDots{display:inline-flex;flex:none;gap:2px}.typingDots>span{width:4px;height:4px;border-radius:50%;background:currentColor;animation:typingPulse .9s ease-in-out infinite}.typingDots>span:nth-child(2){animation-delay:.12s}.typingDots>span:nth-child(3){animation-delay:.24s}@keyframes typingPulse{0%,65%,to{opacity:.5;transform:scale(.75)}30%{opacity:1;transform:scale(1.2)}}.threadTools{display:flex;gap:6px;align-items:center;margin-inline-start:auto;flex-shrink:0}.page .mobileBack{display:none}.contextMenu{position:relative;flex:0 0 auto}.contextMenu>summary{display:flex;width:44px;height:44px;align-items:center;justify-content:center;cursor:pointer;border-radius:50%;color:#8a929a;list-style:none}.contextMenu>summary::-webkit-details-marker{display:none}.contextMenu>summary>i{font-size:24px}.contextMenu>summary:hover,.contextMenu[open]>summary{background:#f2f4f5}.menuItems{position:absolute;inset-inline-end:0;top:calc(100% + 5px);background:#fffffff5;backdrop-filter:blur(20px);box-shadow:0 6px 24px #26384b26;border-radius:12px;padding:6px;width:220px;z-index:10}.contextMenu[open]>.menuItems,.contextMenu[open]>.emojiPanel{animation:chatPopoverIn var(--ui-motion-fast, .15s) var(--ui-ease, ease-out) both;transform-origin:top left}.contextMenu[open]>.emojiPanel{transform-origin:bottom right}@keyframes chatPopoverIn{0%{opacity:0;transform:translateY(4px) scale(.97)}to{opacity:1;transform:none}}.menuItems>button{display:flex;align-items:center;gap:14px;width:100%;background:transparent;color:#4a5560;text-align:start;padding:12px 10px;border-radius:7px;font-size:12px}.menuItems>button>i{font-size:22px;color:#919aa4}.menuItems>button:hover{background:#eef1f4}.composeMenu{inset-block:auto calc(100% + 10px);width:186px;transform-origin:bottom left;animation:chatPopoverIn var(--ui-motion-fast, .15s) var(--ui-ease, ease-out) both}.presenceAvatar{position:relative;display:inline-flex}.presenceAvatar .presencePhoto{border-radius:50%}.presenceMenu>.menuItems{inset-inline:0 auto;width:155px}.presenceMenu[open]>.menuItems{transform-origin:top right}.presenceMenu .menuItems>button{gap:8px;white-space:nowrap}.presenceMenu .menuItems>button>i{margin-inline-start:auto;color:var(--chat-accent);font-size:16px}.presenceSwatch{width:8px;height:8px;flex-shrink:0}.threadSearch{gap:6px;transform-origin:left center}.threadSearchField{display:flex;align-items:center;flex:1;gap:8px;min-inline-size:0;block-size:36px;padding-inline:12px;border-radius:24px;background:var(--ui-soft);color:var(--chat-muted)}.threadSearchField>i{font-size:20px;flex:none}.threadSearchField input{flex:1;inline-size:100%;min-inline-size:0;block-size:100%;padding:0;border:0;background:transparent;color:var(--chat-ink);font-size:13px;text-align:right}.threadSearchField input::placeholder{color:var(--ui-muted)}.page .threadSearchField input:focus-visible{outline:none}.threadSearchField:focus-within{box-shadow:inset 0 0 0 1px var(--ui-border)}.searchResults{list-style:none;padding:0;margin:8px 12px;border-radius:12px;background:var(--ui-surface);color:var(--ui-text);overflow:hidden}.searchResults li+li{border-block-start:1px solid var(--ui-border)}.searchResults a{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;padding:10px 12px;color:inherit;text-decoration:none}.searchResults a:is(:hover,:focus-visible){background:var(--ui-surface-raised)}.searchResults a:focus-visible{outline:2px solid var(--chat-accent);outline-offset:-2px}.searchResults strong,.searchResults span{min-inline-size:0;overflow-wrap:anywhere;font-size:13px}.searchResults span{grid-column:1 / -1}.searchResults time{color:var(--ui-muted);font-size:11px}.searchNotice{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:8px;margin:8px auto;padding:6px 12px;width:fit-content;max-width:calc(100% - 24px);border-radius:8px;background:var(--ui-surface);color:var(--ui-muted);font-size:12px}.searchNotice button{border:0;background:transparent;color:var(--chat-accent);cursor:pointer}.pinsScroll .searchNotice{margin-block:8px 0;padding-block:6px 0;line-height:1.6}.pinnedMessage{display:flex;min-block-size:var(--chat-bar-height);gap:10px;align-items:center;padding-inline:10px 8px;border-radius:24px}.pinnedMessage>i{color:var(--chat-accent);font-size:22px;transform:rotate(-35deg)}.pinnedMessage>button:not(.iconButton){display:grid;flex:1;gap:2px;min-width:0;padding-inline-start:10px;border-inline-start:2px solid var(--chat-accent);text-align:start;background:transparent}.pinnedMessage strong{color:var(--chat-accent);font-size:11px;font-weight:600}.pinnedMessage button>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#65707b;font-size:11px}.threadBody{flex:1;display:flex;flex-direction:column;min-height:0;position:relative}.messagesScroll,.threadSearchResults{flex:1;overflow-y:auto;overflow-x:hidden;min-height:0;scrollbar-width:thin;scrollbar-color:#59735240 transparent;overscroll-behavior:contain;scrollbar-gutter:stable both-edges}.messagesScroll{overflow-anchor:none;scroll-padding-block:var(--thread-top-inset) var(--thread-bottom-inset);mask-image:linear-gradient(to bottom,transparent,#000 min(calc(var(--thread-top-inset) + 8px),45%),#000 max(calc(100% - var(--thread-bottom-inset) - 8px),55%),transparent)}.messagesScroll[data-searching]{position:absolute;inset:0;visibility:hidden;pointer-events:none}.threadSearchResults{padding-block:calc(var(--thread-top-inset) + 8px) calc(var(--thread-bottom-inset) + 8px);scroll-padding-block:var(--thread-top-inset) var(--thread-bottom-inset)}.threadSearchResults .searchResults{inline-size:var(--chat-control-width);margin:0 auto}.messages{--history-gap: 8px;display:flex;flex-direction:column;justify-content:flex-end;gap:var(--history-gap);inline-size:var(--chat-control-width);min-block-size:100%;margin-inline:auto;padding-block:calc(var(--thread-top-inset) + 10px) calc(var(--thread-bottom-inset) + 10px)}.page .unreadJump{justify-self:center;padding:5px 12px;border-radius:16px;color:var(--chat-accent);background:var(--ui-surface);font-size:12px}.page .unreadJump:hover{background:var(--ui-surface-raised)}.unreadDivider{display:flex;align-items:center;gap:10px;color:var(--ui-text);font-size:11px;text-align:center}.unreadDivider:before,.unreadDivider:after{content:\"\";flex:1;border-block-start:1px solid currentColor;opacity:.18}.thread:has(.messagesScroll[data-follow-latest][data-reading-active]) :is(.unreadDivider,.unreadJump){display:none}.datePill{align-self:center;color:#fff;background:#637c5f6b;font-size:11px;font-weight:500;padding:4px 13px;border-radius:20px;margin-bottom:12px;backdrop-filter:blur(4px)}.messageRow{display:flex;gap:7px;align-items:flex-end}.historyEntry>.messageRow{padding-inline:5px}.page .messageRow:focus-visible{outline:none}.messageRow:focus-visible>.bubble{outline:2px solid var(--chat-accent);outline-offset:1px}.incoming{flex-direction:row-reverse}.messageAvatar.avatar{width:30px;height:30px;font-size:11px;margin-bottom:2px}.messageAuthorAvatar{display:inline-flex;align-items:end;align-self:end;flex:none;border-radius:50%;padding:0;color:inherit;background:transparent}.page button.author,.page button.messageMention{padding:0;border:0;background:transparent;text-align:start}.page button.author:hover,.page button.messageMention:hover{text-decoration:underline}.page button.messageMention{font:inherit;color:var(--chat-accent)}.bubble{position:relative;min-width:86px;max-width:min(88%,540px);background:#fff;padding:8px 11px 6px;border-radius:12px;border-end-start-radius:4px;box-shadow:0 1px 2px #31452d24}.incoming .bubble{border-end-start-radius:12px;border-end-end-radius:4px}.outgoing .bubble{background:var(--chat-outgoing)}.incoming .bubble:before{content:\"\";position:absolute;bottom:0;inset-inline-end:-5px;width:11px;height:12px;background:#fff;clip-path:polygon(100% 0,100% 100%,0 100%)}.outgoing .bubble:before{content:\"\";position:absolute;bottom:0;inset-inline-start:-5px;width:11px;height:12px;background:var(--chat-outgoing);clip-path:polygon(0 0,100% 100%,0 100%)}.author{display:block;font-size:11px;font-weight:600;line-height:1.8;margin-bottom:2px;color:#4597cd}.forwardedAuthor{color:var(--chat-accent);font-size:11px;font-weight:600;line-height:1.6;margin-block-end:4px;overflow-wrap:anywhere}.forwardedAuthor>i{margin-inline-end:4px}.messageRow[data-selected=true]{background:var(--ui-primary-soft);border-radius:12px}.messageText{white-space:pre-wrap;overflow-wrap:anywhere;color:#26323a;font-size:13px;font-weight:400;line-height:1.95;margin:0}.messageBottom{display:flex;flex-wrap:wrap;align-items:center;min-height:17px;gap:4px;margin-top:1px}.messageTime{display:inline-flex;align-items:center;justify-content:flex-end;gap:3px;margin-inline-start:auto;color:#9aa3a9;font-size:9px;line-height:1.5;white-space:nowrap}.messageTime>i,.messageTime .messageReceipt{font-size:16px}.messageTime>small{font-size:inherit;margin-inline-end:2px}.outgoing .messageTime{color:#78a95a}.systemRow :is(.messageCard,.messageQuote){flex-basis:100%}.reaction{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-block-size:22px;padding:2px 6px;background:#e9f4ff;color:#4c93cb;border-radius:14px}.reaction[data-unread-emoji]{outline:1px solid var(--chat-reaction-notice);outline-offset:1px}.reactionEmoji{display:grid;place-items:center;flex:none;inline-size:18px;block-size:18px;overflow:hidden;white-space:nowrap;font:14px/1 \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",sans-serif}.reactionEmoji :is(.customEmoji,.fluentEmoji){display:block;inline-size:16px;block-size:16px}.reactionCount{font-size:11px;line-height:1;font-variant-numeric:tabular-nums}.reactionAvatars{display:inline-flex;align-items:center;gap:2px}.reactionAvatars>.reactionAvatar{width:18px;height:18px;border-radius:50%;font-size:8px;line-height:1}.reactionAvatar>[role=img]{border:0;font-size:inherit}.reactionActive{background:#d8eaff;color:#2d6b9e}.messageActions{position:fixed;inset:auto;top:var(--action-menu-top, 8px);left:var(--action-menu-left, 8px);display:flex;flex-direction:column;gap:4px;width:min(218px,calc(100vw - 16px));max-height:calc(100dvh - 16px);margin:0;padding:0;border:0;overflow:visible;outline:none;z-index:8;background:transparent;color:var(--ui-text-strong);direction:rtl}.chatRowMenu{width:min(190px,calc(100vw - 16px))}.page .messageActions:focus-visible{outline:none}.messageMenuList,.messageMenuReactions{padding:3px;background:var(--ui-surface-raised);border:1px solid var(--ui-border);box-shadow:var(--ui-shadow-popover)}.messageMenuList{border-radius:12px;min-height:0;overflow-y:auto;overscroll-behavior:contain}.messageActions .messageMenuItem{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:4px 8px;border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;font-size:12px;text-align:start;text-decoration:none;cursor:pointer}.messageMenuItem>i{flex:0 0 auto;font-size:16px;color:var(--ui-muted)}.messageMenuItem>span{min-inline-size:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.messageActions a.messageMenuItem:focus-visible{outline:2px solid var(--chat-accent);outline-offset:-2px}.messageActions .messageMenuItem[data-danger=true],.messageMenuItem[data-danger=true]>i{color:var(--ui-danger)}.messageMenuReactions{display:flex;flex:0 0 auto;flex-wrap:wrap;justify-content:space-between;border-radius:24px}.messageMenuReactions>button{display:grid;place-items:center;width:25px;height:25px;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;font:inherit;font-size:16px;line-height:1;cursor:pointer}@media (pointer: coarse){.messageActions .messageMenuItem{min-height:36px}.messageMenuReactions>button{height:29px}}.messageActions :is(button,a):hover{background:var(--ui-surface-hover)}.messageActions button:disabled{opacity:.45;cursor:default}.messageQuote{display:grid;gap:3px;border-inline-start:3px solid var(--chat-accent);padding:5px 9px;margin:3px 0 6px;background:#3390ec0c;border-radius:4px;overflow:hidden}.messageQuote strong{font-size:11px;color:var(--chat-accent);font-weight:600}.messageQuote:hover:where(a){background:#3390ec1a;text-decoration:none}.messageQuote span{font-size:11px;color:#71826e;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}.fluentEmoji{position:relative;display:inline-block;inline-size:1.2em;block-size:1.2em;vertical-align:-.22em;flex:none;background-repeat:no-repeat}.emojiMotion{position:relative}.emojiPlayback{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}.emojiPlayback>img{inline-size:100%;block-size:100%;object-fit:contain}.emojiMotion:has(> .emojiPlayback > img:not([hidden]))>.fluentEmoji{opacity:0}.composerWrap{display:flex;align-items:flex-end;gap:8px;position:relative}.composer{flex:1;min-width:0;border-radius:24px}.composerLine{--composer-menu-size: 38px;position:relative;min-height:var(--chat-bar-height);padding:2px 6px;display:flex;align-items:flex-end;gap:1px}.composerLine textarea{flex:1;min-width:0;align-self:center;resize:none;outline:0;border:0;padding:0 6px;margin-block:7px;height:24px;max-height:144px;overflow-y:auto;background:transparent;line-height:24px;color:#25323b;font-size:13px;scrollbar-width:thin;text-align:start}@supports (field-sizing: content){.composerLine textarea{field-sizing:content;height:auto;min-height:24px}}.page .composerLine textarea:focus-visible{outline:none;box-shadow:none}.composerLine:not(.mediaCaption):has(textarea:focus-visible){box-shadow:inset 0 0 0 1px var(--chat-accent);border-radius:inherit}.composerLine textarea::placeholder{color:var(--ui-muted)}.composerReply{display:flex;align-items:center;gap:10px;margin:5px 9px 0;padding:5px 7px;border-bottom:1px solid #f0f2f3;color:#8ca0ae;min-width:0}.composerReply>i{color:var(--chat-accent);font-size:24px}.composerReply>span{display:grid;gap:3px;flex:1;min-width:0;border-inline-start:2px solid var(--chat-accent);padding-inline-start:8px}.composerReply strong{color:var(--chat-accent);font-size:11px;font-weight:500}.composerReply small{color:#89939b;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.page .sendButton{width:48px;height:48px;min-width:48px;margin-block:3px;color:#fff;background:var(--chat-accent);box-shadow:var(--chat-control-shadow)}.page .composerWrap .sendButton{margin-block:0}.page .sendButton>i{transform:rotate(180deg)}.page .sendButton:hover{background:#2586e1;color:#fff}.page .sendButton:disabled{background:var(--ui-surface);opacity:1;color:var(--chat-muted)}.recorder{position:relative;flex-shrink:0}.page .recordButton{touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}.page .recordButton>i{transform:none}.page .recordButton[data-recording=true]{background:var(--ui-danger-solid, #cc343c);color:var(--ui-on-danger, #fff)}.recordingStatus{position:absolute;z-index:3;inset-inline-end:0;inset-block-end:calc(100% + 8px);overflow:hidden;border:1px solid var(--ui-border);border-radius:12px;background:var(--ui-surface);color:var(--ui-text);font-size:12px;white-space:nowrap}.recordingStatusRow{display:flex;align-items:center;gap:8px;padding:2px 8px}.recordingStatusRow>span{margin-inline-end:auto}.recordingStatus:has(.liveCamera){inline-size:min(245px,calc(100cqi - 32px));box-shadow:var(--ui-shadow-popover)}.liveCamera{display:block;width:100%;aspect-ratio:4 / 3;max-block-size:min(180px,30dvh);object-fit:contain;background:#0c1320}:is(.emojiMenu,.formatMenu,.attachmentMenu)>summary{width:var(--composer-menu-size)}:is(.emojiMenu,.attachmentMenu)>summary{height:var(--composer-menu-size);margin-block:calc((44px - var(--composer-menu-size)) / 2)}:is(.formatMenu,.attachmentMenu)>summary[aria-disabled=true]{opacity:.55;cursor:default}.formatMenu>.menuItems{top:auto;bottom:calc(100% + 8px);width:min(220px,calc(100vw - 72px));max-height:min(340px,calc(100dvh - 140px));overflow-y:auto}.formatMenu[open]>.menuItems{transform-origin:bottom left}.attachmentMenu>.menuItems{top:auto;bottom:calc(100% + 8px);width:168px}.formatMenu>.menuItems>button{padding:7px 9px}.emojiPanel{position:absolute;inset-inline-start:0;bottom:calc(100% + 12px);padding:10px;border-radius:12px;background:#fff;box-shadow:0 4px 24px #364c382e;width:min(340px,calc(100vw - 28px));z-index:6}.emojiPicker{display:flex;flex-direction:column;gap:8px;block-size:clamp(96px,calc(var(--chat-visible-height, 100dvh) - 165px),376px);color:var(--ui-text);direction:rtl}.emojiPicker :is(button,input,select):focus-visible{outline:2px solid var(--chat-accent, #3390ec);outline-offset:-2px}.emojiSearch{display:flex;align-items:center;gap:7px;padding-inline:9px;border-radius:8px;background:var(--ui-soft, #f2f4f6);color:var(--ui-muted)}.emojiSearch input{width:100%;min-width:0;height:34px;border:0;border-radius:6px;background:transparent;color:var(--ui-text);font-size:12px}.emojiCategories{display:flex;gap:2px;flex-shrink:0;overflow-x:auto;scrollbar-width:thin}.emojiPicker button{background:transparent;color:inherit;border-radius:6px}.emojiCategories button{flex:1 0 26px;min-width:26px;height:28px;font-size:15px}.emojiPicker button:hover{background:var(--ui-surface-hover, #f2f4f6)}.emojiCategories button[aria-pressed=true]{background:#3390ec20;box-shadow:inset 0 -2px var(--chat-accent, #3390ec)}.emojiGroupHeading{display:flex;justify-content:space-between;align-items:center;gap:5px;color:var(--ui-muted);font-size:11px}.emojiTone{display:inline-flex;align-items:center;gap:4px}.emojiGroupHeading select{max-width:120px;border:1px solid var(--ui-border);border-radius:6px;padding:3px;color:var(--ui-text);background:var(--ui-surface-raised, #fff);font:inherit}.emojiResults{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-gutter:stable}.emojiResults>p{margin:12px 4px;font-size:12px;color:var(--ui-muted)}.emojiGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(32px,1fr));gap:2px}.emojiGrid button{height:35px;padding:2px;font-size:22px;min-width:0;overflow:hidden}.emojiGrid button small{display:block;text-overflow:ellipsis;overflow:hidden;white-space:nowrap;font-size:10px}.emojiPicker .emojiMore{width:100%;padding:6px;color:var(--chat-accent, #3390ec);font-size:12px}.hiddenFile{display:none}.channelFooter{min-height:var(--chat-bar-height);display:flex;align-items:center;justify-content:center;gap:10px;border-radius:24px;color:var(--chat-muted);font-size:12px}.channelFooter>i{font-size:22px}.threadEmpty{align-self:center;margin-block:auto;max-inline-size:100%;padding:30px;border-radius:16px;background:#ffffffc4;display:grid;gap:14px;justify-items:center;text-align:center;color:#6c856c;font-size:13px}.threadEmpty>i{font-size:42px}.detailsSlot{position:absolute;inset-block:0;inset-inline-end:0;z-index:4;inline-size:var(--chat-details-width);visibility:hidden;pointer-events:none;contain:layout paint}.workspace[data-info-open=true] .detailsSlot{visibility:visible;pointer-events:auto}.roomDetailsView{height:100%}.roomDetailsView[hidden]{display:none}.details{position:relative;width:100%;height:100%;min-width:0;min-height:0;display:flex;flex-direction:column;background:#fff;border-inline-start:1px solid #e5e8eb}.detailsHeader{display:flex;align-items:center;gap:12px;min-height:70px;padding:10px 14px;flex-shrink:0}.detailsHeader h2{flex:1;min-width:0;font-size:15px;font-weight:500}.detailsScroll{min-height:0;overflow-y:auto;scrollbar-width:thin}.detailsScroll:has(.addMemberButton){padding-block-end:88px;scroll-padding-block-end:88px}.page .addMemberButton:focus-visible{outline-offset:3px}.detailsProfile{display:flex;flex-direction:column;align-items:center;padding:22px 16px 26px;text-align:center;gap:8px}.detailsProfile .onlineDot{right:11px;bottom:11px}.detailsProfile h3{font-size:19px;font-weight:600;margin-top:8px}.detailsProfile>p{font-size:12px;color:#8e99a2}.infoRows{padding:5px 22px 22px;border-bottom:9px solid #f1f3f5}.infoRows>div,.infoRows>button{display:flex;align-items:flex-start;gap:18px;padding:15px 0;text-align:start}.infoRows>div>i,.infoRows>button>i{font-size:23px;color:#9ca6ad;flex:0 0 auto;line-height:1.5}.infoRows>div>span{min-width:0}.infoRows p,.infoRows bdi{font-size:12px;line-height:1.9;display:block;overflow-wrap:anywhere}.infoRows .roomDescription{white-space:pre-wrap;text-align:start}.infoRows small{display:block;font-size:10px;color:#a5adb4;padding-top:3px}.infoRows>button{align-items:center;width:100%;background:transparent;color:var(--chat-ink);font-size:13px}.toggle{position:relative;width:32px;height:15px;border-radius:10px;background:#c4cbd2;flex-shrink:0;margin-inline-start:auto}.toggle:after{content:\"\";position:absolute;width:19px;height:19px;top:50%;transform:translateY(-50%);inset-inline-start:-1px;border:2px solid #c4cbd2;background:#fff;border-radius:50%;transition:inset-inline-start .15s}.toggle[data-on=true]{background:#8dc7f4}.toggle[data-on=true]:after{inset-inline-start:calc(100% - 18px);border-color:var(--chat-accent)}.detailsTabs{display:flex;padding-inline:16px;border-bottom:1px solid var(--chat-line)}.detailsTabs>button{position:relative;flex:1;padding:18px 5px 14px;font-size:12px;color:#8c969f;background:transparent}.detailsTabs>button[aria-selected=true]{color:var(--chat-accent)}.detailsTabs>button[aria-selected=true]:after{content:\"\";position:absolute;height:3px;background:var(--chat-accent);bottom:0;inset-inline:10px;border-radius:4px 4px 0 0}.detailsContent{padding:8px 12px}.memberList{list-style:none;padding:0;margin:0}.memberList li{display:flex;align-items:center;gap:12px;padding:12px 8px;color:var(--ui-text)}.memberList li+li{border-block-start:1px solid var(--ui-border)}.memberIdentity{display:flex;align-items:center;gap:10px;flex:1;min-width:0;text-align:start;padding:0;background:transparent;color:inherit}.memberIdentity>span:last-child{display:grid;justify-items:start;gap:3px;min-width:0;overflow-wrap:anywhere}.detailsContent .memberIdentity>span:last-child{gap:7px}.memberIdentity:hover strong{color:var(--chat-accent)}.memberList strong{font-size:12px;font-weight:500}.memberList small{color:var(--ui-muted);font-size:10px}.detailsEmpty{display:grid;justify-items:center;gap:14px;padding:45px 12px;text-align:center;color:#9aa5ae;font-size:12px}.detailsEmpty>i{font-size:38px}.dark .page{--chat-accent: var(--gtalk-accent, #83bdf5);--chat-ink: var(--ui-text);--chat-muted: var(--ui-muted);--chat-line: var(--ui-border);--chat-outgoing: #25483f;--chat-presence-online: #42e285;--chat-presence-offline: #aab2bf;background:var(--ui-canvas)}.dark .details{background:var(--ui-surface);border-color:var(--ui-border)}.dark :is(.searchField,.mediaGrid > button){background:var(--ui-soft);color:var(--ui-muted)}.dark .searchField:focus-within{background:var(--ui-surface-raised)}.dark .searchField input::placeholder,.dark .composerLine textarea::placeholder{color:var(--ui-disabled-text)}.dark :is(.page .iconButton,.contextMenu > summary,.searchField > button,.chatTabs > button,.chatItemTop > i,.chatTime,.chatPreview,.pinIcon,.listEmpty,.listEmpty strong,.menuItems > button > i,.threadSearch,.pinnedMessage button > span,.messageTime,.messageQuote span,.composerReply,.composerReply small,.emojiPanel > strong,.detailsProfile > p,.infoRows > div > i,.infoRows small,.detailsTabs > button,.mediaGrid > button > span > i,.detailsEmpty,.sharedFiles small){color:var(--ui-muted)}.dark :is(.page .iconButton:hover,.contextMenu > summary:hover,.contextMenu[open] > summary,.menuItems > button:hover,.emojiPanel button:hover,.sharedFiles > button:hover){background:var(--ui-surface-hover)}.dark .page .mediaAlbumRemove{color:#fff}.dark .page .mediaAlbumRemove:hover{background:#151c26}.dark .chatItem:hover{--chat-item-surface: var(--ui-surface-hover)}.dark :is(.chatTabs > button[aria-selected=\"true\"],.detailsTabs > button[aria-selected=\"true\"],.author){color:var(--chat-accent)}.dark :is(.chatTabs > button > span,.mutedBadge){background:#506079}.dark .chatTabs>button[aria-selected=true]>span{background:#2c6daa}.dark :is(.selectedChat,.selectedChat:hover){--chat-item-surface: #2b5278}.dark .selectedChat .onlineDot{border-color:var(--chat-item-surface)}.dark .selectedChat :is(.chatTime,.chatPreview,.pinIcon,.chatItemTop > i,.messageReceipt){color:#dcecff}.dark .selectedChat .unreadBadge{background:#dcecff;color:#214567}.dark .page :is(.composeNew,.addMemberButton,.sendButton){background:#2c6daa;color:#fff;box-shadow:0 4px 12px #0003}.dark .page :is(.composeNew,.addMemberButton,.sendButton):hover{background:#347abc}.dark .page .recordButton[data-recording=true]{background:var(--ui-danger-solid)}.dark .page .sendButton:disabled{background:var(--ui-surface);color:var(--ui-disabled-text);box-shadow:var(--chat-control-shadow)}.dark .workspace{--chat-control-shadow: 0 2px 8px #0005;background:#000}.dark .workspace:before{background-image:var(--gtalk-night);opacity:.3}.dark .workspace:after{background:#000;opacity:1;mix-blend-mode:normal;mask-image:linear-gradient(#000,#000),var(--chat-wallpaper-pattern);mask-size:100% 100%,auto var(--chat-wallpaper-pattern-height);mask-position:left center;mask-repeat:no-repeat,repeat;mask-composite:exclude}.dark :is(.chatList,.messagesScroll){scrollbar-color:#61748c66 transparent}.dark .datePill{background:#101b26b3;color:#d4dfec}.dark :is(.menuItems,.emojiPanel){background:var(--ui-surface-raised);box-shadow:var(--ui-shadow-popover)}.dark .menuItems>button{color:var(--ui-text)}.dark .bubble{background:#233242;box-shadow:0 1px 2px #0003}.dark .incoming .bubble:before{background:#233242}.dark .outgoing .bubble{background:var(--chat-outgoing)}.dark :is(.messageText,.composerLine textarea,.sharedFiles > button){color:var(--ui-text)}.dark .outgoing .messageTime{color:#a4c8b7}.messageRow article.bubble[data-emoji-size]{min-width:0;background:transparent;box-shadow:none}.messageRow article.bubble[data-emoji-size]:before{content:none}.standaloneEmoji{line-height:1.15;overflow-wrap:anywhere;font-family:\"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",sans-serif}.standaloneEmoji>:is(span,button){display:inline-block;max-width:100%;margin-inline-end:.035em}.standaloneEmoji :is(.customEmoji,.fluentEmoji){width:1em;height:1em;vertical-align:-.12em}.standaloneEmojiButton{padding:0;border:0;border-radius:8px;background:transparent;font:inherit;line-height:1}.standaloneEmojiButton>.fluentEmoji{display:block}.standaloneEmojiButton:focus-visible{outline:2px solid var(--chat-accent);outline-offset:2px}@media (prefers-reduced-motion: reduce){.emojiPlayback{display:none}}.standaloneEmoji small{display:inline-block;max-width:100%;font:500 12px/1.6 var(--font-yekan),sans-serif;overflow-wrap:anywhere}[data-emoji-size=\"1\"]>.standaloneEmoji{font-size:64px}[data-emoji-size=\"2\"]>.standaloneEmoji{font-size:52px}[data-emoji-size=\"3\"]>.standaloneEmoji{font-size:44px}[data-emoji-size=\"4\"]>.standaloneEmoji{font-size:38px}[data-emoji-size=\"5\"]>.standaloneEmoji{font-size:34px}[data-emoji-size=\"6\"]>.standaloneEmoji{font-size:30px}[data-emoji-size=\"7\"]>.standaloneEmoji{font-size:26px}.messageRow article.bubble[data-emoji-size] .messageTime{padding:2px 6px;border-radius:10px;color:#fff;background:#25392caa}.dark .reaction{background:#304b64;color:#b7dcff}.dark .reactionActive{background:#3a5874;color:#b7dcff}.dark .messageQuote{background:#83bdf510}.dark .composerReply{border-color:var(--ui-border)}.dark .threadEmpty{background:#172131c2;color:var(--ui-muted)}.dark .idleNotice{background:#172b3bd9;color:var(--ui-text)}.dark .infoRows{border-color:var(--ui-canvas)}.dark .toggle{background:#506079}.dark .toggle:after{border-color:#506079;background:#dce7f2}.dark .toggle[data-on=true]{background:#355d83}.dark .toggle[data-on=true]:after{border-color:var(--chat-accent)}@container conversations (max-width: 1150px){.workspace{--chat-sidebar-width: 310px;--chat-details-width: calc(100% - var(--chat-sidebar-width))}}@container conversations (max-width: 850px){.workspace{--chat-sidebar-width: 280px}.sidebarTop{padding-inline:8px;gap:3px}.chatItem{gap:9px;padding-inline:7px}.composerWrap{gap:7px}.bubble{max-width:90%}.messageText{font-size:12px}.pinnedMessage{gap:8px}}@container conversations (max-width: 680px){.workspace{--chat-control-gutter: 8px;--chat-details-width: 100%;grid-template-columns:minmax(0,1fr);height:min(100%,var(--chat-visible-height, 100%))}.workspace .sidebar{grid-column:1;grid-row:1}.workspace .thread{grid-column:1;grid-row:1;display:none}.workspace[data-chat-open=true] .sidebar,.workspace[data-info-open=true] .sidebar{display:none}.workspace[data-chat-open=true] .thread,.workspace[data-info-open=true] .thread{display:flex}.page .mobileBack{display:inline-flex}.sidebarTop{min-height:54px;padding-inline:10px}.chatItem{padding-inline:10px}.chatItemTop>strong{font-size:14px}.chatPreview{font-size:13px}.threadHeader{padding-inline:6px}.threadHeaderMain{gap:5px}.threadSearchField input{font-size:16px}.threadIdentity{gap:9px}.threadIdentity strong{font-size:13px}.threadTools{gap:0}.threadHeader .iconButton{width:38px;min-width:38px}.threadHeader .contextMenu>summary{width:38px}:is(.messagesScroll,.threadSearchResults){scrollbar-width:none;scrollbar-gutter:auto}.messages{--history-gap: 9px}.messageText{font-size:13px}.bubble{max-width:88%}.composerLine{--composer-menu-size: 34px;padding-inline:4px}.composerLine textarea{padding-inline:2px;font-size:16px}.formatMenu>.menuItems{max-height:clamp(96px,calc(var(--chat-visible-height, 100dvh) - 130px),340px)}.emojiPicker{block-size:clamp(96px,calc(var(--chat-visible-height, 100dvh) - 145px),376px)}.emojiSearch input{font-size:16px}.page .sendButton{width:46px;height:46px;min-width:46px;margin-block:4px}.pinnedMessage{padding-inline:10px 4px}.pinnedMessage>i{font-size:21px}.detailsProfile{padding-top:20px}.infoRows{padding-inline:30px}.detailsContent{padding-inline:20px}.page .addMemberButton{width:54px;height:54px;inset-inline-end:14px;inset-block-end:14px}}@media (prefers-reduced-motion: reduce){.page *,.page *:before,.page *:after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}\n", ":host{display:block;min-width:0;min-height:0;height:100%}.shell,.page{width:100%;height:100%}.shell{line-height:1.55;text-align:start;font-family:var(--gtalk-font, inherit)}*,*:before,*:after{box-sizing:border-box}h2,h3,p,ul{margin:0;padding:0}button,input,textarea,select{font:inherit;color:inherit;margin:0;padding:0;border:0;background:none}button,a{touch-action:manipulation}button{text-align:center}a{color:var(--chat-accent);text-decoration:none}[hidden]{display:none!important}i.gtIcon,.iconButton{display:inline-flex;align-items:center;justify-content:center;flex:none}i.gtIcon{line-height:1;vertical-align:middle}i.gtIcon svg{display:block}.avatarImage{position:absolute;inset:0;width:100%;height:100%}.page .selfAvatar{width:35px;height:35px;font-size:13px}.page .menuItems{max-width:min(100%,240px)}.page .contextMenu .menuItems{max-width:calc(100vw - 42px)}.page .composeMenu{max-width:none}.threadIdentity{overflow:hidden}.threadHeaderMain{grid-template-columns:minmax(0,1fr) auto}.page .messageActions{position:absolute;max-height:calc(100% - 12px);max-width:calc(100% - 12px)}.chatTabs{justify-content:space-between}.page .chatTabs>button{padding-inline:2px}.chatItemContent{text-align:start}.chatItemTop>strong{min-width:0}.page .messages{padding-inline:5px}.page .messageRow{flex-shrink:0}.page .messageRow:focus-visible{outline:none}.messageText{text-align:start}.page .messageText a{text-decoration:underline}.page .messageQuote{width:100%;max-width:100%;text-align:start}.page .selection{font-size:23px;color:var(--ui-text);background:var(--ui-surface);border-radius:50%;line-height:1}.page .selection[aria-pressed=true]{color:var(--chat-accent)}.page .reactionAvatar{width:18px;height:18px;font-size:8px}.reaction .onlineDot{display:none}.page .reaction{font-size:12px}.page .highlighted .bubble{outline:3px solid var(--chat-accent)}.page .down{position:absolute;bottom:calc(var(--thread-bottom-inset) + 10px);inset-inline-end:16px;box-shadow:var(--chat-control-shadow);background:var(--ui-surface);color:var(--chat-accent);z-index:2}.page .searchResults button{display:grid;grid-template-columns:1fr auto;width:100%;gap:6px;padding:12px;text-align:start}.searchResults button:hover{background:var(--ui-surface-hover)}.page .primary,.page .secondary{display:inline-flex;align-items:center;justify-content:center;gap:6px;border-radius:8px;padding:8px 14px;background:var(--ui-primary-solid);color:#fff;font-size:13px}.page .secondary{background:var(--ui-soft);color:var(--ui-text)}.page .danger{background:var(--ui-danger-solid)}.page .dialogLayer{position:absolute;inset:0;z-index:10;display:flex;align-items:center;justify-content:center;padding:12px;background:rgba(12,25,44,.3803921569);backdrop-filter:blur(4px);pointer-events:auto}.dialog{width:min(420px,100%);display:flex;flex-direction:column;gap:12px;max-height:100%;padding:16px;border:1px solid var(--ui-border);background:var(--ui-surface-raised);color:var(--ui-text);border-radius:16px;box-shadow:var(--ui-shadow-popover);font-size:13px;overflow:auto}.dialog header,.dialog footer{display:flex;align-items:center;gap:10px}.dialog header>i{font-size:22px;color:var(--chat-accent)}.dialog header strong{flex:1}.dialog footer{justify-content:flex-end}.dialog .field{flex:none;border:1px solid var(--ui-border);padding:10px;border-radius:9px;width:100%;background:var(--ui-soft)}.choices{overflow:auto;min-height:44px}.page .choice{display:flex;align-items:center;width:100%;gap:10px;padding:8px;border-radius:8px;text-align:start}.choice:hover{background:var(--ui-surface-hover)}.choice i{font-size:18px;color:var(--chat-accent);margin-inline-start:auto}.state{grid-column:1/-1;display:grid;place-items:center;min-width:0;padding:14px}.state.connecting{grid-column:2/-1}.page .threadEmpty{gap:12px;padding:22px 26px;color:var(--ui-text);background:var(--ui-surface);box-shadow:var(--chat-control-shadow)}.page .threadEmpty>i,.page .listEmpty>i{font-size:30px;color:var(--chat-accent);background:var(--ui-primary-soft);width:54px;height:54px;border-radius:50%}.page .listEmpty{color:var(--ui-muted);font-size:13px}.page .chatList>.chatItem{height:72px;overflow:hidden}.page .messagesScroll{mask-image:linear-gradient(to bottom,transparent min(var(--thread-top-inset),43%),#000 min(var(--thread-top-inset) + 8px,46%),#000 max(100% - var(--thread-bottom-inset) - 8px,54%),transparent max(100% - var(--thread-bottom-inset),57%))}.page .placeholders{padding:14px 18px;overflow:hidden}.placeholderSearch,.placeholderRow span,.placeholderRow:before{background:var(--ui-surface-hover);border-radius:22px}.placeholderSearch{height:40px;flex:none;margin-bottom:20px}.placeholderRow{display:flex;align-items:center;gap:14px;min-height:72px}.placeholderRow:before{content:\"\";width:44px;height:44px}.placeholderRow span{height:10px;width:55%;margin-bottom:19px;box-shadow:0 19px var(--ui-surface-hover)}.placeholderRow:nth-child(odd) span{width:40%}@container conversations (max-width: 680px){.page .placeholders{display:none}.state.connecting{grid-column:1/-1}}@media (prefers-reduced-motion: no-preference){.placeholderRow{animation:loadingPulse 1.4s ease-in-out infinite alternate}@keyframes loadingPulse{0%{opacity:.48}to{opacity:1}}}@media (prefers-reduced-motion: reduce){.page *,.page *:before,.page *:after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}.toast{position:absolute;z-index:25;inset-block-end:88px;left:50%;transform:translate(-50%);padding:10px 19px;background:rgba(17,31,50,.9294117647);color:#fff;box-shadow:var(--ui-shadow-popover);border-radius:22px;font-size:12px;pointer-events:none;text-align:center}.composer{position:relative}.page .composerLine .iconButton{min-width:var(--composer-menu-size);width:var(--composer-menu-size)}.page .composerLine .iconButton i{font-size:23px}.page .composerLine textarea{height:24px;min-height:24px;field-sizing:fixed}.page .sendButton.save i{transform:none}.page .mentions{top:auto;bottom:calc(100% + 6px);max-height:220px;overflow:auto}.page .emojiPanel{width:min(340px,100cqi - 38px);max-height:calc(var(--chat-visible-height, 100dvh) - 96px);overflow:auto}gt-emoji{position:relative;display:inline-block;vertical-align:baseline;line-height:1}gt-emoji:has(.animated) .fluentEmoji{visibility:hidden}gt-emoji .animated{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}.messageMenuReactions gt-emoji{font-size:15px}.page .standaloneEmoji{margin:0;text-align:right}.page .chatPreview gt-emoji{font-size:12px}.page .messageRow article.bubble[data-emoji-size]{padding-block:3px}.threadBottom:has(.attachDialog){height:100%;display:flex;align-items:flex-end;z-index:6}.threadBottom:has(.attachDialog)>.composerWrap{visibility:hidden}.preview{padding:8px 0}.preview>div{display:flex;gap:8px;align-items:center}.preview bdi,.doc bdi{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block}.preview small,.doc small{font-size:11px;color:var(--chat-muted)}.doc{display:flex;min-width:0;gap:10px;align-items:center;color:var(--chat-ink);padding:10px 4px;max-width:100%;font-size:13px}.doc span{flex:1;min-width:0;max-width:240px}.doc i{color:var(--chat-accent);font-size:24px}.doc img{width:44px;height:44px;object-fit:cover;border-radius:8px}.preview img,.picture img,.preview video,.bubble video,.bubble audio,.preview audio{display:block;max-height:280px;max-width:100%;border-radius:10px}.picture{max-width:100%;cursor:zoom-in}.lightbox{flex-direction:column;gap:14px}.lightbox img{max-width:100%;max-height:85%;object-fit:contain}.memberList{list-style:none}.thread .threadBottom[hidden]{display:none}@container conversations (max-width:850px){.chatTabs{gap:1px}.page .chatTabs>button{font-size:11px;padding-inline:1px}.chatTabs>button>span{display:none}}@container conversations (max-width:390px){.threadHeaderMain{gap:2px}.page .threadHeader .iconButton{width:32px;min-width:32px}.page .threadHeader .iconButton i{font-size:20px}.threadIdentity .avatar{display:none}}.moreItems{display:block;margin:12px auto;padding:8px 12px;color:inherit;font-size:12px;border:1px solid currentColor;border-radius:12px}.memberIdentity:disabled{cursor:default;opacity:1}.connectionWarning{display:flex;align-items:center;gap:7px;width:max-content;max-width:calc(100% - 24px);box-shadow:var(--chat-control-shadow);position:absolute;z-index:20;top:64px;left:50%;transform:translate(-50%);background:#fff3d4;color:#684011;font-size:12px;padding:6px 12px;border-radius:16px;pointer-events:none}.dark .connectionWarning{background:#403522;color:#ffdda0}\n"], dependencies: [{ kind: "directive", type: i2.NgForOf, selector: "[ngFor][ngForOf]", inputs: ["ngForOf", "ngForTrackBy", "ngForTemplate"] }, { kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "directive", type: i2.NgStyle, selector: "[ngStyle]", inputs: ["ngStyle"] }, { kind: "component", type: SidebarComponent, selector: "aside[gtSidebar]", inputs: ["session", "active"] }, { kind: "component", type: ThreadComponent, selector: "section[gtThread]", inputs: ["room", "session"], outputs: ["showDetails", "callRequest"] }, { kind: "component", type: DetailsComponent, selector: "aside[gtDetails]", inputs: ["room"], outputs: ["close"] }, { kind: "component", type: IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }], changeDetection: i0.ChangeDetectionStrategy.OnPush, encapsulation: i0.ViewEncapsulation.ShadowDom });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatComponent, decorators: [{
            type: Component,
            args: [{ selector: 'gtalk-chat', encapsulation: ViewEncapsulation.ShadowDom, changeDetection: ChangeDetectionStrategy.OnPush, template: "<div class=\"shell\" dir=\"rtl\" lang=\"fa\" [class.dark]=\"theme === 'dark' || (theme === 'system' && systemDark)\" [ngStyle]=\"background\">\n  <div class=\"page\">\n    <div class=\"workspace\" [attr.data-info-open]=\"details\" [attr.data-chat-open]=\"!!view.room\">\n      <ng-container *ngIf=\"view.session as session; else status\">\n        <span *ngIf=\"view.connection==='offline'\" class=\"connectionWarning\" role=\"status\">\n          <i gtIcon=\"wifi-slash\"></i>\u0627\u0631\u062A\u0628\u0627\u0637 \u0642\u0637\u0639 \u0634\u062F. \u062F\u0631 \u062D\u0627\u0644 \u0627\u062A\u0635\u0627\u0644 \u062F\u0648\u0628\u0627\u0631\u0647\u2026\n        </span>\n        <ng-container *ngFor=\"let current of [session]\">\n          <aside gtSidebar class=\"sidebar\" [session]=\"current\" [active]=\"view.room\" aria-label=\"\u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u0647\u0627\"></aside>\n          <ng-container *ngIf=\"view.room as selected; else idle\">\n            <section gtThread class=\"thread\" *ngFor=\"let room of [selected]\" [room]=\"room\" [session]=\"current\"\n              (showDetails)=\"details=!details\" (callRequest)=\"callRequest.emit($event)\"></section>\n            <aside gtDetails class=\"detailsSlot\" *ngIf=\"details\" [room]=\"selected\" (close)=\"details=false\"></aside>\n          </ng-container>\n          <ng-template #idle>\n            <section class=\"thread\"><div class=\"threadBody idleBody\"><div class=\"idleNotice\">\n              <i gtIcon=\"chats-circle\"></i><p>\u0628\u0631\u0627\u06CC \u0634\u0631\u0648\u0639\u060C \u06CC\u06A9 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648 \u0631\u0627 \u0627\u0646\u062A\u062E\u0627\u0628 \u06A9\u0646\u06CC\u062F.</p>\n            </div></div></section>\n          </ng-template>\n        </ng-container>\n      </ng-container>\n      <ng-template #status>\n        <aside class=\"sidebar placeholders\" *ngIf=\"view.connection==='loading'\" aria-hidden=\"true\">\n          <div class=\"placeholderSearch\"></div>\n          <div class=\"placeholderRow\" *ngFor=\"let n of [1,2,3,4,5,6,7]\"><span></span></div>\n        </aside>\n        <section class=\"state\" [class.connecting]=\"view.connection==='loading'\" role=\"status\">\n          <div class=\"threadEmpty\"><i [gtIcon]=\"view.connection==='offline' ? 'wifi-slash' : 'chats-circle'\"></i>\n            <strong>{{view.connection==='offline' ? '\u0627\u062A\u0635\u0627\u0644 \u0628\u0647 \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648 \u0628\u0631\u0642\u0631\u0627\u0631 \u0646\u0634\u062F' : view.connection==='loading' ? '\u062F\u0631 \u062D\u0627\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648\u0647\u0627\u2026' : '\u0646\u0634\u0633\u062A \u06AF\u0641\u062A\u200C\u0648\u06AF\u0648 \u0641\u0639\u0627\u0644 \u0646\u06CC\u0633\u062A.'}}</strong>\n            <button type=\"button\" class=\"primary\" *ngIf=\"view.connection==='offline'\" (click)=\"retry.emit()\">\u062A\u0644\u0627\u0634 \u062F\u0648\u0628\u0627\u0631\u0647</button>\n          </div>\n        </section>\n      </ng-template>\n      <div *ngIf=\"toast\" class=\"toast\" role=\"status\">{{toast}}</div>\n    </div>\n  </div>\n</div>\n", styles: [".shell{--ui-canvas: #fff;--ui-surface: #fff;--ui-surface-raised: #fff;--ui-soft: #f7f9fc;--ui-surface-hover: #f0f4fb;--ui-text: #29354a;--ui-text-strong: #222b3d;--ui-muted: #626f82;--ui-disabled-text: #8793a6;--ui-border: #e1e6ee;--ui-primary: #2760df;--ui-primary-soft: #edf3ff;--ui-primary-solid: var(--ui-primary);--ui-success: #22715b;--ui-danger: #b33c43;--ui-danger-solid: var(--ui-danger);--ui-on-danger: #fff;--ui-shadow-popover: 0 12px 32px #26345124}.dark{--ui-canvas: #101722;--ui-surface: #172131;--ui-surface-raised: #1e2b3d;--ui-soft: #1b2738;--ui-surface-hover: #25354b;--ui-text: #e0e7f2;--ui-text-strong: #f3f6fc;--ui-muted: #a6b3c6;--ui-disabled-text: #7e8da4;--ui-border: #314057;--ui-primary: #90b3ff;--ui-primary-soft: #243959;--ui-primary-solid: #3568d0;--ui-success: #83d6b5;--ui-danger: #ff9da7;--ui-danger-solid: #b54050;--ui-shadow-popover: 0 16px 40px #0006}\n", ".page{--chat-accent: var(--gtalk-accent, #3390ec);--chat-ink: #202731;--chat-muted: #87929c;--chat-line: #edf0f2;--chat-outgoing: #e3ffc9;--chat-presence-online: #1eaa50;--chat-presence-offline: #555d67;--chat-reaction-notice: var(--theme-danger, #c53563);container:conversations / size;flex:1;min-width:0;min-height:0;position:relative;color:var(--chat-ink);background:#fff;font-family:var(--gtalk-font, inherit);font-size:14px}.page button,.page input,.page textarea{font:inherit}.page button{cursor:pointer;-webkit-tap-highlight-color:transparent}.page button:disabled{cursor:default;opacity:.45}.page :is(button,input,textarea,summary,[tabindex]):focus-visible{outline:2px solid var(--chat-accent);outline-offset:-3px}.page button{border:0}.page [data-overlay-close]{border-radius:50%}.page :is(input,textarea){min-width:0}.workspace{--chat-control-gutter: 12px;--chat-control-shadow: 0 1px 5px #253d3929;--chat-sidebar-width: 340px;--chat-details-width: 310px;--chat-wallpaper-pattern: var(--gtalk-pattern);--chat-wallpaper-pattern-height:calc(500px + 40dvh);display:grid;grid-template-columns:var(--chat-sidebar-width) minmax(0,1fr) var(--chat-details-space, 0px);height:100%;min-height:0;overflow:hidden;overflow:clip;--chat-visible-height: 100cqh;position:relative;isolation:isolate;background:#a7c18e}.workspace:before,.workspace:after{content:\"\";position:absolute;inset:0;z-index:-1;pointer-events:none}.workspace:before{inset-block:-25%;background:var(--gtalk-classic) center / cover no-repeat}.workspace:after{background:var(--chat-wallpaper-pattern) left center / auto var(--chat-wallpaper-pattern-height) repeat;opacity:.5;mix-blend-mode:soft-light}@container conversations (width > 1150px){.workspace[data-info-open=true]{--chat-details-space: var(--chat-details-width)}}.srOnly{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden;white-space:nowrap}.page .iconButton{width:44px;height:44px;min-width:44px;min-height:44px;padding:0;color:#8a929a;background:transparent;border:0;border-radius:50%;box-shadow:none}.page .iconButton:hover{background:#f2f4f5;color:var(--chat-ink)}.page .iconButton>i{font-size:24px}.avatar{display:inline-flex;position:relative;align-items:center;justify-content:center;width:54px;height:54px;border-radius:50%;color:#fff;font-size:21px;font-weight:500;flex:0 0 auto;white-space:nowrap}.avatar>i{font-size:28px}.avatarImage{object-fit:cover;border-radius:inherit}.avatar_sm{width:40px;height:40px;font-size:15px}.avatar_xl{width:116px;height:116px;font-size:45px}.avatar_xl>i{font-size:56px}.blue{background:linear-gradient(145deg,#72b4f6,#3589dc)}.peach{background:linear-gradient(145deg,#f0b17d,#e7837e)}.teal{background:linear-gradient(145deg,#78d6c7,#3bafab)}.purple{background:linear-gradient(145deg,#bda1f2,#8c7bd7)}.rose{background:linear-gradient(145deg,#f0a4bc,#df739c)}.sky{background:linear-gradient(145deg,#6fd4eb,#50a5d7)}.orange{background:linear-gradient(145deg,#f5bd6d,#ef9a57)}.green{background:linear-gradient(145deg,#9dd390,#65af80)}.onlineDot,.presenceSwatch{background:var(--chat-presence-online);border-radius:50%}:is(.onlineDot,.presenceSwatch)[data-presence=away]{background:#e3a545}:is(.onlineDot,.presenceSwatch)[data-presence=busy]{background:#e46a63}.presenceSwatch[data-presence=offline]{background:var(--chat-presence-offline)}.onlineDot{position:absolute;box-sizing:border-box;width:12px;height:12px;right:1px;bottom:1px;border:2px solid var(--chat-item-surface, var(--ui-surface));transition:border-color .12s}.sidebar{grid-column:1;grid-row:1;position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;margin:var(--chat-control-gutter);overflow:hidden;border-radius:24px;background:var(--ui-surface);box-shadow:var(--chat-control-shadow);z-index:2}.sidebarTop{display:flex;flex-shrink:0;align-items:center;gap:8px;min-height:56px;padding:6px 12px}.searchField{display:flex;flex:1;gap:10px;align-items:center;min-width:0;height:44px;padding:0 14px;border-radius:24px;background:#f1f3f5;color:#939ca5;border:1px solid transparent}.searchField:focus-within{background:#fff;border-color:var(--chat-accent);box-shadow:inset 0 0 0 1px var(--chat-accent)}.searchField>i{font-size:22px;flex-shrink:0}.searchField input{width:100%;border:0;background:transparent;outline:none!important;color:var(--chat-ink);height:100%;font-size:13px}.searchField input::placeholder{color:#9a9fa6}.searchField>button{padding:4px;display:flex;background:transparent;color:#8f969d}.chatTabs{display:flex;flex-shrink:0;justify-content:space-around;gap:4px;padding-inline:8px;border-bottom:1px solid var(--chat-line);overflow-x:auto;scrollbar-width:none}.chatTabs>button{display:flex;align-items:center;justify-content:center;position:relative;gap:6px;padding:13px 4px 15px;color:#8a929a;background:none;font-size:12px;font-weight:500;white-space:nowrap}.chatTabs>button[aria-selected=true]{color:var(--chat-accent)}.chatTabs>button[aria-selected=true]:after{content:\"\";position:absolute;inset-inline:0;bottom:0;height:3px;border-radius:3px 3px 0 0;background:var(--chat-accent)}.chatTabs>button>span{min-width:19px;height:19px;display:inline-flex;align-items:center;justify-content:center;padding-inline:5px;background:#c4c9ce;color:#fff;font-size:10px;border-radius:10px}.chatTabs>button[aria-selected=true]>span{background:var(--chat-accent)}.chatList{flex:1;overflow-y:auto;overscroll-behavior-y:contain;padding:7px 8px 88px;min-height:0;scrollbar-width:thin;scrollbar-color:#d5dadd transparent}.chatItem{--chat-item-surface: var(--ui-surface);display:flex;gap:10px;align-items:center;min-height:72px;width:100%;padding:8px 10px;background:var(--chat-item-surface);border-radius:12px;text-align:start;color:var(--chat-ink);transition:none}.chatList>.chatItem{content-visibility:auto;contain-intrinsic-block-size:auto 0px}.chatItem[aria-haspopup=menu]{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}.chatItem:hover{--chat-item-surface: #f4f5f6}.chatItem .avatar{width:48px;height:48px;font-size:19px}.chatItem .avatar>i{font-size:24px}.chatItemContent{flex:1;min-width:0;display:grid;gap:4px}.chatItemTop,.chatItemBottom{display:flex;align-items:center;min-width:0;gap:5px;line-height:1.5}.chatItemTop>strong{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.chatItemTop>i{color:#a8afb6;font-size:14px}.chatTime{margin-inline-start:auto;display:inline-flex;align-items:center;gap:3px;flex-shrink:0;color:#98a0a8;font-size:10px;white-space:nowrap}.messageReceipt{display:inline-flex;align-items:center}:is(.messageReceipt > i,.chatTabs > button > span > bdi,.unreadBadge > bdi){animation:chatCounterIn var(--ui-motion-fast, .15s) ease-out}@keyframes chatCounterIn{0%{opacity:.55;transform:translateY(2px)}}.chatTime .messageReceipt{font-size:17px;color:#69b267}.chatPreview{display:block;min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#89939d;font-size:12px;font-weight:400}.draftLabel{color:var(--ui-danger);font-weight:600}.unreadBadge{display:inline-flex;min-width:21px;height:21px;align-items:center;justify-content:center;padding-inline:5px;background:#55b56c;color:#fff;font-size:11px;font-weight:500;border-radius:12px}.reactionBadge{display:inline-flex;align-items:center;justify-content:center;gap:3px;flex:none;min-height:21px;padding-inline:5px;border-radius:12px;background:var(--ui-danger-solid);color:var(--ui-on-danger);font-size:11px}.reactionBadge>i{font-size:13px}.mutedBadge{background:#c4c9cd}.pinIcon{color:#b2b8be;font-size:17px;transform:rotate(-35deg)}.selectedChat,.selectedChat:hover{--chat-item-surface: var(--chat-accent);color:#fff}.selectedChat .onlineDot{border-color:#fff}.selectedChat :is(.chatTime,.chatPreview,.pinIcon,.chatItemTop > i,.messageReceipt){color:#e3f1ff}.selectedChat .draftLabel{color:inherit}.selectedChat .unreadBadge{background:#fff;color:var(--chat-accent)}.selectedChat .avatar{box-shadow:0 0 0 1px #ffffff38}:is(.composeControl,.page .addMemberButton){position:absolute;inset-inline-end:20px;inset-block-end:22px;z-index:2}.page :is(.composeNew,.addMemberButton){width:56px;height:56px;color:#fff;background:var(--chat-accent);box-shadow:0 4px 12px #1974b845}.page :is(.composeNew,.addMemberButton):hover{background:#2786df;color:#fff}.listEmpty{display:flex;flex-direction:column;align-items:center;padding:54px 12px;gap:12px;color:#9ba4ac;text-align:center}.listEmpty>i{font-size:38px}.listEmpty strong{font-size:14px;color:#697580}.listEmpty>span{font-size:12px}.sidebarSearchHeading,.sidebarSearchStatus{margin:0;padding:8px 10px;color:var(--ui-muted);font-size:12px}.sidebarSearchStatus[role=alert]{color:var(--ui-danger)}.thread{--chat-control-width: min(840px, calc(100cqi - 2 * var(--chat-control-gutter)));--chat-bar-height: 48px;--thread-top-inset: calc(var(--chat-control-gutter) + var(--chat-bar-height));--thread-bottom-inset: calc(max(var(--chat-control-gutter), env(safe-area-inset-bottom)) + var(--chat-bar-height));container-type:inline-size;grid-column:2;grid-row:1;position:relative;display:flex;flex-direction:column;min-width:0;min-height:0}.fileDropOverlay{position:absolute;inset:var(--chat-control-gutter, 12px);z-index:12;display:grid;place-items:center;padding:18px;border-radius:20px;background:color-mix(in srgb,var(--ui-surface-raised) 94%,transparent);box-shadow:var(--chat-control-shadow);pointer-events:none;text-align:center}.fileDropOverlay[hidden]{display:none}.fileDropHint{align-self:stretch;justify-self:stretch;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:12px;border:2px dashed var(--chat-accent);border-radius:14px;color:var(--ui-text)}.fileDropHint>i{color:var(--chat-accent);font-size:40px}.fileDropHint>strong{font-size:15px}.fileDropHint>span{color:var(--ui-muted);font-size:12px}.threadTop,.threadBottom{position:absolute;inset-inline:0;pointer-events:none}.threadTop{inset-block-start:0;display:grid;gap:6px;padding-block-start:var(--chat-control-gutter);z-index:3}.threadBottom{inset-block-end:0;padding-block-end:max(var(--chat-control-gutter),env(safe-area-inset-bottom));z-index:2}.threadTop>*,.threadBottom>*{pointer-events:auto}.page .reactionJump{position:absolute;inset-inline-end:calc((100% - var(--chat-control-width)) / 2);inset-block-end:calc(100% + 8px);display:grid;place-items:center;inline-size:44px;block-size:44px;padding:0;border-radius:50%;background:var(--ui-surface);color:var(--chat-reaction-notice);box-shadow:var(--chat-control-shadow)}.page .reactionJump:hover{background:var(--ui-surface-raised)}.reactionJump>i{font-size:22px}.reactionJump>bdi{position:absolute;inset-block-start:-5px;inset-inline-end:0;display:grid;place-items:center;min-inline-size:18px;block-size:18px;padding-inline:4px;border-radius:12px;background:var(--ui-danger-solid);color:var(--ui-on-danger);font-size:10px;font-weight:600;line-height:1}.threadBody.idleBody{display:grid;place-items:center;padding:24px}.idleNotice{display:flex;align-items:center;gap:10px;max-width:100%;padding:12px 20px;border-radius:24px;background:#3e5e3bd9;color:#fff;backdrop-filter:blur(12px);text-align:center}.idleNotice>i{font-size:22px;flex-shrink:0}.idleNotice>p{margin:0;font-size:13px;line-height:1.8}:is(.threadHeader,.pinnedMessage,.composerWrap,.channelFooter){inline-size:var(--chat-control-width);margin-inline:auto;flex-shrink:0}:is(.threadHeader,.pinnedMessage,.composer,.channelFooter){background:var(--ui-surface);box-shadow:var(--chat-control-shadow)}.threadHeader{--thread-header-motion: var(--ui-motion-fast, .15s);display:grid;align-items:center;padding-inline:10px;min-block-size:var(--chat-bar-height);border-radius:24px;z-index:1}.threadHeader .avatar_sm{width:36px;height:36px}.threadHeaderMain,.threadSearch{grid-area:1 / 1;display:flex;align-items:center;gap:10px;min-inline-size:0;transition:opacity var(--thread-header-motion),transform var(--thread-header-motion) var(--ui-ease, ease-out),visibility 0s linear var(--thread-header-motion)}.threadHeader[data-search-open=true] .threadHeaderMain,.threadHeader[data-search-open=false] .threadSearch{visibility:hidden;opacity:0}.threadHeader[data-search-open=true] .threadHeaderMain{transform:translate(8px)}.threadHeader[data-search-open=false] .threadSearch{transform:translate(-8px) scaleX(.97)}.threadHeaderMain:not([inert]),.threadSearch:not([inert]){transition-delay:0s}.threadIdentity{display:inline-flex;gap:11px;min-width:0;align-items:center;background:transparent;text-align:start;padding:0;color:var(--chat-ink)}.threadIdentity>span:last-child{display:grid;row-gap:3px;min-width:0}.threadIdentity strong{font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.threadIdentity small{font-size:11px;color:var(--chat-muted)}.onlineStatus{color:var(--chat-accent)!important}.threadIdentity .typingStatus{display:flex;align-items:center;min-width:0;gap:4px;color:var(--chat-accent);white-space:nowrap}.typingStatus>bdi{overflow:hidden;text-overflow:ellipsis}.typingDots{display:inline-flex;flex:none;gap:2px}.typingDots>span{width:4px;height:4px;border-radius:50%;background:currentColor;animation:typingPulse .9s ease-in-out infinite}.typingDots>span:nth-child(2){animation-delay:.12s}.typingDots>span:nth-child(3){animation-delay:.24s}@keyframes typingPulse{0%,65%,to{opacity:.5;transform:scale(.75)}30%{opacity:1;transform:scale(1.2)}}.threadTools{display:flex;gap:6px;align-items:center;margin-inline-start:auto;flex-shrink:0}.page .mobileBack{display:none}.contextMenu{position:relative;flex:0 0 auto}.contextMenu>summary{display:flex;width:44px;height:44px;align-items:center;justify-content:center;cursor:pointer;border-radius:50%;color:#8a929a;list-style:none}.contextMenu>summary::-webkit-details-marker{display:none}.contextMenu>summary>i{font-size:24px}.contextMenu>summary:hover,.contextMenu[open]>summary{background:#f2f4f5}.menuItems{position:absolute;inset-inline-end:0;top:calc(100% + 5px);background:#fffffff5;backdrop-filter:blur(20px);box-shadow:0 6px 24px #26384b26;border-radius:12px;padding:6px;width:220px;z-index:10}.contextMenu[open]>.menuItems,.contextMenu[open]>.emojiPanel{animation:chatPopoverIn var(--ui-motion-fast, .15s) var(--ui-ease, ease-out) both;transform-origin:top left}.contextMenu[open]>.emojiPanel{transform-origin:bottom right}@keyframes chatPopoverIn{0%{opacity:0;transform:translateY(4px) scale(.97)}to{opacity:1;transform:none}}.menuItems>button{display:flex;align-items:center;gap:14px;width:100%;background:transparent;color:#4a5560;text-align:start;padding:12px 10px;border-radius:7px;font-size:12px}.menuItems>button>i{font-size:22px;color:#919aa4}.menuItems>button:hover{background:#eef1f4}.composeMenu{inset-block:auto calc(100% + 10px);width:186px;transform-origin:bottom left;animation:chatPopoverIn var(--ui-motion-fast, .15s) var(--ui-ease, ease-out) both}.presenceAvatar{position:relative;display:inline-flex}.presenceAvatar .presencePhoto{border-radius:50%}.presenceMenu>.menuItems{inset-inline:0 auto;width:155px}.presenceMenu[open]>.menuItems{transform-origin:top right}.presenceMenu .menuItems>button{gap:8px;white-space:nowrap}.presenceMenu .menuItems>button>i{margin-inline-start:auto;color:var(--chat-accent);font-size:16px}.presenceSwatch{width:8px;height:8px;flex-shrink:0}.threadSearch{gap:6px;transform-origin:left center}.threadSearchField{display:flex;align-items:center;flex:1;gap:8px;min-inline-size:0;block-size:36px;padding-inline:12px;border-radius:24px;background:var(--ui-soft);color:var(--chat-muted)}.threadSearchField>i{font-size:20px;flex:none}.threadSearchField input{flex:1;inline-size:100%;min-inline-size:0;block-size:100%;padding:0;border:0;background:transparent;color:var(--chat-ink);font-size:13px;text-align:right}.threadSearchField input::placeholder{color:var(--ui-muted)}.page .threadSearchField input:focus-visible{outline:none}.threadSearchField:focus-within{box-shadow:inset 0 0 0 1px var(--ui-border)}.searchResults{list-style:none;padding:0;margin:8px 12px;border-radius:12px;background:var(--ui-surface);color:var(--ui-text);overflow:hidden}.searchResults li+li{border-block-start:1px solid var(--ui-border)}.searchResults a{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;padding:10px 12px;color:inherit;text-decoration:none}.searchResults a:is(:hover,:focus-visible){background:var(--ui-surface-raised)}.searchResults a:focus-visible{outline:2px solid var(--chat-accent);outline-offset:-2px}.searchResults strong,.searchResults span{min-inline-size:0;overflow-wrap:anywhere;font-size:13px}.searchResults span{grid-column:1 / -1}.searchResults time{color:var(--ui-muted);font-size:11px}.searchNotice{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:8px;margin:8px auto;padding:6px 12px;width:fit-content;max-width:calc(100% - 24px);border-radius:8px;background:var(--ui-surface);color:var(--ui-muted);font-size:12px}.searchNotice button{border:0;background:transparent;color:var(--chat-accent);cursor:pointer}.pinsScroll .searchNotice{margin-block:8px 0;padding-block:6px 0;line-height:1.6}.pinnedMessage{display:flex;min-block-size:var(--chat-bar-height);gap:10px;align-items:center;padding-inline:10px 8px;border-radius:24px}.pinnedMessage>i{color:var(--chat-accent);font-size:22px;transform:rotate(-35deg)}.pinnedMessage>button:not(.iconButton){display:grid;flex:1;gap:2px;min-width:0;padding-inline-start:10px;border-inline-start:2px solid var(--chat-accent);text-align:start;background:transparent}.pinnedMessage strong{color:var(--chat-accent);font-size:11px;font-weight:600}.pinnedMessage button>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#65707b;font-size:11px}.threadBody{flex:1;display:flex;flex-direction:column;min-height:0;position:relative}.messagesScroll,.threadSearchResults{flex:1;overflow-y:auto;overflow-x:hidden;min-height:0;scrollbar-width:thin;scrollbar-color:#59735240 transparent;overscroll-behavior:contain;scrollbar-gutter:stable both-edges}.messagesScroll{overflow-anchor:none;scroll-padding-block:var(--thread-top-inset) var(--thread-bottom-inset);mask-image:linear-gradient(to bottom,transparent,#000 min(calc(var(--thread-top-inset) + 8px),45%),#000 max(calc(100% - var(--thread-bottom-inset) - 8px),55%),transparent)}.messagesScroll[data-searching]{position:absolute;inset:0;visibility:hidden;pointer-events:none}.threadSearchResults{padding-block:calc(var(--thread-top-inset) + 8px) calc(var(--thread-bottom-inset) + 8px);scroll-padding-block:var(--thread-top-inset) var(--thread-bottom-inset)}.threadSearchResults .searchResults{inline-size:var(--chat-control-width);margin:0 auto}.messages{--history-gap: 8px;display:flex;flex-direction:column;justify-content:flex-end;gap:var(--history-gap);inline-size:var(--chat-control-width);min-block-size:100%;margin-inline:auto;padding-block:calc(var(--thread-top-inset) + 10px) calc(var(--thread-bottom-inset) + 10px)}.page .unreadJump{justify-self:center;padding:5px 12px;border-radius:16px;color:var(--chat-accent);background:var(--ui-surface);font-size:12px}.page .unreadJump:hover{background:var(--ui-surface-raised)}.unreadDivider{display:flex;align-items:center;gap:10px;color:var(--ui-text);font-size:11px;text-align:center}.unreadDivider:before,.unreadDivider:after{content:\"\";flex:1;border-block-start:1px solid currentColor;opacity:.18}.thread:has(.messagesScroll[data-follow-latest][data-reading-active]) :is(.unreadDivider,.unreadJump){display:none}.datePill{align-self:center;color:#fff;background:#637c5f6b;font-size:11px;font-weight:500;padding:4px 13px;border-radius:20px;margin-bottom:12px;backdrop-filter:blur(4px)}.messageRow{display:flex;gap:7px;align-items:flex-end}.historyEntry>.messageRow{padding-inline:5px}.page .messageRow:focus-visible{outline:none}.messageRow:focus-visible>.bubble{outline:2px solid var(--chat-accent);outline-offset:1px}.incoming{flex-direction:row-reverse}.messageAvatar.avatar{width:30px;height:30px;font-size:11px;margin-bottom:2px}.messageAuthorAvatar{display:inline-flex;align-items:end;align-self:end;flex:none;border-radius:50%;padding:0;color:inherit;background:transparent}.page button.author,.page button.messageMention{padding:0;border:0;background:transparent;text-align:start}.page button.author:hover,.page button.messageMention:hover{text-decoration:underline}.page button.messageMention{font:inherit;color:var(--chat-accent)}.bubble{position:relative;min-width:86px;max-width:min(88%,540px);background:#fff;padding:8px 11px 6px;border-radius:12px;border-end-start-radius:4px;box-shadow:0 1px 2px #31452d24}.incoming .bubble{border-end-start-radius:12px;border-end-end-radius:4px}.outgoing .bubble{background:var(--chat-outgoing)}.incoming .bubble:before{content:\"\";position:absolute;bottom:0;inset-inline-end:-5px;width:11px;height:12px;background:#fff;clip-path:polygon(100% 0,100% 100%,0 100%)}.outgoing .bubble:before{content:\"\";position:absolute;bottom:0;inset-inline-start:-5px;width:11px;height:12px;background:var(--chat-outgoing);clip-path:polygon(0 0,100% 100%,0 100%)}.author{display:block;font-size:11px;font-weight:600;line-height:1.8;margin-bottom:2px;color:#4597cd}.forwardedAuthor{color:var(--chat-accent);font-size:11px;font-weight:600;line-height:1.6;margin-block-end:4px;overflow-wrap:anywhere}.forwardedAuthor>i{margin-inline-end:4px}.messageRow[data-selected=true]{background:var(--ui-primary-soft);border-radius:12px}.messageText{white-space:pre-wrap;overflow-wrap:anywhere;color:#26323a;font-size:13px;font-weight:400;line-height:1.95;margin:0}.messageBottom{display:flex;flex-wrap:wrap;align-items:center;min-height:17px;gap:4px;margin-top:1px}.messageTime{display:inline-flex;align-items:center;justify-content:flex-end;gap:3px;margin-inline-start:auto;color:#9aa3a9;font-size:9px;line-height:1.5;white-space:nowrap}.messageTime>i,.messageTime .messageReceipt{font-size:16px}.messageTime>small{font-size:inherit;margin-inline-end:2px}.outgoing .messageTime{color:#78a95a}.systemRow :is(.messageCard,.messageQuote){flex-basis:100%}.reaction{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-block-size:22px;padding:2px 6px;background:#e9f4ff;color:#4c93cb;border-radius:14px}.reaction[data-unread-emoji]{outline:1px solid var(--chat-reaction-notice);outline-offset:1px}.reactionEmoji{display:grid;place-items:center;flex:none;inline-size:18px;block-size:18px;overflow:hidden;white-space:nowrap;font:14px/1 \"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",sans-serif}.reactionEmoji :is(.customEmoji,.fluentEmoji){display:block;inline-size:16px;block-size:16px}.reactionCount{font-size:11px;line-height:1;font-variant-numeric:tabular-nums}.reactionAvatars{display:inline-flex;align-items:center;gap:2px}.reactionAvatars>.reactionAvatar{width:18px;height:18px;border-radius:50%;font-size:8px;line-height:1}.reactionAvatar>[role=img]{border:0;font-size:inherit}.reactionActive{background:#d8eaff;color:#2d6b9e}.messageActions{position:fixed;inset:auto;top:var(--action-menu-top, 8px);left:var(--action-menu-left, 8px);display:flex;flex-direction:column;gap:4px;width:min(218px,calc(100vw - 16px));max-height:calc(100dvh - 16px);margin:0;padding:0;border:0;overflow:visible;outline:none;z-index:8;background:transparent;color:var(--ui-text-strong);direction:rtl}.chatRowMenu{width:min(190px,calc(100vw - 16px))}.page .messageActions:focus-visible{outline:none}.messageMenuList,.messageMenuReactions{padding:3px;background:var(--ui-surface-raised);border:1px solid var(--ui-border);box-shadow:var(--ui-shadow-popover)}.messageMenuList{border-radius:12px;min-height:0;overflow-y:auto;overscroll-behavior:contain}.messageActions .messageMenuItem{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:4px 8px;border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;font-size:12px;text-align:start;text-decoration:none;cursor:pointer}.messageMenuItem>i{flex:0 0 auto;font-size:16px;color:var(--ui-muted)}.messageMenuItem>span{min-inline-size:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.messageActions a.messageMenuItem:focus-visible{outline:2px solid var(--chat-accent);outline-offset:-2px}.messageActions .messageMenuItem[data-danger=true],.messageMenuItem[data-danger=true]>i{color:var(--ui-danger)}.messageMenuReactions{display:flex;flex:0 0 auto;flex-wrap:wrap;justify-content:space-between;border-radius:24px}.messageMenuReactions>button{display:grid;place-items:center;width:25px;height:25px;padding:0;border:0;border-radius:50%;background:transparent;color:inherit;font:inherit;font-size:16px;line-height:1;cursor:pointer}@media (pointer: coarse){.messageActions .messageMenuItem{min-height:36px}.messageMenuReactions>button{height:29px}}.messageActions :is(button,a):hover{background:var(--ui-surface-hover)}.messageActions button:disabled{opacity:.45;cursor:default}.messageQuote{display:grid;gap:3px;border-inline-start:3px solid var(--chat-accent);padding:5px 9px;margin:3px 0 6px;background:#3390ec0c;border-radius:4px;overflow:hidden}.messageQuote strong{font-size:11px;color:var(--chat-accent);font-weight:600}.messageQuote:hover:where(a){background:#3390ec1a;text-decoration:none}.messageQuote span{font-size:11px;color:#71826e;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}.fluentEmoji{position:relative;display:inline-block;inline-size:1.2em;block-size:1.2em;vertical-align:-.22em;flex:none;background-repeat:no-repeat}.emojiMotion{position:relative}.emojiPlayback{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}.emojiPlayback>img{inline-size:100%;block-size:100%;object-fit:contain}.emojiMotion:has(> .emojiPlayback > img:not([hidden]))>.fluentEmoji{opacity:0}.composerWrap{display:flex;align-items:flex-end;gap:8px;position:relative}.composer{flex:1;min-width:0;border-radius:24px}.composerLine{--composer-menu-size: 38px;position:relative;min-height:var(--chat-bar-height);padding:2px 6px;display:flex;align-items:flex-end;gap:1px}.composerLine textarea{flex:1;min-width:0;align-self:center;resize:none;outline:0;border:0;padding:0 6px;margin-block:7px;height:24px;max-height:144px;overflow-y:auto;background:transparent;line-height:24px;color:#25323b;font-size:13px;scrollbar-width:thin;text-align:start}@supports (field-sizing: content){.composerLine textarea{field-sizing:content;height:auto;min-height:24px}}.page .composerLine textarea:focus-visible{outline:none;box-shadow:none}.composerLine:not(.mediaCaption):has(textarea:focus-visible){box-shadow:inset 0 0 0 1px var(--chat-accent);border-radius:inherit}.composerLine textarea::placeholder{color:var(--ui-muted)}.composerReply{display:flex;align-items:center;gap:10px;margin:5px 9px 0;padding:5px 7px;border-bottom:1px solid #f0f2f3;color:#8ca0ae;min-width:0}.composerReply>i{color:var(--chat-accent);font-size:24px}.composerReply>span{display:grid;gap:3px;flex:1;min-width:0;border-inline-start:2px solid var(--chat-accent);padding-inline-start:8px}.composerReply strong{color:var(--chat-accent);font-size:11px;font-weight:500}.composerReply small{color:#89939b;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.page .sendButton{width:48px;height:48px;min-width:48px;margin-block:3px;color:#fff;background:var(--chat-accent);box-shadow:var(--chat-control-shadow)}.page .composerWrap .sendButton{margin-block:0}.page .sendButton>i{transform:rotate(180deg)}.page .sendButton:hover{background:#2586e1;color:#fff}.page .sendButton:disabled{background:var(--ui-surface);opacity:1;color:var(--chat-muted)}.recorder{position:relative;flex-shrink:0}.page .recordButton{touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}.page .recordButton>i{transform:none}.page .recordButton[data-recording=true]{background:var(--ui-danger-solid, #cc343c);color:var(--ui-on-danger, #fff)}.recordingStatus{position:absolute;z-index:3;inset-inline-end:0;inset-block-end:calc(100% + 8px);overflow:hidden;border:1px solid var(--ui-border);border-radius:12px;background:var(--ui-surface);color:var(--ui-text);font-size:12px;white-space:nowrap}.recordingStatusRow{display:flex;align-items:center;gap:8px;padding:2px 8px}.recordingStatusRow>span{margin-inline-end:auto}.recordingStatus:has(.liveCamera){inline-size:min(245px,calc(100cqi - 32px));box-shadow:var(--ui-shadow-popover)}.liveCamera{display:block;width:100%;aspect-ratio:4 / 3;max-block-size:min(180px,30dvh);object-fit:contain;background:#0c1320}:is(.emojiMenu,.formatMenu,.attachmentMenu)>summary{width:var(--composer-menu-size)}:is(.emojiMenu,.attachmentMenu)>summary{height:var(--composer-menu-size);margin-block:calc((44px - var(--composer-menu-size)) / 2)}:is(.formatMenu,.attachmentMenu)>summary[aria-disabled=true]{opacity:.55;cursor:default}.formatMenu>.menuItems{top:auto;bottom:calc(100% + 8px);width:min(220px,calc(100vw - 72px));max-height:min(340px,calc(100dvh - 140px));overflow-y:auto}.formatMenu[open]>.menuItems{transform-origin:bottom left}.attachmentMenu>.menuItems{top:auto;bottom:calc(100% + 8px);width:168px}.formatMenu>.menuItems>button{padding:7px 9px}.emojiPanel{position:absolute;inset-inline-start:0;bottom:calc(100% + 12px);padding:10px;border-radius:12px;background:#fff;box-shadow:0 4px 24px #364c382e;width:min(340px,calc(100vw - 28px));z-index:6}.emojiPicker{display:flex;flex-direction:column;gap:8px;block-size:clamp(96px,calc(var(--chat-visible-height, 100dvh) - 165px),376px);color:var(--ui-text);direction:rtl}.emojiPicker :is(button,input,select):focus-visible{outline:2px solid var(--chat-accent, #3390ec);outline-offset:-2px}.emojiSearch{display:flex;align-items:center;gap:7px;padding-inline:9px;border-radius:8px;background:var(--ui-soft, #f2f4f6);color:var(--ui-muted)}.emojiSearch input{width:100%;min-width:0;height:34px;border:0;border-radius:6px;background:transparent;color:var(--ui-text);font-size:12px}.emojiCategories{display:flex;gap:2px;flex-shrink:0;overflow-x:auto;scrollbar-width:thin}.emojiPicker button{background:transparent;color:inherit;border-radius:6px}.emojiCategories button{flex:1 0 26px;min-width:26px;height:28px;font-size:15px}.emojiPicker button:hover{background:var(--ui-surface-hover, #f2f4f6)}.emojiCategories button[aria-pressed=true]{background:#3390ec20;box-shadow:inset 0 -2px var(--chat-accent, #3390ec)}.emojiGroupHeading{display:flex;justify-content:space-between;align-items:center;gap:5px;color:var(--ui-muted);font-size:11px}.emojiTone{display:inline-flex;align-items:center;gap:4px}.emojiGroupHeading select{max-width:120px;border:1px solid var(--ui-border);border-radius:6px;padding:3px;color:var(--ui-text);background:var(--ui-surface-raised, #fff);font:inherit}.emojiResults{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-gutter:stable}.emojiResults>p{margin:12px 4px;font-size:12px;color:var(--ui-muted)}.emojiGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(32px,1fr));gap:2px}.emojiGrid button{height:35px;padding:2px;font-size:22px;min-width:0;overflow:hidden}.emojiGrid button small{display:block;text-overflow:ellipsis;overflow:hidden;white-space:nowrap;font-size:10px}.emojiPicker .emojiMore{width:100%;padding:6px;color:var(--chat-accent, #3390ec);font-size:12px}.hiddenFile{display:none}.channelFooter{min-height:var(--chat-bar-height);display:flex;align-items:center;justify-content:center;gap:10px;border-radius:24px;color:var(--chat-muted);font-size:12px}.channelFooter>i{font-size:22px}.threadEmpty{align-self:center;margin-block:auto;max-inline-size:100%;padding:30px;border-radius:16px;background:#ffffffc4;display:grid;gap:14px;justify-items:center;text-align:center;color:#6c856c;font-size:13px}.threadEmpty>i{font-size:42px}.detailsSlot{position:absolute;inset-block:0;inset-inline-end:0;z-index:4;inline-size:var(--chat-details-width);visibility:hidden;pointer-events:none;contain:layout paint}.workspace[data-info-open=true] .detailsSlot{visibility:visible;pointer-events:auto}.roomDetailsView{height:100%}.roomDetailsView[hidden]{display:none}.details{position:relative;width:100%;height:100%;min-width:0;min-height:0;display:flex;flex-direction:column;background:#fff;border-inline-start:1px solid #e5e8eb}.detailsHeader{display:flex;align-items:center;gap:12px;min-height:70px;padding:10px 14px;flex-shrink:0}.detailsHeader h2{flex:1;min-width:0;font-size:15px;font-weight:500}.detailsScroll{min-height:0;overflow-y:auto;scrollbar-width:thin}.detailsScroll:has(.addMemberButton){padding-block-end:88px;scroll-padding-block-end:88px}.page .addMemberButton:focus-visible{outline-offset:3px}.detailsProfile{display:flex;flex-direction:column;align-items:center;padding:22px 16px 26px;text-align:center;gap:8px}.detailsProfile .onlineDot{right:11px;bottom:11px}.detailsProfile h3{font-size:19px;font-weight:600;margin-top:8px}.detailsProfile>p{font-size:12px;color:#8e99a2}.infoRows{padding:5px 22px 22px;border-bottom:9px solid #f1f3f5}.infoRows>div,.infoRows>button{display:flex;align-items:flex-start;gap:18px;padding:15px 0;text-align:start}.infoRows>div>i,.infoRows>button>i{font-size:23px;color:#9ca6ad;flex:0 0 auto;line-height:1.5}.infoRows>div>span{min-width:0}.infoRows p,.infoRows bdi{font-size:12px;line-height:1.9;display:block;overflow-wrap:anywhere}.infoRows .roomDescription{white-space:pre-wrap;text-align:start}.infoRows small{display:block;font-size:10px;color:#a5adb4;padding-top:3px}.infoRows>button{align-items:center;width:100%;background:transparent;color:var(--chat-ink);font-size:13px}.toggle{position:relative;width:32px;height:15px;border-radius:10px;background:#c4cbd2;flex-shrink:0;margin-inline-start:auto}.toggle:after{content:\"\";position:absolute;width:19px;height:19px;top:50%;transform:translateY(-50%);inset-inline-start:-1px;border:2px solid #c4cbd2;background:#fff;border-radius:50%;transition:inset-inline-start .15s}.toggle[data-on=true]{background:#8dc7f4}.toggle[data-on=true]:after{inset-inline-start:calc(100% - 18px);border-color:var(--chat-accent)}.detailsTabs{display:flex;padding-inline:16px;border-bottom:1px solid var(--chat-line)}.detailsTabs>button{position:relative;flex:1;padding:18px 5px 14px;font-size:12px;color:#8c969f;background:transparent}.detailsTabs>button[aria-selected=true]{color:var(--chat-accent)}.detailsTabs>button[aria-selected=true]:after{content:\"\";position:absolute;height:3px;background:var(--chat-accent);bottom:0;inset-inline:10px;border-radius:4px 4px 0 0}.detailsContent{padding:8px 12px}.memberList{list-style:none;padding:0;margin:0}.memberList li{display:flex;align-items:center;gap:12px;padding:12px 8px;color:var(--ui-text)}.memberList li+li{border-block-start:1px solid var(--ui-border)}.memberIdentity{display:flex;align-items:center;gap:10px;flex:1;min-width:0;text-align:start;padding:0;background:transparent;color:inherit}.memberIdentity>span:last-child{display:grid;justify-items:start;gap:3px;min-width:0;overflow-wrap:anywhere}.detailsContent .memberIdentity>span:last-child{gap:7px}.memberIdentity:hover strong{color:var(--chat-accent)}.memberList strong{font-size:12px;font-weight:500}.memberList small{color:var(--ui-muted);font-size:10px}.detailsEmpty{display:grid;justify-items:center;gap:14px;padding:45px 12px;text-align:center;color:#9aa5ae;font-size:12px}.detailsEmpty>i{font-size:38px}.dark .page{--chat-accent: var(--gtalk-accent, #83bdf5);--chat-ink: var(--ui-text);--chat-muted: var(--ui-muted);--chat-line: var(--ui-border);--chat-outgoing: #25483f;--chat-presence-online: #42e285;--chat-presence-offline: #aab2bf;background:var(--ui-canvas)}.dark .details{background:var(--ui-surface);border-color:var(--ui-border)}.dark :is(.searchField,.mediaGrid > button){background:var(--ui-soft);color:var(--ui-muted)}.dark .searchField:focus-within{background:var(--ui-surface-raised)}.dark .searchField input::placeholder,.dark .composerLine textarea::placeholder{color:var(--ui-disabled-text)}.dark :is(.page .iconButton,.contextMenu > summary,.searchField > button,.chatTabs > button,.chatItemTop > i,.chatTime,.chatPreview,.pinIcon,.listEmpty,.listEmpty strong,.menuItems > button > i,.threadSearch,.pinnedMessage button > span,.messageTime,.messageQuote span,.composerReply,.composerReply small,.emojiPanel > strong,.detailsProfile > p,.infoRows > div > i,.infoRows small,.detailsTabs > button,.mediaGrid > button > span > i,.detailsEmpty,.sharedFiles small){color:var(--ui-muted)}.dark :is(.page .iconButton:hover,.contextMenu > summary:hover,.contextMenu[open] > summary,.menuItems > button:hover,.emojiPanel button:hover,.sharedFiles > button:hover){background:var(--ui-surface-hover)}.dark .page .mediaAlbumRemove{color:#fff}.dark .page .mediaAlbumRemove:hover{background:#151c26}.dark .chatItem:hover{--chat-item-surface: var(--ui-surface-hover)}.dark :is(.chatTabs > button[aria-selected=\"true\"],.detailsTabs > button[aria-selected=\"true\"],.author){color:var(--chat-accent)}.dark :is(.chatTabs > button > span,.mutedBadge){background:#506079}.dark .chatTabs>button[aria-selected=true]>span{background:#2c6daa}.dark :is(.selectedChat,.selectedChat:hover){--chat-item-surface: #2b5278}.dark .selectedChat .onlineDot{border-color:var(--chat-item-surface)}.dark .selectedChat :is(.chatTime,.chatPreview,.pinIcon,.chatItemTop > i,.messageReceipt){color:#dcecff}.dark .selectedChat .unreadBadge{background:#dcecff;color:#214567}.dark .page :is(.composeNew,.addMemberButton,.sendButton){background:#2c6daa;color:#fff;box-shadow:0 4px 12px #0003}.dark .page :is(.composeNew,.addMemberButton,.sendButton):hover{background:#347abc}.dark .page .recordButton[data-recording=true]{background:var(--ui-danger-solid)}.dark .page .sendButton:disabled{background:var(--ui-surface);color:var(--ui-disabled-text);box-shadow:var(--chat-control-shadow)}.dark .workspace{--chat-control-shadow: 0 2px 8px #0005;background:#000}.dark .workspace:before{background-image:var(--gtalk-night);opacity:.3}.dark .workspace:after{background:#000;opacity:1;mix-blend-mode:normal;mask-image:linear-gradient(#000,#000),var(--chat-wallpaper-pattern);mask-size:100% 100%,auto var(--chat-wallpaper-pattern-height);mask-position:left center;mask-repeat:no-repeat,repeat;mask-composite:exclude}.dark :is(.chatList,.messagesScroll){scrollbar-color:#61748c66 transparent}.dark .datePill{background:#101b26b3;color:#d4dfec}.dark :is(.menuItems,.emojiPanel){background:var(--ui-surface-raised);box-shadow:var(--ui-shadow-popover)}.dark .menuItems>button{color:var(--ui-text)}.dark .bubble{background:#233242;box-shadow:0 1px 2px #0003}.dark .incoming .bubble:before{background:#233242}.dark .outgoing .bubble{background:var(--chat-outgoing)}.dark :is(.messageText,.composerLine textarea,.sharedFiles > button){color:var(--ui-text)}.dark .outgoing .messageTime{color:#a4c8b7}.messageRow article.bubble[data-emoji-size]{min-width:0;background:transparent;box-shadow:none}.messageRow article.bubble[data-emoji-size]:before{content:none}.standaloneEmoji{line-height:1.15;overflow-wrap:anywhere;font-family:\"Apple Color Emoji\",\"Segoe UI Emoji\",\"Noto Color Emoji\",sans-serif}.standaloneEmoji>:is(span,button){display:inline-block;max-width:100%;margin-inline-end:.035em}.standaloneEmoji :is(.customEmoji,.fluentEmoji){width:1em;height:1em;vertical-align:-.12em}.standaloneEmojiButton{padding:0;border:0;border-radius:8px;background:transparent;font:inherit;line-height:1}.standaloneEmojiButton>.fluentEmoji{display:block}.standaloneEmojiButton:focus-visible{outline:2px solid var(--chat-accent);outline-offset:2px}@media (prefers-reduced-motion: reduce){.emojiPlayback{display:none}}.standaloneEmoji small{display:inline-block;max-width:100%;font:500 12px/1.6 var(--font-yekan),sans-serif;overflow-wrap:anywhere}[data-emoji-size=\"1\"]>.standaloneEmoji{font-size:64px}[data-emoji-size=\"2\"]>.standaloneEmoji{font-size:52px}[data-emoji-size=\"3\"]>.standaloneEmoji{font-size:44px}[data-emoji-size=\"4\"]>.standaloneEmoji{font-size:38px}[data-emoji-size=\"5\"]>.standaloneEmoji{font-size:34px}[data-emoji-size=\"6\"]>.standaloneEmoji{font-size:30px}[data-emoji-size=\"7\"]>.standaloneEmoji{font-size:26px}.messageRow article.bubble[data-emoji-size] .messageTime{padding:2px 6px;border-radius:10px;color:#fff;background:#25392caa}.dark .reaction{background:#304b64;color:#b7dcff}.dark .reactionActive{background:#3a5874;color:#b7dcff}.dark .messageQuote{background:#83bdf510}.dark .composerReply{border-color:var(--ui-border)}.dark .threadEmpty{background:#172131c2;color:var(--ui-muted)}.dark .idleNotice{background:#172b3bd9;color:var(--ui-text)}.dark .infoRows{border-color:var(--ui-canvas)}.dark .toggle{background:#506079}.dark .toggle:after{border-color:#506079;background:#dce7f2}.dark .toggle[data-on=true]{background:#355d83}.dark .toggle[data-on=true]:after{border-color:var(--chat-accent)}@container conversations (max-width: 1150px){.workspace{--chat-sidebar-width: 310px;--chat-details-width: calc(100% - var(--chat-sidebar-width))}}@container conversations (max-width: 850px){.workspace{--chat-sidebar-width: 280px}.sidebarTop{padding-inline:8px;gap:3px}.chatItem{gap:9px;padding-inline:7px}.composerWrap{gap:7px}.bubble{max-width:90%}.messageText{font-size:12px}.pinnedMessage{gap:8px}}@container conversations (max-width: 680px){.workspace{--chat-control-gutter: 8px;--chat-details-width: 100%;grid-template-columns:minmax(0,1fr);height:min(100%,var(--chat-visible-height, 100%))}.workspace .sidebar{grid-column:1;grid-row:1}.workspace .thread{grid-column:1;grid-row:1;display:none}.workspace[data-chat-open=true] .sidebar,.workspace[data-info-open=true] .sidebar{display:none}.workspace[data-chat-open=true] .thread,.workspace[data-info-open=true] .thread{display:flex}.page .mobileBack{display:inline-flex}.sidebarTop{min-height:54px;padding-inline:10px}.chatItem{padding-inline:10px}.chatItemTop>strong{font-size:14px}.chatPreview{font-size:13px}.threadHeader{padding-inline:6px}.threadHeaderMain{gap:5px}.threadSearchField input{font-size:16px}.threadIdentity{gap:9px}.threadIdentity strong{font-size:13px}.threadTools{gap:0}.threadHeader .iconButton{width:38px;min-width:38px}.threadHeader .contextMenu>summary{width:38px}:is(.messagesScroll,.threadSearchResults){scrollbar-width:none;scrollbar-gutter:auto}.messages{--history-gap: 9px}.messageText{font-size:13px}.bubble{max-width:88%}.composerLine{--composer-menu-size: 34px;padding-inline:4px}.composerLine textarea{padding-inline:2px;font-size:16px}.formatMenu>.menuItems{max-height:clamp(96px,calc(var(--chat-visible-height, 100dvh) - 130px),340px)}.emojiPicker{block-size:clamp(96px,calc(var(--chat-visible-height, 100dvh) - 145px),376px)}.emojiSearch input{font-size:16px}.page .sendButton{width:46px;height:46px;min-width:46px;margin-block:4px}.pinnedMessage{padding-inline:10px 4px}.pinnedMessage>i{font-size:21px}.detailsProfile{padding-top:20px}.infoRows{padding-inline:30px}.detailsContent{padding-inline:20px}.page .addMemberButton{width:54px;height:54px;inset-inline-end:14px;inset-block-end:14px}}@media (prefers-reduced-motion: reduce){.page *,.page *:before,.page *:after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}\n", ":host{display:block;min-width:0;min-height:0;height:100%}.shell,.page{width:100%;height:100%}.shell{line-height:1.55;text-align:start;font-family:var(--gtalk-font, inherit)}*,*:before,*:after{box-sizing:border-box}h2,h3,p,ul{margin:0;padding:0}button,input,textarea,select{font:inherit;color:inherit;margin:0;padding:0;border:0;background:none}button,a{touch-action:manipulation}button{text-align:center}a{color:var(--chat-accent);text-decoration:none}[hidden]{display:none!important}i.gtIcon,.iconButton{display:inline-flex;align-items:center;justify-content:center;flex:none}i.gtIcon{line-height:1;vertical-align:middle}i.gtIcon svg{display:block}.avatarImage{position:absolute;inset:0;width:100%;height:100%}.page .selfAvatar{width:35px;height:35px;font-size:13px}.page .menuItems{max-width:min(100%,240px)}.page .contextMenu .menuItems{max-width:calc(100vw - 42px)}.page .composeMenu{max-width:none}.threadIdentity{overflow:hidden}.threadHeaderMain{grid-template-columns:minmax(0,1fr) auto}.page .messageActions{position:absolute;max-height:calc(100% - 12px);max-width:calc(100% - 12px)}.chatTabs{justify-content:space-between}.page .chatTabs>button{padding-inline:2px}.chatItemContent{text-align:start}.chatItemTop>strong{min-width:0}.page .messages{padding-inline:5px}.page .messageRow{flex-shrink:0}.page .messageRow:focus-visible{outline:none}.messageText{text-align:start}.page .messageText a{text-decoration:underline}.page .messageQuote{width:100%;max-width:100%;text-align:start}.page .selection{font-size:23px;color:var(--ui-text);background:var(--ui-surface);border-radius:50%;line-height:1}.page .selection[aria-pressed=true]{color:var(--chat-accent)}.page .reactionAvatar{width:18px;height:18px;font-size:8px}.reaction .onlineDot{display:none}.page .reaction{font-size:12px}.page .highlighted .bubble{outline:3px solid var(--chat-accent)}.page .down{position:absolute;bottom:calc(var(--thread-bottom-inset) + 10px);inset-inline-end:16px;box-shadow:var(--chat-control-shadow);background:var(--ui-surface);color:var(--chat-accent);z-index:2}.page .searchResults button{display:grid;grid-template-columns:1fr auto;width:100%;gap:6px;padding:12px;text-align:start}.searchResults button:hover{background:var(--ui-surface-hover)}.page .primary,.page .secondary{display:inline-flex;align-items:center;justify-content:center;gap:6px;border-radius:8px;padding:8px 14px;background:var(--ui-primary-solid);color:#fff;font-size:13px}.page .secondary{background:var(--ui-soft);color:var(--ui-text)}.page .danger{background:var(--ui-danger-solid)}.page .dialogLayer{position:absolute;inset:0;z-index:10;display:flex;align-items:center;justify-content:center;padding:12px;background:rgba(12,25,44,.3803921569);backdrop-filter:blur(4px);pointer-events:auto}.dialog{width:min(420px,100%);display:flex;flex-direction:column;gap:12px;max-height:100%;padding:16px;border:1px solid var(--ui-border);background:var(--ui-surface-raised);color:var(--ui-text);border-radius:16px;box-shadow:var(--ui-shadow-popover);font-size:13px;overflow:auto}.dialog header,.dialog footer{display:flex;align-items:center;gap:10px}.dialog header>i{font-size:22px;color:var(--chat-accent)}.dialog header strong{flex:1}.dialog footer{justify-content:flex-end}.dialog .field{flex:none;border:1px solid var(--ui-border);padding:10px;border-radius:9px;width:100%;background:var(--ui-soft)}.choices{overflow:auto;min-height:44px}.page .choice{display:flex;align-items:center;width:100%;gap:10px;padding:8px;border-radius:8px;text-align:start}.choice:hover{background:var(--ui-surface-hover)}.choice i{font-size:18px;color:var(--chat-accent);margin-inline-start:auto}.state{grid-column:1/-1;display:grid;place-items:center;min-width:0;padding:14px}.state.connecting{grid-column:2/-1}.page .threadEmpty{gap:12px;padding:22px 26px;color:var(--ui-text);background:var(--ui-surface);box-shadow:var(--chat-control-shadow)}.page .threadEmpty>i,.page .listEmpty>i{font-size:30px;color:var(--chat-accent);background:var(--ui-primary-soft);width:54px;height:54px;border-radius:50%}.page .listEmpty{color:var(--ui-muted);font-size:13px}.page .chatList>.chatItem{height:72px;overflow:hidden}.page .messagesScroll{mask-image:linear-gradient(to bottom,transparent min(var(--thread-top-inset),43%),#000 min(var(--thread-top-inset) + 8px,46%),#000 max(100% - var(--thread-bottom-inset) - 8px,54%),transparent max(100% - var(--thread-bottom-inset),57%))}.page .placeholders{padding:14px 18px;overflow:hidden}.placeholderSearch,.placeholderRow span,.placeholderRow:before{background:var(--ui-surface-hover);border-radius:22px}.placeholderSearch{height:40px;flex:none;margin-bottom:20px}.placeholderRow{display:flex;align-items:center;gap:14px;min-height:72px}.placeholderRow:before{content:\"\";width:44px;height:44px}.placeholderRow span{height:10px;width:55%;margin-bottom:19px;box-shadow:0 19px var(--ui-surface-hover)}.placeholderRow:nth-child(odd) span{width:40%}@container conversations (max-width: 680px){.page .placeholders{display:none}.state.connecting{grid-column:1/-1}}@media (prefers-reduced-motion: no-preference){.placeholderRow{animation:loadingPulse 1.4s ease-in-out infinite alternate}@keyframes loadingPulse{0%{opacity:.48}to{opacity:1}}}@media (prefers-reduced-motion: reduce){.page *,.page *:before,.page *:after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}.toast{position:absolute;z-index:25;inset-block-end:88px;left:50%;transform:translate(-50%);padding:10px 19px;background:rgba(17,31,50,.9294117647);color:#fff;box-shadow:var(--ui-shadow-popover);border-radius:22px;font-size:12px;pointer-events:none;text-align:center}.composer{position:relative}.page .composerLine .iconButton{min-width:var(--composer-menu-size);width:var(--composer-menu-size)}.page .composerLine .iconButton i{font-size:23px}.page .composerLine textarea{height:24px;min-height:24px;field-sizing:fixed}.page .sendButton.save i{transform:none}.page .mentions{top:auto;bottom:calc(100% + 6px);max-height:220px;overflow:auto}.page .emojiPanel{width:min(340px,100cqi - 38px);max-height:calc(var(--chat-visible-height, 100dvh) - 96px);overflow:auto}gt-emoji{position:relative;display:inline-block;vertical-align:baseline;line-height:1}gt-emoji:has(.animated) .fluentEmoji{visibility:hidden}gt-emoji .animated{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}.messageMenuReactions gt-emoji{font-size:15px}.page .standaloneEmoji{margin:0;text-align:right}.page .chatPreview gt-emoji{font-size:12px}.page .messageRow article.bubble[data-emoji-size]{padding-block:3px}.threadBottom:has(.attachDialog){height:100%;display:flex;align-items:flex-end;z-index:6}.threadBottom:has(.attachDialog)>.composerWrap{visibility:hidden}.preview{padding:8px 0}.preview>div{display:flex;gap:8px;align-items:center}.preview bdi,.doc bdi{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block}.preview small,.doc small{font-size:11px;color:var(--chat-muted)}.doc{display:flex;min-width:0;gap:10px;align-items:center;color:var(--chat-ink);padding:10px 4px;max-width:100%;font-size:13px}.doc span{flex:1;min-width:0;max-width:240px}.doc i{color:var(--chat-accent);font-size:24px}.doc img{width:44px;height:44px;object-fit:cover;border-radius:8px}.preview img,.picture img,.preview video,.bubble video,.bubble audio,.preview audio{display:block;max-height:280px;max-width:100%;border-radius:10px}.picture{max-width:100%;cursor:zoom-in}.lightbox{flex-direction:column;gap:14px}.lightbox img{max-width:100%;max-height:85%;object-fit:contain}.memberList{list-style:none}.thread .threadBottom[hidden]{display:none}@container conversations (max-width:850px){.chatTabs{gap:1px}.page .chatTabs>button{font-size:11px;padding-inline:1px}.chatTabs>button>span{display:none}}@container conversations (max-width:390px){.threadHeaderMain{gap:2px}.page .threadHeader .iconButton{width:32px;min-width:32px}.page .threadHeader .iconButton i{font-size:20px}.threadIdentity .avatar{display:none}}.moreItems{display:block;margin:12px auto;padding:8px 12px;color:inherit;font-size:12px;border:1px solid currentColor;border-radius:12px}.memberIdentity:disabled{cursor:default;opacity:1}.connectionWarning{display:flex;align-items:center;gap:7px;width:max-content;max-width:calc(100% - 24px);box-shadow:var(--chat-control-shadow);position:absolute;z-index:20;top:64px;left:50%;transform:translate(-50%);background:#fff3d4;color:#684011;font-size:12px;padding:6px 12px;border-radius:16px;pointer-events:none}.dark .connectionWarning{background:#403522;color:#ffdda0}\n"] }]
        }], ctorParameters: function () {
        return [{ type: GtalkChatService }, { type: Assets }, { type: i0.ChangeDetectorRef }, { type: undefined, decorators: [{
                        type: Inject,
                        args: [GTALK_CHAT_CONFIG]
                    }] }];
    }, propDecorators: { theme: [{
                type: Input
            }], initialRoomId: [{
                type: Input
            }], target: [{
                type: Input
            }], roomChange: [{
                type: Output
            }], unreadCountChange: [{
                type: Output
            }], connectionChange: [{
                type: Output
            }], sessionEnded: [{
                type: Output
            }], retry: [{
                type: Output
            }], callRequest: [{
                type: Output
            }], back: [{
                type: HostListener,
                args: ['keydown.escape']
            }] } });

class GtalkChatNotificationsComponent {
    constructor(chat, host) {
        this.chat = chat;
        this.host = host;
        this.theme = 'system';
        this.open = false;
        this.fa = fa;
        this.labels = { direct: 'پیام خصوصی', mention: 'از شما نام برده شد', review: 'اعلان سازمان' };
        this.date = new Intl.DateTimeFormat('fa-IR', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
        });
    }
    title(item) {
        var _a;
        return (item.roomId && ((_a = this.chat.roomById(item.roomId)) === null || _a === void 0 ? void 0 : _a.name)) || this.labels[item.kind];
    }
    stamp(item) {
        return this.date.format(new Date(item.sentAt));
    }
    track(_, item) {
        return item.id;
    }
    toggle() {
        this.open = !this.open;
        if (this.open)
            void this.chat.refreshNotifications();
    }
    select(item) {
        if (this.chat.openNotification(item.id))
            this.close();
    }
    close() {
        var _a;
        this.open = false;
        (_a = this.trigger) === null || _a === void 0 ? void 0 : _a.nativeElement.focus();
    }
    outside(event) {
        if (this.open && !event.composedPath().includes(this.host.nativeElement))
            this.open = false;
    }
    dismiss() {
        if (this.open)
            this.close();
    }
}
GtalkChatNotificationsComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatNotificationsComponent, deps: [{ token: GtalkChatService }, { token: i0.ElementRef }], target: i0.ɵɵFactoryTarget.Component });
GtalkChatNotificationsComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: GtalkChatNotificationsComponent, selector: "gtalk-chat-notifications", inputs: { theme: "theme" }, host: { attributes: { "dir": "rtl", "lang": "fa" }, listeners: { "document:pointerdown": "outside($event)", "document:focusin": "outside($event)", "document:keydown.escape": "dismiss()" }, properties: { "attr.data-theme": "theme" } }, viewQueries: [{ propertyName: "trigger", first: true, predicate: ["trigger"], descendants: true }], ngImport: i0, template: "<ng-container *ngIf=\"chat.notifications$ | async as inbox\">\n  <ng-container *ngIf=\"inbox.available\">\n    <button\n      #trigger\n      type=\"button\"\n      class=\"trigger\"\n      [attr.aria-expanded]=\"open\"\n      [attr.aria-label]=\"'\u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627\u06CC \u0686\u062A\u060C '+fa(inbox.unread)+' \u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0646\u0634\u062F\u0647'\"\n      (click)=\"toggle()\"\n    >\n      <svg\n        viewBox=\"0 0 24 24\"\n        fill=\"none\"\n        stroke=\"currentColor\"\n        stroke-width=\"1.7\"\n        stroke-linecap=\"round\"\n        stroke-linejoin=\"round\"\n        aria-hidden=\"true\"\n      >\n        <path d=\"M18 9a6 6 0 0 0-12 0c0 6-2.5 6-2.5 8h17C20.5 15 18 15 18 9M10 20a2.5 2.5 0 0 0 4 0\" />\n      </svg>\n      <span *ngIf=\"inbox.unread\" class=\"badge\" dir=\"ltr\">{{inbox.unread > 99 ? '\u06F9\u06F9+' : fa(inbox.unread)}}</span>\n    </button>\n    <section *ngIf=\"open\" aria-label=\"\u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627\u06CC \u0686\u062A\" [attr.aria-busy]=\"inbox.busy\">\n      <div class=\"head\">\n        <strong>\u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627\u06CC \u0686\u062A</strong><small *ngIf=\"inbox.unread\">{{fa(inbox.unread)}} \u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0646\u0634\u062F\u0647</small>\n        <button type=\"button\" class=\"close\" aria-label=\"\u0628\u0633\u062A\u0646 \u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627\" (click)=\"close()\">\u00D7</button>\n      </div>\n      <div class=\"status\" *ngIf=\"inbox.error\" role=\"alert\">\n        \u062F\u0631\u06CC\u0627\u0641\u062A \u06CC\u0627 \u062B\u0628\u062A \u0627\u0639\u0644\u0627\u0646 \u0627\u0646\u062C\u0627\u0645 \u0646\u0634\u062F.\n        <button type=\"button\" (click)=\"chat.refreshNotifications()\">\u062A\u0644\u0627\u0634 \u062F\u0648\u0628\u0627\u0631\u0647</button>\n      </div>\n      <div class=\"status\" *ngIf=\"!inbox.error && !inbox.items.length\" role=\"status\">\n        {{inbox.busy ? '\u062F\u0631 \u062D\u0627\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A\u2026' : '\u0627\u0639\u0644\u0627\u0646\u06CC \u0646\u062F\u0627\u0631\u06CC\u062F.'}}\n      </div>\n      <div class=\"list\" *ngIf=\"inbox.items.length\">\n        <button\n          type=\"button\"\n          class=\"item\"\n          *ngFor=\"let item of inbox.items; trackBy:track\"\n          [class.fresh]=\"!item.seenAt\"\n          (click)=\"select(item)\"\n        >\n          <span class=\"icon\" aria-hidden=\"true\"\n            >{{item.kind === 'mention' ? '@' : item.kind === 'review' ? 'i' : '\u2026'}}</span\n          >\n          <span class=\"text\"\n            ><bdi>{{title(item)}}</bdi><small *ngIf=\"item.roomId\">{{labels[item.kind]}}</small></span\n          >\n          <time [attr.datetime]=\"item.sentAt\">{{stamp(item)}}</time>\n          <span *ngIf=\"!item.seenAt\" class=\"dot\" role=\"img\" aria-label=\"\u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0646\u0634\u062F\u0647\"></span>\n        </button>\n      </div>\n      <label\n        ><input\n          type=\"checkbox\"\n          [checked]=\"inbox.enabled\"\n          (change)=\"chat.setNotificationsEnabled($any($event.target).checked)\"\n          [disabled]=\"inbox.busy\"\n        />\n        \u062F\u0631\u06CC\u0627\u0641\u062A \u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627\u06CC \u062C\u062F\u06CC\u062F</label\n      >\n    </section>\n  </ng-container>\n</ng-container>\n", styles: [":host{position:relative;display:block;flex:none;font-family:var(--gtalk-font, inherit);font-size:13px;line-height:1.7;--bg: #fff;--fg: #1f334e;--accent: #245bc6;--line: #8595aa40;--shade: #568fe61a}:host([data-theme=\"dark\"]){--bg: #1d2b40;--fg: #e5eefa;--accent: #91bfff}@media (prefers-color-scheme: dark){:host([data-theme=\"system\"]){--bg: #1d2b40;--fg: #e5eefa;--accent: #91bfff}}*{box-sizing:border-box}button{color:inherit;background:transparent;border:0;cursor:pointer;font:inherit;border-radius:9px}button:hover,.trigger[aria-expanded=true]{background:var(--shade);color:var(--accent)}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}.trigger,.close,.icon,.badge{display:grid;place-items:center}.trigger{position:relative;width:34px;height:32px;border:1px solid var(--line)}svg{width:20px;height:20px}.badge{position:absolute;inset:-6px -6px auto auto;min-width:18px;height:18px;padding:0 3px;border-radius:20px;background:#d03750;color:#fff;font-size:10px;font-weight:700;line-height:1}section{position:absolute;top:calc(100% + 10px);left:0;display:flex;flex-direction:column;background:var(--bg);color:var(--fg);width:min(340px,calc(100vw - 24px));max-height:min(480px,75vh);border:1px solid var(--line);border-radius:16px;box-shadow:0 14px 44px #0f172a30;z-index:1100;overflow:hidden}.head,label,.item{display:flex;align-items:center;gap:8px;padding:12px 14px}.head{border-bottom:1px solid var(--line)}.close{margin-inline-start:auto;width:28px;height:28px;font-size:21px;line-height:1}.head small,.status button{color:var(--accent)}.list{padding:5px;overflow:auto;overscroll-behavior:contain}.item{width:100%;text-align:start;padding:10px;gap:10px}.fresh{background:var(--shade);font-weight:700}.icon{width:32px;height:32px;flex:none;background:var(--shade);border-radius:50%;color:var(--accent);font:700 17px sans-serif}.text{display:grid;min-width:0;flex:1}bdi{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}small,time,label{font-size:11px;font-weight:400}time,.text small{opacity:.76}.dot{width:7px;height:7px;flex:none;background:var(--accent);border-radius:50%}.status{padding:22px 10px;text-align:center}label{border-top:1px solid var(--line);cursor:pointer}input{accent-color:var(--accent);width:15px;height:15px}@media (max-width: 700px){section{position:fixed;inset:53px 12px auto;width:auto;max-height:calc(100dvh - 70px)}}\n"], dependencies: [{ kind: "directive", type: i2.NgForOf, selector: "[ngFor][ngForOf]", inputs: ["ngForOf", "ngForTrackBy", "ngForTemplate"] }, { kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "pipe", type: i2.AsyncPipe, name: "async" }], changeDetection: i0.ChangeDetectionStrategy.OnPush });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatNotificationsComponent, decorators: [{
            type: Component,
            args: [{ selector: 'gtalk-chat-notifications', changeDetection: ChangeDetectionStrategy.OnPush, host: { dir: 'rtl', lang: 'fa', '[attr.data-theme]': 'theme' }, template: "<ng-container *ngIf=\"chat.notifications$ | async as inbox\">\n  <ng-container *ngIf=\"inbox.available\">\n    <button\n      #trigger\n      type=\"button\"\n      class=\"trigger\"\n      [attr.aria-expanded]=\"open\"\n      [attr.aria-label]=\"'\u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627\u06CC \u0686\u062A\u060C '+fa(inbox.unread)+' \u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0646\u0634\u062F\u0647'\"\n      (click)=\"toggle()\"\n    >\n      <svg\n        viewBox=\"0 0 24 24\"\n        fill=\"none\"\n        stroke=\"currentColor\"\n        stroke-width=\"1.7\"\n        stroke-linecap=\"round\"\n        stroke-linejoin=\"round\"\n        aria-hidden=\"true\"\n      >\n        <path d=\"M18 9a6 6 0 0 0-12 0c0 6-2.5 6-2.5 8h17C20.5 15 18 15 18 9M10 20a2.5 2.5 0 0 0 4 0\" />\n      </svg>\n      <span *ngIf=\"inbox.unread\" class=\"badge\" dir=\"ltr\">{{inbox.unread > 99 ? '\u06F9\u06F9+' : fa(inbox.unread)}}</span>\n    </button>\n    <section *ngIf=\"open\" aria-label=\"\u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627\u06CC \u0686\u062A\" [attr.aria-busy]=\"inbox.busy\">\n      <div class=\"head\">\n        <strong>\u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627\u06CC \u0686\u062A</strong><small *ngIf=\"inbox.unread\">{{fa(inbox.unread)}} \u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0646\u0634\u062F\u0647</small>\n        <button type=\"button\" class=\"close\" aria-label=\"\u0628\u0633\u062A\u0646 \u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627\" (click)=\"close()\">\u00D7</button>\n      </div>\n      <div class=\"status\" *ngIf=\"inbox.error\" role=\"alert\">\n        \u062F\u0631\u06CC\u0627\u0641\u062A \u06CC\u0627 \u062B\u0628\u062A \u0627\u0639\u0644\u0627\u0646 \u0627\u0646\u062C\u0627\u0645 \u0646\u0634\u062F.\n        <button type=\"button\" (click)=\"chat.refreshNotifications()\">\u062A\u0644\u0627\u0634 \u062F\u0648\u0628\u0627\u0631\u0647</button>\n      </div>\n      <div class=\"status\" *ngIf=\"!inbox.error && !inbox.items.length\" role=\"status\">\n        {{inbox.busy ? '\u062F\u0631 \u062D\u0627\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A\u2026' : '\u0627\u0639\u0644\u0627\u0646\u06CC \u0646\u062F\u0627\u0631\u06CC\u062F.'}}\n      </div>\n      <div class=\"list\" *ngIf=\"inbox.items.length\">\n        <button\n          type=\"button\"\n          class=\"item\"\n          *ngFor=\"let item of inbox.items; trackBy:track\"\n          [class.fresh]=\"!item.seenAt\"\n          (click)=\"select(item)\"\n        >\n          <span class=\"icon\" aria-hidden=\"true\"\n            >{{item.kind === 'mention' ? '@' : item.kind === 'review' ? 'i' : '\u2026'}}</span\n          >\n          <span class=\"text\"\n            ><bdi>{{title(item)}}</bdi><small *ngIf=\"item.roomId\">{{labels[item.kind]}}</small></span\n          >\n          <time [attr.datetime]=\"item.sentAt\">{{stamp(item)}}</time>\n          <span *ngIf=\"!item.seenAt\" class=\"dot\" role=\"img\" aria-label=\"\u062E\u0648\u0627\u0646\u062F\u0647\u200C\u0646\u0634\u062F\u0647\"></span>\n        </button>\n      </div>\n      <label\n        ><input\n          type=\"checkbox\"\n          [checked]=\"inbox.enabled\"\n          (change)=\"chat.setNotificationsEnabled($any($event.target).checked)\"\n          [disabled]=\"inbox.busy\"\n        />\n        \u062F\u0631\u06CC\u0627\u0641\u062A \u0627\u0639\u0644\u0627\u0646\u200C\u0647\u0627\u06CC \u062C\u062F\u06CC\u062F</label\n      >\n    </section>\n  </ng-container>\n</ng-container>\n", styles: [":host{position:relative;display:block;flex:none;font-family:var(--gtalk-font, inherit);font-size:13px;line-height:1.7;--bg: #fff;--fg: #1f334e;--accent: #245bc6;--line: #8595aa40;--shade: #568fe61a}:host([data-theme=\"dark\"]){--bg: #1d2b40;--fg: #e5eefa;--accent: #91bfff}@media (prefers-color-scheme: dark){:host([data-theme=\"system\"]){--bg: #1d2b40;--fg: #e5eefa;--accent: #91bfff}}*{box-sizing:border-box}button{color:inherit;background:transparent;border:0;cursor:pointer;font:inherit;border-radius:9px}button:hover,.trigger[aria-expanded=true]{background:var(--shade);color:var(--accent)}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}.trigger,.close,.icon,.badge{display:grid;place-items:center}.trigger{position:relative;width:34px;height:32px;border:1px solid var(--line)}svg{width:20px;height:20px}.badge{position:absolute;inset:-6px -6px auto auto;min-width:18px;height:18px;padding:0 3px;border-radius:20px;background:#d03750;color:#fff;font-size:10px;font-weight:700;line-height:1}section{position:absolute;top:calc(100% + 10px);left:0;display:flex;flex-direction:column;background:var(--bg);color:var(--fg);width:min(340px,calc(100vw - 24px));max-height:min(480px,75vh);border:1px solid var(--line);border-radius:16px;box-shadow:0 14px 44px #0f172a30;z-index:1100;overflow:hidden}.head,label,.item{display:flex;align-items:center;gap:8px;padding:12px 14px}.head{border-bottom:1px solid var(--line)}.close{margin-inline-start:auto;width:28px;height:28px;font-size:21px;line-height:1}.head small,.status button{color:var(--accent)}.list{padding:5px;overflow:auto;overscroll-behavior:contain}.item{width:100%;text-align:start;padding:10px;gap:10px}.fresh{background:var(--shade);font-weight:700}.icon{width:32px;height:32px;flex:none;background:var(--shade);border-radius:50%;color:var(--accent);font:700 17px sans-serif}.text{display:grid;min-width:0;flex:1}bdi{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}small,time,label{font-size:11px;font-weight:400}time,.text small{opacity:.76}.dot{width:7px;height:7px;flex:none;background:var(--accent);border-radius:50%}.status{padding:22px 10px;text-align:center}label{border-top:1px solid var(--line);cursor:pointer}input{accent-color:var(--accent);width:15px;height:15px}@media (max-width: 700px){section{position:fixed;inset:53px 12px auto;width:auto;max-height:calc(100dvh - 70px)}}\n"] }]
        }], ctorParameters: function () { return [{ type: GtalkChatService }, { type: i0.ElementRef }]; }, propDecorators: { theme: [{
                type: Input
            }], trigger: [{
                type: ViewChild,
                args: ['trigger']
            }], outside: [{
                type: HostListener,
                args: ['document:pointerdown', ['$event']]
            }, {
                type: HostListener,
                args: ['document:focusin', ['$event']]
            }], dismiss: [{
                type: HostListener,
                args: ['document:keydown.escape']
            }] } });

class GtalkChatModule {
    static forRoot(config = {}) {
        return { ngModule: GtalkChatModule, providers: [{ provide: GTALK_CHAT_CONFIG, useValue: config }] };
    }
}
GtalkChatModule.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatModule, deps: [], target: i0.ɵɵFactoryTarget.NgModule });
GtalkChatModule.ɵmod = i0.ɵɵngDeclareNgModule({ minVersion: "14.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatModule, declarations: [GtalkChatComponent,
        GtalkChatNotificationsComponent,
        SidebarComponent,
        ThreadComponent,
        DetailsComponent,
        ComposerComponent,
        RecorderComponent,
        IconComponent,
        AvatarComponent,
        FocusDirective,
        DismissDirective,
        ContextDirective,
        PositionDirective,
        EmojiComponent,
        TextComponent,
        PickerComponent], imports: [CommonModule, FormsModule], exports: [GtalkChatComponent, GtalkChatNotificationsComponent] });
GtalkChatModule.ɵinj = i0.ɵɵngDeclareInjector({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatModule, imports: [CommonModule, FormsModule] });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatModule, decorators: [{
            type: NgModule,
            args: [{
                    imports: [CommonModule, FormsModule],
                    declarations: [
                        GtalkChatComponent,
                        GtalkChatNotificationsComponent,
                        SidebarComponent,
                        ThreadComponent,
                        DetailsComponent,
                        ComposerComponent,
                        RecorderComponent,
                        IconComponent,
                        AvatarComponent,
                        FocusDirective,
                        DismissDirective,
                        ContextDirective,
                        PositionDirective,
                        EmojiComponent,
                        TextComponent,
                        PickerComponent,
                    ],
                    exports: [GtalkChatComponent, GtalkChatNotificationsComponent],
                }]
        }] });

/**
 * Generated bundle index. Do not edit.
 */

export { GTALK_CHAT_CONFIG, GtalkChatComponent, GtalkChatModule, GtalkChatNotificationsComponent, GtalkChatService };


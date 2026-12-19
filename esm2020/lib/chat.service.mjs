import { Inject, Injectable } from '@angular/core';
import { GTALK_CHAT_CONFIG } from './chat.models';
import { emptyInbox } from './live-inbox';
import { LiveChat } from './live-chat';
import { BehaviorSubject, Subject } from 'rxjs';
import * as i0 from "@angular/core";
import * as i1 from "./emoji";
/** One chat session per Angular injector. The server authorizes every live operation. */
export class GtalkChatService {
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
    async connectLive(context = {}, initialRoomId) {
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
                        this.zone.run(() => this.emit({ ...this.view, connection }, false));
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
                    if (active() && this.drafts.get(room.id)?.replyTo === id)
                        this.drafts.get(room.id).replyTo = undefined;
                },
            });
            this.live = client;
            const session = await client.start(context);
            if (!active())
                return false;
            const room = typeof initialRoomId === 'string' ? session.rooms.find((r) => r.id === initialRoomId) || null : null;
            this.zone.run(() => this.emit({ session, room, connection: 'loading', unread: 0 }));
            if (active())
                client.select(this.view.room || undefined);
            if (active() && initialRoomId && typeof initialRoomId !== 'string')
                await this.openTarget(initialRoomId);
            return active();
        }
        catch {
            if (!client || active())
                this.zone.run(() => this.disconnect('offline'));
            return false;
        }
    }
    typing(room, active) {
        this.live?.typing(room, active);
    }
    fetchFiles(room, older = false) {
        return this.allowed(room) ? this.live?.files(room, older) : undefined;
    }
    fetchMembers(room) {
        return this.allowed(room) ? this.live?.members(room, room.nextMember) : undefined;
    }
    fetchPage(room, around, direction) {
        return this.allowed(room) ? this.live?.page(room, around, direction) : undefined;
    }
    search(room, term, cursor) {
        return this.allowed(room) ? this.live?.search(room, term, cursor) : undefined;
    }
    refreshNotifications() {
        return this.live?.inbox.refresh();
    }
    setNotificationsEnabled(enabled) {
        return this.live?.inbox.setEnabled(enabled);
    }
    markNotificationRead(id) {
        return this.live?.inbox.read(id);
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
        return this.session?.self.id;
    }
    /** Replacing a session discards previous messages, drafts, selections and temporary files. */
    connect(session, initialRoomId) {
        this.clear();
        const data = {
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
        this.navigation++;
        this.live?.close();
        this.live = undefined;
        this.inbox.next(emptyInbox());
        this.resources.forEach((url) => URL.revokeObjectURL(url));
        this.resources.clear();
        this.drafts.clear();
        this.members = new Map();
    }
    emit(view = this.view, recount = true) {
        const unread = recount
            ? view.session?.rooms.reduce((sum, r) => sum + (r.archived || r.muted ? 0 : r.unread || 0), 0) || 0
            : view.unread;
        this.state.next({ ...view, unread });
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
        return this.person(id)?.name || 'کاربر';
    }
    notify(message) {
        this.actions.next(message);
    }
    async openTarget(target) {
        const session = this.session;
        const live = this.live;
        const request = ++this.navigation;
        if (!session || (target.organizationId !== undefined && target.organizationId !== session.organizationId))
            return false;
        if (target.kind === 'room')
            return this.openConversation(target.roomId, target.messageId);
        if (!live || !target.externalId)
            return false;
        const id = await live.resolve(target.kind, target.externalId);
        if (request !== this.navigation || session !== this.session || !id || this.roomById(id)?.kind !== target.kind)
            return false;
        return this.openConversation(id, target.messageId);
    }
    openConversation(id, messageId) {
        this.navigation++;
        const room = this.roomById(id);
        if (!room)
            return false;
        room.focusMessage = messageId;
        this.emit({ ...this.view, room }, false);
        this.live?.select(room);
        return true;
    }
    closeConversation() {
        this.navigation++;
        if (!this.view.room)
            return;
        this.emit({ ...this.view, room: null }, false);
        this.live?.select();
    }
    openContact(memberId) {
        if (memberId === this.selfId || !this.members.has(memberId))
            return false;
        const direct = this.directRoom(memberId);
        if (direct)
            return this.openConversation(direct.id);
        if (!this.session?.capabilities?.createRooms)
            return false;
        const person = this.person(memberId);
        if (!person)
            return false;
        return this.createRoom('direct', person.name, [memberId]);
    }
    createRoom(kind, name, ids) {
        const session = this.session;
        if (!session?.capabilities?.createRooms ||
            !name.trim() ||
            !ids.length ||
            ids.some((id) => !this.members.has(id)))
            return false;
        const person = this.person(ids[0]);
        const room = {
            ...(kind === 'direct' ? person : { tone: 'teal' }),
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
        return this.allowed(room) ? this.drafts.get(room.id)?.text : undefined;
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
        room.messages.push({ ...data, id: crypto.randomUUID(), sentAt: Date.now(), sender: session.self.id });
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
        if (!this.allowed(room) || room.readOnly || m.sender !== this.selfId || !room.messages.includes(m))
            return;
        if (this.live)
            return void this.live.action(room, m, 'delete');
        room.messages.splice(room.messages.indexOf(m), 1);
        if (this.draft(room).replyTo === m.id)
            this.draft(room).replyTo = undefined;
        for (const f of m.attachments || []) {
            if (this.resources.has(f.url) &&
                !this.session?.rooms.some((r) => r.messages.some((msg) => msg.attachments?.some((a) => a.url === f.url)))) {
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
        message.reactions = { ...reactions };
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
GtalkChatService.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatService, deps: [{ token: GTALK_CHAT_CONFIG }, { token: i1.EmojiAssets }, { token: i0.NgZone }], target: i0.ɵɵFactoryTarget.Injectable });
GtalkChatService.ɵprov = i0.ɵɵngDeclareInjectable({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatService, providedIn: 'root' });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatService, decorators: [{
            type: Injectable,
            args: [{ providedIn: 'root' }]
        }], ctorParameters: function () { return [{ type: undefined, decorators: [{
                    type: Inject,
                    args: [GTALK_CHAT_CONFIG]
                }] }, { type: i1.EmojiAssets }, { type: i0.NgZone }]; } });
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiY2hhdC5zZXJ2aWNlLmpzIiwic291cmNlUm9vdCI6IiIsInNvdXJjZXMiOlsiLi4vLi4vLi4vLi4vcHJvamVjdHMvY2hhdC9zcmMvbGliL2NoYXQuc2VydmljZS50cyJdLCJuYW1lcyI6W10sIm1hcHBpbmdzIjoiQUFBQSxPQUFPLEVBQUUsTUFBTSxFQUFFLFVBQVUsRUFBcUIsTUFBTSxlQUFlLENBQUM7QUFDdEUsT0FBTyxFQUFFLGlCQUFpQixFQUFtQixNQUFNLGVBQWUsQ0FBQztBQUVuRSxPQUFPLEVBQUUsVUFBVSxFQUFFLE1BQU0sY0FBYyxDQUFDO0FBQzFDLE9BQU8sRUFBRSxRQUFRLEVBQUUsTUFBTSxhQUFhLENBQUM7QUFFdkMsT0FBTyxFQUFFLGVBQWUsRUFBRSxPQUFPLEVBQUUsTUFBTSxNQUFNLENBQUM7OztBQWNoRCx5RkFBeUY7QUFFekYsTUFBTSxPQUFPLGdCQUFnQjtJQUMzQixZQUNxQyxNQUF1QixFQUNsRCxLQUFrQixFQUNsQixJQUFZO1FBRmUsV0FBTSxHQUFOLE1BQU0sQ0FBaUI7UUFDbEQsVUFBSyxHQUFMLEtBQUssQ0FBYTtRQUNsQixTQUFJLEdBQUosSUFBSSxDQUFRO1FBR2QsZUFBVSxHQUFHLENBQUMsQ0FBQztRQWtFZixVQUFLLEdBQUcsSUFBSSxlQUFlLENBQVcsRUFBRSxVQUFVLEVBQUUsT0FBTyxFQUFFLE9BQU8sRUFBRSxJQUFJLEVBQUUsSUFBSSxFQUFFLElBQUksRUFBRSxNQUFNLEVBQUUsQ0FBQyxFQUFFLENBQUMsQ0FBQztRQUNyRyxXQUFNLEdBQUcsSUFBSSxHQUFHLEVBQWlCLENBQUM7UUFDbEMsY0FBUyxHQUFHLElBQUksR0FBRyxFQUFVLENBQUM7UUFDOUIsWUFBTyxHQUFHLElBQUksR0FBRyxFQUFzQixDQUFDO1FBQ3hDLFVBQUssR0FBRyxJQUFJLGVBQWUsQ0FBd0IsVUFBVSxFQUFFLENBQUMsQ0FBQztRQUNoRSxtQkFBYyxHQUFHLElBQUksQ0FBQyxLQUFLLENBQUMsWUFBWSxFQUFFLENBQUM7UUF5QjVDLFlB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QVU7bUJBQUMsRUFBRSxVQUFVLEVBQUUsTUFBTSxFQUFFOzswQkFHN0IsTUFBTTsyQkFBQyxpQkFBaUIiLCJzb3VyY2VzQ29udGVudCI6WyJpbXBvcnQgeyBJbmplY3QsIEluamVjdGFibGUsIE5nWm9uZSwgT25EZXN0cm95IH0gZnJvbSAnQGFuZ3VsYXIvY29yZSc7XG5pbXBvcnQgeyBHVEFMS19DSEFUX0NPTkZJRywgR3RhbGtDaGF0Q29uZmlnIH0gZnJvbSAnLi9jaGF0Lm1vZGVscyc7XG5pbXBvcnQgeyBDaGF0Tm90aWZpY2F0aW9uU3RhdGUgfSBmcm9tICcuL2NoYXQubW9kZWxzJztcbmltcG9ydCB7IGVtcHR5SW5ib3ggfSBmcm9tICcuL2xpdmUtaW5ib3gnO1xuaW1wb3J0IHsgTGl2ZUNoYXQgfSBmcm9tICcuL2xpdmUtY2hhdCc7XG5pbXBvcnQgeyBFbW9qaUFzc2V0cyB9IGZyb20gJy4vZW1vamknO1xuaW1wb3J0IHsgQmVoYXZpb3JTdWJqZWN0LCBTdWJqZWN0IH0gZnJvbSAncnhqcyc7XG5pbXBvcnQgeyBDaGF0Q29ubmVjdGlvbiwgQ2hhdE1lc3NhZ2UsIENoYXRQZXJzb24sIENoYXRSb29tLCBDaGF0U2Vzc2lvbiwgQ2hhdFRhcmdldCwgUHJlc2VuY2UgfSBmcm9tICcuL2NoYXQubW9kZWxzJztcblxuZXhwb3J0IGludGVyZmFjZSBEcmFmdCB7XG4gIHRleHQ6IHN0cmluZztcbiAgcmVwbHlUbz86IHN0cmluZztcbn1cbmV4cG9ydCBpbnRlcmZhY2UgQ2hhdFZpZXcge1xuICBjb25uZWN0aW9uOiBDaGF0Q29ubmVjdGlvbjtcbiAgc2Vzc2lvbjogQ2hhdFNlc3Npb24gfCBudWxsO1xuICByb29tOiBDaGF0Um9vbSB8IG51bGw7XG4gIHVucmVhZDogbnVtYmVyO1xufVxuXG4vKiogT25lIGNoYXQgc2Vzc2lvbiBwZXIgQW5ndWxhciBpbmplY3Rvci4gVGhlIHNlcnZlciBhdXRob3JpemVzIGV2ZXJ5IGxpdmUgb3BlcmF0aW9uLiAqL1xuQEluamVjdGFibGUoeyBwcm92aWRlZEluOiAncm9vdCcgfSlcbmV4cG9ydCBjbGFzcyBHdGFsa0NoYXRTZXJ2aWNlIGltcGxlbWVudHMgT25EZXN0cm95IHtcbiAgY29uc3RydWN0b3IoXG4gICAgQEluamVjdChHVEFMS19DSEFUX0NPTkZJRykgcHJpdmF0ZSBjb25maWc6IEd0YWxrQ2hhdENvbmZpZyxcbiAgICBwcml2YXRlIGVtb2ppOiBFbW9qaUFzc2V0cyxcbiAgICBwcml2YXRlIHpvbmU6IE5nWm9uZVxuICApIHt9XG4gIHByaXZhdGUgbGl2ZT86IExpdmVDaGF0O1xuICBwcml2YXRlIG5hdmlnYXRpb24gPSAwO1xuICBnZXQgb25saW5lTW9kZSgpIHtcbiAgICByZXR1cm4gISF0aGlzLmxpdmU7XG4gIH1cbiAgLyoqIFByb2R1Y3Rpb24gaG9zdHMgZGVyaXZlIGlkZW50aXR5IGZyb20gdGhlaXIgYXV0aGVudGljYXRlZCB1c2VyLiBDb250ZXh0IGlzIG9ubHkgYSBzZWxlY3Rpb24gaGludC4gKi9cbiAgYXN5bmMgY29ubmVjdExpdmUoY29udGV4dDogUmVjb3JkPHN0cmluZywgc3RyaW5nPiA9IHt9LCBpbml0aWFsUm9vbUlkPzogc3RyaW5nIHwgQ2hhdFRhcmdldCkge1xuICAgIHRoaXMuZGlzY29ubmVjdCgnbG9hZGluZycpO1xuICAgIGxldCBjbGllbnQ6IExpdmVDaGF0IHwgdW5kZWZpbmVkO1xuICAgIGNvbnN0IGFjdGl2ZSA9ICgpID0+ICEhY2xpZW50ICYmIGNsaWVudCA9PT0gdGhpcy5saXZlO1xuICAgIHRyeSB7XG4gICAgICBjbGllbnQgPSBuZXcgTGl2ZUNoYXQodGhpcy5jb25maWcuYXBpQmFzZVVybCB8fCAnL2FwaS9jaGF0JywgdGhpcy5tZW1iZXJzLCB0aGlzLmVtb2ppLCB7XG4gICAgICAgIGVtaXQ6ICh1bnJlYWRDaGFuZ2VkKSA9PiB7XG4gICAgICAgICAgaWYgKGFjdGl2ZSgpICYmIHRoaXMuc2Vzc2lvbikgdGhpcy56b25lLnJ1bigoKSA9PiB0aGlzLmVtaXQodGhpcy52aWV3LCAhIXVucmVhZENoYW5nZWQpKTtcbiAgICAgICAgfSxcbiAgICAgICAgY29ubmVjdGVkOiAocmVhZHkpID0+IHtcbiAgICAgICAgICBjb25zdCBjb25uZWN0aW9uID0gcmVhZHkgPyAncmVhZHknIDogJ29mZmxpbmUnO1xuICAgICAgICAgIGlmIChhY3RpdmUoKSAmJiB0aGlzLnZpZXcuY29ubmVjdGlvbiAhPT0gY29ubmVjdGlvbilcbiAgICAgICAgICAgIHRoaXMuem9uZS5ydW4oKCkgPT4gdGhpcy5lbWl0KHsgLi4udGhpcy52aWV3LCBjb25uZWN0aW9uIH0sIGZhbHNlKSk7XG4gICAgICAgIH0sXG4gICAgICAgIG5vdGljZTogKG1lc3NhZ2UpID0+IHtcbiAgICAgICAgICBpZiAoYWN0aXZlKCkpIHRoaXMuem9uZS5ydW4oKCkgPT4gdGhpcy5ub3RpZnkobWVzc2FnZSkpO1xuICAgICAgICB9LFxuICAgICAgICBpbmJveDogKHN0YXRlKSA9PiB7XG4gICAgICAgICAgaWYgKGFjdGl2ZSgpKSB0aGlzLnpvbmUucnVuKCgpID0+IHRoaXMuaW5ib3gubmV4dChzdGF0ZSkpO1xuICAgICAgICB9LFxuICAgICAgICByZXZva2VkOiAoKSA9PiB7XG4gICAgICAgICAgaWYgKGFjdGl2ZSgpKSB0aGlzLnpvbmUucnVuKCgpID0+IHRoaXMuZGlzY29ubmVjdCgnb2ZmbGluZScpKTtcbiAgICAgICAgfSxcbiAgICAgICAgcmVtb3ZlZDogKCkgPT4ge1xuICAgICAgICAgIGlmIChhY3RpdmUoKSkgdGhpcy56b25lLnJ1bigoKSA9PiB0aGlzLmNsb3NlQ29udmVyc2F0aW9uKCkpO1xuICAgICAgICB9LFxuICAgICAgICBmb3JnZXQ6IChyb29tKSA9PiB7XG4gICAgICAgICAgaWYgKGFjdGl2ZSgpKSB0aGlzLmRyYWZ0cy5kZWxldGUocm9vbS5pZCk7XG4gICAgICAgIH0sXG4gICAgICAgIGRlbGV0ZWQ6IChyb29tLCBpZCkgPT4ge1xuICAgICAgICAgIGlmIChhY3RpdmUoKSAmJiB0aGlzLmRyYWZ0cy5nZXQocm9vbS5pZCk/LnJlcGx5VG8gPT09IGlkKSB0aGlzLmRyYWZ0cy5nZXQocm9vbS5pZCkhLnJlcGx5VG8gPSB1bmRlZmluZWQ7XG4gICAgICAgIH0sXG4gICAgICB9KTtcbiAgICAgIHRoaXMubGl2ZSA9IGNsaWVudDtcbiAgICAgIGNvbnN0IHNlc3Npb24gPSBhd2FpdCBjbGllbnQuc3RhcnQoY29udGV4dCk7XG4gICAgICBpZiAoIWFjdGl2ZSgpKSByZXR1cm4gZmFsc2U7XG4gICAgICBjb25zdCByb29tID0gdHlwZW9mIGluaXRpYWxSb29tSWQgPT09ICdzdHJpbmcnID8gc2Vzc2lvbi5yb29tcy5maW5kKChyKSA9PiByLmlkID09PSBpbml0aWFsUm9vbUlkKSB8fCBudWxsIDogbnVsbDtcbiAgICAgIHRoaXMuem9uZS5ydW4oKCkgPT4gdGhpcy5lbWl0KHsgc2Vzc2lvbiwgcm9vbSwgY29ubmVjdGlvbjogJ2xvYWRpbmcnLCB1bnJlYWQ6IDAgfSkpO1xuICAgICAgaWYgKGFjdGl2ZSgpKSBjbGllbnQuc2VsZWN0KHRoaXMudmlldy5yb29tIHx8IHVuZGVmaW5lZCk7XG4gICAgICBpZiAoYWN0aXZlKCkgJiYgaW5pdGlhbFJvb21JZCAmJiB0eXBlb2YgaW5pdGlhbFJvb21JZCAhPT0gJ3N0cmluZycpIGF3YWl0IHRoaXMub3BlblRhcmdldChpbml0aWFsUm9vbUlkKTtcbiAgICAgIHJldHVybiBhY3RpdmUoKTtcbiAgICB9IGNhdGNoIHtcbiAgICAgIGlmICghY2xpZW50IHx8IGFjdGl2ZSgpKSB0aGlzLnpvbmUucnVuKCgpID0+IHRoaXMuZGlzY29ubmVjdCgnb2ZmbGluZScpKTtcbiAgICAgIHJldHVybiBmYWxzZTtcbiAgICB9XG4gIH1cbiAgdHlwaW5nKHJvb206IENoYXRSb29tLCBhY3RpdmU6IGJvb2xlYW4pIHtcbiAgICB0aGlzLmxpdmU/LnR5cGluZyhyb29tLCBhY3RpdmUpO1xuICB9XG4gIGZldGNoRmlsZXMocm9vbTogQ2hhdFJvb20sIG9sZGVyID0gZmFsc2UpIHtcbiAgICByZXR1cm4gdGhpcy5hbGxvd2VkKHJvb20pID8gdGhpcy5saXZlPy5maWxlcyhyb29tLCBvbGRlcikgOiB1bmRlZmluZWQ7XG4gIH1cbiAgZmV0Y2hNZW1iZXJzKHJvb206IENoYXRSb29tKSB7XG4gICAgcmV0dXJuIHRoaXMuYWxsb3dlZChyb29tKSA/IHRoaXMubGl2ZT8ubWVtYmVycyhyb29tLCByb29tLm5leHRNZW1iZXIpIDogdW5kZWZpbmVkO1xuICB9XG4gIGZldGNoUGFnZShyb29tOiBDaGF0Um9vbSwgYXJvdW5kPzogc3RyaW5nLCBkaXJlY3Rpb24/OiAnb2xkZXInIHwgJ25ld2VyJyB8ICdsYXRlc3QnKSB7XG4gICAgcmV0dXJuIHRoaXMuYWxsb3dlZChyb29tKSA/IHRoaXMubGl2ZT8ucGFnZShyb29tLCBhcm91bmQsIGRpcmVjdGlvbikgOiB1bmRlZmluZWQ7XG4gIH1cbiAgc2VhcmNoKHJvb206IENoYXRSb29tLCB0ZXJtOiBzdHJpbmcsIGN1cnNvcj86IHN0cmluZykge1xuICAgIHJldHVybiB0aGlzLmFsbG93ZWQocm9vbSkgPyB0aGlzLmxpdmU/LnNlYXJjaChyb29tLCB0ZXJtLCBjdXJzb3IpIDogdW5kZWZpbmVkO1xuICB9XG4gIHByaXZhdGUgc3RhdGUgPSBuZXcgQmVoYXZpb3JTdWJqZWN0PENoYXRWaWV3Pih7IGNvbm5lY3Rpb246ICdlbmRlZCcsIHNlc3Npb246IG51bGwsIHJvb206IG51bGwsIHVucmVhZDogMCB9KTtcbiAgcHJpdmF0ZSBkcmFmdHMgPSBuZXcgTWFwPHN0cmluZywgRHJhZnQ+KCk7XG4gIHByaXZhdGUgcmVzb3VyY2VzID0gbmV3IFNldDxzdHJpbmc+KCk7XG4gIHByaXZhdGUgbWVtYmVycyA9IG5ldyBNYXA8c3RyaW5nLCBDaGF0UGVyc29uPigpO1xuICBwcml2YXRlIGluYm94ID0gbmV3IEJlaGF2aW9yU3ViamVjdDxDaGF0Tm90aWZpY2F0aW9uU3RhdGU+KGVtcHR5SW5ib3goKSk7XG4gIHJlYWRvbmx5IG5vdGlmaWNhdGlvbnMkID0gdGhpcy5pbmJveC5hc09ic2VydmFibGUoKTtcbiAgcmVmcmVzaE5vdGlmaWNhdGlvbnMoKSB7XG4gICAgcmV0dXJuIHRoaXMubGl2ZT8uaW5ib3gucmVmcmVzaCgpO1xuICB9XG4gIHNldE5vdGlmaWNhdGlvbnNFbmFibGVkKGVuYWJsZWQ6IGJvb2xlYW4pIHtcbiAgICByZXR1cm4gdGhpcy5saXZlPy5pbmJveC5zZXRFbmFibGVkKGVuYWJsZWQpO1xuICB9XG4gIG1hcmtOb3RpZmljYXRpb25SZWFkKGlkOiBzdHJpbmcpIHtcbiAgICByZXR1cm4gdGhpcy5saXZlPy5pbmJveC5yZWFkKGlkKTtcbiAgfVxuICBvcGVuTm90aWZpY2F0aW9uKGlkOiBzdHJpbmcpIHtcbiAgICBjb25zdCBpdGVtID0gdGhpcy5pbmJveC52YWx1ZS5pdGVtcy5maW5kKChuKSA9PiBuLmlkID09PSBpZCk7XG4gICAgaWYgKCFpdGVtIHx8ICF0aGlzLmxpdmUgfHwgIXRoaXMuc2Vzc2lvbikgcmV0dXJuIGZhbHNlO1xuICAgIGlmIChpdGVtLnJvb21JZCkge1xuICAgICAgY29uc3Qgcm9vbSA9IHRoaXMucm9vbUJ5SWQoaXRlbS5yb29tSWQpO1xuICAgICAgaWYgKCFyb29tKSB7XG4gICAgICAgIHRoaXMubm90aWZ5KCfar9mB2KrigIzZiNqv2Ygg2K/YsSDYr9iz2KrYsdizINmG24zYs9iqLicpO1xuICAgICAgICB0aGlzLnJlZnJlc2hOb3RpZmljYXRpb25zKCk7XG4gICAgICAgIHJldHVybiBmYWxzZTtcbiAgICAgIH1cbiAgICAgIHRoaXMub3BlbkNvbnZlcnNhdGlvbihyb29tLmlkLCBpdGVtLm1lc3NhZ2VJZCB8fCB1bmRlZmluZWQpO1xuICAgIH1cbiAgICB2b2lkIHRoaXMubWFya05vdGlmaWNhdGlvblJlYWQoaWQpO1xuICAgIHJldHVybiB0cnVlO1xuICB9XG4gIHByaXZhdGUgYWN0aW9ucyA9IG5ldyBTdWJqZWN0PHN0cmluZz4oKTtcbiAgcmVhZG9ubHkgdmlldyQgPSB0aGlzLnN0YXRlLmFzT2JzZXJ2YWJsZSgpO1xuICByZWFkb25seSBub3RpY2VzJCA9IHRoaXMuYWN0aW9ucy5hc09ic2VydmFibGUoKTtcbiAgZ2V0IHZpZXcoKSB7XG4gICAgcmV0dXJuIHRoaXMuc3RhdGUudmFsdWU7XG4gIH1cbiAgZ2V0IHNlc3Npb24oKSB7XG4gICAgcmV0dXJuIHRoaXMudmlldy5zZXNzaW9uO1xuICB9XG4gIGdldCBzZWxmSWQoKSB7XG4gICAgcmV0dXJuIHRoaXMuc2Vzc2lvbj8uc2VsZi5pZDtcbiAgfVxuXG4gIC8qKiBSZXBsYWNpbmcgYSBzZXNzaW9uIGRpc2NhcmRzIHByZXZpb3VzIG1lc3NhZ2VzLCBkcmFmdHMsIHNlbGVjdGlvbnMgYW5kIHRlbXBvcmFyeSBmaWxlcy4gKi9cbiAgY29ubmVjdChzZXNzaW9uOiBDaGF0U2Vzc2lvbiwgaW5pdGlhbFJvb21JZD86IHN0cmluZykge1xuICAgIHRoaXMuY2xlYXIoKTtcbiAgICBjb25zdCBkYXRhOiBDaGF0U2Vzc2lvbiA9IHtcbiAgICAgIC4uLnNlc3Npb24sXG4gICAgICBzZWxmOiB7IC4uLnNlc3Npb24uc2VsZiB9LFxuICAgICAgY29udGFjdHM6IHNlc3Npb24uY29udGFjdHMubWFwKChjKSA9PiAoeyAuLi5jIH0pKSxcbiAgICAgIHJvb21zOiBzZXNzaW9uLnJvb21zLm1hcCgocm9vbSkgPT4gKHtcbiAgICAgICAgLi4ucm9vbSxcbiAgICAgICAgbWVtYmVyczogWy4uLnJvb20ubWVtYmVyc10sXG4gICAgICAgIG1lc3NhZ2VzOiByb29tLm1lc3NhZ2VzLm1hcCgobSkgPT4gKHtcbiAgICAgICAgICAuLi5tLFxuICAgICAgICAgIGF0dGFjaG1lbnRzOiBtLmF0dGFjaG1lbnRzPy5tYXAoKGEpID0+ICh7IC4uLmEgfSkpLFxuICAgICAgICAgIHJlYWN0aW9uczogT2JqZWN0LmZyb21FbnRyaWVzKE9iamVjdC5lbnRyaWVzKG0ucmVhY3Rpb25zIHx8IHt9KS5tYXAoKFtlbW9qaSwgaWRzXSkgPT4gW2Vtb2ppLCBbLi4uaWRzXV0pKSxcbiAgICAgICAgfSkpLFxuICAgICAgfSkpLFxuICAgIH07XG4gICAgZm9yIChjb25zdCBtZW1iZXIgb2YgW2RhdGEuc2VsZiwgLi4uZGF0YS5jb250YWN0c10pIHRoaXMubWVtYmVycy5zZXQobWVtYmVyLmlkLCBtZW1iZXIpO1xuICAgIHRoaXMuZW1pdCh7XG4gICAgICBzZXNzaW9uOiBkYXRhLFxuICAgICAgcm9vbTogZGF0YS5yb29tcy5maW5kKChyKSA9PiByLmlkID09PSBpbml0aWFsUm9vbUlkKSB8fCBudWxsLFxuICAgICAgY29ubmVjdGlvbjogJ3JlYWR5JyxcbiAgICAgIHVucmVhZDogMCxcbiAgICB9KTtcbiAgfVxuXG4gIGRpc2Nvbm5lY3QocmVhc29uOiBFeGNsdWRlPENoYXRDb25uZWN0aW9uLCAncmVhZHknPiA9ICdlbmRlZCcpIHtcbiAgICB0aGlzLmNsZWFyKCk7XG4gICAgdGhpcy5zdGF0ZS5uZXh0KHsgc2Vzc2lvbjogbnVsbCwgcm9vbTogbnVsbCwgY29ubmVjdGlvbjogcmVhc29uLCB1bnJlYWQ6IDAgfSk7XG4gIH1cbiAgcHJpdmF0ZSBjbGVhcigpIHtcbiAgICB0aGlzLm5hdmlnYXRpb24rKztcbiAgICB0aGlzLmxpdmU/LmNsb3NlKCk7XG4gICAgdGhpcy5saXZlID0gdW5kZWZpbmVkO1xuICAgIHRoaXMuaW5ib3gubmV4dChlbXB0eUluYm94KCkpO1xuICAgIHRoaXMucmVzb3VyY2VzLmZvckVhY2goKHVybCkgPT4gVVJMLnJldm9rZU9iamVjdFVSTCh1cmwpKTtcbiAgICB0aGlzLnJlc291cmNlcy5jbGVhcigpO1xuICAgIHRoaXMuZHJhZnRzLmNsZWFyKCk7XG4gICAgdGhpcy5tZW1iZXJzID0gbmV3IE1hcCgpO1xuICB9XG4gIHByaXZhdGUgZW1pdCh2aWV3ID0gdGhpcy52aWV3LCByZWNvdW50ID0gdHJ1ZSkge1xuICAgIGNvbnN0IHVucmVhZCA9IHJlY291bnRcbiAgICAgID8gdmlldy5zZXNzaW9uPy5yb29tcy5yZWR1Y2UoKHN1bSwgcikgPT4gc3VtICsgKHIuYXJjaGl2ZWQgfHwgci5tdXRlZCA/IDAgOiByLnVucmVhZCB8fCAwKSwgMCkgfHwgMFxuICAgICAgOiB2aWV3LnVucmVhZDtcbiAgICB0aGlzLnN0YXRlLm5leHQoeyAuLi52aWV3LCB1bnJlYWQgfSk7XG4gIH1cbiAgcHJpdmF0ZSBhbGxvd2VkKHJvb206IENoYXRSb29tKSB7XG4gICAgcmV0dXJuIHRoaXMucm9vbUJ5SWQocm9vbS5pZCkgPT09IHJvb207XG4gIH1cbiAgcm9vbUJ5SWQoaWQ6IHN0cmluZykge1xuICAgIGlmICghdGhpcy5zZXNzaW9uKSByZXR1cm4gdW5kZWZpbmVkO1xuICAgIHJldHVybiB0aGlzLmxpdmUgPyB0aGlzLmxpdmUucm9vbUJ5SWQoaWQpIDogdGhpcy5zZXNzaW9uLnJvb21zLmZpbmQociA9PiByLmlkID09PSBpZCk7XG4gIH1cbiAgZGlyZWN0Um9vbShpZDogc3RyaW5nKSB7XG4gICAgaWYgKCF0aGlzLnNlc3Npb24pIHJldHVybiB1bmRlZmluZWQ7XG4gICAgcmV0dXJuIHRoaXMubGl2ZSA/IHRoaXMubGl2ZS5kaXJlY3RSb29tKGlkKSA6IHRoaXMuc2Vzc2lvbi5yb29tcy5maW5kKHIgPT4gci5raW5kID09PSAnZGlyZWN0JyAmJiByLm1lbWJlcnMuaW5jbHVkZXMoaWQpKTtcbiAgfVxuICBwZXJzb24oaWQ6IHN0cmluZykge1xuICAgIHJldHVybiB0aGlzLm1lbWJlcnMuZ2V0KGlkKTtcbiAgfVxuICBuYW1lKGlkOiBzdHJpbmcpIHtcbiAgICByZXR1cm4gdGhpcy5wZXJzb24oaWQpPy5uYW1lIHx8ICfaqdin2LHYqNixJztcbiAgfVxuICBub3RpZnkobWVzc2FnZTogc3RyaW5nKSB7XG4gICAgdGhpcy5hY3Rpb25zLm5leHQobWVzc2FnZSk7XG4gIH1cbiAgYXN5bmMgb3BlblRhcmdldCh0YXJnZXQ6IENoYXRUYXJnZXQpOiBQcm9taXNlPGJvb2xlYW4+IHtcbiAgICBjb25zdCBzZXNzaW9uID0gdGhpcy5zZXNzaW9uO1xuICAgIGNvbnN0IGxpdmUgPSB0aGlzLmxpdmU7XG4gICAgY29uc3QgcmVxdWVzdCA9ICsrdGhpcy5uYXZpZ2F0aW9uO1xuICAgIGlmICghc2Vzc2lvbiB8fCAodGFyZ2V0Lm9yZ2FuaXphdGlvbklkICE9PSB1bmRlZmluZWQgJiYgdGFyZ2V0Lm9yZ2FuaXphdGlvbklkICE9PSBzZXNzaW9uLm9yZ2FuaXphdGlvbklkKSkgcmV0dXJuIGZhbHNlO1xuICAgIGlmICh0YXJnZXQua2luZCA9PT0gJ3Jvb20nKSByZXR1cm4gdGhpcy5vcGVuQ29udmVyc2F0aW9uKHRhcmdldC5yb29tSWQsIHRhcmdldC5tZXNzYWdlSWQpO1xuICAgIGlmICghbGl2ZSB8fCAhdGFyZ2V0LmV4dGVybmFsSWQpIHJldHVybiBmYWxzZTtcbiAgICBjb25zdCBpZCA9IGF3YWl0IGxpdmUucmVzb2x2ZSh0YXJnZXQua2luZCwgdGFyZ2V0LmV4dGVybmFsSWQpO1xuICAgIGlmIChyZXF1ZXN0ICE9PSB0aGlzLm5hdmlnYXRpb24gfHwgc2Vzc2lvbiAhPT0gdGhpcy5zZXNzaW9uIHx8ICFpZCB8fCB0aGlzLnJvb21CeUlkKGlkKT8ua2luZCAhPT0gdGFyZ2V0LmtpbmQpXG4gICAgICByZXR1cm4gZmFsc2U7XG4gICAgcmV0dXJuIHRoaXMub3BlbkNvbnZlcnNhdGlvbihpZCwgdGFyZ2V0Lm1lc3NhZ2VJZCk7XG4gIH1cbiAgb3BlbkNvbnZlcnNhdGlvbihpZDogc3RyaW5nLCBtZXNzYWdlSWQ/OiBzdHJpbmcpIHtcbiAgICB0aGlzLm5hdmlnYXRpb24rKztcbiAgICBjb25zdCByb29tID0gdGhpcy5yb29tQnlJZChpZCk7XG4gICAgaWYgKCFyb29tKSByZXR1cm4gZmFsc2U7XG4gICAgcm9vbS5mb2N1c01lc3NhZ2UgPSBtZXNzYWdlSWQ7XG4gICAgdGhpcy5lbWl0KHsgLi4udGhpcy52aWV3LCByb29tIH0sIGZhbHNlKTtcbiAgICB0aGlzLmxpdmU/LnNlbGVjdChyb29tKTtcbiAgICByZXR1cm4gdHJ1ZTtcbiAgfVxuICBjbG9zZUNvbnZlcnNhdGlvbigpIHtcbiAgICB0aGlzLm5hdmlnYXRpb24rKztcbiAgICBpZiAoIXRoaXMudmlldy5yb29tKSByZXR1cm47XG4gICAgdGhpcy5lbWl0KHsgLi4udGhpcy52aWV3LCByb29tOiBudWxsIH0sIGZhbHNlKTtcbiAgICB0aGlzLmxpdmU/LnNlbGVjdCgpO1xuICB9XG4gIG9wZW5Db250YWN0KG1lbWJlcklkOiBzdHJpbmcpIHtcbiAgICBpZiAobWVtYmVySWQgPT09IHRoaXMuc2VsZklkIHx8ICF0aGlzLm1lbWJlcnMuaGFzKG1lbWJlcklkKSkgcmV0dXJuIGZhbHNlO1xuICAgIGNvbnN0IGRpcmVjdCA9IHRoaXMuZGlyZWN0Um9vbShtZW1iZXJJZCk7XG4gICAgaWYgKGRpcmVjdCkgcmV0dXJuIHRoaXMub3BlbkNvbnZlcnNhdGlvbihkaXJlY3QuaWQpO1xuICAgIGlmICghdGhpcy5zZXNzaW9uPy5jYXBhYmlsaXRpZXM/LmNyZWF0ZVJvb21zKSByZXR1cm4gZmFsc2U7XG4gICAgY29uc3QgcGVyc29uID0gdGhpcy5wZXJzb24obWVtYmVySWQpO1xuICAgIGlmICghcGVyc29uKSByZXR1cm4gZmFsc2U7XG4gICAgcmV0dXJuIHRoaXMuY3JlYXRlUm9vbSgnZGlyZWN0JywgcGVyc29uLm5hbWUsIFttZW1iZXJJZF0pO1xuICB9XG4gIGNyZWF0ZVJvb20oa2luZDogJ2RpcmVjdCcgfCAnZ3JvdXAnIHwgJ2NoYW5uZWwnLCBuYW1lOiBzdHJpbmcsIGlkczogc3RyaW5nW10pIHtcbiAgICBjb25zdCBzZXNzaW9uID0gdGhpcy5zZXNzaW9uO1xuICAgIGlmIChcbiAgICAgICFzZXNzaW9uPy5jYXBhYmlsaXRpZXM/LmNyZWF0ZVJvb21zIHx8XG4gICAgICAhbmFtZS50cmltKCkgfHxcbiAgICAgICFpZHMubGVuZ3RoIHx8XG4gICAgICBpZHMuc29tZSgoaWQpID0+ICF0aGlzLm1lbWJlcnMuaGFzKGlkKSlcbiAgICApXG4gICAgICByZXR1cm4gZmFsc2U7XG4gICAgY29uc3QgcGVyc29uID0gdGhpcy5wZXJzb24oaWRzWzBdKSE7XG4gICAgY29uc3Qgcm9vbTogQ2hhdFJvb20gPSB7XG4gICAgICAuLi4oa2luZCA9PT0gJ2RpcmVjdCcgPyBwZXJzb24gOiB7IHRvbmU6ICd0ZWFsJyBhcyBjb25zdCB9KSxcbiAgICAgIGlkOiBjcnlwdG8ucmFuZG9tVVVJRCgpLFxuICAgICAga2luZCxcbiAgICAgIG5hbWU6IG5hbWUudHJpbSgpLFxuICAgICAgbWVzc2FnZXM6IFtdLFxuICAgICAgbWVtYmVyczogWy4uLm5ldyBTZXQoW3Nlc3Npb24uc2VsZi5pZCwgLi4uaWRzXSldLFxuICAgIH07XG4gICAgc2Vzc2lvbi5yb29tcyA9IFtyb29tLCAuLi5zZXNzaW9uLnJvb21zXTtcbiAgICB0aGlzLmVtaXQoKTtcbiAgICByZXR1cm4gdGhpcy5vcGVuQ29udmVyc2F0aW9uKHJvb20uaWQpO1xuICB9XG4gIHNldFByZXNlbmNlKHN0YXR1czogUHJlc2VuY2UpOiB2b2lkIHtcbiAgICBpZiAoIXRoaXMuc2Vzc2lvbikgcmV0dXJuO1xuICAgIGlmICh0aGlzLmxpdmUpIHJldHVybiB2b2lkIHRoaXMubGl2ZS5wcmVzZW5jZShzdGF0dXMpO1xuICAgIHRoaXMuc2Vzc2lvbi5zZWxmLnByZXNlbmNlID0gc3RhdHVzO1xuICAgIHRoaXMuZW1pdCgpO1xuICB9XG4gIGFyY2hpdmUocm9vbTogQ2hhdFJvb20pOiB2b2lkIHtcbiAgICBpZiAoIXRoaXMuYWxsb3dlZChyb29tKSkgcmV0dXJuO1xuICAgIGlmICh0aGlzLmxpdmUpIHJldHVybiB2b2lkIHRoaXMubGl2ZS5zZXR0aW5nKHJvb20sICd2aXNpYmlsaXR5Jyk7XG4gICAgcm9vbS5hcmNoaXZlZCA9ICFyb29tLmFyY2hpdmVkO1xuICAgIHRoaXMuc2Vzc2lvbiEucm9vbXMgPSB0aGlzLnNlc3Npb24hLnJvb21zLnNsaWNlKCk7XG4gICAgaWYgKHRoaXMudmlldy5yb29tID09PSByb29tKSB0aGlzLmNsb3NlQ29udmVyc2F0aW9uKCk7XG4gICAgZWxzZSB0aGlzLmVtaXQoKTtcbiAgfVxuICBtdXRlKHJvb206IENoYXRSb29tKTogdm9pZCB7XG4gICAgaWYgKCF0aGlzLmFsbG93ZWQocm9vbSkpIHJldHVybjtcbiAgICBpZiAodGhpcy5saXZlKSByZXR1cm4gdm9pZCB0aGlzLmxpdmUuc2V0dGluZyhyb29tLCAnbXV0ZScpO1xuICAgIHJvb20ubXV0ZWQgPSAhcm9vbS5tdXRlZDtcbiAgICB0aGlzLmVtaXQoKTtcbiAgfVxuICBtYXJrUmVhZChyb29tOiBDaGF0Um9vbSk6IHZvaWQge1xuICAgIGlmIChyb29tICE9PSB0aGlzLnZpZXcucm9vbSB8fCAoIXJvb20udW5yZWFkICYmICFyb29tLnJlYWRQZW5kaW5nKSkgcmV0dXJuO1xuICAgIGlmICh0aGlzLmxpdmUpIHJldHVybiB2b2lkIHRoaXMubGl2ZS5yZWFkKHJvb20pO1xuICAgIHJvb20udW5yZWFkID0gMDtcbiAgICB0aGlzLnNlc3Npb24hLnJvb21zID0gdGhpcy5zZXNzaW9uIS5yb29tcy5zbGljZSgpO1xuICAgIHRoaXMuZW1pdCgpO1xuICB9XG4gIGRyYWZ0KHJvb206IENoYXRSb29tKTogRHJhZnQge1xuICAgIGlmICghdGhpcy5hbGxvd2VkKHJvb20pKSByZXR1cm4geyB0ZXh0OiAnJyB9O1xuICAgIGxldCBkcmFmdCA9IHRoaXMuZHJhZnRzLmdldChyb29tLmlkKTtcbiAgICBpZiAoIWRyYWZ0KSB0aGlzLmRyYWZ0cy5zZXQocm9vbS5pZCwgKGRyYWZ0ID0geyB0ZXh0OiAnJyB9KSk7XG4gICAgcmV0dXJuIGRyYWZ0O1xuICB9XG4gIGRyYWZ0VGV4dChyb29tOiBDaGF0Um9vbSkge1xuICAgIHJldHVybiB0aGlzLmFsbG93ZWQocm9vbSkgPyB0aGlzLmRyYWZ0cy5nZXQocm9vbS5pZCk/LnRleHQgOiB1bmRlZmluZWQ7XG4gIH1cbiAgc2VuZChyb29tOiBDaGF0Um9vbSwgdGV4dDogc3RyaW5nLCBmaWxlczogRmlsZVtdID0gW10sIHJlcGx5VG8/OiBzdHJpbmcpIHtcbiAgICBpZiAoIXRoaXMuYWxsb3dlZChyb29tKSB8fCByb29tLnJlYWRPbmx5IHx8ICghdGV4dC50cmltKCkgJiYgIWZpbGVzLmxlbmd0aCkgfHwgdGV4dC5sZW5ndGggPiA1MDAwKSByZXR1cm47XG4gICAgaWYgKHRoaXMubGl2ZSkgcmV0dXJuIHRoaXMubGl2ZS5zZW5kKHJvb20sIHRleHQsIGZpbGVzLCByZXBseVRvKTtcbiAgICBjb25zdCBhdHRhY2htZW50cyA9IGZpbGVzLm1hcCgoZmlsZSkgPT4ge1xuICAgICAgY29uc3QgdXJsID0gVVJMLmNyZWF0ZU9iamVjdFVSTChmaWxlKTtcbiAgICAgIHRoaXMucmVzb3VyY2VzLmFkZCh1cmwpO1xuICAgICAgcmV0dXJuIHsgdXJsLCBuYW1lOiBmaWxlLm5hbWUsIHNpemU6IGZpbGUuc2l6ZSwgdHlwZTogZmlsZS50eXBlIH07XG4gICAgfSk7XG4gICAgdGhpcy5hcHBlbmQocm9vbSwgeyB0ZXh0OiB0ZXh0LnRyaW0oKSwgcmVwbHlUbywgYXR0YWNobWVudHMgfSk7XG4gICAgcmV0dXJuIHRydWU7XG4gIH1cbiAgcHJpdmF0ZSBhcHBlbmQocm9vbTogQ2hhdFJvb20sIGRhdGE6IFBpY2s8Q2hhdE1lc3NhZ2UsICd0ZXh0JyB8ICdhdHRhY2htZW50cycgfCAncmVwbHlUbycgfCAnZm9yd2FyZGVkRnJvbSc+KSB7XG4gICAgY29uc3Qgc2Vzc2lvbiA9IHRoaXMuc2Vzc2lvbiE7XG4gICAgcm9vbS5tZXNzYWdlcy5wdXNoKHsgLi4uZGF0YSwgaWQ6IGNyeXB0by5yYW5kb21VVUlEKCksIHNlbnRBdDogRGF0ZS5ub3coKSwgc2VuZGVyOiBzZXNzaW9uLnNlbGYuaWQgfSk7XG4gICAgcm9vbS5hcmNoaXZlZCA9IGZhbHNlO1xuICAgIHNlc3Npb24ucm9vbXMgPSBbcm9vbSwgLi4uc2Vzc2lvbi5yb29tcy5maWx0ZXIoKHIpID0+IHIgIT09IHJvb20pXTtcbiAgICB0aGlzLmVtaXQoKTtcbiAgfVxuICBmb3J3YXJkKHNvdXJjZTogQ2hhdFJvb20sIG1lc3NhZ2VzOiBDaGF0TWVzc2FnZVtdLCBkZXN0aW5hdGlvbjogQ2hhdFJvb20pIHtcbiAgICBpZiAoIXRoaXMuYWxsb3dlZChzb3VyY2UpIHx8ICF0aGlzLmFsbG93ZWQoZGVzdGluYXRpb24pIHx8IGRlc3RpbmF0aW9uLnJlYWRPbmx5KSByZXR1cm47XG4gICAgaWYgKHRoaXMubGl2ZSlcbiAgICAgIHJldHVybiB0aGlzLmxpdmUuZm9yd2FyZChzb3VyY2UsIG1lc3NhZ2VzLCBkZXN0aW5hdGlvbikudGhlbigob2spID0+IHtcbiAgICAgICAgaWYgKG9rICYmIHRoaXMudmlldy5yb29tID09PSBzb3VyY2UgJiYgdGhpcy5hbGxvd2VkKGRlc3RpbmF0aW9uKSkgdGhpcy5vcGVuQ29udmVyc2F0aW9uKGRlc3RpbmF0aW9uLmlkKTtcbiAgICAgICAgcmV0dXJuIG9rO1xuICAgICAgfSk7XG4gICAgZm9yIChjb25zdCBtIG9mIG1lc3NhZ2VzKSB7XG4gICAgICBpZiAoc291cmNlLm1lc3NhZ2VzLmluY2x1ZGVzKG0pKVxuICAgICAgICB0aGlzLmFwcGVuZChkZXN0aW5hdGlvbiwge1xuICAgICAgICAgIHRleHQ6IG0udGV4dCxcbiAgICAgICAgICBhdHRhY2htZW50czogbS5hdHRhY2htZW50cyxcbiAgICAgICAgICBmb3J3YXJkZWRGcm9tOiBtLmZvcndhcmRlZEZyb20gfHwgdGhpcy5uYW1lKG0uc2VuZGVyKSxcbiAgICAgICAgfSk7XG4gICAgfVxuICAgIHRoaXMub3BlbkNvbnZlcnNhdGlvbihkZXN0aW5hdGlvbi5pZCk7XG4gICAgcmV0dXJuIHRydWU7XG4gIH1cbiAgZWRpdChyb29tOiBDaGF0Um9vbSwgbTogQ2hhdE1lc3NhZ2UsIHRleHQ6IHN0cmluZykge1xuICAgIGlmIChcbiAgICAgIHRoaXMuYWxsb3dlZChyb29tKSAmJlxuICAgICAgIXJvb20ucmVhZE9ubHkgJiZcbiAgICAgIHJvb20ubWVzc2FnZXMuaW5jbHVkZXMobSkgJiZcbiAgICAgIG0uc2VuZGVyID09PSB0aGlzLnNlbGZJZCAmJlxuICAgICAgIW0uZm9yd2FyZGVkRnJvbSAmJlxuICAgICAgdGV4dC50cmltKCkgJiZcbiAgICAgIHRleHQubGVuZ3RoIDw9IDUwMDBcbiAgICApIHtcbiAgICAgIGlmICh0aGlzLmxpdmUpIHJldHVybiB0aGlzLmxpdmUuYWN0aW9uKHJvb20sIG0sICdlZGl0JywgdGV4dCk7XG4gICAgICBtLnRleHQgPSB0ZXh0LnRyaW0oKTtcbiAgICAgIG0uZWRpdGVkID0gdHJ1ZTtcbiAgICAgIHRoaXMuZW1pdCgpO1xuICAgICAgcmV0dXJuIHRydWU7XG4gICAgfVxuICAgIHJldHVybiBmYWxzZTtcbiAgfVxuICByZW1vdmUocm9vbTogQ2hhdFJvb20sIG06IENoYXRNZXNzYWdlKTogdm9pZCB7XG4gICAgaWYgKCF0aGlzLmFsbG93ZWQocm9vbSkgfHwgcm9vbS5yZWFkT25seSB8fCBtLnNlbmRlciAhPT0gdGhpcy5zZWxmSWQgfHwgIXJvb20ubWVzc2FnZXMuaW5jbHVkZXMobSkpIHJldHVybjtcbiAgICBpZiAodGhpcy5saXZlKSByZXR1cm4gdm9pZCB0aGlzLmxpdmUuYWN0aW9uKHJvb20sIG0sICdkZWxldGUnKTtcbiAgICByb29tLm1lc3NhZ2VzLnNwbGljZShyb29tLm1lc3NhZ2VzLmluZGV4T2YobSksIDEpO1xuICAgIGlmICh0aGlzLmRyYWZ0KHJvb20pLnJlcGx5VG8gPT09IG0uaWQpIHRoaXMuZHJhZnQocm9vbSkucmVwbHlUbyA9IHVuZGVmaW5lZDtcbiAgICBmb3IgKGNvbnN0IGYgb2YgbS5hdHRhY2htZW50cyB8fCBbXSkge1xuICAgICAgaWYgKFxuICAgICAgICB0aGlzLnJlc291cmNlcy5oYXMoZi51cmwpICYmXG4gICAgICAgICF0aGlzLnNlc3Npb24/LnJvb21zLnNvbWUoKHIpID0+IHIubWVzc2FnZXMuc29tZSgobXNnKSA9PiBtc2cuYXR0YWNobWVudHM/LnNvbWUoKGEpID0+IGEudXJsID09PSBmLnVybCkpKVxuICAgICAgKSB7XG4gICAgICAgIFVSTC5yZXZva2VPYmplY3RVUkwoZi51cmwpO1xuICAgICAgICB0aGlzLnJlc291cmNlcy5kZWxldGUoZi51cmwpO1xuICAgICAgfVxuICAgIH1cbiAgICB0aGlzLmVtaXQoKTtcbiAgfVxuICByZWFjdChyb29tOiBDaGF0Um9vbSwgbWVzc2FnZTogQ2hhdE1lc3NhZ2UsIGVtb2ppOiBzdHJpbmcpOiB2b2lkIHtcbiAgICBpZiAoIXRoaXMuYWxsb3dlZChyb29tKSB8fCAhcm9vbS5tZXNzYWdlcy5pbmNsdWRlcyhtZXNzYWdlKSkgcmV0dXJuO1xuICAgIGlmICh0aGlzLmxpdmUpIHJldHVybiB2b2lkIHRoaXMubGl2ZS5hY3Rpb24ocm9vbSwgbWVzc2FnZSwgJ3JlYWN0JywgZW1vamkpO1xuICAgIGNvbnN0IHJlYWN0aW9ucyA9IChtZXNzYWdlLnJlYWN0aW9ucyB8fD0ge30pO1xuICAgIGNvbnN0IHVzZXJzID0gcmVhY3Rpb25zW2Vtb2ppXSB8fCBbXTtcbiAgICBjb25zdCBzZWxmID0gdGhpcy5zZWxmSWQhO1xuICAgIHJlYWN0aW9uc1tlbW9qaV0gPSB1c2Vycy5pbmNsdWRlcyhzZWxmKSA/IHVzZXJzLmZpbHRlcigoaWQpID0+IGlkICE9PSBzZWxmKSA6IFsuLi51c2Vycywgc2VsZl07XG4gICAgaWYgKCFyZWFjdGlvbnNbZW1vamldLmxlbmd0aCkgZGVsZXRlIHJlYWN0aW9uc1tlbW9qaV07XG4gICAgbWVzc2FnZS5yZWFjdGlvbnMgPSB7IC4uLnJlYWN0aW9ucyB9O1xuICAgIHRoaXMuZW1pdCgpO1xuICB9XG4gIHBpbihyb29tOiBDaGF0Um9vbSwgbWVzc2FnZTogQ2hhdE1lc3NhZ2UpOiB2b2lkIHtcbiAgICBpZiAoXG4gICAgICB0aGlzLmxpdmUgJiZcbiAgICAgIHRoaXMuYWxsb3dlZChyb29tKSAmJlxuICAgICAgIXJvb20ucmVhZE9ubHkgJiZcbiAgICAgIChyb29tLm1lc3NhZ2VzLmluY2x1ZGVzKG1lc3NhZ2UpIHx8IHJvb20ucGlubmVkUHJldmlldyA9PT0gbWVzc2FnZSlcbiAgICApXG4gICAgICByZXR1cm4gdm9pZCB0aGlzLmxpdmUuYWN0aW9uKHJvb20sIG1lc3NhZ2UsICdwaW4nKTtcbiAgICBpZiAoIXRoaXMuYWxsb3dlZChyb29tKSB8fCByb29tLnJlYWRPbmx5IHx8ICFyb29tLm1lc3NhZ2VzLmluY2x1ZGVzKG1lc3NhZ2UpKSByZXR1cm47XG4gICAgbWVzc2FnZS5waW5uZWQgPSAhbWVzc2FnZS5waW5uZWQ7XG4gICAgdGhpcy5lbWl0KCk7XG4gIH1cbiAgbmdPbkRlc3Ryb3koKSB7XG4gICAgdGhpcy5jbGVhcigpO1xuICAgIHRoaXMuc3RhdGUuY29tcGxldGUoKTtcbiAgICB0aGlzLmluYm94LmNvbXBsZXRlKCk7XG4gICAgdGhpcy5hY3Rpb25zLmNvbXBsZXRlKCk7XG4gIH1cbn1cbiJdfQ==
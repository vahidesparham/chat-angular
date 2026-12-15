import { Injectable, OnDestroy } from '@angular/core';
import { BehaviorSubject, Subject } from 'rxjs';
import { ChatConnection, ChatMessage, ChatPerson, ChatRoom, ChatSession, Presence } from './chat.models';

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

/** One in-memory session per Angular injector. The host supplies the allowed rooms. */
@Injectable({ providedIn: 'root' })
export class GtalkChatService implements OnDestroy {
  private state = new BehaviorSubject<ChatView>({ connection: 'ended', session: null, room: null, unread: 0 });
  private drafts = new Map<string, Draft>();
  private resources = new Set<string>();
  private members = new Map<string, ChatPerson>();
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
    this.resources.forEach((url) => URL.revokeObjectURL(url));
    this.resources.clear();
    this.drafts.clear();
    this.members.clear();
  }
  private emit(view = this.view) {
    const unread =
      view.session?.rooms.reduce((sum, r) => sum + (r.archived || r.muted ? 0 : r.unread || 0), 0) || 0;
    this.state.next({ ...view, unread });
  }
  private allowed(room: ChatRoom) {
    return !!this.session?.rooms.includes(room);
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
  openConversation(id: string) {
    const room = this.session?.rooms.find((r) => r.id === id);
    if (!room) return false;
    this.emit({ ...this.view, room });
    return true;
  }
  closeConversation() {
    this.emit({ ...this.view, room: null });
  }
  openContact(memberId: string) {
    if (memberId === this.selfId || !this.members.has(memberId)) return false;
    const direct = this.session?.rooms.find((r) => r.kind === 'direct' && r.members.includes(memberId));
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
    session.rooms.unshift(room);
    return this.openConversation(room.id);
  }
  setPresence(status: Presence) {
    if (!this.session) return;
    this.session.self.presence = status;
    this.emit();
  }
  archive(room: ChatRoom) {
    if (!this.allowed(room)) return;
    room.archived = !room.archived;
    if (this.view.room === room) this.closeConversation();
    else this.emit();
  }
  mute(room: ChatRoom) {
    if (!this.allowed(room)) return;
    room.muted = !room.muted;
    this.emit();
  }
  markRead(room: ChatRoom) {
    if (room !== this.view.room || !room.unread) return;
    room.unread = 0;
    this.emit();
  }
  draft(room: ChatRoom): Draft {
    if (!this.allowed(room)) return { text: '' };
    let draft = this.drafts.get(room.id);
    if (!draft) this.drafts.set(room.id, (draft = { text: '' }));
    return draft;
  }
  send(room: ChatRoom, text: string, files: File[] = [], replyTo?: string) {
    if (!this.allowed(room) || room.readOnly || (!text.trim() && !files.length) || text.length > 5000) return;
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
    session.rooms.splice(session.rooms.indexOf(room), 1);
    session.rooms.unshift(room);
    this.emit();
  }
  forward(source: ChatRoom, messages: ChatMessage[], destination: ChatRoom) {
    if (!this.allowed(source) || !this.allowed(destination) || destination.readOnly) return;
    for (const m of messages) {
      if (source.messages.includes(m))
        this.append(destination, {
          text: m.text,
          attachments: m.attachments,
          forwardedFrom: m.forwardedFrom || this.name(m.sender),
        });
    }
    this.openConversation(destination.id);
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
      m.text = text.trim();
      m.edited = true;
      this.emit();
    }
  }
  remove(room: ChatRoom, m: ChatMessage) {
    if (!this.allowed(room) || room.readOnly || m.sender !== this.selfId || !room.messages.includes(m)) return;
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
  react(room: ChatRoom, message: ChatMessage, emoji: string) {
    if (!this.allowed(room) || !room.messages.includes(message)) return;
    const reactions = (message.reactions ||= {});
    const users = reactions[emoji] || [];
    const self = this.selfId!;
    reactions[emoji] = users.includes(self) ? users.filter((id) => id !== self) : [...users, self];
    if (!reactions[emoji].length) delete reactions[emoji];
    message.reactions = { ...reactions };
    this.emit();
  }
  pin(room: ChatRoom, message: ChatMessage) {
    if (!this.allowed(room) || room.readOnly || !room.messages.includes(message)) return;
    message.pinned = !message.pinned;
    this.emit();
  }
  ngOnDestroy() {
    this.clear();
    this.state.complete();
    this.actions.complete();
  }
}

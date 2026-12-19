import { Component, HostListener, Input } from '@angular/core';
import { ChatRoom, ChatSession, Presence } from './chat.models';
import { GtalkChatService } from './chat.service';
import { brief, day, fa, keyFor, normalize, presenceLabels, time } from './display';

type ComposeMode = readonly ['direct' | 'group' | 'channel', string, string];

@Component({ selector: 'aside[gtSidebar]', templateUrl: './sidebar.html' })
export class SidebarComponent {
  @Input() session!: ChatSession;
  @Input() active: ChatRoom | null = null;
  tabs = [
    ['all', 'همه'],
    ['unread', 'خوانده‌نشده'],
    ['group', 'گروه‌ها'],
    ['channel', 'کانال‌ها'],
    ['archive', 'آرشیو'],
  ];
  modes = [
    ['direct', 'چت شخصی', 'chat-circle'],
    ['group', 'گروه جدید', 'users'],
    ['channel', 'کانال جدید', 'megaphone'],
  ] as const;
  statuses = Object.keys(presenceLabels) as Presence[];
  labels = presenceLabels;
  tab = 'all';
  query = '';
  menu?: 'presence' | 'compose';
  context?: { event: MouseEvent; room: ChatRoom };
  dialog?: ComposeMode;
  peopleSearch = '';
  selected = new Set<string>();
  roomName = '';
  fa = fa;
  keyFor = keyFor;
  constructor(public chat: GtalkChatService) {}
  get rooms() {
    const term = normalize(this.query);
    return this.session.rooms.filter((room) => {
      if (!!room.archived !== (this.tab === 'archive')) return false;
      if (this.tab === 'unread' && !room.unread) return false;
      if ((this.tab === 'group' || this.tab === 'channel') && room.kind !== this.tab) return false;
      return !term || normalize(room.name + ' ' + this.preview(room)).includes(term);
    });
  }
  get matchingPeople() {
    const term = normalize(this.query);
    if (!term || this.tab !== 'all' || !this.session.capabilities?.createRooms) return [];
    const existing = new Set(
      this.session.rooms.filter((room) => room.kind === 'direct').flatMap((room) => room.members)
    );
    return this.session.contacts
      .filter((p) => !existing.has(p.id) && normalize(p.name).includes(term))
      .slice(0, 40);
  }
  get contacts() {
    const term = normalize(this.peopleSearch);
    if (this.session.capabilities?.createRooms)
      return this.session.contacts.filter((p) => normalize(p.name).includes(term));
    const allowed = new Set(this.session.rooms.filter((r) => r.kind === 'direct').flatMap((r) => r.members));
    return this.session.contacts.filter((p) => allowed.has(p.id) && normalize(p.name).includes(term));
  }
  last(room: ChatRoom) {
    const last = room.messages[room.messages.length - 1];
    return this.chat.onlineMode && room.preview?.id !== last?.id ? room.preview : last;
  }
  preview(room: ChatRoom) {
    const msg = this.last(room);
    return (
      brief(msg) || (room.kind === 'saved' ? 'یادداشت‌ها، لینک‌ها و فایل‌های شما' : 'هنوز پیامی ثبت نشده است.')
    );
  }
  stamp(ms: number) {
    return day(ms) === 'امروز' ? time(ms) : day(ms);
  }
  showMenu(event: MouseEvent, room: ChatRoom) {
    this.menu = undefined;
    this.context = { event, room };
  }
  compose(mode: ComposeMode) {
    this.menu = undefined;
    this.peopleSearch = '';
    this.selected.clear();
    this.roomName = '';
    this.dialog = mode;
  }
  selectContact(id: string) {
    if (this.dialog?.[0] === 'direct') {
      if (this.chat.openContact(id)) this.dialog = undefined;
      else this.chat.notify('این گفت‌وگو در دسترس نیست.');
    } else if (this.selected.has(id)) this.selected.delete(id);
    else this.selected.add(id);
  }
  create() {
    if (this.dialog && this.chat.createRoom(this.dialog[0], this.roomName, [...this.selected])) {
      this.dialog = undefined;
      this.tab = 'all';
      this.query = '';
    }
  }
  @HostListener('keydown.escape', ['$event']) esc(e: Event) {
    if (!this.menu && !this.dialog && !this.context && !this.query) return;
    e.stopPropagation();
    if (this.dialog || this.menu || this.context) {
      this.dialog = undefined;
      this.menu = undefined;
      this.context = undefined;
    } else this.query = '';
  }
}

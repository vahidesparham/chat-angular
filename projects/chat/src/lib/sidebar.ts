import { Component, ElementRef, HostListener, Input, ViewChild } from '@angular/core';
import { ChatRoom, ChatSession, Presence } from './chat.models';
import { GtalkChatService } from './chat.service';
import { brief, day, fa, keyFor, normalize, presenceLabels, time } from './display';

type ComposeMode = readonly ['direct' | 'group' | 'channel', string, string];

@Component({ selector: 'aside[gtSidebar]', templateUrl: './sidebar.html' })
export class SidebarComponent {
  @Input() session!: ChatSession;
  @Input() active: ChatRoom | null = null;
  @ViewChild('list', { static: true }) list!: ElementRef<HTMLElement>;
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
  contactLimit = 40;
  private cachedContacts?: { people: ChatSession['contacts']; rooms: ChatRoom[]; term: string; results: ChatSession['contacts'] };
  private cachedRooms?: { rooms: ChatRoom[]; term: string; tab: string; results: ChatRoom[] };
  private previousActive?: ChatRoom | null;
  private static readonly rowHeight = 72;
  private start = 0;
  private count = 36;
  onScroll() {
    this.context = undefined;
    const list = this.list.nativeElement;
    this.start = Math.max(0, Math.floor(list.scrollTop / SidebarComponent.rowHeight) - 6);
    this.count = Math.max(36, Math.ceil(list.clientHeight / SidebarComponent.rowHeight) + 12);
  }
  tabKey(event: KeyboardEvent, index: number) {
    const n = this.tabs.length;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? n - 1 :
      event.key === 'ArrowLeft' ? (index + 1) % n : event.key === 'ArrowRight' ? (index + n - 1) % n : -1;
    if (next < 0) return;
    event.preventDefault();
    const button = (event.currentTarget as HTMLElement).parentElement?.querySelectorAll('button')[next];
    button?.focus();
    button?.click();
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
    if (cached?.rooms === rooms && cached.term === term && cached.tab === this.tab) return cached.results;
    const results = rooms.filter((room) => {
      if (!!room.archived !== (this.tab === 'archive')) return false;
      if (this.tab === 'unread' && !room.unread) return false;
      if ((this.tab === 'group' || this.tab === 'channel') && room.kind !== this.tab) return false;
      return !term || normalize(room.name + ' ' + this.preview(room)).includes(term);
    });
    this.cachedRooms = { rooms, term, tab: this.tab, results };
    return results;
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
    const { rooms, contacts: people, capabilities } = this.session;
    const cached = this.cachedContacts;
    if (cached?.people === people && cached.term === term && cached.rooms === rooms) return cached.results;
    const results = people.filter(p => (capabilities?.createRooms || !!this.chat.directRoom(p.id)) &&
      (!term || normalize(p.name).includes(term)));
    this.cachedContacts = { rooms, term, people, results };
    return results;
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
    this.contactLimit = 40;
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

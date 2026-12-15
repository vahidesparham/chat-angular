import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnDestroy,
  Output,
  ViewChild,
} from '@angular/core';
import { ChatAttachment, ChatCallRequest, ChatMessage, ChatRoom, ChatSession } from './chat.models';
import { GtalkChatService } from './chat.service';
import { ComposerComponent } from './composer';
import { brief, day, fa, fileType, keyFor, normalize, roomStatus, sizeLabel, time } from './display';
import { emojiCount } from './emoji';

@Component({ selector: 'section[gtThread]', templateUrl: './thread.html' })
export class ThreadComponent implements AfterViewInit, OnDestroy {
  @Input() room!: ChatRoom;
  @Input() session!: ChatSession;
  @Output() showDetails = new EventEmitter<void>();
  @Output() callRequest = new EventEmitter<ChatCallRequest>();
  @ViewChild('scroller') scroller!: ElementRef<HTMLElement>;
  @ViewChild('top') top!: ElementRef<HTMLElement>;
  @ViewChild(ComposerComponent) composer!: ComposerComponent;
  menu = false;
  searching = false;
  query = '';
  limit = 45;
  away = false;
  dragging = false;
  highlighted = '';
  context?: { event: MouseEvent; m: ChatMessage };
  deleting?: ChatMessage;
  reacting?: ChatMessage;
  image?: ChatAttachment;
  selecting = new Set<string>();
  forwarding: ChatMessage[] = [];
  destination = '';
  readonly quick = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏'];
  time = time;
  day = day;
  fa = fa;
  brief = brief;
  fileType = fileType;
  size = sizeLabel;
  keyFor = keyFor;
  status = roomStatus;
  emojiCount = emojiCount;
  private observer?: ResizeObserver;
  private timer?: ReturnType<typeof setTimeout>;
  private frame = 0;
  private initialUnread?: string;
  constructor(public chat: GtalkChatService) {}
  ngOnInit() {
    this.initialUnread = this.room.unread
      ? this.room.messages[this.room.messages.length - this.room.unread]?.id
      : undefined;
  }
  ngAfterViewInit() {
    const top = this.top.nativeElement;
    this.observer = new ResizeObserver(() => {
      top.parentElement?.style.setProperty('--thread-top-inset', top.offsetHeight + 'px');
      if (!this.away) this.bottom();
    });
    this.observer.observe(top);
    this.observer.observe(this.scroller.nativeElement.firstElementChild!);
    this.bottom();
  }
  get visible() {
    return this.room.messages.slice(-this.limit);
  }
  get pinned() {
    const messages = this.room.messages;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].pinned) return messages[i];
    }
    return undefined;
  }
  get results() {
    const q = normalize(this.query);
    return q ? this.room.messages.filter((m) => normalize(brief(m)).includes(q)).reverse() : [];
  }
  get targets() {
    return this.session.rooms.filter((r) => !r.readOnly && normalize(r.name).includes(normalize(this.destination)));
  }
  get unreadId() {
    return this.room.unread && this.initialUnread;
  }
  get calls() {
    return this.room.kind === 'direct' && this.session.capabilities?.calls;
  }
  quote(id?: string) {
    return id && this.room.messages.find((m) => m.id === id);
  }
  names(ids: string[]) {
    return ids.map((id) => this.chat.name(id)).join('، ');
  }
  @HostListener('document:visibilitychange')
  @HostListener('window:focus')
  read() {
    if (!this.away && !document.hidden && document.hasFocus() && !this.searching) this.chat.markRead(this.room);
  }
  private afterPaint(fn: () => void) {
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
  scroll() {
    const el = this.scroller.nativeElement;
    this.away = el.scrollHeight - el.scrollTop - el.clientHeight > 45;
    if (el.scrollTop < 52 && this.away && this.limit < this.room.messages.length) {
      const height = el.scrollHeight;
      this.limit += 40;
      this.afterPaint(() => (el.scrollTop += el.scrollHeight - height));
    }
    this.read();
  }
  jump(id: string) {
    this.searching = false;
    this.query = '';
    const index = this.room.messages.findIndex((m) => m.id === id);
    if (index < 0) return;
    this.limit = Math.max(this.limit, this.room.messages.length - index + 5);
    this.away = true;
    this.afterPaint(() => {
      const rows = this.scroller.nativeElement.querySelectorAll<HTMLElement>('[data-message-id]');
      const target = Array.from(rows).find((el) => el.dataset['messageId'] === id);
      target?.scrollIntoView({ block: 'center', behavior: 'auto' });
      this.highlighted = id;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => (this.highlighted = ''), 1500);
    });
  }
  openContext(event: MouseEvent, m: ChatMessage) {
    this.menu = false;
    this.context = { event, m };
  }
  react(m: ChatMessage, symbol: string) {
    this.chat.react(this.room, m, symbol);
    this.context = undefined;
    this.reacting = undefined;
  }
  toggleSelect(m: ChatMessage) {
    this.context = undefined;
    if (this.selecting.has(m.id)) this.selecting.delete(m.id);
    else this.selecting.add(m.id);
  }
  startForward(m?: ChatMessage) {
    this.context = undefined;
    this.destination = '';
    this.forwarding = m ? [m] : this.room.messages.filter((item) => this.selecting.has(item.id));
  }
  forward(target: ChatRoom) {
    this.chat.forward(this.room, this.forwarding, target);
    this.forwarding = [];
    this.selecting.clear();
    this.bottom();
  }
  async copy(m: ChatMessage) {
    this.context = undefined;
    try {
      await navigator.clipboard.writeText(brief(m));
      if (this.chat.session === this.session) this.chat.notify('متن پیام کپی شد.');
    } catch {
      if (this.chat.session === this.session) this.chat.notify('کپی متن در این مرورگر امکان‌پذیر نیست.');
    }
  }
  @HostListener('dragover', ['$event']) drag(event: DragEvent) {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
      this.dragging = !this.room.readOnly;
    }
  }
  @HostListener('dragleave', ['$event']) leave(event: DragEvent) {
    if (!(event.currentTarget as Element).contains(event.relatedTarget as Node | null)) this.dragging = false;
  }
  @HostListener('drop', ['$event']) drop(event: DragEvent) {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    this.dragging = false;
    this.composer.addFiles(event.dataTransfer.files);
  }
  @HostListener('keydown.escape', ['$event']) escape(event: Event) {
    if (this.context || this.menu) {
      this.context = undefined;
      this.menu = false;
    } else if (this.deleting || this.image || this.reacting || this.forwarding.length) {
      this.deleting = undefined;
      this.image = undefined;
      this.reacting = undefined;
      this.forwarding = [];
    } else if (this.selecting.size) this.selecting.clear();
    else if (this.searching) {
      this.searching = false;
      this.query = '';
    } else return;
    event.stopPropagation();
  }
  ngOnDestroy() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    this.observer?.disconnect();
  }
}

import {
  AfterViewInit,
  ChangeDetectorRef,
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
  remoteResults: ChatMessage[] = [];
  nextSearch?: string;
  pending = false;
  private debounce?: number;
  private epoch = 0;
  private destroyed = false;
  private paging = false;
  private forwardingNow = false;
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
  targetLimit = 40;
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
  constructor(
    public chat: GtalkChatService,
    private cd: ChangeDetectorRef
  ) {}
  ngDoCheck() {
    if (this.room.loading || !this.chat.onlineMode) return;
    if (this.room.focusMessage && this.scroller && !this.paging) {
      const id = this.room.focusMessage;
      this.room.focusMessage = undefined;
      this.away = true;
      queueMicrotask(() => {
        if (!this.destroyed) void this.jump(id);
      });
    } else if (this.room.readPending) this.read();
  }
  ngOnInit() {
    this.initialUnread = this.room.unread
      ? this.room.messages[this.room.messages.length - this.room.unread]?.id
      : undefined;
  }
  ngAfterViewInit() {
    const top = this.top.nativeElement;
    this.observer = new ResizeObserver(() => {
      top.parentElement?.style.setProperty('--thread-top-inset', top.offsetHeight + 'px');
      if (!this.away && !this.paging && !this.room.newer && !this.room.focusMessage) this.bottom();
    });
    this.observer.observe(top);
    this.observer.observe(this.scroller.nativeElement.firstElementChild!);
    if (!this.room.focusMessage) this.bottom();
    else this.cd.markForCheck();
  }
  get visible() {
    return this.chat.onlineMode ? this.room.messages : this.room.messages.slice(-this.limit);
  }
  get pinned() {
    const messages = this.room.messages;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].pinned) return messages[i];
    }
    return this.room.pinnedPreview;
  }
  get results() {
    if (this.chat.onlineMode) return this.remoteResults;
    const q = normalize(this.query);
    return q ? this.room.messages.filter((m) => normalize(brief(m)).includes(q)).reverse() : [];
  }
  search(value: string) {
    this.query = value;
    if (!this.chat.onlineMode) return;
    clearTimeout(this.debounce);
    this.epoch++;
    this.nextSearch = undefined;
    this.remoteResults = [];
    this.pending = value.trim().length >= 2;
    if (this.pending) this.debounce = window.setTimeout(() => void this.loadResults(), 300);
  }
  async loadResults() {
    const epoch = this.epoch;
    this.pending = true;
    const data = await this.chat.search(this.room, this.query.trim(), this.nextSearch);
    if (this.destroyed || epoch !== this.epoch) return;
    this.pending = false;
    this.cd.markForCheck();
    if (!data) return;
    this.remoteResults = [...this.remoteResults, ...data.items];
    this.nextSearch = data.previous;
  }
  get targets() {
    const term = normalize(this.destination);
    const items: ChatRoom[] = [];
    for (const room of this.session.rooms) {
      if (room.readOnly || (term && !normalize(room.name).includes(term))) continue;
      if (items.length === this.targetLimit) return { items, more: true };
      items.push(room);
    }
    return { items, more: false };
  }
  get unreadId() {
    return this.room.unread && (this.room.firstUnread || this.initialUnread);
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
    if (
      !this.away &&
      !this.room.newer &&
      !this.room.focusMessage &&
      !this.paging &&
      !document.hidden &&
      document.hasFocus() &&
      this.scroller?.nativeElement.clientHeight &&
      !this.searching
    )
      this.chat.markRead(this.room);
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
  async latest() {
    if (this.paging) return;
    this.paging = true;
    if (this.room.newer) await this.chat.fetchPage(this.room, undefined, 'latest');
    this.paging = false;
    if (!this.destroyed && !this.room.newer) this.bottom();
  }
  scroll() {
    if (this.paging) return;
    const el = this.scroller.nativeElement;
    const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= 45;
    this.away = !nearEnd || !!this.room.newer;
    if (
      el.scrollTop < 52 &&
      !nearEnd &&
      ((!this.chat.onlineMode && this.limit < this.room.messages.length) || this.room.more)
    )
      void this.older();
    else if (nearEnd && this.room.newer) void this.older('newer');
    this.read();
  }
  async older(direction: 'older' | 'newer' = 'older') {
    if (this.paging) return;
    this.paging = true;
    const el = this.scroller.nativeElement;
    const rect = el.getBoundingClientRect();
    const rows = () => Array.from(el.querySelectorAll<HTMLElement>('[data-message-id]'));
    const anchor = rows().find((row) => row.getBoundingClientRect().bottom > rect.top);
    const y = anchor?.getBoundingClientRect().top;
    if (this.chat.onlineMode) await this.chat.fetchPage(this.room, undefined, direction);
    else this.limit += 40;
    if (this.destroyed) return;
    this.cd.markForCheck();
    this.afterPaint(() => {
      const row = anchor && rows().find((item) => item.dataset['messageId'] === anchor.dataset['messageId']);
      if (row && y !== undefined) el.scrollTop += row.getBoundingClientRect().top - y;
      this.paging = false;
      this.cd.markForCheck();
    });
  }
  async jump(id: string) {
    if (this.paging) return;
    this.searching = false;
    this.search('');
    if (!this.room.messages.some((m) => m.id === id)) await this.chat.fetchPage(this.room, id);
    if (this.destroyed) return;
    const index = this.room.messages.findIndex((m) => m.id === id);
    if (index < 0) {
      if (!this.room.newer) this.bottom();
      return;
    }
    this.limit = Math.max(this.limit, this.room.messages.length - index + 5);
    this.away = true;
    this.cd.markForCheck();
    this.afterPaint(() => {
      const rows = this.scroller.nativeElement.querySelectorAll<HTMLElement>('[data-message-id]');
      const target = Array.from(rows).find((el) => el.dataset['messageId'] === id);
      target?.scrollIntoView({ block: 'center', behavior: 'auto' });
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
    this.targetLimit = 40;
    this.forwarding = m ? [m] : this.room.messages.filter((item) => this.selecting.has(item.id));
  }
  async forward(target: ChatRoom) {
    if (this.forwardingNow) return;
    this.forwardingNow = true;
    const ok = await this.chat.forward(this.room, this.forwarding, target);
    this.forwardingNow = false;
    if (!ok || this.destroyed) return;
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
      this.search('');
    } else return;
    event.stopPropagation();
  }
  ngOnDestroy() {
    this.destroyed = true;
    clearTimeout(this.debounce);
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    this.observer?.disconnect();
    this.scroller?.nativeElement.querySelectorAll<HTMLMediaElement>('audio,video').forEach((media) => {
      media.pause();
      media.removeAttribute('src');
      media.load();
    });
  }
}

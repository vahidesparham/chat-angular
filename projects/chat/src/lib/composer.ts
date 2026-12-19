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
import { ChatMessage, ChatRoom } from './chat.models';
import { Draft, GtalkChatService } from './chat.service';
import { brief, fileType, normalize, sizeLabel } from './display';

@Component({ selector: 'div[gtComposer]', templateUrl: './composer.html' })
export class ComposerComponent implements AfterViewInit, OnDestroy {
  @Input() room!: ChatRoom;
  @Output() sent = new EventEmitter<void>();
  @ViewChild('field') field!: ElementRef<HTMLTextAreaElement>;
  draft!: Draft;
  editing?: ChatMessage;
  popup?: 'emoji' | 'attach';
  recent: string[] = [];
  files: { file: File; url: string }[] = [];
  kind = fileType;
  size = sizeLabel;
  brief = brief;
  mention = '';
  sending = false;
  private destroyed = false;
  private observer?: ResizeObserver;
  constructor(
    public chat: GtalkChatService,
    private cd: ChangeDetectorRef,
    private root: ElementRef<HTMLElement>
  ) {}
  ngOnInit() {
    this.draft = this.chat.draft(this.room);
  }
  ngAfterViewInit() {
    this.resize();
    this.observer = new ResizeObserver(() => {
      const node = this.root.nativeElement;
      node.closest('section')?.style.setProperty('--thread-bottom-inset', node.offsetHeight + 'px');
    });
    this.observer.observe(this.root.nativeElement);
  }
  get replyMessage() {
    return this.draft.replyTo ? this.room.messages.find((m) => m.id === this.draft.replyTo) : undefined;
  }
  get suggestions() {
    if (!this.mention || this.room.kind !== 'group') return [];
    const term = normalize(this.mention.slice(1));
    const matches = [];
    for (const id of this.room.members) {
      const person = this.chat.person(id);
      if (person && id !== this.chat.selfId && normalize(person.name).includes(term)) matches.push(person);
      if (matches.length === 6) break;
    }
    return matches;
  }
  resize() {
    if (!this.field) return;
    const node = this.field.nativeElement;
    node.style.height = '24px';
    node.style.height = Math.min(144, node.scrollHeight) + 'px';
  }
  input(event: Event) {
    const node = event.target as HTMLTextAreaElement;
    this.draft.text = node.value;
    this.chat.typing(this.room, !!node.value.trim());
    this.mention = /(?:^|\s)(@[^@\s]*)$/u.exec(node.value.slice(0, node.selectionStart))?.[1] || '';
    this.resize();
  }
  insert(text: string, mention = false) {
    if (this.sending) return;
    const field = this.field.nativeElement;
    const start = Math.max(0, field.selectionStart - (mention ? this.mention.length : 0));
    if (field.value.length - (field.selectionEnd - start) + text.length > 5000) return;
    field.setRangeText(text, start, field.selectionEnd, 'end');
    this.draft.text = field.value;
    if (!mention) this.recent = [text, ...this.recent.filter((e) => e !== text)].slice(0, 24);
    this.mention = '';
    this.popup = undefined;
    this.resize();
    field.focus({ preventScroll: true });
  }
  reply(m: ChatMessage) {
    if (this.sending) return;
    this.cancelMode();
    this.draft.replyTo = m.id;
    this.field.nativeElement.focus();
  }
  edit(m: ChatMessage) {
    if (this.sending) return;
    this.editing = m;
    this.draft = { text: m.text };
    this.refocus();
  }
  cancelMode() {
    if (this.sending && !this.editing) return;
    if (this.editing) {
      this.editing = undefined;
      this.draft = this.chat.draft(this.room);
      this.refocus();
    } else this.draft.replyTo = undefined;
  }
  private refocus() {
    const field = this.field.nativeElement;
    field.value = this.draft.text;
    this.resize();
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }
  key(event: KeyboardEvent) {
    if (event.isComposing || event.shiftKey) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (this.suggestions.length) this.insert('@' + this.suggestions[0]!.name + ' ', true);
      else this.send();
    } else if (event.key === 'ArrowUp' && !this.draft.text && !this.files.length && !this.editing) {
      const message = [...this.room.messages]
        .reverse()
        .find((m) => m.sender === this.chat.selfId && !m.forwardedFrom && m.text);
      if (message) {
        event.preventDefault();
        this.edit(message);
      }
    }
  }
  async send() {
    if (this.sending || this.draft.text.length > 5000 || (!this.draft.text.trim() && !this.files.length)) return;
    this.sending = true;
    try {
      this.popup = undefined;
      this.mention = '';
      if (this.editing) {
        if ((await this.chat.edit(this.room, this.editing, this.draft.text)) && !this.destroyed) this.cancelMode();
        return;
      }
      const draft = this.draft;
      const { text, replyTo } = draft;
      if (!(await this.chat.send(this.room, text, this.files.map((f) => f.file), replyTo))) return;
      if (draft.text === text) draft.text = '';
      if (draft.replyTo === replyTo) draft.replyTo = undefined;
      if (this.destroyed) return;
      this.sending = false;
      this.resetFiles();
      this.refocus();
      this.sent.emit();
    } finally {
      this.sending = false;
      if (!this.destroyed) this.cd.markForCheck();
    }
  }
  addFiles(files: FileList | File[] | null) {
    this.popup = undefined;
    if (!files || this.sending || this.editing || this.room.readOnly) return;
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
  paste(event: ClipboardEvent) {
    if (event.clipboardData?.files.length) {
      event.preventDefault();
      this.addFiles(event.clipboardData.files);
    }
  }
  remove(i: number) {
    if (this.sending) return;
    URL.revokeObjectURL(this.files.splice(i, 1)[0].url);
  }
  resetFiles() {
    if (this.sending && !this.destroyed) return;
    this.files.forEach((f) => URL.revokeObjectURL(f.url));
    this.files = [];
  }
  @HostListener('keydown.escape', ['$event']) esc(e: Event) {
    if (!this.popup && !this.mention && !this.editing && !this.draft.replyTo && !this.files.length) return;
    e.stopPropagation();
    if (this.popup) this.popup = undefined;
    else if (this.mention) this.mention = '';
    else if (this.files.length) this.resetFiles();
    else this.cancelMode();
  }
  ngOnDestroy() {
    this.destroyed = true;
    this.observer?.disconnect();
    this.resetFiles();
  }
}

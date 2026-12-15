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
  private observer?: ResizeObserver;
  constructor(
    public chat: GtalkChatService,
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
    return this.mention && this.room.kind === 'group'
      ? this.room.members
          .map((id) => this.chat.person(id))
          .filter(
            (p) => p && p.id !== this.chat.selfId && normalize(p.name).includes(normalize(this.mention.slice(1)))
          )
          .slice(0, 6)
      : [];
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
    this.mention = /(?:^|\s)(@[^@\s]*)$/u.exec(node.value.slice(0, node.selectionStart))?.[1] || '';
    this.resize();
  }
  insert(text: string, mention = false) {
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
    this.cancelMode();
    this.draft.replyTo = m.id;
    this.field.nativeElement.focus();
  }
  edit(m: ChatMessage) {
    this.editing = m;
    this.draft = { text: m.text };
    this.refocus();
  }
  cancelMode() {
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
  send() {
    if (this.draft.text.length > 5000 || (!this.draft.text.trim() && !this.files.length)) return;
    this.popup = undefined;
    this.mention = '';
    if (this.editing) {
      this.chat.edit(this.room, this.editing, this.draft.text);
      this.cancelMode();
      return;
    }
    if (
      !this.chat.send(
        this.room,
        this.draft.text,
        this.files.map((f) => f.file),
        this.draft.replyTo
      )
    )
      return;
    this.draft.text = '';
    this.draft.replyTo = undefined;
    this.resetFiles();
    this.refocus();
    this.sent.emit();
  }
  addFiles(files: FileList | File[] | null) {
    this.popup = undefined;
    if (!files || this.editing || this.room.readOnly) return;
    for (const file of Array.from(files)) {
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
    URL.revokeObjectURL(this.files.splice(i, 1)[0].url);
  }
  resetFiles() {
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
    this.observer?.disconnect();
    this.resetFiles();
  }
}

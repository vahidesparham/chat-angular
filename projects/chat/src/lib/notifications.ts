import { ChangeDetectionStrategy, Component, ElementRef, HostListener, Input, ViewChild } from '@angular/core';
import { GtalkChatService } from './chat.service';
import { ChatNotification, GtalkChatTheme } from './chat.models';
import { fa } from './display';

@Component({
  selector: 'gtalk-chat-notifications',
  templateUrl: './notifications.html',
  styleUrls: ['./notifications.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { dir: 'rtl', lang: 'fa', '[attr.data-theme]': 'theme' },
})
export class GtalkChatNotificationsComponent {
  @Input() theme: GtalkChatTheme = 'system';
  @ViewChild('trigger') trigger?: ElementRef<HTMLButtonElement>;
  open = false;
  fa = fa;
  readonly labels = { direct: 'پیام خصوصی', mention: 'از شما نام برده شد', review: 'اعلان سازمان' };
  private date = new Intl.DateTimeFormat('fa-IR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  constructor(
    public chat: GtalkChatService,
    private host: ElementRef<HTMLElement>
  ) {}

  title(item: ChatNotification) {
    return this.chat.session?.rooms.find((r) => r.id === item.roomId)?.name || this.labels[item.kind];
  }
  stamp(item: ChatNotification) {
    return this.date.format(new Date(item.sentAt));
  }
  track(_: number, item: ChatNotification) {
    return item.id;
  }
  toggle() {
    this.open = !this.open;
    if (this.open) void this.chat.refreshNotifications();
  }
  select(item: ChatNotification) {
    if (this.chat.openNotification(item.id)) this.close();
  }
  close() {
    this.open = false;
    this.trigger?.nativeElement.focus();
  }
  @HostListener('document:pointerdown', ['$event'])
  @HostListener('document:focusin', ['$event'])
  outside(event: Event) {
    if (this.open && !event.composedPath().includes(this.host.nativeElement)) this.open = false;
  }
  @HostListener('document:keydown.escape')
  dismiss() {
    if (this.open) this.close();
  }
}

import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  HostListener,
  Inject,
  Input,
  OnDestroy,
  OnInit,
  Output,
  ViewEncapsulation,
} from '@angular/core';
import { Subscription } from 'rxjs';
import { Assets } from './ui';
import { GtalkChatService } from './chat.service';
import { ChatCallRequest, ChatConnection, ChatTarget, GtalkChatConfig, GtalkChatTheme, GTALK_CHAT_CONFIG } from './chat.models';

@Component({
  selector: 'gtalk-chat',
  templateUrl: './chat.html',
  styleUrls: ['./palette.css', './panel.css', './chat.scss'],
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GtalkChatComponent implements OnInit, OnDestroy {
  @Input() theme: GtalkChatTheme = this.config.theme || 'system';
  @Input() initialRoomId?: string;
  @Input() set target(value: ChatTarget | null | undefined) {
    this.pendingTarget = value || undefined;
    if (this.chat.session) this.followTarget();
  }
  @Output() roomChange = new EventEmitter<string | null>(true);
  @Output() unreadCountChange = new EventEmitter<number>(true);
  @Output() connectionChange = new EventEmitter<ChatConnection>(true);
  @Output() sessionEnded = new EventEmitter<void>(true);
  @Output() retry = new EventEmitter<void>();
  @Output() callRequest = new EventEmitter<ChatCallRequest>();
  view = this.chat.view;
  details = false;
  toast = '';
  systemDark = matchMedia('(prefers-color-scheme: dark)').matches;
  readonly background = {
    '--gtalk-classic': this.assets.wallpaper('classic.png'),
    '--gtalk-night': this.assets.wallpaper('night.png'),
    '--gtalk-pattern': this.assets.wallpaper('pattern.svg'),
  };
  private subscriptions = new Subscription();
  private pendingTarget?: ChatTarget;
  private destroyed = false;
  private followTarget() {
    const target = this.pendingTarget;
    const session = this.chat.session;
    if (!target || !session) return;
    queueMicrotask(() => {
      if (this.destroyed || this.pendingTarget !== target || this.chat.session !== session) return;
      this.pendingTarget = undefined;
      void this.chat.openTarget(target);
    });
  }
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    public chat: GtalkChatService,
    private assets: Assets,
    private cd: ChangeDetectorRef,
    @Inject(GTALK_CHAT_CONFIG) private config: GtalkChatConfig
  ) {}
  ngOnInit() {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => {
      this.systemDark = media.matches;
      this.cd.markForCheck();
    };
    media.addEventListener('change', sync);
    this.subscriptions.add(() => media.removeEventListener('change', sync));
    if (this.initialRoomId && !this.pendingTarget) this.pendingTarget = { kind: 'room', roomId: this.initialRoomId };
    let first = true;
    this.subscriptions.add(
      this.chat.view$.subscribe((next) => {
        const prev = this.view;
        const switched = prev.session !== next.session;
        this.view = next;
        if (!next.session && (prev.session || next.connection === 'ended' && !first)) this.pendingTarget = undefined;
        if ((first || switched) && next.session) this.followTarget();
        if (switched || next.room !== prev.room) {
          this.details = false;
          this.toast = '';
        }
        if (first || switched || prev.unread !== next.unread) this.unreadCountChange.emit(next.unread);
        if (first || switched || prev.room !== next.room) this.roomChange.emit(next.room?.id || null);
        if (first || prev.connection !== next.connection) this.connectionChange.emit(next.connection);
        if (
          !first &&
          ((next.connection === 'ended' && prev.connection !== 'ended') ||
            (prev.session && !next.session && next.connection === 'offline'))
        )
          this.sessionEnded.emit();
        first = false;
        this.cd.markForCheck();
      })
    );
    this.subscriptions.add(
      this.chat.notices$.subscribe((text) => {
        this.toast = text;
        this.cd.markForCheck();
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.toast = '';
          this.cd.markForCheck();
        }, 2400);
      })
    );
  }
  @HostListener('keydown.escape') back() {
    if (this.details) this.details = false;
    else this.chat.closeConversation();
  }
  ngOnDestroy() {
    this.destroyed = true;
    this.subscriptions.unsubscribe();
    clearTimeout(this.timer);
  }
}

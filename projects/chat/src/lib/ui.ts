import {
  ChangeDetectionStrategy,
  Component,
  Directive,
  ElementRef,
  EventEmitter,
  HostListener,
  Inject,
  Injectable,
  Input,
  OnChanges,
  OnDestroy,
  Output,
} from '@angular/core';
import { ChatPerson, GtalkChatConfig, GTALK_CHAT_CONFIG } from './chat.models';
import { initials } from './display';

@Injectable({ providedIn: 'root' })
export class Assets {
  readonly root: string;
  constructor(@Inject(GTALK_CHAT_CONFIG) config: GtalkChatConfig) {
    this.root = (config.assetsBaseUrl || 'assets/gtalk-chat').replace(/\/+$/, '') + '/';
  }
  wallpaper(file: string) {
    return 'url("' + encodeURI(this.root + 'telegram-web-k-' + file) + '")';
  }
}

@Component({
  selector: 'i[gtIcon]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'gtIcon', 'aria-hidden': 'true' },
  template:
    '<svg fill="currentColor" width="1em" height="1em" focusable="false"><use [attr.href]="assets.root + \'icons.svg#\' + gtIcon"></use></svg>',
})
export class IconComponent {
  @Input() gtIcon = '';
  constructor(public assets: Assets) {}
}

@Component({
  selector: 'span[gtAvatar]',
  host: { 'aria-hidden': 'true', class: 'avatar', '[class]': 'gtAvatar.tone || "blue"' },
  template:
    '<i *ngIf="saved" gtIcon="bookmark-simple"></i><ng-container *ngIf="!saved">{{ initials(gtAvatar) }}</ng-container>' +
    '<img class="avatarImage" *ngIf="gtAvatar.avatar && gtAvatar.avatar !== missing" [src]="gtAvatar.avatar" alt="" (error)="missing=gtAvatar.avatar">' +
    '<span *ngIf="gtAvatar.presence === \'online\' || (self && gtAvatar.presence !== \'offline\')" class="onlineDot" [attr.data-presence]="gtAvatar.presence"></span>',
})
export class AvatarComponent {
  @Input() gtAvatar!: ChatPerson;
  @Input() saved = false;
  @Input() self = false;
  missing?: string;
  initials = initials;
}

@Directive({ selector: '[gtDismiss]' })
export class DismissDirective {
  @Output() gtDismiss = new EventEmitter<void>();
  constructor(private element: ElementRef<HTMLElement>) {}
  @HostListener('document:pointerdown', ['$event'])
  outside(event: PointerEvent) {
    if (!event.composedPath().includes(this.element.nativeElement)) this.gtDismiss.emit();
  }
  @HostListener('keydown.escape', ['$event'])
  escape(event: Event) {
    event.stopPropagation();
    this.gtDismiss.emit();
  }
}

/** Context menus stay inside the component even when embedded in a narrow host. */
@Directive({ selector: '[gtContext]' })
export class ContextDirective implements OnDestroy {
  @Output() gtContext = new EventEmitter<MouseEvent>();
  private timer?: ReturnType<typeof setTimeout>;
  private held = false;
  @HostListener('contextmenu', ['$event'])
  menu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    this.cancel();
    if (!this.held) this.gtContext.emit(event);
  }
  @HostListener('pointerdown', ['$event'])
  press(event: PointerEvent) {
    this.held = false;
    this.cancel();
    if (event.pointerType === 'touch')
      this.timer = setTimeout(() => {
        this.held = true;
        this.gtContext.emit(event);
      }, 500);
  }
  @HostListener('click', ['$event'])
  click(event: MouseEvent) {
    if (this.held) {
      event.preventDefault();
      event.stopPropagation();
      this.held = false;
    }
  }
  @HostListener('pointerup')
  @HostListener('pointercancel')
  @HostListener('touchmove')
  cancel() {
    clearTimeout(this.timer);
  }
  ngOnDestroy() {
    this.cancel();
  }
}

@Directive({ selector: '[gtPosition]' })
export class PositionDirective {
  @Input() gtPosition!: MouseEvent;
  constructor(private element: ElementRef<HTMLElement>) {}
  ngAfterViewInit() {
    const menu = this.element.nativeElement;
    const rect = menu.offsetParent!.getBoundingClientRect();
    const event = this.gtPosition;
    const trigger = (event.target as Element)?.getBoundingClientRect();
    const x = (event.clientX || trigger?.right || 0) - rect.left;
    const y = (event.clientY || trigger?.bottom || 0) - rect.top;
    menu.style.left = Math.max(6, Math.min(rect.width - menu.offsetWidth - 6, x - menu.offsetWidth)) + 'px';
    menu.style.top = Math.max(6, Math.min(rect.height - menu.offsetHeight - 6, y)) + 'px';
    menu.querySelector('button')?.focus({ preventScroll: true });
  }
}

@Directive({ selector: '[gtFocus]' })
export class FocusDirective {
  constructor(private element: ElementRef<HTMLElement>) {}
  ngAfterViewInit() {
    this.element.nativeElement.focus({ preventScroll: true });
  }
}

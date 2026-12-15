import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  Injectable,
  Input,
  OnChanges,
  OnDestroy,
  Output,
} from '@angular/core';
import { Assets } from './ui';
import { normalize } from './display';

type Entry = [string, string, string, string, string, Record<string, [string, string]>];
interface Index {
  columns: number;
  sheets: [string, string][];
  animations: Record<string, [string, number]>;
}
const code = (symbol: string) => symbol.replace(/\uFE0F/g, '');
const keywords: Record<string, string> = {
  '😀': 'لبخند خنده',
  '😄': 'خنده شادی',
  '😊': 'لبخند خوشحال',
  '😂': 'خنده اشک',
  '🤣': 'قهقهه خنده',
  '😍': 'عشق',
  '❤': 'عشق قلب قرمز',
  '💙': 'قلب آبی',
  '👍': 'تایید عالی لایک',
  '👎': 'دیسلایک',
  '🙏': 'تشکر ممنون',
  '👋': 'سلام خداحافظ',
  '👏': 'تشویق',
  '😢': 'گریه غم',
  '🔥': 'آتش',
  '🎉': 'جشن تبریک',
  '⚽': 'فوتبال',
  '🍎': 'سیب',
  '🐱': 'گربه',
  '☕': 'قهوه چای',
  '🚗': 'ماشین',
  '🇮🇷': 'ایران',
  '✅': 'تیک تایید',
  '💡': 'لامپ ایده',
};
@Injectable({ providedIn: 'root' })
export class EmojiAssets {
  sprites = new Map<string, Record<string, string>>();
  animations = new Map<string, string>();
  private catalog?: Promise<Entry[]>;
  private loading?: Promise<void>;
  constructor(private assets: Assets) {}
  private async json<T>(name: string): Promise<T> {
    const response = await fetch(this.assets.root + name, { credentials: 'same-origin' });
    if (!response.ok) throw new Error('Emoji asset unavailable');
    return response.json();
  }
  list() {
    return (this.catalog ||= this.json<Entry[]>('emoji-catalog.json').catch((error) => {
      this.catalog = undefined;
      throw error;
    }));
  }
  load() {
    return (this.loading ||= this.json<Index>('emoji-assets.json')
      .then((index) => {
        const n = index.columns,
          root = this.assets.root + 'emoji/assets/';
        for (const [file, names] of index.sheets)
          names.split(' ').forEach((symbol, i) => {
            this.sprites.set(symbol, {
              backgroundImage: 'url("' + root + file + '")',
              backgroundSize: n * 100 + '% ' + n * 100 + '%',
              backgroundPosition: ((i % n) * 100) / (n - 1) + '% ' + (Math.floor(i / n) * 100) / (n - 1) + '%',
            });
          });
        for (const [symbol, [file]] of Object.entries(index.animations)) this.animations.set(symbol, root + file);
      })
      .catch(() => {
        this.loading = undefined;
      }));
  }
}

@Component({
  selector: 'gt-emoji',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template:
    '<span *ngIf="style; else unicode" class="fluentEmoji" role="img" [attr.aria-label]="symbol" [ngStyle]="style"><span class="srOnly">{{symbol}}</span></span>' +
    '<ng-template #unicode>{{symbol}}</ng-template><img *ngIf="playing" class="animated" [src]="playing" alt="">',
})
export class EmojiComponent implements OnChanges, OnDestroy {
  @Input() symbol = '';
  style?: Record<string, string>;
  playing?: string;
  private disposed = false;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    private assets: EmojiAssets,
    private cd: ChangeDetectorRef
  ) {}
  ngOnChanges() {
    this.style = this.assets.sprites.get(code(this.symbol));
    if (!this.assets.sprites.size)
      this.assets.load().then(() => {
        if (this.disposed) return;
        this.style = this.assets.sprites.get(code(this.symbol));
        this.cd.markForCheck();
      });
  }
  play() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.playing = this.assets.animations.get(code(this.symbol));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.playing = undefined;
      this.cd.markForCheck();
    }, 3000);
  }
  ngOnDestroy() {
    this.disposed = true;
    clearTimeout(this.timer);
  }
}

const parts =
  /((?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})\uFE0F?\p{Emoji_Modifier}?(?:\u200D(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})\uFE0F?\p{Emoji_Modifier}?)*)|https?:\/\/[^\s<>]+)/gu;
export function emojiCount(text: string) {
  const match = text.match(parts);
  return match &&
    match.length <= 7 &&
    !match.some((item) => item.startsWith('http')) &&
    !text.replace(parts, '').trim()
    ? match.length
    : null;
}
@Component({
  selector: 'gt-text',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template:
    '<ng-container *ngFor="let p of pieces"><a *ngIf="p.url && links" [href]="p.url" target="_blank" rel="noopener noreferrer" dir="ltr">{{p.url}}</a><bdi *ngIf="p.url && !links">{{p.url}}</bdi>' +
    '<gt-emoji #glyph *ngIf="p.emoji" [symbol]="p.emoji" (click)="glyph.play()"></gt-emoji>{{p.plain}}</ng-container>',
})
export class TextComponent {
  @Input() links = true;
  pieces: { url?: string; emoji?: string; plain?: string }[] = [];
  @Input() set text(value: string) {
    this.pieces = value
      .split(parts)
      .map((part, i) =>
        i % 2 === 0 ? { plain: part } : part.startsWith('http') ? { url: part } : { emoji: part }
      );
  }
}

@Component({
  selector: 'gt-picker',
  templateUrl: './picker.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PickerComponent {
  @Output() pick = new EventEmitter<string>();
  @Input() recent: string[] = [];
  groups = [
    ['recent', 'اخیر', '🕒'],
    ['people', 'چهره‌ها و افراد', '😊'],
    ['nature', 'حیوانات و طبیعت', '🐱'],
    ['food', 'خوراکی‌ها', '🍎'],
    ['activity', 'فعالیت‌ها', '⚽'],
    ['travel', 'سفر و مکان‌ها', '🚗'],
    ['objects', 'اشیا', '💡'],
    ['symbols', 'نمادها', '❤️'],
    ['flags', 'پرچم‌ها', '🏁'],
  ];
  labels = ['پیش‌فرض', 'خیلی روشن', 'روشن', 'متوسط', 'تیره', 'خیلی تیره'];
  query = '';
  category = this.groups[1];
  tone = '0';
  limit = 84;
  failed = false;
  entries?: Entry[];
  results: Entry[] = [];
  constructor(
    private assets: EmojiAssets,
    private cd: ChangeDetectorRef
  ) {
    this.load();
  }
  load() {
    this.failed = false;
    this.assets
      .list()
      .then((rows) => {
        this.entries = rows;
        this.filter();
      })
      .catch(() => (this.failed = true))
      .finally(() => this.cd.markForCheck());
  }
  filter() {
    const q = normalize(this.query);
    this.limit = 84;
    const list = this.entries || [];
    if (!q && this.category[0] === 'recent') {
      this.results = this.recent.map((symbol) => ['recent', symbol, symbol, symbol, '', {}] as Entry);
    } else
      this.results = list.filter(([group, symbol, name, label, tags]) =>
        q
          ? normalize([name, symbol, label, tags, keywords[code(symbol)]].join(' ')).includes(q)
          : group === this.category[0]
      );
  }
  symbol(entry: Entry) {
    return entry[5][this.tone]?.[0] || entry[1];
  }
}

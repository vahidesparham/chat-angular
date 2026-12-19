import { ChangeDetectionStrategy, Component, EventEmitter, Injectable, Input, Output, } from '@angular/core';
import { normalize } from './display';
import * as i0 from "@angular/core";
import * as i1 from "./ui";
import * as i2 from "@angular/common";
import * as i3 from "@angular/forms";
const code = (symbol) => symbol.replace(/\uFE0F/g, '');
const keywords = {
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
export class EmojiAssets {
    constructor(assets) {
        this.assets = assets;
        this.sprites = new Map();
        this.animations = new Map();
    }
    async json(name) {
        const response = await fetch(this.assets.root + name, { credentials: 'same-origin' });
        if (!response.ok)
            throw new Error('Emoji asset unavailable');
        return response.json();
    }
    list() {
        return (this.catalog || (this.catalog = this.json('emoji-catalog.json').catch((error) => {
            this.catalog = undefined;
            throw error;
        })));
    }
    load() {
        return (this.loading || (this.loading = this.json('emoji-assets.json')
            .then((index) => {
            const n = index.columns, root = this.assets.root + 'emoji/assets/';
            for (const [file, names] of index.sheets)
                names.split(' ').forEach((symbol, i) => {
                    this.sprites.set(symbol, {
                        backgroundImage: 'url("' + root + file + '")',
                        backgroundSize: n * 100 + '% ' + n * 100 + '%',
                        backgroundPosition: ((i % n) * 100) / (n - 1) + '% ' + (Math.floor(i / n) * 100) / (n - 1) + '%',
                    });
                });
            for (const [symbol, [file]] of Object.entries(index.animations))
                this.animations.set(symbol, root + file);
        })
            .catch(() => {
            this.loading = undefined;
        })));
    }
}
EmojiAssets.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: EmojiAssets, deps: [{ token: i1.Assets }], target: i0.ɵɵFactoryTarget.Injectable });
EmojiAssets.ɵprov = i0.ɵɵngDeclareInjectable({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: EmojiAssets, providedIn: 'root' });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: EmojiAssets, decorators: [{
            type: Injectable,
            args: [{ providedIn: 'root' }]
        }], ctorParameters: function () { return [{ type: i1.Assets }]; } });
export class EmojiComponent {
    constructor(assets, cd) {
        this.assets = assets;
        this.cd = cd;
        this.symbol = '';
        this.disposed = false;
    }
    ngOnChanges() {
        this.style = this.assets.sprites.get(code(this.symbol));
        if (!this.assets.sprites.size)
            this.assets.load().then(() => {
                if (this.disposed)
                    return;
                this.style = this.assets.sprites.get(code(this.symbol));
                this.cd.markForCheck();
            });
    }
    play() {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches)
            return;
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
EmojiComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: EmojiComponent, deps: [{ token: EmojiAssets }, { token: i0.ChangeDetectorRef }], target: i0.ɵɵFactoryTarget.Component });
EmojiComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: EmojiComponent, selector: "gt-emoji", inputs: { symbol: "symbol" }, usesOnChanges: true, ngImport: i0, template: "<span *ngIf=\"style; else unicode\" class=\"fluentEmoji\" role=\"img\" [attr.aria-label]=\"symbol\" [ngStyle]=\"style\"><span class=\"srOnly\">{{symbol}}</span></span><ng-template #unicode>{{symbol}}</ng-template><img *ngIf=\"playing\" class=\"animated\" [src]=\"playing\" alt=\"\">", isInline: true, dependencies: [{ kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "directive", type: i2.NgStyle, selector: "[ngStyle]", inputs: ["ngStyle"] }], changeDetection: i0.ChangeDetectionStrategy.OnPush });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: EmojiComponent, decorators: [{
            type: Component,
            args: [{
                    selector: 'gt-emoji',
                    changeDetection: ChangeDetectionStrategy.OnPush,
                    template: '<span *ngIf="style; else unicode" class="fluentEmoji" role="img" [attr.aria-label]="symbol" [ngStyle]="style"><span class="srOnly">{{symbol}}</span></span>' +
                        '<ng-template #unicode>{{symbol}}</ng-template><img *ngIf="playing" class="animated" [src]="playing" alt="">',
                }]
        }], ctorParameters: function () { return [{ type: EmojiAssets }, { type: i0.ChangeDetectorRef }]; }, propDecorators: { symbol: [{
                type: Input
            }] } });
const parts = /((?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})\uFE0F?\p{Emoji_Modifier}?(?:\u200D(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})\uFE0F?\p{Emoji_Modifier}?)*)|https?:\/\/[^\s<>]+)/gu;
export function emojiCount(text) {
    const match = text.match(parts);
    return match &&
        match.length <= 7 &&
        !match.some((item) => item.startsWith('http')) &&
        !text.replace(parts, '').trim()
        ? match.length
        : null;
}
export class TextComponent {
    constructor() {
        this.links = true;
        this.pieces = [];
    }
    set text(value) {
        this.pieces = value
            .split(parts)
            .map((part, i) => i % 2 === 0 ? { plain: part } : part.startsWith('http') ? { url: part } : { emoji: part });
    }
}
TextComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: TextComponent, deps: [], target: i0.ɵɵFactoryTarget.Component });
TextComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: TextComponent, selector: "gt-text", inputs: { links: "links", text: "text" }, ngImport: i0, template: "<ng-container *ngFor=\"let p of pieces\"><a *ngIf=\"p.url && links\" [href]=\"p.url\" target=\"_blank\" rel=\"noopener noreferrer\" dir=\"ltr\">{{p.url}}</a><bdi *ngIf=\"p.url && !links\">{{p.url}}</bdi><gt-emoji #glyph *ngIf=\"p.emoji\" [symbol]=\"p.emoji\" (click)=\"glyph.play()\"></gt-emoji>{{p.plain}}</ng-container>", isInline: true, dependencies: [{ kind: "directive", type: i2.NgForOf, selector: "[ngFor][ngForOf]", inputs: ["ngForOf", "ngForTrackBy", "ngForTemplate"] }, { kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "component", type: EmojiComponent, selector: "gt-emoji", inputs: ["symbol"] }], changeDetection: i0.ChangeDetectionStrategy.OnPush });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: TextComponent, decorators: [{
            type: Component,
            args: [{
                    selector: 'gt-text',
                    changeDetection: ChangeDetectionStrategy.OnPush,
                    template: '<ng-container *ngFor="let p of pieces"><a *ngIf="p.url && links" [href]="p.url" target="_blank" rel="noopener noreferrer" dir="ltr">{{p.url}}</a><bdi *ngIf="p.url && !links">{{p.url}}</bdi>' +
                        '<gt-emoji #glyph *ngIf="p.emoji" [symbol]="p.emoji" (click)="glyph.play()"></gt-emoji>{{p.plain}}</ng-container>',
                }]
        }], propDecorators: { links: [{
                type: Input
            }], text: [{
                type: Input
            }] } });
export class PickerComponent {
    constructor(assets, cd) {
        this.assets = assets;
        this.cd = cd;
        this.pick = new EventEmitter();
        this.recent = [];
        this.groups = [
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
        this.labels = ['پیش‌فرض', 'خیلی روشن', 'روشن', 'متوسط', 'تیره', 'خیلی تیره'];
        this.query = '';
        this.category = this.groups[1];
        this.tone = '0';
        this.limit = 84;
        this.failed = false;
        this.results = [];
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
            this.results = this.recent.map((symbol) => ['recent', symbol, symbol, symbol, '', {}]);
        }
        else
            this.results = list.filter(([group, symbol, name, label, tags]) => q
                ? normalize([name, symbol, label, tags, keywords[code(symbol)]].join(' ')).includes(q)
                : group === this.category[0]);
    }
    symbol(entry) {
        return entry[5][this.tone]?.[0] || entry[1];
    }
}
PickerComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: PickerComponent, deps: [{ token: EmojiAssets }, { token: i0.ChangeDetectorRef }], target: i0.ɵɵFactoryTarget.Component });
PickerComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: PickerComponent, selector: "gt-picker", inputs: { recent: "recent" }, outputs: { pick: "pick" }, ngImport: i0, template: "<div class=\"emojiPicker\">\n  <div class=\"emojiSearch\">\n    <i gtIcon=\"magnifying-glass\"></i>\n    <input gtFocus placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0634\u06A9\u0644\u06A9\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0634\u06A9\u0644\u06A9\" [(ngModel)]=\"query\" (input)=\"filter(); list.scrollTop=0\">\n  </div>\n  <div class=\"emojiCategories\">\n    <button *ngFor=\"let g of groups\" [title]=\"g[1]\" [attr.aria-label]=\"g[1]\" [attr.aria-pressed]=\"!query && g === category\"\n      (click)=\"category=g;query='';filter();list.scrollTop=0\"><gt-emoji [symbol]=\"g[2]\"></gt-emoji></button>\n  </div>\n  <div class=\"emojiGroupHeading\">{{query ? '\u0646\u062A\u0627\u06CC\u062C \u062C\u0633\u062A\u200C\u0648\u062C\u0648' : category[1]}}\n    <select aria-label=\"\u0631\u0646\u06AF \u067E\u0648\u0633\u062A\" [(ngModel)]=\"tone\"><option *ngFor=\"let label of labels; index as i\" [value]=\"i\">{{label}}</option></select>\n  </div>\n  <div class=\"emojiResults\" #list (scroll)=\"list.scrollHeight-list.scrollTop-list.clientHeight < 70 && limit < results.length && (limit=limit+84)\">\n    <div class=\"emojiGrid\">\n      <button *ngFor=\"let e of results | slice:0:limit\" [title]=\"e[3]\" [attr.aria-label]=\"symbol(e)\" (click)=\"pick.emit(symbol(e))\">\n        <gt-emoji [symbol]=\"symbol(e)\"></gt-emoji>\n      </button>\n    </div>\n    <p *ngIf=\"!entries && !failed\">\u062F\u0631 \u062D\u0627\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A \u0634\u06A9\u0644\u06A9\u200C\u0647\u0627\u2026</p>\n    <p *ngIf=\"entries && !results.length\">\u0634\u06A9\u0644\u06A9\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.</p>\n    <button *ngIf=\"failed\" (click)=\"load()\">\u062A\u0644\u0627\u0634 \u062F\u0648\u0628\u0627\u0631\u0647</button>\n    <button class=\"emojiMore\" *ngIf=\"limit < results.length\" (click)=\"limit=limit+84\">\u0646\u0645\u0627\u06CC\u0634 \u0628\u06CC\u0634\u062A\u0631</button>\n  </div>\n</div>\n", dependencies: [{ kind: "directive", type: i2.NgForOf, selector: "[ngFor][ngForOf]", inputs: ["ngForOf", "ngForTrackBy", "ngForTemplate"] }, { kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "directive", type: i3.NgSelectOption, selector: "option", inputs: ["ngValue", "value"] }, { kind: "directive", type: i3.ɵNgSelectMultipleOption, selector: "option", inputs: ["ngValue", "value"] }, { kind: "directive", type: i3.DefaultValueAccessor, selector: "input:not([type=checkbox])[formControlName],textarea[formControlName],input:not([type=checkbox])[formControl],textarea[formControl],input:not([type=checkbox])[ngModel],textarea[ngModel],[ngDefaultControl]" }, { kind: "directive", type: i3.SelectControlValueAccessor, selector: "select:not([multiple])[formControlName],select:not([multiple])[formControl],select:not([multiple])[ngModel]", inputs: ["compareWith"] }, { kind: "directive", type: i3.NgControlStatus, selector: "[formControlName],[ngModel],[formControl]" }, { kind: "directive", type: i3.NgModel, selector: "[ngModel]:not([formControlName]):not([formControl])", inputs: ["name", "disabled", "ngModel", "ngModelOptions"], outputs: ["ngModelChange"], exportAs: ["ngModel"] }, { kind: "component", type: i1.IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }, { kind: "directive", type: i1.FocusDirective, selector: "[gtFocus]" }, { kind: "component", type: EmojiComponent, selector: "gt-emoji", inputs: ["symbol"] }, { kind: "pipe", type: i2.SlicePipe, name: "slice" }], changeDetection: i0.ChangeDetectionStrategy.OnPush });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: PickerComponent, decorators: [{
            type: Component,
            args: [{ selector: 'gt-picker', changeDetection: ChangeDetectionStrategy.OnPush, template: "<div class=\"emojiPicker\">\n  <div class=\"emojiSearch\">\n    <i gtIcon=\"magnifying-glass\"></i>\n    <input gtFocus placeholder=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0634\u06A9\u0644\u06A9\" aria-label=\"\u062C\u0633\u062A\u200C\u0648\u062C\u0648\u06CC \u0634\u06A9\u0644\u06A9\" [(ngModel)]=\"query\" (input)=\"filter(); list.scrollTop=0\">\n  </div>\n  <div class=\"emojiCategories\">\n    <button *ngFor=\"let g of groups\" [title]=\"g[1]\" [attr.aria-label]=\"g[1]\" [attr.aria-pressed]=\"!query && g === category\"\n      (click)=\"category=g;query='';filter();list.scrollTop=0\"><gt-emoji [symbol]=\"g[2]\"></gt-emoji></button>\n  </div>\n  <div class=\"emojiGroupHeading\">{{query ? '\u0646\u062A\u0627\u06CC\u062C \u062C\u0633\u062A\u200C\u0648\u062C\u0648' : category[1]}}\n    <select aria-label=\"\u0631\u0646\u06AF \u067E\u0648\u0633\u062A\" [(ngModel)]=\"tone\"><option *ngFor=\"let label of labels; index as i\" [value]=\"i\">{{label}}</option></select>\n  </div>\n  <div class=\"emojiResults\" #list (scroll)=\"list.scrollHeight-list.scrollTop-list.clientHeight < 70 && limit < results.length && (limit=limit+84)\">\n    <div class=\"emojiGrid\">\n      <button *ngFor=\"let e of results | slice:0:limit\" [title]=\"e[3]\" [attr.aria-label]=\"symbol(e)\" (click)=\"pick.emit(symbol(e))\">\n        <gt-emoji [symbol]=\"symbol(e)\"></gt-emoji>\n      </button>\n    </div>\n    <p *ngIf=\"!entries && !failed\">\u062F\u0631 \u062D\u0627\u0644 \u062F\u0631\u06CC\u0627\u0641\u062A \u0634\u06A9\u0644\u06A9\u200C\u0647\u0627\u2026</p>\n    <p *ngIf=\"entries && !results.length\">\u0634\u06A9\u0644\u06A9\u06CC \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F.</p>\n    <button *ngIf=\"failed\" (click)=\"load()\">\u062A\u0644\u0627\u0634 \u062F\u0648\u0628\u0627\u0631\u0647</button>\n    <button class=\"emojiMore\" *ngIf=\"limit < results.length\" (click)=\"limit=limit+84\">\u0646\u0645\u0627\u06CC\u0634 \u0628\u06CC\u0634\u062A\u0631</button>\n  </div>\n</div>\n" }]
        }], ctorParameters: function () { return [{ type: EmojiAssets }, { type: i0.ChangeDetectorRef }]; }, propDecorators: { pick: [{
                type: Output
            }], recent: [{
                type: Input
            }] } });
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiZW1vamkuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi8uLi9wcm9qZWN0cy9jaGF0L3NyYy9saWIvZW1vamkudHMiLCIuLi8uLi8uLi8uLi9wcm9qZWN0cy9jaGF0L3NyYy9saWIvcGlja2VyLmh0bWwiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6IkFBQUEsT0FBTyxFQUNMLHVCQUF1QixFQUV2QixTQUFTLEVBQ1QsWUFBWSxFQUNaLFVBQVUsRUFDVixLQUFLLEVBR0wsTUFBTSxHQUNQLE1BQU0sZUFBZSxDQUFDO0FBRXZCLE9BQU8sRUFBRSxTQUFTLEVBQUUsTUFBTSxXQUFXLENBQUM7Ozs7O0FBUXRDLE1BQU0sSUFBSSxHQUFHLENBQUMsTUFBYyxFQUFFLEVBQUUsQ0FBQyxNQUFNLENBQUMsT0FBTyxDQUFDLFNBQVMsRUFBRSxFQUFFLENBQUMsQ0FBQztBQUMvRCxNQUFNLFFBQVEsR0FBMkI7SUFDdkMsSUFBSSxFQUFFLFlBQVk7SUFDbEIsSUFBSSxFQUFFLFdBQVc7SUFDakIsSUFBSSxFQUFFLGNBQWM7SUFDcEIsSUFBSSxFQUFFLFVBQVU7SUFDaEIsSUFBSSxFQUFFLFlBQVk7SUFDbEIsSUFBSSxFQUFFLEtBQUs7SUFDWCxHQUFHLEVBQUUsY0FBYztJQUNuQixJQUFJLEVBQUUsU0FBUztJQUNmLElBQUksRUFBRSxpQkFBaUI7SUFDdkIsSUFBSSxFQUFFLFNBQVM7SUFDZixJQUFJLEVBQUUsWUFBWTtJQUNsQixJQUFJLEVBQUUsY0FBYztJQUNwQixJQUFJLEVBQUUsT0FBTztJQUNiLElBQUksRUFBRSxTQUFTO0lBQ2YsSUFBSSxFQUFFLEtBQUs7SUFDWCxJQUFJLEVBQUUsV0FBVztJQUNqQixHQUFHLEVBQUUsUUFBUTtJQUNiLElBQUksRUFBRSxLQUFLO0lBQ1gsSUFBSSxFQUFFLE1BQU07SUFDWixHQUFHLEVBQUUsVUFBVTtJQUNmLElBQUksRUFBRSxPQUFPO0lBQ2IsTUFBTSxFQUFFLE9BQU87SUFDZixHQUFHLEVBQUUsV0FBVztJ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QUFjOzJGQXFFZCxlQUFlO2tCQUwzQixTQUFTOytCQUNFLFdBQVcsbUJBRUosdUJBQXVCLENBQUMsTUFBTTswREF5QjdCLFdBQVcsMERBdEJuQixJQUFJO3NCQUFiLE1BQU07Z0JBQ0UsTUFBTTtzQkFBZCxLQUFLIiwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0IHtcbiAgQ2hhbmdlRGV0ZWN0aW9uU3RyYXRlZ3ksXG4gIENoYW5nZURldGVjdG9yUmVmLFxuICBDb21wb25lbnQsXG4gIEV2ZW50RW1pdHRlcixcbiAgSW5qZWN0YWJsZSxcbiAgSW5wdXQsXG4gIE9uQ2hhbmdlcyxcbiAgT25EZXN0cm95LFxuICBPdXRwdXQsXG59IGZyb20gJ0Bhbmd1bGFyL2NvcmUnO1xuaW1wb3J0IHsgQXNzZXRzIH0gZnJvbSAnLi91aSc7XG5pbXBvcnQgeyBub3JtYWxpemUgfSBmcm9tICcuL2Rpc3BsYXknO1xuXG50eXBlIEVudHJ5ID0gW3N0cmluZywgc3RyaW5nLCBzdHJpbmcsIHN0cmluZywgc3RyaW5nLCBSZWNvcmQ8c3RyaW5nLCBbc3RyaW5nLCBzdHJpbmddPl07XG5pbnRlcmZhY2UgSW5kZXgge1xuICBjb2x1bW5zOiBudW1iZXI7XG4gIHNoZWV0czogW3N0cmluZywgc3RyaW5nXVtdO1xuICBhbmltYXRpb25zOiBSZWNvcmQ8c3RyaW5nLCBbc3RyaW5nLCBudW1iZXJdPjtcbn1cbmNvbnN0IGNvZGUgPSAoc3ltYm9sOiBzdHJpbmcpID0+IHN5bWJvbC5yZXBsYWNlKC9cXHVGRTBGL2csICcnKTtcbmNvbnN0IGtleXdvcmRzOiBSZWNvcmQ8c3RyaW5nLCBzdHJpbmc+ID0ge1xuICAn8J+YgCc6ICfZhNio2K7ZhtivINiu2YbYr9mHJyxcbiAgJ/CfmIQnOiAn2K7Zhtiv2Ycg2LTYp9iv24wnLFxuICAn8J+Yiic6ICfZhNio2K7ZhtivINiu2YjYtNit2KfZhCcsXG4gICfwn5iCJzogJ9iu2YbYr9mHINin2LTaqScsXG4gICfwn6SjJzogJ9mC2YfZgtmH2Ycg2K7Zhtiv2YcnLFxuICAn8J+YjSc6ICfYudi02YInLFxuICAn4p2kJzogJ9i52LTZgiDZgtmE2Kgg2YLYsdmF2LInLFxuICAn8J+SmSc6ICfZgtmE2Kgg2KLYqNuMJyxcbiAgJ/CfkY0nOiAn2KrYp9uM24zYryDYudin2YTbjCDZhNin24zaqScsXG4gICfwn5GOJzogJ9iv24zYs9mE2KfbjNqpJyxcbiAgJ/CfmY8nOiAn2KrYtNqp2LEg2YXZhdmG2YjZhicsXG4gICfwn5GLJzogJ9iz2YTYp9mFINiu2K/Yp9it2KfZgdi4JyxcbiAgJ/CfkY8nOiAn2KrYtNmI24zZgicsXG4gICfwn5iiJzogJ9qv2LHbjNmHINi62YUnLFxuICAn8J+UpSc6ICfYotiq2LQnLFxuICAn8J+OiSc6ICfYrNi02YYg2KrYqNix24zaqScsXG4gICfimr0nOiAn2YHZiNiq2KjYp9mEJyxcbiAgJ/CfjY4nOiAn2LPbjNioJyxcbiAgJ/CfkLEnOiAn2q/Ysdio2YcnLFxuICAn4piVJzogJ9mC2YfZiNmHINqG2KfbjCcsXG4gICfwn5qXJzogJ9mF2KfYtNuM2YYnLFxuICAn8J+HrvCfh7cnOiAn2KfbjNix2KfZhicsXG4gICfinIUnOiAn2KrbjNqpINiq2KfbjNuM2K8nLFxuICAn8J+SoSc6ICfZhNin2YXZviDYp9uM2K/ZhycsXG59O1xuQEluamVjdGFibGUoeyBwcm92aWRlZEluOiAncm9vdCcgfSlcbmV4cG9ydCBjbGFzcyBFbW9qaUFzc2V0cyB7XG4gIHNwcml0ZXMgPSBuZXcgTWFwPHN0cmluZywgUmVjb3JkPHN0cmluZywgc3RyaW5nPj4oKTtcbiAgYW5pbWF0aW9ucyA9IG5ldyBNYXA8c3RyaW5nLCBzdHJpbmc+KCk7XG4gIHByaXZhdGUgY2F0YWxvZz86IFByb21pc2U8RW50cnlbXT47XG4gIHByaXZhdGUgbG9hZGluZz86IFByb21pc2U8dm9pZD47XG4gIGNvbnN0cnVjdG9yKHByaXZhdGUgYXNzZXRzOiBBc3NldHMpIHt9XG4gIHByaXZhdGUgYXN5bmMganNvbjxUPihuYW1lOiBzdHJpbmcpOiBQcm9taXNlPFQ+IHtcbiAgICBjb25zdCByZXNwb25zZSA9IGF3YWl0IGZldGNoKHRoaXMuYXNzZXRzLnJvb3QgKyBuYW1lLCB7IGNyZWRlbnRpYWxzOiAnc2FtZS1vcmlnaW4nIH0pO1xuICAgIGlmICghcmVzcG9uc2Uub2spIHRocm93IG5ldyBFcnJvcignRW1vamkgYXNzZXQgdW5hdmFpbGFibGUnKTtcbiAgICByZXR1cm4gcmVzcG9uc2UuanNvbigpO1xuICB9XG4gIGxpc3QoKSB7XG4gICAgcmV0dXJuICh0aGlzLmNhdGFsb2cgfHw9IHRoaXMuanNvbjxFbnRyeVtdPignZW1vamktY2F0YWxvZy5qc29uJykuY2F0Y2goKGVycm9yKSA9PiB7XG4gICAgICB0aGlzLmNhdGFsb2cgPSB1bmRlZmluZWQ7XG4gICAgICB0aHJvdyBlcnJvcjtcbiAgICB9KSk7XG4gIH1cbiAgbG9hZCgpIHtcbiAgICByZXR1cm4gKHRoaXMubG9hZGluZyB8fD0gdGhpcy5qc29uPEluZGV4PignZW1vamktYXNzZXRzLmpzb24nKVxuICAgICAgLnRoZW4oKGluZGV4KSA9PiB7XG4gICAgICAgIGNvbnN0IG4gPSBpbmRleC5jb2x1bW5zLFxuICAgICAgICAgIHJvb3QgPSB0aGlzLmFzc2V0cy5yb290ICsgJ2Vtb2ppL2Fzc2V0cy8nO1xuICAgICAgICBmb3IgKGNvbnN0IFtmaWxlLCBuYW1lc10gb2YgaW5kZXguc2hlZXRzKVxuICAgICAgICAgIG5hbWVzLnNwbGl0KCcgJykuZm9yRWFjaCgoc3ltYm9sLCBpKSA9PiB7XG4gICAgICAgICAgICB0aGlzLnNwcml0ZXMuc2V0KHN5bWJvbCwge1xuICAgICAgICAgICAgICBiYWNrZ3JvdW5kSW1hZ2U6ICd1cmwoXCInICsgcm9vdCArIGZpbGUgKyAnXCIpJyxcbiAgICAgICAgICAgICAgYmFja2dyb3VuZFNpemU6IG4gKiAxMDAgKyAnJSAnICsgbiAqIDEwMCArICclJyxcbiAgICAgICAgICAgICAgYmFja2dyb3VuZFBvc2l0aW9uOiAoKGkgJSBuKSAqIDEwMCkgLyAobiAtIDEpICsgJyUgJyArIChNYXRoLmZsb29yKGkgLyBuKSAqIDEwMCkgLyAobiAtIDEpICsgJyUnLFxuICAgICAgICAgICAgfSk7XG4gICAgICAgICAgfSk7XG4gICAgICAgIGZvciAoY29uc3QgW3N5bWJvbCwgW2ZpbGVdXSBvZiBPYmplY3QuZW50cmllcyhpbmRleC5hbmltYXRpb25zKSkgdGhpcy5hbmltYXRpb25zLnNldChzeW1ib2wsIHJvb3QgKyBmaWxlKTtcbiAgICAgIH0pXG4gICAgICAuY2F0Y2goKCkgPT4ge1xuICAgICAgICB0aGlzLmxvYWRpbmcgPSB1bmRlZmluZWQ7XG4gICAgICB9KSk7XG4gIH1cbn1cblxuQENvbXBvbmVudCh7XG4gIHNlbGVjdG9yOiAnZ3QtZW1vamknLFxuICBjaGFuZ2VEZXRlY3Rpb246IENoYW5nZURldGVjdGlvblN0cmF0ZWd5Lk9uUHVzaCxcbiAgdGVtcGxhdGU6XG4gICAgJzxzcGFuICpuZ0lmPVwic3R5bGU7IGVsc2UgdW5pY29kZVwiIGNsYXNzPVwiZmx1ZW50RW1vamlcIiByb2xlPVwiaW1nXCIgW2F0dHIuYXJpYS1sYWJlbF09XCJzeW1ib2xcIiBbbmdTdHlsZV09XCJzdHlsZVwiPjxzcGFuIGNsYXNzPVwic3JPbmx5XCI+e3tzeW1ib2x9fTwvc3Bhbj48L3NwYW4+JyArXG4gICAgJzxuZy10ZW1wbGF0ZSAjdW5pY29kZT57e3N5bWJvbH19PC9uZy10ZW1wbGF0ZT48aW1nICpuZ0lmPVwicGxheWluZ1wiIGNsYXNzPVwiYW5pbWF0ZWRcIiBbc3JjXT1cInBsYXlpbmdcIiBhbHQ9XCJcIj4nLFxufSlcbmV4cG9ydCBjbGFzcyBFbW9qaUNvbXBvbmVudCBpbXBsZW1lbnRzIE9uQ2hhbmdlcywgT25EZXN0cm95IHtcbiAgQElucHV0KCkgc3ltYm9sID0gJyc7XG4gIHN0eWxlPzogUmVjb3JkPHN0cmluZywgc3RyaW5nPjtcbiAgcGxheWluZz86IHN0cmluZztcbiAgcHJpdmF0ZSBkaXNwb3NlZCA9IGZhbHNlO1xuICBwcml2YXRlIHRpbWVyPzogUmV0dXJuVHlwZTx0eXBlb2Ygc2V0VGltZW91dD47XG4gIGNvbnN0cnVjdG9yKFxuICAgIHByaXZhdGUgYXNzZXRzOiBFbW9qaUFzc2V0cyxcbiAgICBwcml2YXRlIGNkOiBDaGFuZ2VEZXRlY3RvclJlZlxuICApIHt9XG4gIG5nT25DaGFuZ2VzKCkge1xuICAgIHRoaXMuc3R5bGUgPSB0aGlzLmFzc2V0cy5zcHJpdGVzLmdldChjb2RlKHRoaXMuc3ltYm9sKSk7XG4gICAgaWYgKCF0aGlzLmFzc2V0cy5zcHJpdGVzLnNpemUpXG4gICAgICB0aGlzLmFzc2V0cy5sb2FkKCkudGhlbigoKSA9PiB7XG4gICAgICAgIGlmICh0aGlzLmRpc3Bvc2VkKSByZXR1cm47XG4gICAgICAgIHRoaXMuc3R5bGUgPSB0aGlzLmFzc2V0cy5zcHJpdGVzLmdldChjb2RlKHRoaXMuc3ltYm9sKSk7XG4gICAgICAgIHRoaXMuY2QubWFya0ZvckNoZWNrKCk7XG4gICAgICB9KTtcbiAgfVxuICBwbGF5KCkge1xuICAgIGlmIChtYXRjaE1lZGlhKCcocHJlZmVycy1yZWR1Y2VkLW1vdGlvbjogcmVkdWNlKScpLm1hdGNoZXMpIHJldHVybjtcbiAgICB0aGlzLnBsYXlpbmcgPSB0aGlzLmFzc2V0cy5hbmltYXRpb25zLmdldChjb2RlKHRoaXMuc3ltYm9sKSk7XG4gICAgY2xlYXJUaW1lb3V0KHRoaXMudGltZXIpO1xuICAgIHRoaXMudGltZXIgPSBzZXRUaW1lb3V0KCgpID0+IHtcbiAgICAgIHRoaXMucGxheWluZyA9IHVuZGVmaW5lZDtcbiAgICAgIHRoaXMuY2QubWFya0ZvckNoZWNrKCk7XG4gICAgfSwgMzAwMCk7XG4gIH1cbiAgbmdPbkRlc3Ryb3koKSB7XG4gICAgdGhpcy5kaXNwb3NlZCA9IHRydWU7XG4gICAgY2xlYXJUaW1lb3V0KHRoaXMudGltZXIpO1xuICB9XG59XG5cbmNvbnN0IHBhcnRzID1cbiAgLygoPzpcXHB7UmVnaW9uYWxfSW5kaWNhdG9yfXsyfXxbMC05IypdXFx1RkUwRj9cXHUyMEUzfCg/OlxccHtFeHRlbmRlZF9QaWN0b2dyYXBoaWN9fFxccHtFbW9qaV9QcmVzZW50YXRpb259KVxcdUZFMEY/XFxwe0Vtb2ppX01vZGlmaWVyfT8oPzpcXHUyMDBEKD86XFxwe0V4dGVuZGVkX1BpY3RvZ3JhcGhpY318XFxwe0Vtb2ppX1ByZXNlbnRhdGlvbn0pXFx1RkUwRj9cXHB7RW1vamlfTW9kaWZpZXJ9PykqKXxodHRwcz86XFwvXFwvW15cXHM8Pl0rKS9ndTtcbmV4cG9ydCBmdW5jdGlvbiBlbW9qaUNvdW50KHRleHQ6IHN0cmluZykge1xuICBjb25zdCBtYXRjaCA9IHRleHQubWF0Y2gocGFydHMpO1xuICByZXR1cm4gbWF0Y2ggJiZcbiAgICBtYXRjaC5sZW5ndGggPD0gNyAmJlxuICAgICFtYXRjaC5zb21lKChpdGVtKSA9PiBpdGVtLnN0YXJ0c1dpdGgoJ2h0dHAnKSkgJiZcbiAgICAhdGV4dC5yZXBsYWNlKHBhcnRzLCAnJykudHJpbSgpXG4gICAgPyBtYXRjaC5sZW5ndGhcbiAgICA6IG51bGw7XG59XG5AQ29tcG9uZW50KHtcbiAgc2VsZWN0b3I6ICdndC10ZXh0JyxcbiAgY2hhbmdlRGV0ZWN0aW9uOiBDaGFuZ2VEZXRlY3Rpb25TdHJhdGVneS5PblB1c2gsXG4gIHRlbXBsYXRlOlxuICAgICc8bmctY29udGFpbmVyICpuZ0Zvcj1cImxldCBwIG9mIHBpZWNlc1wiPjxhICpuZ0lmPVwicC51cmwgJiYgbGlua3NcIiBbaHJlZl09XCJwLnVybFwiIHRhcmdldD1cIl9ibGFua1wiIHJlbD1cIm5vb3BlbmVyIG5vcmVmZXJyZXJcIiBkaXI9XCJsdHJcIj57e3AudXJsfX08L2E+PGJkaSAqbmdJZj1cInAudXJsICYmICFsaW5rc1wiPnt7cC51cmx9fTwvYmRpPicgK1xuICAgICc8Z3QtZW1vamkgI2dseXBoICpuZ0lmPVwicC5lbW9qaVwiIFtzeW1ib2xdPVwicC5lbW9qaVwiIChjbGljayk9XCJnbHlwaC5wbGF5KClcIj48L2d0LWVtb2ppPnt7cC5wbGFpbn19PC9uZy1jb250YWluZXI+Jyxcbn0pXG5leHBvcnQgY2xhc3MgVGV4dENvbXBvbmVudCB7XG4gIEBJbnB1dCgpIGxpbmtzID0gdHJ1ZTtcbiAgcGllY2VzOiB7IHVybD86IHN0cmluZzsgZW1vamk/OiBzdHJpbmc7IHBsYWluPzogc3RyaW5nIH1bXSA9IFtdO1xuICBASW5wdXQoKSBzZXQgdGV4dCh2YWx1ZTogc3RyaW5nKSB7XG4gICAgdGhpcy5waWVjZXMgPSB2YWx1ZVxuICAgICAgLnNwbGl0KHBhcnRzKVxuICAgICAgLm1hcCgocGFydCwgaSkgPT5cbiAgICAgICAgaSAlIDIgPT09IDAgPyB7IHBsYWluOiBwYXJ0IH0gOiBwYXJ0LnN0YXJ0c1dpdGgoJ2h0dHAnKSA/IHsgdXJsOiBwYXJ0IH0gOiB7IGVtb2ppOiBwYXJ0IH1cbiAgICAgICk7XG4gIH1cbn1cblxuQENvbXBvbmVudCh7XG4gIHNlbGVjdG9yOiAnZ3QtcGlja2VyJyxcbiAgdGVtcGxhdGVVcmw6ICcuL3BpY2tlci5odG1sJyxcbiAgY2hhbmdlRGV0ZWN0aW9uOiBDaGFuZ2VEZXRlY3Rpb25TdHJhdGVneS5PblB1c2gsXG59KVxuZXhwb3J0IGNsYXNzIFBpY2tlckNvbXBvbmVudCB7XG4gIEBPdXRwdXQoKSBwaWNrID0gbmV3IEV2ZW50RW1pdHRlcjxzdHJpbmc+KCk7XG4gIEBJbnB1dCgpIHJlY2VudDogc3RyaW5nW10gPSBbXTtcbiAgZ3JvdXBzID0gW1xuICAgIFsncmVjZW50JywgJ9in2K7bjNixJywgJ/CflZInXSxcbiAgICBbJ3Blb3BsZScsICfahtmH2LHZh+KAjNmH2Kcg2Ygg2KfZgdix2KfYrycsICfwn5iKJ10sXG4gICAgWyduYXR1cmUnLCAn2K3bjNmI2KfZhtin2Kog2Ygg2LfYqNuM2LnYqicsICfwn5CxJ10sXG4gICAgWydmb29kJywgJ9iu2YjYsdin2qnbjOKAjNmH2KcnLCAn8J+NjiddLFxuICAgIFsnYWN0aXZpdHknLCAn2YHYudin2YTbjNiq4oCM2YfYpycsICfimr0nXSxcbiAgICBbJ3RyYXZlbCcsICfYs9mB2LEg2Ygg2YXaqdin2YbigIzZh9inJywgJ/CfmpcnXSxcbiAgICBbJ29iamVjdHMnLCAn2KfYtNuM2KcnLCAn8J+SoSddLFxuICAgIFsnc3ltYm9scycsICfZhtmF2KfYr9mH2KcnLCAn4p2k77iPJ10sXG4gICAgWydmbGFncycsICfZvtix2obZheKAjNmH2KcnLCAn8J+PgSddLFxuICBdO1xuICBsYWJlbHMgPSBbJ9m+24zYtOKAjNmB2LHYticsICfYrtuM2YTbjCDYsdmI2LTZhicsICfYsdmI2LTZhicsICfZhdiq2YjYs9i3JywgJ9iq24zYsdmHJywgJ9iu24zZhNuMINiq24zYsdmHJ107XG4gIHF1ZXJ5ID0gJyc7XG4gIGNhdGVnb3J5ID0gdGhpcy5ncm91cHNbMV07XG4gIHRvbmUgPSAnMCc7XG4gIGxpbWl0ID0gODQ7XG4gIGZhaWxlZCA9IGZhbHNlO1xuICBlbnRyaWVzPzogRW50cnlbXTtcbiAgcmVzdWx0czogRW50cnlbXSA9IFtdO1xuICBjb25zdHJ1Y3RvcihcbiAgICBwcml2YXRlIGFzc2V0czogRW1vamlBc3NldHMsXG4gICAgcHJpdmF0ZSBjZDogQ2hhbmdlRGV0ZWN0b3JSZWZcbiAgKSB7XG4gICAgdGhpcy5sb2FkKCk7XG4gIH1cbiAgbG9hZCgpIHtcbiAgICB0aGlzLmZhaWxlZCA9IGZhbHNlO1xuICAgIHRoaXMuYXNzZXRzXG4gICAgICAubGlzdCgpXG4gICAgICAudGhlbigocm93cykgPT4ge1xuICAgICAgICB0aGlzLmVudHJpZXMgPSByb3dzO1xuICAgICAgICB0aGlzLmZpbHRlcigpO1xuICAgICAgfSlcbiAgICAgIC5jYXRjaCgoKSA9PiAodGhpcy5mYWlsZWQgPSB0cnVlKSlcbiAgICAgIC5maW5hbGx5KCgpID0+IHRoaXMuY2QubWFya0ZvckNoZWNrKCkpO1xuICB9XG4gIGZpbHRlcigpIHtcbiAgICBjb25zdCBxID0gbm9ybWFsaXplKHRoaXMucXVlcnkpO1xuICAgIHRoaXMubGltaXQgPSA4NDtcbiAgICBjb25zdCBsaXN0ID0gdGhpcy5lbnRyaWVzIHx8IFtdO1xuICAgIGlmICghcSAmJiB0aGlzLmNhdGVnb3J5WzBdID09PSAncmVjZW50Jykge1xuICAgICAgdGhpcy5yZXN1bHRzID0gdGhpcy5yZWNlbnQubWFwKChzeW1ib2wpID0+IFsncmVjZW50Jywgc3ltYm9sLCBzeW1ib2wsIHN5bWJvbCwgJycsIHt9XSBhcyBFbnRyeSk7XG4gICAgfSBlbHNlXG4gICAgICB0aGlzLnJlc3VsdHMgPSBsaXN0LmZpbHRlcigoW2dyb3VwLCBzeW1ib2wsIG5hbWUsIGxhYmVsLCB0YWdzXSkgPT5cbiAgICAgICAgcVxuICAgICAgICAgID8gbm9ybWFsaXplKFtuYW1lLCBzeW1ib2wsIGxhYmVsLCB0YWdzLCBrZXl3b3Jkc1tjb2RlKHN5bWJvbCldXS5qb2luKCcgJykpLmluY2x1ZGVzKHEpXG4gICAgICAgICAgOiBncm91cCA9PT0gdGhpcy5jYXRlZ29yeVswXVxuICAgICAgKTtcbiAgfVxuICBzeW1ib2woZW50cnk6IEVudHJ5KSB7XG4gICAgcmV0dXJuIGVudHJ5WzVdW3RoaXMudG9uZV0/LlswXSB8fCBlbnRyeVsxXTtcbiAgfVxufVxuIiwiPGRpdiBjbGFzcz1cImVtb2ppUGlja2VyXCI+XG4gIDxkaXYgY2xhc3M9XCJlbW9qaVNlYXJjaFwiPlxuICAgIDxpIGd0SWNvbj1cIm1hZ25pZnlpbmctZ2xhc3NcIj48L2k+XG4gICAgPGlucHV0IGd0Rm9jdXMgcGxhY2Vob2xkZXI9XCLYrNiz2KrigIzZiNis2YjbjCDYtNqp2YTaqVwiIGFyaWEtbGFiZWw9XCLYrNiz2KrigIzZiNis2YjbjCDYtNqp2YTaqVwiIFsobmdNb2RlbCldPVwicXVlcnlcIiAoaW5wdXQpPVwiZmlsdGVyKCk7IGxpc3Quc2Nyb2xsVG9wPTBcIj5cbiAgPC9kaXY+XG4gIDxkaXYgY2xhc3M9XCJlbW9qaUNhdGVnb3JpZXNcIj5cbiAgICA8YnV0dG9uICpuZ0Zvcj1cImxldCBnIG9mIGdyb3Vwc1wiIFt0aXRsZV09XCJnWzFdXCIgW2F0dHIuYXJpYS1sYWJlbF09XCJnWzFdXCIgW2F0dHIuYXJpYS1wcmVzc2VkXT1cIiFxdWVyeSAmJiBnID09PSBjYXRlZ29yeVwiXG4gICAgICAoY2xpY2spPVwiY2F0ZWdvcnk9ZztxdWVyeT0nJztmaWx0ZXIoKTtsaXN0LnNjcm9sbFRvcD0wXCI+PGd0LWVtb2ppIFtzeW1ib2xdPVwiZ1syXVwiPjwvZ3QtZW1vamk+PC9idXR0b24+XG4gIDwvZGl2PlxuICA8ZGl2IGNsYXNzPVwiZW1vamlHcm91cEhlYWRpbmdcIj57e3F1ZXJ5ID8gJ9mG2KrYp9uM2Kwg2KzYs9iq4oCM2YjYrNmIJyA6IGNhdGVnb3J5WzFdfX1cbiAgICA8c2VsZWN0IGFyaWEtbGFiZWw9XCLYsdmG2q8g2b7ZiNiz2KpcIiBbKG5nTW9kZWwpXT1cInRvbmVcIj48b3B0aW9uICpuZ0Zvcj1cImxldCBsYWJlbCBvZiBsYWJlbHM7IGluZGV4IGFzIGlcIiBbdmFsdWVdPVwiaVwiPnt7bGFiZWx9fTwvb3B0aW9uPjwvc2VsZWN0PlxuICA8L2Rpdj5cbiAgPGRpdiBjbGFzcz1cImVtb2ppUmVzdWx0c1wiICNsaXN0IChzY3JvbGwpPVwibGlzdC5zY3JvbGxIZWlnaHQtbGlzdC5zY3JvbGxUb3AtbGlzdC5jbGllbnRIZWlnaHQgPCA3MCAmJiBsaW1pdCA8IHJlc3VsdHMubGVuZ3RoICYmIChsaW1pdD1saW1pdCs4NClcIj5cbiAgICA8ZGl2IGNsYXNzPVwiZW1vamlHcmlkXCI+XG4gICAgICA8YnV0dG9uICpuZ0Zvcj1cImxldCBlIG9mIHJlc3VsdHMgfCBzbGljZTowOmxpbWl0XCIgW3RpdGxlXT1cImVbM11cIiBbYXR0ci5hcmlhLWxhYmVsXT1cInN5bWJvbChlKVwiIChjbGljayk9XCJwaWNrLmVtaXQoc3ltYm9sKGUpKVwiPlxuICAgICAgICA8Z3QtZW1vamkgW3N5bWJvbF09XCJzeW1ib2woZSlcIj48L2d0LWVtb2ppPlxuICAgICAgPC9idXR0b24+XG4gICAgPC9kaXY+XG4gICAgPHAgKm5nSWY9XCIhZW50cmllcyAmJiAhZmFpbGVkXCI+2K/YsSDYrdin2YQg2K/YsduM2KfZgdiqINi02qnZhNqp4oCM2YfYp+KApjwvcD5cbiAgICA8cCAqbmdJZj1cImVudHJpZXMgJiYgIXJlc3VsdHMubGVuZ3RoXCI+2LTaqdmE2qnbjCDZvtuM2K/YpyDZhti02K8uPC9wPlxuICAgIDxidXR0b24gKm5nSWY9XCJmYWlsZWRcIiAoY2xpY2spPVwibG9hZCgpXCI+2KrZhNin2LQg2K/ZiNio2KfYsdmHPC9idXR0b24+XG4gICAgPGJ1dHRvbiBjbGFzcz1cImVtb2ppTW9yZVwiICpuZ0lmPVwibGltaXQgPCByZXN1bHRzLmxlbmd0aFwiIChjbGljayk9XCJsaW1pdD1saW1pdCs4NFwiPtmG2YXYp9uM2LQg2KjbjNi02KrYsTwvYnV0dG9uPlxuICA8L2Rpdj5cbjwvZGl2PlxuIl19
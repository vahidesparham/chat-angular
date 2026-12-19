import { ChangeDetectorRef, EventEmitter, OnChanges, OnDestroy } from '@angular/core';
import { Assets } from './ui';
import * as i0 from "@angular/core";
declare type Entry = [string, string, string, string, string, Record<string, [string, string]>];
export declare class EmojiAssets {
    private assets;
    sprites: Map<string, Record<string, string>>;
    animations: Map<string, string>;
    private catalog?;
    private loading?;
    constructor(assets: Assets);
    private json;
    list(): Promise<Entry[]>;
    load(): Promise<void>;
    static ɵfac: i0.ɵɵFactoryDeclaration<EmojiAssets, never>;
    static ɵprov: i0.ɵɵInjectableDeclaration<EmojiAssets>;
}
export declare class EmojiComponent implements OnChanges, OnDestroy {
    private assets;
    private cd;
    symbol: string;
    style?: Record<string, string>;
    playing?: string;
    private disposed;
    private timer?;
    constructor(assets: EmojiAssets, cd: ChangeDetectorRef);
    ngOnChanges(): void;
    play(): void;
    ngOnDestroy(): void;
    static ɵfac: i0.ɵɵFactoryDeclaration<EmojiComponent, never>;
    static ɵcmp: i0.ɵɵComponentDeclaration<EmojiComponent, "gt-emoji", never, { "symbol": "symbol"; }, {}, never, never, false>;
}
export declare function emojiCount(text: string): number | null;
export declare class TextComponent {
    links: boolean;
    pieces: {
        url?: string;
        emoji?: string;
        plain?: string;
    }[];
    set text(value: string);
    static ɵfac: i0.ɵɵFactoryDeclaration<TextComponent, never>;
    static ɵcmp: i0.ɵɵComponentDeclaration<TextComponent, "gt-text", never, { "links": "links"; "text": "text"; }, {}, never, never, false>;
}
export declare class PickerComponent {
    private assets;
    private cd;
    pick: EventEmitter<string>;
    recent: string[];
    groups: string[][];
    labels: string[];
    query: string;
    category: string[];
    tone: string;
    limit: number;
    failed: boolean;
    entries?: Entry[];
    results: Entry[];
    constructor(assets: EmojiAssets, cd: ChangeDetectorRef);
    load(): void;
    filter(): void;
    symbol(entry: Entry): string;
    static ɵfac: i0.ɵɵFactoryDeclaration<PickerComponent, never>;
    static ɵcmp: i0.ɵɵComponentDeclaration<PickerComponent, "gt-picker", never, { "recent": "recent"; }, { "pick": "pick"; }, never, never, false>;
}
export {};

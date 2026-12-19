import { ChangeDetectorRef, EventEmitter, OnDestroy } from '@angular/core';
import { GtalkChatService } from './chat.service';
import * as i0 from "@angular/core";
export declare class RecorderComponent implements OnDestroy {
    private chat;
    private cd;
    recorded: EventEmitter<File>;
    video: boolean;
    status: string;
    seconds: number;
    fa: (value: number) => string;
    stream?: MediaStream;
    private recorder?;
    private wait?;
    private clock?;
    private generation;
    constructor(chat: GtalkChatService, cd: ChangeDetectorRef);
    get label(): string;
    keyboard(e: KeyboardEvent): void;
    press(event: PointerEvent): void;
    start(): void;
    capture(id: number): Promise<void>;
    release(): void;
    private stopTracks;
    cancel(): void;
    ngOnDestroy(): void;
    static ɵfac: i0.ɵɵFactoryDeclaration<RecorderComponent, never>;
    static ɵcmp: i0.ɵɵComponentDeclaration<RecorderComponent, "gt-recorder", never, {}, { "recorded": "recorded"; }, never, never, false>;
}

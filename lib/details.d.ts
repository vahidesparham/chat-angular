import { EventEmitter } from '@angular/core';
import { ChatRoom } from './chat.models';
import { GtalkChatService } from './chat.service';
import { roomStatus, sizeLabel } from './display';
import * as i0 from "@angular/core";
export declare class DetailsComponent {
    chat: GtalkChatService;
    room: ChatRoom;
    close: EventEmitter<void>;
    tabs: string[];
    tab: string;
    labels: Record<import("./chat.models").Presence, string>;
    status: typeof roomStatus;
    size: typeof sizeLabel;
    type: (type: string) => "audio" | "video" | "image" | "file";
    constructor(chat: GtalkChatService);
    canContact(id: string): boolean;
    ngOnInit(): void;
    get files(): import("./chat.models").ChatAttachment[];
    static ɵfac: i0.ɵɵFactoryDeclaration<DetailsComponent, never>;
    static ɵcmp: i0.ɵɵComponentDeclaration<DetailsComponent, "aside[gtDetails]", never, { "room": "room"; }, { "close": "close"; }, never, never, false>;
}

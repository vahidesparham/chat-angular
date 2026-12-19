import { ElementRef } from '@angular/core';
import { GtalkChatService } from './chat.service';
import { ChatNotification, GtalkChatTheme } from './chat.models';
import * as i0 from "@angular/core";
export declare class GtalkChatNotificationsComponent {
    chat: GtalkChatService;
    private host;
    theme: GtalkChatTheme;
    trigger?: ElementRef<HTMLButtonElement>;
    open: boolean;
    fa: (value: number) => string;
    readonly labels: {
        direct: string;
        mention: string;
        review: string;
    };
    private date;
    constructor(chat: GtalkChatService, host: ElementRef<HTMLElement>);
    title(item: ChatNotification): string;
    stamp(item: ChatNotification): string;
    track(_: number, item: ChatNotification): string;
    toggle(): void;
    select(item: ChatNotification): void;
    close(): void;
    outside(event: Event): void;
    dismiss(): void;
    static ɵfac: i0.ɵɵFactoryDeclaration<GtalkChatNotificationsComponent, never>;
    static ɵcmp: i0.ɵɵComponentDeclaration<GtalkChatNotificationsComponent, "gtalk-chat-notifications", never, { "theme": "theme"; }, {}, never, never, false>;
}

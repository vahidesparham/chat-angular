import { ElementRef, EventEmitter, OnDestroy } from '@angular/core';
import { ChatPerson, GtalkChatConfig } from './chat.models';
import { initials } from './display';
import * as i0 from "@angular/core";
export declare class Assets {
    readonly root: string;
    constructor(config: GtalkChatConfig);
    wallpaper(file: string): string;
    static ɵfac: i0.ɵɵFactoryDeclaration<Assets, never>;
    static ɵprov: i0.ɵɵInjectableDeclaration<Assets>;
}
export declare class IconComponent {
    assets: Assets;
    gtIcon: string;
    constructor(assets: Assets);
    static ɵfac: i0.ɵɵFactoryDeclaration<IconComponent, never>;
    static ɵcmp: i0.ɵɵComponentDeclaration<IconComponent, "i[gtIcon]", never, { "gtIcon": "gtIcon"; }, {}, never, never, false>;
}
export declare class AvatarComponent {
    gtAvatar: ChatPerson;
    saved: boolean;
    self: boolean;
    missing?: string;
    initials: typeof initials;
    static ɵfac: i0.ɵɵFactoryDeclaration<AvatarComponent, never>;
    static ɵcmp: i0.ɵɵComponentDeclaration<AvatarComponent, "span[gtAvatar]", never, { "gtAvatar": "gtAvatar"; "saved": "saved"; "self": "self"; }, {}, never, never, false>;
}
export declare class DismissDirective {
    private element;
    gtDismiss: EventEmitter<void>;
    constructor(element: ElementRef<HTMLElement>);
    outside(event: PointerEvent): void;
    escape(event: Event): void;
    static ɵfac: i0.ɵɵFactoryDeclaration<DismissDirective, never>;
    static ɵdir: i0.ɵɵDirectiveDeclaration<DismissDirective, "[gtDismiss]", never, {}, { "gtDismiss": "gtDismiss"; }, never, never, false>;
}
/** Context menus stay inside the component even when embedded in a narrow host. */
export declare class ContextDirective implements OnDestroy {
    gtContext: EventEmitter<MouseEvent>;
    private timer?;
    private held;
    menu(event: MouseEvent): void;
    press(event: PointerEvent): void;
    click(event: MouseEvent): void;
    cancel(): void;
    ngOnDestroy(): void;
    static ɵfac: i0.ɵɵFactoryDeclaration<ContextDirective, never>;
    static ɵdir: i0.ɵɵDirectiveDeclaration<ContextDirective, "[gtContext]", never, {}, { "gtContext": "gtContext"; }, never, never, false>;
}
export declare class PositionDirective {
    private element;
    gtPosition: MouseEvent;
    constructor(element: ElementRef<HTMLElement>);
    ngAfterViewInit(): void;
    static ɵfac: i0.ɵɵFactoryDeclaration<PositionDirective, never>;
    static ɵdir: i0.ɵɵDirectiveDeclaration<PositionDirective, "[gtPosition]", never, { "gtPosition": "gtPosition"; }, {}, never, never, false>;
}
export declare class FocusDirective {
    private element;
    constructor(element: ElementRef<HTMLElement>);
    ngAfterViewInit(): void;
    static ɵfac: i0.ɵɵFactoryDeclaration<FocusDirective, never>;
    static ɵdir: i0.ɵɵDirectiveDeclaration<FocusDirective, "[gtFocus]", never, {}, {}, never, never, false>;
}

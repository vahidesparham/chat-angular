import { ChangeDetectionStrategy, Component, Directive, EventEmitter, HostListener, Inject, Injectable, Input, Output, } from '@angular/core';
import { GTALK_CHAT_CONFIG } from './chat.models';
import { initials } from './display';
import * as i0 from "@angular/core";
import * as i1 from "@angular/common";
export class Assets {
    constructor(config) {
        this.root = (config.assetsBaseUrl || 'assets/gtalk-chat').replace(/\/+$/, '') + '/';
    }
    wallpaper(file) {
        return 'url("' + encodeURI(this.root + 'telegram-web-k-' + file) + '")';
    }
}
Assets.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: Assets, deps: [{ token: GTALK_CHAT_CONFIG }], target: i0.ɵɵFactoryTarget.Injectable });
Assets.ɵprov = i0.ɵɵngDeclareInjectable({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: Assets, providedIn: 'root' });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: Assets, decorators: [{
            type: Injectable,
            args: [{ providedIn: 'root' }]
        }], ctorParameters: function () { return [{ type: undefined, decorators: [{
                    type: Inject,
                    args: [GTALK_CHAT_CONFIG]
                }] }]; } });
export class IconComponent {
    constructor(assets) {
        this.assets = assets;
        this.gtIcon = '';
    }
}
IconComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: IconComponent, deps: [{ token: Assets }], target: i0.ɵɵFactoryTarget.Component });
IconComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: IconComponent, selector: "i[gtIcon]", inputs: { gtIcon: "gtIcon" }, host: { attributes: { "aria-hidden": "true" }, classAttribute: "gtIcon" }, ngImport: i0, template: '<svg fill="currentColor" width="1em" height="1em" focusable="false"><use [attr.href]="assets.root + \'icons.svg#\' + gtIcon"></use></svg>', isInline: true, changeDetection: i0.ChangeDetectionStrategy.OnPush });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: IconComponent, decorators: [{
            type: Component,
            args: [{
                    selector: 'i[gtIcon]',
                    changeDetection: ChangeDetectionStrategy.OnPush,
                    host: { class: 'gtIcon', 'aria-hidden': 'true' },
                    template: '<svg fill="currentColor" width="1em" height="1em" focusable="false"><use [attr.href]="assets.root + \'icons.svg#\' + gtIcon"></use></svg>',
                }]
        }], ctorParameters: function () { return [{ type: Assets }]; }, propDecorators: { gtIcon: [{
                type: Input
            }] } });
export class AvatarComponent {
    constructor() {
        this.saved = false;
        this.self = false;
        this.initials = initials;
    }
}
AvatarComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: AvatarComponent, deps: [], target: i0.ɵɵFactoryTarget.Component });
AvatarComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: AvatarComponent, selector: "span[gtAvatar]", inputs: { gtAvatar: "gtAvatar", saved: "saved", self: "self" }, host: { attributes: { "aria-hidden": "true" }, properties: { "class": "gtAvatar.tone || \"blue\"" }, classAttribute: "avatar" }, ngImport: i0, template: "<i *ngIf=\"saved\" gtIcon=\"bookmark-simple\"></i><ng-container *ngIf=\"!saved\">{{ initials(gtAvatar) }}</ng-container><img class=\"avatarImage\" *ngIf=\"gtAvatar.avatar && gtAvatar.avatar !== missing\" [src]=\"gtAvatar.avatar\" alt=\"\" (error)=\"missing=gtAvatar.avatar\"><span *ngIf=\"gtAvatar.presence === 'online' || (self && gtAvatar.presence !== 'offline')\" class=\"onlineDot\" [attr.data-presence]=\"gtAvatar.presence\"></span>", isInline: true, dependencies: [{ kind: "directive", type: i1.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "component", type: IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }] });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: AvatarComponent, decorators: [{
            type: Component,
            args: [{
                    selector: 'span[gtAvatar]',
                    host: { 'aria-hidden': 'true', class: 'avatar', '[class]': 'gtAvatar.tone || "blue"' },
                    template: '<i *ngIf="saved" gtIcon="bookmark-simple"></i><ng-container *ngIf="!saved">{{ initials(gtAvatar) }}</ng-container>' +
                        '<img class="avatarImage" *ngIf="gtAvatar.avatar && gtAvatar.avatar !== missing" [src]="gtAvatar.avatar" alt="" (error)="missing=gtAvatar.avatar">' +
                        '<span *ngIf="gtAvatar.presence === \'online\' || (self && gtAvatar.presence !== \'offline\')" class="onlineDot" [attr.data-presence]="gtAvatar.presence"></span>',
                }]
        }], propDecorators: { gtAvatar: [{
                type: Input
            }], saved: [{
                type: Input
            }], self: [{
                type: Input
            }] } });
export class DismissDirective {
    constructor(element) {
        this.element = element;
        this.gtDismiss = new EventEmitter();
    }
    outside(event) {
        if (!event.composedPath().includes(this.element.nativeElement))
            this.gtDismiss.emit();
    }
    escape(event) {
        event.stopPropagation();
        this.gtDismiss.emit();
    }
}
DismissDirective.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: DismissDirective, deps: [{ token: i0.ElementRef }], target: i0.ɵɵFactoryTarget.Directive });
DismissDirective.ɵdir = i0.ɵɵngDeclareDirective({ minVersion: "14.0.0", version: "14.0.7", type: DismissDirective, selector: "[gtDismiss]", outputs: { gtDismiss: "gtDismiss" }, host: { listeners: { "document:pointerdown": "outside($event)", "keydown.escape": "escape($event)" } }, ngImport: i0 });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: DismissDirective, decorators: [{
            type: Directive,
            args: [{ selector: '[gtDismiss]' }]
        }], ctorParameters: function () { return [{ type: i0.ElementRef }]; }, propDecorators: { gtDismiss: [{
                type: Output
            }], outside: [{
                type: HostListener,
                args: ['document:pointerdown', ['$event']]
            }], escape: [{
                type: HostListener,
                args: ['keydown.escape', ['$event']]
            }] } });
/** Context menus stay inside the component even when embedded in a narrow host. */
export class ContextDirective {
    constructor() {
        this.gtContext = new EventEmitter();
        this.held = false;
    }
    menu(event) {
        event.preventDefault();
        event.stopPropagation();
        this.cancel();
        if (!this.held)
            this.gtContext.emit(event);
    }
    press(event) {
        this.held = false;
        this.cancel();
        if (event.pointerType === 'touch')
            this.timer = setTimeout(() => {
                this.held = true;
                this.gtContext.emit(event);
            }, 500);
    }
    click(event) {
        if (this.held) {
            event.preventDefault();
            event.stopPropagation();
            this.held = false;
        }
    }
    cancel() {
        clearTimeout(this.timer);
    }
    ngOnDestroy() {
        this.cancel();
    }
}
ContextDirective.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: ContextDirective, deps: [], target: i0.ɵɵFactoryTarget.Directive });
ContextDirective.ɵdir = i0.ɵɵngDeclareDirective({ minVersion: "14.0.0", version: "14.0.7", type: ContextDirective, selector: "[gtContext]", outputs: { gtContext: "gtContext" }, host: { listeners: { "contextmenu": "menu($event)", "pointerdown": "press($event)", "click": "click($event)", "pointerup": "cancel()", "pointercancel": "cancel()", "touchmove": "cancel()" } }, ngImport: i0 });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: ContextDirective, decorators: [{
            type: Directive,
            args: [{ selector: '[gtContext]' }]
        }], propDecorators: { gtContext: [{
                type: Output
            }], menu: [{
                type: HostListener,
                args: ['contextmenu', ['$event']]
            }], press: [{
                type: HostListener,
                args: ['pointerdown', ['$event']]
            }], click: [{
                type: HostListener,
                args: ['click', ['$event']]
            }], cancel: [{
                type: HostListener,
                args: ['pointerup']
            }, {
                type: HostListener,
                args: ['pointercancel']
            }, {
                type: HostListener,
                args: ['touchmove']
            }] } });
export class PositionDirective {
    constructor(element) {
        this.element = element;
    }
    ngAfterViewInit() {
        const menu = this.element.nativeElement;
        const rect = menu.offsetParent.getBoundingClientRect();
        const event = this.gtPosition;
        const trigger = event.target?.getBoundingClientRect();
        const x = (event.clientX || trigger?.right || 0) - rect.left;
        const y = (event.clientY || trigger?.bottom || 0) - rect.top;
        menu.style.left = Math.max(6, Math.min(rect.width - menu.offsetWidth - 6, x - menu.offsetWidth)) + 'px';
        menu.style.top = Math.max(6, Math.min(rect.height - menu.offsetHeight - 6, y)) + 'px';
        menu.querySelector('button')?.focus({ preventScroll: true });
    }
}
PositionDirective.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: PositionDirective, deps: [{ token: i0.ElementRef }], target: i0.ɵɵFactoryTarget.Directive });
PositionDirective.ɵdir = i0.ɵɵngDeclareDirective({ minVersion: "14.0.0", version: "14.0.7", type: PositionDirective, selector: "[gtPosition]", inputs: { gtPosition: "gtPosition" }, ngImport: i0 });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: PositionDirective, decorators: [{
            type: Directive,
            args: [{ selector: '[gtPosition]' }]
        }], ctorParameters: function () { return [{ type: i0.ElementRef }]; }, propDecorators: { gtPosition: [{
                type: Input
            }] } });
export class FocusDirective {
    constructor(element) {
        this.element = element;
    }
    ngAfterViewInit() {
        this.element.nativeElement.focus({ preventScroll: true });
    }
}
FocusDirective.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: FocusDirective, deps: [{ token: i0.ElementRef }], target: i0.ɵɵFactoryTarget.Directive });
FocusDirective.ɵdir = i0.ɵɵngDeclareDirective({ minVersion: "14.0.0", version: "14.0.7", type: FocusDirective, selector: "[gtFocus]", ngImport: i0 });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: FocusDirective, decorators: [{
            type: Directive,
            args: [{ selector: '[gtFocus]' }]
        }], ctorParameters: function () { return [{ type: i0.ElementRef }]; } });
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoidWkuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi8uLi9wcm9qZWN0cy9jaGF0L3NyYy9saWIvdWkudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6IkFBQUEsT0FBTyxFQUNMLHVCQUF1QixFQUN2QixTQUFTLEVBQ1QsU0FBUyxFQUVULFlBQVksRUFDWixZQUFZLEVBQ1osTUFBTSxFQUNOLFVBQVUsRUFDVixLQUFLLEVBR0wsTUFBTSxHQUNQLE1BQU0sZUFBZSxDQUFDO0FBQ3ZCLE9BQU8sRUFBK0IsaUJBQWlCLEVBQUUsTUFBTSxlQUFlLENBQUM7QUFDL0UsT0FBTyxFQUFFLFFBQVEsRUFBRSxNQUFNLFdBQVcsQ0FBQzs7O0FBR3JDLE1BQU0sT0FBTyxNQUFNO0lBRWpCLFlBQXVDLE1BQXVCO1FBQzVELElBQUksQ0FBQyxJQUFJLEdBQUcsQ0FBQyxNQUFNLENBQUMsYUFBYSxJQUFJLG1CQUFtQixDQUFDLENBQUMsT0FBTyxDQUFDLE1BQU0sRUFBRSxFQUFFLENBQUMsR0FBRyxHQUFHLENBQUM7SUFDdEYsQ0FBQztJQUNELFNBQVMsQ0FBQyxJQUFZO1FBQ3BCLE9BQU8sT0FBTyxHQUFHLFNBQVMsQ0FBQyxJQUFJLENBQUMsSUFBSSxHQUFHLGlCQUFpQixHQUFHLElBQUksQ0FBQyxHQUFHLElBQUksQ0FBQztJQUMxRSxDQUFDOzttR0FQVSxNQUFNLGtCQUVHLGlCQUFpQjt1R0FGMUIsTUFBTSxjQURPLE1BQU07MkZBQ25CLE1BQU07a0JBRGxCLFVBQVU7bUJBQUMsRUFBRSxVQUFVLEVBQUUsTUFBTSxFQUFFOzswQkFHbkIsTUFBTTsyQkFBQyxpQkFBaUI7O0FBZXZDLE1BQU0sT0FBTyxhQUFhO0lBRXhCLFlBQW1CLE1BQWM7UUFBZCxXQUFNLEdBQU4sTUFBTSxDQUFRO1FBRHhCLFdBQU0sR0FBRyxFQUFFLENBQUM7SUFDZSxDQUFDOzswR0FGMUIsYUFBYSxrQkFFRyxNQUFNOzhGQUZ0QixhQUFhLDBKQUZ0QiwySUFBMkk7MkZBRWxJLGFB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QUksQ0FBQyxPQUFPLENBQUMsYUFBYSxDQUFDLEtBQUssQ0FBQyxFQUFFLGFBQWEsRUFBRSxJQUFJLEVBQUUsQ0FBQyxDQUFDO0lBQzVELENBQUM7OzJHQUpVLGNBQWM7K0ZBQWQsY0FBYzsyRkFBZCxjQUFjO2tCQUQxQixTQUFTO21CQUFDLEVBQUUsUUFBUSxFQUFFLFdBQVcsRUFBRSIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB7XG4gIENoYW5nZURldGVjdGlvblN0cmF0ZWd5LFxuICBDb21wb25lbnQsXG4gIERpcmVjdGl2ZSxcbiAgRWxlbWVudFJlZixcbiAgRXZlbnRFbWl0dGVyLFxuICBIb3N0TGlzdGVuZXIsXG4gIEluamVjdCxcbiAgSW5qZWN0YWJsZSxcbiAgSW5wdXQsXG4gIE9uQ2hhbmdlcyxcbiAgT25EZXN0cm95LFxuICBPdXRwdXQsXG59IGZyb20gJ0Bhbmd1bGFyL2NvcmUnO1xuaW1wb3J0IHsgQ2hhdFBlcnNvbiwgR3RhbGtDaGF0Q29uZmlnLCBHVEFMS19DSEFUX0NPTkZJRyB9IGZyb20gJy4vY2hhdC5tb2RlbHMnO1xuaW1wb3J0IHsgaW5pdGlhbHMgfSBmcm9tICcuL2Rpc3BsYXknO1xuXG5ASW5qZWN0YWJsZSh7IHByb3ZpZGVkSW46ICdyb290JyB9KVxuZXhwb3J0IGNsYXNzIEFzc2V0cyB7XG4gIHJlYWRvbmx5IHJvb3Q6IHN0cmluZztcbiAgY29uc3RydWN0b3IoQEluamVjdChHVEFMS19DSEFUX0NPTkZJRykgY29uZmlnOiBHdGFsa0NoYXRDb25maWcpIHtcbiAgICB0aGlzLnJvb3QgPSAoY29uZmlnLmFzc2V0c0Jhc2VVcmwgfHwgJ2Fzc2V0cy9ndGFsay1jaGF0JykucmVwbGFjZSgvXFwvKyQvLCAnJykgKyAnLyc7XG4gIH1cbiAgd2FsbHBhcGVyKGZpbGU6IHN0cmluZykge1xuICAgIHJldHVybiAndXJsKFwiJyArIGVuY29kZVVSSSh0aGlzLnJvb3QgKyAndGVsZWdyYW0td2ViLWstJyArIGZpbGUpICsgJ1wiKSc7XG4gIH1cbn1cblxuQENvbXBvbmVudCh7XG4gIHNlbGVjdG9yOiAnaVtndEljb25dJyxcbiAgY2hhbmdlRGV0ZWN0aW9uOiBDaGFuZ2VEZXRlY3Rpb25TdHJhdGVneS5PblB1c2gsXG4gIGhvc3Q6IHsgY2xhc3M6ICdndEljb24nLCAnYXJpYS1oaWRkZW4nOiAndHJ1ZScgfSxcbiAgdGVtcGxhdGU6XG4gICAgJzxzdmcgZmlsbD1cImN1cnJlbnRDb2xvclwiIHdpZHRoPVwiMWVtXCIgaGVpZ2h0PVwiMWVtXCIgZm9jdXNhYmxlPVwiZmFsc2VcIj48dXNlIFthdHRyLmhyZWZdPVwiYXNzZXRzLnJvb3QgKyBcXCdpY29ucy5zdmcjXFwnICsgZ3RJY29uXCI+PC91c2U+PC9zdmc+Jyxcbn0pXG5leHBvcnQgY2xhc3MgSWNvbkNvbXBvbmVudCB7XG4gIEBJbnB1dCgpIGd0SWNvbiA9ICcnO1xuICBjb25zdHJ1Y3RvcihwdWJsaWMgYXNzZXRzOiBBc3NldHMpIHt9XG59XG5cbkBDb21wb25lbnQoe1xuICBzZWxlY3RvcjogJ3NwYW5bZ3RBdmF0YXJdJyxcbiAgaG9zdDogeyAnYXJpYS1oaWRkZW4nOiAndHJ1ZScsIGNsYXNzOiAnYXZhdGFyJywgJ1tjbGFzc10nOiAnZ3RBdmF0YXIudG9uZSB8fCBcImJsdWVcIicgfSxcbiAgdGVtcGxhdGU6XG4gICAgJzxpICpuZ0lmPVwic2F2ZWRcIiBndEljb249XCJib29rbWFyay1zaW1wbGVcIj48L2k+PG5nLWNvbnRhaW5lciAqbmdJZj1cIiFzYXZlZFwiPnt7IGluaXRpYWxzKGd0QXZhdGFyKSB9fTwvbmctY29udGFpbmVyPicgK1xuICAgICc8aW1nIGNsYXNzPVwiYXZhdGFySW1hZ2VcIiAqbmdJZj1cImd0QXZhdGFyLmF2YXRhciAmJiBndEF2YXRhci5hdmF0YXIgIT09IG1pc3NpbmdcIiBbc3JjXT1cImd0QXZhdGFyLmF2YXRhclwiIGFsdD1cIlwiIChlcnJvcik9XCJtaXNzaW5nPWd0QXZhdGFyLmF2YXRhclwiPicgK1xuICAgICc8c3BhbiAqbmdJZj1cImd0QXZhdGFyLnByZXNlbmNlID09PSBcXCdvbmxpbmVcXCcgfHwgKHNlbGYgJiYgZ3RBdmF0YXIucHJlc2VuY2UgIT09IFxcJ29mZmxpbmVcXCcpXCIgY2xhc3M9XCJvbmxpbmVEb3RcIiBbYXR0ci5kYXRhLXByZXNlbmNlXT1cImd0QXZhdGFyLnByZXNlbmNlXCI+PC9zcGFuPicsXG59KVxuZXhwb3J0IGNsYXNzIEF2YXRhckNvbXBvbmVudCB7XG4gIEBJbnB1dCgpIGd0QXZhdGFyITogQ2hhdFBlcnNvbjtcbiAgQElucHV0KCkgc2F2ZWQgPSBmYWxzZTtcbiAgQElucHV0KCkgc2VsZiA9IGZhbHNlO1xuICBtaXNzaW5nPzogc3RyaW5nO1xuICBpbml0aWFscyA9IGluaXRpYWxzO1xufVxuXG5ARGlyZWN0aXZlKHsgc2VsZWN0b3I6ICdbZ3REaXNtaXNzXScgfSlcbmV4cG9ydCBjbGFzcyBEaXNtaXNzRGlyZWN0aXZlIHtcbiAgQE91dHB1dCgpIGd0RGlzbWlzcyA9IG5ldyBFdmVudEVtaXR0ZXI8dm9pZD4oKTtcbiAgY29uc3RydWN0b3IocHJpdmF0ZSBlbGVtZW50OiBFbGVtZW50UmVmPEhUTUxFbGVtZW50Pikge31cbiAgQEhvc3RMaXN0ZW5lcignZG9jdW1lbnQ6cG9pbnRlcmRvd24nLCBbJyRldmVudCddKVxuICBvdXRzaWRlKGV2ZW50OiBQb2ludGVyRXZlbnQpIHtcbiAgICBpZiAoIWV2ZW50LmNvbXBvc2VkUGF0aCgpLmluY2x1ZGVzKHRoaXMuZWxlbWVudC5uYXRpdmVFbGVtZW50KSkgdGhpcy5ndERpc21pc3MuZW1pdCgpO1xuICB9XG4gIEBIb3N0TGlzdGVuZXIoJ2tleWRvd24uZXNjYXBlJywgWyckZXZlbnQnXSlcbiAgZXNjYXBlKGV2ZW50OiBFdmVudCkge1xuICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgIHRoaXMuZ3REaXNtaXNzLmVtaXQoKTtcbiAgfVxufVxuXG4vKiogQ29udGV4dCBtZW51cyBzdGF5IGluc2lkZSB0aGUgY29tcG9uZW50IGV2ZW4gd2hlbiBlbWJlZGRlZCBpbiBhIG5hcnJvdyBob3N0LiAqL1xuQERpcmVjdGl2ZSh7IHNlbGVjdG9yOiAnW2d0Q29udGV4dF0nIH0pXG5leHBvcnQgY2xhc3MgQ29udGV4dERpcmVjdGl2ZSBpbXBsZW1lbnRzIE9uRGVzdHJveSB7XG4gIEBPdXRwdXQoKSBndENvbnRleHQgPSBuZXcgRXZlbnRFbWl0dGVyPE1vdXNlRXZlbnQ+KCk7XG4gIHByaXZhdGUgdGltZXI/OiBSZXR1cm5UeXBlPHR5cGVvZiBzZXRUaW1lb3V0PjtcbiAgcHJpdmF0ZSBoZWxkID0gZmFsc2U7XG4gIEBIb3N0TGlzdGVuZXIoJ2NvbnRleHRtZW51JywgWyckZXZlbnQnXSlcbiAgbWVudShldmVudDogTW91c2VFdmVudCkge1xuICAgIGV2ZW50LnByZXZlbnREZWZhdWx0KCk7XG4gICAgZXZlbnQuc3RvcFByb3BhZ2F0aW9uKCk7XG4gICAgdGhpcy5jYW5jZWwoKTtcbiAgICBpZiAoIXRoaXMuaGVsZCkgdGhpcy5ndENvbnRleHQuZW1pdChldmVudCk7XG4gIH1cbiAgQEhvc3RMaXN0ZW5lcigncG9pbnRlcmRvd24nLCBbJyRldmVudCddKVxuICBwcmVzcyhldmVudDogUG9pbnRlckV2ZW50KSB7XG4gICAgdGhpcy5oZWxkID0gZmFsc2U7XG4gICAgdGhpcy5jYW5jZWwoKTtcbiAgICBpZiAoZXZlbnQucG9pbnRlclR5cGUgPT09ICd0b3VjaCcpXG4gICAgICB0aGlzLnRpbWVyID0gc2V0VGltZW91dCgoKSA9PiB7XG4gICAgICAgIHRoaXMuaGVsZCA9IHRydWU7XG4gICAgICAgIHRoaXMuZ3RDb250ZXh0LmVtaXQoZXZlbnQpO1xuICAgICAgfSwgNTAwKTtcbiAgfVxuICBASG9zdExpc3RlbmVyKCdjbGljaycsIFsnJGV2ZW50J10pXG4gIGNsaWNrKGV2ZW50OiBNb3VzZUV2ZW50KSB7XG4gICAgaWYgKHRoaXMuaGVsZCkge1xuICAgICAgZXZlbnQucHJldmVudERlZmF1bHQoKTtcbiAgICAgIGV2ZW50LnN0b3BQcm9wYWdhdGlvbigpO1xuICAgICAgdGhpcy5oZWxkID0gZmFsc2U7XG4gICAgfVxuICB9XG4gIEBIb3N0TGlzdGVuZXIoJ3BvaW50ZXJ1cCcpXG4gIEBIb3N0TGlzdGVuZXIoJ3BvaW50ZXJjYW5jZWwnKVxuICBASG9zdExpc3RlbmVyKCd0b3VjaG1vdmUnKVxuICBjYW5jZWwoKSB7XG4gICAgY2xlYXJUaW1lb3V0KHRoaXMudGltZXIpO1xuICB9XG4gIG5nT25EZXN0cm95KCkge1xuICAgIHRoaXMuY2FuY2VsKCk7XG4gIH1cbn1cblxuQERpcmVjdGl2ZSh7IHNlbGVjdG9yOiAnW2d0UG9zaXRpb25dJyB9KVxuZXhwb3J0IGNsYXNzIFBvc2l0aW9uRGlyZWN0aXZlIHtcbiAgQElucHV0KCkgZ3RQb3NpdGlvbiE6IE1vdXNlRXZlbnQ7XG4gIGNvbnN0cnVjdG9yKHByaXZhdGUgZWxlbWVudDogRWxlbWVudFJlZjxIVE1MRWxlbWVudD4pIHt9XG4gIG5nQWZ0ZXJWaWV3SW5pdCgpIHtcbiAgICBjb25zdCBtZW51ID0gdGhpcy5lbGVtZW50Lm5hdGl2ZUVsZW1lbnQ7XG4gICAgY29uc3QgcmVjdCA9IG1lbnUub2Zmc2V0UGFyZW50IS5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICBjb25zdCBldmVudCA9IHRoaXMuZ3RQb3NpdGlvbjtcbiAgICBjb25zdCB0cmlnZ2VyID0gKGV2ZW50LnRhcmdldCBhcyBFbGVtZW50KT8uZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XG4gICAgY29uc3QgeCA9IChldmVudC5jbGllbnRYIHx8IHRyaWdnZXI/LnJpZ2h0IHx8IDApIC0gcmVjdC5sZWZ0O1xuICAgIGNvbnN0IHkgPSAoZXZlbnQuY2xpZW50WSB8fCB0cmlnZ2VyPy5ib3R0b20gfHwgMCkgLSByZWN0LnRvcDtcbiAgICBtZW51LnN0eWxlLmxlZnQgPSBNYXRoLm1heCg2LCBNYXRoLm1pbihyZWN0LndpZHRoIC0gbWVudS5vZmZzZXRXaWR0aCAtIDYsIHggLSBtZW51Lm9mZnNldFdpZHRoKSkgKyAncHgnO1xuICAgIG1lbnUuc3R5bGUudG9wID0gTWF0aC5tYXgoNiwgTWF0aC5taW4ocmVjdC5oZWlnaHQgLSBtZW51Lm9mZnNldEhlaWdodCAtIDYsIHkpKSArICdweCc7XG4gICAgbWVudS5xdWVyeVNlbGVjdG9yKCdidXR0b24nKT8uZm9jdXMoeyBwcmV2ZW50U2Nyb2xsOiB0cnVlIH0pO1xuICB9XG59XG5cbkBEaXJlY3RpdmUoeyBzZWxlY3RvcjogJ1tndEZvY3VzXScgfSlcbmV4cG9ydCBjbGFzcyBGb2N1c0RpcmVjdGl2ZSB7XG4gIGNvbnN0cnVjdG9yKHByaXZhdGUgZWxlbWVudDogRWxlbWVudFJlZjxIVE1MRWxlbWVudD4pIHt9XG4gIG5nQWZ0ZXJWaWV3SW5pdCgpIHtcbiAgICB0aGlzLmVsZW1lbnQubmF0aXZlRWxlbWVudC5mb2N1cyh7IHByZXZlbnRTY3JvbGw6IHRydWUgfSk7XG4gIH1cbn1cbiJdfQ==
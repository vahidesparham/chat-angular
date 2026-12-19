import { ModuleWithProviders } from '@angular/core';
import { GtalkChatConfig } from './chat.models';
import * as i0 from "@angular/core";
import * as i1 from "./chat.component";
import * as i2 from "./notifications";
import * as i3 from "./sidebar";
import * as i4 from "./thread";
import * as i5 from "./details";
import * as i6 from "./composer";
import * as i7 from "./recorder";
import * as i8 from "./ui";
import * as i9 from "./emoji";
import * as i10 from "@angular/common";
import * as i11 from "@angular/forms";
export declare class GtalkChatModule {
    static forRoot(config?: GtalkChatConfig): ModuleWithProviders<GtalkChatModule>;
    static ɵfac: i0.ɵɵFactoryDeclaration<GtalkChatModule, never>;
    static ɵmod: i0.ɵɵNgModuleDeclaration<GtalkChatModule, [typeof i1.GtalkChatComponent, typeof i2.GtalkChatNotificationsComponent, typeof i3.SidebarComponent, typeof i4.ThreadComponent, typeof i5.DetailsComponent, typeof i6.ComposerComponent, typeof i7.RecorderComponent, typeof i8.IconComponent, typeof i8.AvatarComponent, typeof i8.FocusDirective, typeof i8.DismissDirective, typeof i8.ContextDirective, typeof i8.PositionDirective, typeof i9.EmojiComponent, typeof i9.TextComponent, typeof i9.PickerComponent], [typeof i10.CommonModule, typeof i11.FormsModule], [typeof i1.GtalkChatComponent, typeof i2.GtalkChatNotificationsComponent]>;
    static ɵinj: i0.ɵɵInjectorDeclaration<GtalkChatModule>;
}

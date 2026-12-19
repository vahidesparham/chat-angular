import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ModuleWithProviders, NgModule } from '@angular/core';
import { GtalkChatComponent } from './chat.component';
import { GtalkChatNotificationsComponent } from './notifications';
import { GTALK_CHAT_CONFIG, GtalkChatConfig } from './chat.models';
import { SidebarComponent } from './sidebar';
import { ThreadComponent } from './thread';
import { DetailsComponent } from './details';
import { ComposerComponent } from './composer';
import { RecorderComponent } from './recorder';
import {
  IconComponent,
  AvatarComponent,
  FocusDirective,
  DismissDirective,
  ContextDirective,
  PositionDirective,
} from './ui';
import { EmojiComponent, TextComponent, PickerComponent } from './emoji';

@NgModule({
  imports: [CommonModule, FormsModule],
  declarations: [
    GtalkChatComponent,
    GtalkChatNotificationsComponent,
    SidebarComponent,
    ThreadComponent,
    DetailsComponent,
    ComposerComponent,
    RecorderComponent,
    IconComponent,
    AvatarComponent,
    FocusDirective,
    DismissDirective,
    ContextDirective,
    PositionDirective,
    EmojiComponent,
    TextComponent,
    PickerComponent,
  ],
  exports: [GtalkChatComponent, GtalkChatNotificationsComponent],
})
export class GtalkChatModule {
  static forRoot(config: GtalkChatConfig = {}): ModuleWithProviders<GtalkChatModule> {
    return { ngModule: GtalkChatModule, providers: [{ provide: GTALK_CHAT_CONFIG, useValue: config }] };
  }
}

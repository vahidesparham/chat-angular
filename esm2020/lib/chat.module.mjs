import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NgModule } from '@angular/core';
import { GtalkChatComponent } from './chat.component';
import { GtalkChatNotificationsComponent } from './notifications';
import { GTALK_CHAT_CONFIG } from './chat.models';
import { SidebarComponent } from './sidebar';
import { ThreadComponent } from './thread';
import { DetailsComponent } from './details';
import { ComposerComponent } from './composer';
import { RecorderComponent } from './recorder';
import { IconComponent, AvatarComponent, FocusDirective, DismissDirective, ContextDirective, PositionDirective, } from './ui';
import { EmojiComponent, TextComponent, PickerComponent } from './emoji';
import * as i0 from "@angular/core";
export class GtalkChatModule {
    static forRoot(config = {}) {
        return { ngModule: GtalkChatModule, providers: [{ provide: GTALK_CHAT_CONFIG, useValue: config }] };
    }
}
GtalkChatModule.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatModule, deps: [], target: i0.ɵɵFactoryTarget.NgModule });
GtalkChatModule.ɵmod = i0.ɵɵngDeclareNgModule({ minVersion: "14.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatModule, declarations: [GtalkChatComponent,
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
        PickerComponent], imports: [CommonModule, FormsModule], exports: [GtalkChatComponent, GtalkChatNotificationsComponent] });
GtalkChatModule.ɵinj = i0.ɵɵngDeclareInjector({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatModule, imports: [CommonModule, FormsModule] });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: GtalkChatModule, decorators: [{
            type: NgModule,
            args: [{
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
                }]
        }] });
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiY2hhdC5tb2R1bGUuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi8uLi9wcm9qZWN0cy9jaGF0L3NyYy9saWIvY2hhdC5tb2R1bGUudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6IkFBQUEsT0FBTyxFQUFFLFlBQVksRUFBRSxNQUFNLGlCQUFpQixDQUFDO0FBQy9DLE9BQU8sRUFBRSxXQUFXLEVBQUUsTUFBTSxnQkFBZ0IsQ0FBQztBQUM3QyxPQUFPLEVBQXVCLFFBQVEsRUFBRSxNQUFNLGVBQWUsQ0FBQztBQUM5RCxPQUFPLEVBQUUsa0JBQWtCLEVBQUUsTUFBTSxrQkFBa0IsQ0FBQztBQUN0RCxPQUFPLEVBQUUsK0JBQStCLEVBQUUsTUFBTSxpQkFBaUIsQ0FBQztBQUNsRSxPQUFPLEVBQUUsaUJBQWlCLEVBQW1CLE1BQU0sZUFBZSxDQUFDO0FBQ25FLE9BQU8sRUFBRSxnQkFBZ0IsRUFBRSxNQUFNLFdBQVcsQ0FBQztBQUM3QyxPQUFPLEVBQUUsZUFBZSxFQUFFLE1BQU0sVUFBVSxDQUFDO0FBQzNDLE9BQU8sRUFBRSxnQkFBZ0IsRUFBRSxNQUFNLFdBQVcsQ0FBQztBQUM3QyxPQUFPLEVBQUUsaUJBQWlCLEVBQUUsTUFBTSxZQUFZLENBQUM7QUFDL0MsT0FBTyxFQUFFLGlCQUFpQixFQUFFLE1BQU0sWUFBWSxDQUFDO0FBQy9DLE9BQU8sRUFDTCxhQUFhLEVBQ2IsZUFBZSxFQUNmLGNBQWMsRUFDZCxnQkFBZ0IsRUFDaEIsZ0JBQWdCLEVBQ2hCLGlCQUFpQixHQUNsQixNQUFNLE1BQU0sQ0FBQztBQUNkLE9BQU8sRUFBRSxjQUFjLEVBQUUsYUFBYSxFQUFFLGVBQWUsRUFBRSxNQUFNLFNBQVMsQ0FBQzs7QUF3QnpFLE1BQU0sT0FBTyxlQUFlO0lBQzFCLE1BQU0sQ0FBQyxPQUFPLENBQUMsU0FBMEIsRUFBRTtRQUN6QyxPQUFPLEVBQUUsUUFBUSxFQUFFLGVBQWUsRUFBRSxTQUFTLEVBQUUsQ0FBQyxFQUFFLE9BQU8sRUFBRSxpQkFBaUIsRUFBRSxRQUFRLEVBQUUsTUFBTSxFQUFFLENBQUMsRUFBRSxDQUFDO0lBQ3RHLENBQUM7OzRHQUhVLGVBQWU7NkdBQWYsZUFBZSxpQkFuQnhCLGtCQUFrQjtRQUNsQiwrQkFBK0I7UUFDL0IsZ0JBQWdCO1FBQ2hCLGVBQWU7UUFDZixnQkFBZ0I7UUFDaEIsaUJBQWlCO1FBQ2pCLGlCQUFpQjtRQUNqQixhQUFhO1FBQ2IsZUFBZTtRQUNmLGNBQWM7UUFDZCxnQkFBZ0I7UUFDaEIsZ0JBQWdCO1FBQ2hCLGlCQUFpQjtRQUNqQixjQUFjO1FBQ2QsYUFBYTtRQUNiLGVBQWUsYUFqQlAsWUFBWSxFQUFFLFdBQVcsYUFtQnpCLGtCQUFrQixFQUFFLCtCQUErQjs2R0FFbEQsZUFBZSxZQXJCaEIsWUFBWSxFQUFFLFdBQVc7MkZBcUJ4QixlQUFlO2tCQXRCM0IsUUFBUTttQkFBQztvQkFDUixPQUFPLEVBQUUsQ0FBQyxZQUFZLEVBQUUsV0FBVyxDQUFDO29CQUNwQyxZQUFZLEVBQUU7d0JBQ1osa0JBQWtCO3dCQUNsQiwrQkFBK0I7d0JBQy9CLGdCQUFnQjt3QkFDaEIsZUFBZTt3QkFDZixnQkFBZ0I7d0JBQ2hCLGlCQUFpQjt3QkFDakIsaUJBQWlCO3dCQUNqQixhQUFhO3dCQUNiLGVBQWU7d0JBQ2YsY0FBYzt3QkFDZCxnQkFBZ0I7d0JBQ2hCLGdCQUFnQjt3QkFDaEIsaUJBQWlCO3dCQUNqQixjQUFjO3dCQUNkLGFBQWE7d0JBQ2IsZUFBZTtxQkFDaEI7b0JBQ0QsT0FBTyxFQUFFLENBQUMsa0JBQWtCLEVBQUUsK0JBQStCLENBQUM7aUJBQy9EIiwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0IHsgQ29tbW9uTW9kdWxlIH0gZnJvbSAnQGFuZ3VsYXIvY29tbW9uJztcbmltcG9ydCB7IEZvcm1zTW9kdWxlIH0gZnJvbSAnQGFuZ3VsYXIvZm9ybXMnO1xuaW1wb3J0IHsgTW9kdWxlV2l0aFByb3ZpZGVycywgTmdNb2R1bGUgfSBmcm9tICdAYW5ndWxhci9jb3JlJztcbmltcG9ydCB7IEd0YWxrQ2hhdENvbXBvbmVudCB9IGZyb20gJy4vY2hhdC5jb21wb25lbnQnO1xuaW1wb3J0IHsgR3RhbGtDaGF0Tm90aWZpY2F0aW9uc0NvbXBvbmVudCB9IGZyb20gJy4vbm90aWZpY2F0aW9ucyc7XG5pbXBvcnQgeyBHVEFMS19DSEFUX0NPTkZJRywgR3RhbGtDaGF0Q29uZmlnIH0gZnJvbSAnLi9jaGF0Lm1vZGVscyc7XG5pbXBvcnQgeyBTaWRlYmFyQ29tcG9uZW50IH0gZnJvbSAnLi9zaWRlYmFyJztcbmltcG9ydCB7IFRocmVhZENvbXBvbmVudCB9IGZyb20gJy4vdGhyZWFkJztcbmltcG9ydCB7IERldGFpbHNDb21wb25lbnQgfSBmcm9tICcuL2RldGFpbHMnO1xuaW1wb3J0IHsgQ29tcG9zZXJDb21wb25lbnQgfSBmcm9tICcuL2NvbXBvc2VyJztcbmltcG9ydCB7IFJlY29yZGVyQ29tcG9uZW50IH0gZnJvbSAnLi9yZWNvcmRlcic7XG5pbXBvcnQge1xuICBJY29uQ29tcG9uZW50LFxuICBBdmF0YXJDb21wb25lbnQsXG4gIEZvY3VzRGlyZWN0aXZlLFxuICBEaXNtaXNzRGlyZWN0aXZlLFxuICBDb250ZXh0RGlyZWN0aXZlLFxuICBQb3NpdGlvbkRpcmVjdGl2ZSxcbn0gZnJvbSAnLi91aSc7XG5pbXBvcnQgeyBFbW9qaUNvbXBvbmVudCwgVGV4dENvbXBvbmVudCwgUGlja2VyQ29tcG9uZW50IH0gZnJvbSAnLi9lbW9qaSc7XG5cbkBOZ01vZHVsZSh7XG4gIGltcG9ydHM6IFtDb21tb25Nb2R1bGUsIEZvcm1zTW9kdWxlXSxcbiAgZGVjbGFyYXRpb25zOiBbXG4gICAgR3RhbGtDaGF0Q29tcG9uZW50LFxuICAgIEd0YWxrQ2hhdE5vdGlmaWNhdGlvbnNDb21wb25lbnQsXG4gICAgU2lkZWJhckNvbXBvbmVudCxcbiAgICBUaHJlYWRDb21wb25lbnQsXG4gICAgRGV0YWlsc0NvbXBvbmVudCxcbiAgICBDb21wb3NlckNvbXBvbmVudCxcbiAgICBSZWNvcmRlckNvbXBvbmVudCxcbiAgICBJY29uQ29tcG9uZW50LFxuICAgIEF2YXRhckNvbXBvbmVudCxcbiAgICBGb2N1c0RpcmVjdGl2ZSxcbiAgICBEaXNtaXNzRGlyZWN0aXZlLFxuICAgIENvbnRleHREaXJlY3RpdmUsXG4gICAgUG9zaXRpb25EaXJlY3RpdmUsXG4gICAgRW1vamlDb21wb25lbnQsXG4gICAgVGV4dENvbXBvbmVudCxcbiAgICBQaWNrZXJDb21wb25lbnQsXG4gIF0sXG4gIGV4cG9ydHM6IFtHdGFsa0NoYXRDb21wb25lbnQsIEd0YWxrQ2hhdE5vdGlmaWNhdGlvbnNDb21wb25lbnRdLFxufSlcbmV4cG9ydCBjbGFzcyBHdGFsa0NoYXRNb2R1bGUge1xuICBzdGF0aWMgZm9yUm9vdChjb25maWc6IEd0YWxrQ2hhdENvbmZpZyA9IHt9KTogTW9kdWxlV2l0aFByb3ZpZGVyczxHdGFsa0NoYXRNb2R1bGU+IHtcbiAgICByZXR1cm4geyBuZ01vZHVsZTogR3RhbGtDaGF0TW9kdWxlLCBwcm92aWRlcnM6IFt7IHByb3ZpZGU6IEdUQUxLX0NIQVRfQ09ORklHLCB1c2VWYWx1ZTogY29uZmlnIH1dIH07XG4gIH1cbn1cbiJdfQ==
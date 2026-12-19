import { Component, EventEmitter, Input, Output } from '@angular/core';
import { fileType, presenceLabels, roomStatus, sizeLabel } from './display';
import * as i0 from "@angular/core";
import * as i1 from "./chat.service";
import * as i2 from "@angular/common";
import * as i3 from "./ui";
export class DetailsComponent {
    constructor(chat) {
        this.chat = chat;
        this.close = new EventEmitter();
        this.tabs = ['رسانه', 'فایل‌ها', 'صدا'];
        this.tab = this.tabs[0];
        this.labels = presenceLabels;
        this.status = roomStatus;
        this.size = sizeLabel;
        this.type = fileType;
    }
    canContact(id) {
        return (id !== this.chat.selfId &&
            (!this.chat.onlineMode || !!this.chat.directRoom(id)));
    }
    ngOnInit() {
        this.chat.fetchFiles(this.room);
        if (this.room.kind === 'group' || this.room.kind === 'channel') {
            this.tabs.unshift('اعضا');
            this.tab = this.tabs[0];
        }
    }
    get files() {
        const files = this.room.messages.flatMap((m) => m.attachments || []);
        const all = new Map([...(this.room.files || []).slice().reverse(), ...files].map((f) => [f.url, f]));
        return [...all.values()]
            .filter((file) => {
            const kind = fileType(file.type);
            return this.tab === (kind === 'file' ? 'فایل‌ها' : kind === 'audio' ? 'صدا' : 'رسانه');
        })
            .reverse();
    }
}
DetailsComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: DetailsComponent, deps: [{ token: i1.GtalkChatService }], target: i0.ɵɵFactoryTarget.Component });
DetailsComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: DetailsComponent, selector: "aside[gtDetails]", inputs: { room: "room" }, outputs: { close: "close" }, ngImport: i0, template: `
  <div class="details">
    <header class="detailsHeader">
      <button class="iconButton" gtFocus aria-label="بستن اطلاعات" (click)="close.emit()"><i gtIcon="x"></i></button>
      <h2>{{room.kind==='group'?'اطلاعات گروه':room.kind==='channel'?'اطلاعات کانال':'اطلاعات گفت‌وگو'}}</h2>
    </header>
    <div class="detailsScroll">
      <div class="detailsProfile">
        <span [gtAvatar]="room" [saved]="room.kind==='saved'" class="avatar_xl"></span>
        <h3>{{room.name}}</h3><p [class.onlineStatus]="room.presence==='online'">{{status(room)}}</p>
      </div>
      <div class="infoRows">
        <div *ngIf="room.description"><i gtIcon="info"></i><span><p>{{room.description}}</p><small>درباره</small></span></div>
        <button *ngIf="room.kind!=='saved'" role="switch" [attr.aria-checked]="!room.muted" (click)="chat.mute(room)">
          <i [gtIcon]="room.muted?'bell-slash':'bell'"></i>اعلان‌ها<span class="toggle" [attr.data-on]="!room.muted"></span>
        </button>
      </div>
      <div class="detailsTabs" role="tablist">
        <button *ngFor="let section of tabs" role="tab" [attr.aria-selected]="tab===section" (click)="tab=section">{{section}}</button>
      </div>
      <div class="detailsContent">
        <ul *ngIf="tab==='اعضا'" class="memberList">
          <li *ngFor="let id of room.members">
            <ng-container *ngIf="chat.person(id) as p">
              <button class="memberIdentity" [disabled]="!canContact(id)" (click)="chat.openContact(id) && close.emit()">
                <span [gtAvatar]="p" class="avatar_sm"></span>
                <span><strong>{{p.name}}{{id===chat.selfId?' (شما)':''}}</strong><small>{{labels[p.presence || 'offline']}}</small></span>
              </button>
            </ng-container>
          </li>
        </ul>
        <button class="moreItems" *ngIf="tab==='اعضا' && room.nextMember" (click)="chat.fetchMembers(room)">نمایش اعضای بیشتر</button>
        <ng-container *ngIf="tab!=='اعضا'">
          <a *ngFor="let file of files" class="doc" [href]="file.url" [download]="file.name">
            <img *ngIf="type(file.type)==='image'; else doc" loading="lazy" decoding="async" [src]="file.url" alt=""><ng-template #doc><i gtIcon="file-text"></i></ng-template>
            <span><bdi>{{file.name}}</bdi><small>{{size(file.size)}}</small></span><i gtIcon="download-simple"></i>
          </a>
          <button class="moreItems" *ngIf="room.olderFiles?.media || room.olderFiles?.files" (click)="chat.fetchFiles(room,true)">نمایش پیوست‌های قدیمی‌تر</button>
          <div class="detailsEmpty" *ngIf="!files.length && !room.olderFiles?.media && !room.olderFiles?.files"><i gtIcon="images"></i>هنوز موردی در این بخش نیست.</div>
        </ng-container>
      </div>
    </div>
  </div>`, isInline: true, dependencies: [{ kind: "directive", type: i2.NgForOf, selector: "[ngFor][ngForOf]", inputs: ["ngForOf", "ngForTrackBy", "ngForTemplate"] }, { kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "component", type: i3.IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }, { kind: "component", type: i3.AvatarComponent, selector: "span[gtAvatar]", inputs: ["gtAvatar", "saved", "self"] }, { kind: "directive", type: i3.FocusDirective, selector: "[gtFocus]" }] });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: DetailsComponent, decorators: [{
            type: Component,
            args: [{
                    selector: 'aside[gtDetails]',
                    template: `
  <div class="details">
    <header class="detailsHeader">
      <button class="iconButton" gtFocus aria-label="بستن اطلاعات" (click)="close.emit()"><i gtIcon="x"></i></button>
      <h2>{{room.kind==='group'?'اطلاعات گروه':room.kind==='channel'?'اطلاعات کانال':'اطلاعات گفت‌وگو'}}</h2>
    </header>
    <div class="detailsScroll">
      <div class="detailsProfile">
        <span [gtAvatar]="room" [saved]="room.kind==='saved'" class="avatar_xl"></span>
        <h3>{{room.name}}</h3><p [class.onlineStatus]="room.presence==='online'">{{status(room)}}</p>
      </div>
      <div class="infoRows">
        <div *ngIf="room.description"><i gtIcon="info"></i><span><p>{{room.description}}</p><small>درباره</small></span></div>
        <button *ngIf="room.kind!=='saved'" role="switch" [attr.aria-checked]="!room.muted" (click)="chat.mute(room)">
          <i [gtIcon]="room.muted?'bell-slash':'bell'"></i>اعلان‌ها<span class="toggle" [attr.data-on]="!room.muted"></span>
        </button>
      </div>
      <div class="detailsTabs" role="tablist">
        <button *ngFor="let section of tabs" role="tab" [attr.aria-selected]="tab===section" (click)="tab=section">{{section}}</button>
      </div>
      <div class="detailsContent">
        <ul *ngIf="tab==='اعضا'" class="memberList">
          <li *ngFor="let id of room.members">
            <ng-container *ngIf="chat.person(id) as p">
              <button class="memberIdentity" [disabled]="!canContact(id)" (click)="chat.openContact(id) && close.emit()">
                <span [gtAvatar]="p" class="avatar_sm"></span>
                <span><strong>{{p.name}}{{id===chat.selfId?' (شما)':''}}</strong><small>{{labels[p.presence || 'offline']}}</small></span>
              </button>
            </ng-container>
          </li>
        </ul>
        <button class="moreItems" *ngIf="tab==='اعضا' && room.nextMember" (click)="chat.fetchMembers(room)">نمایش اعضای بیشتر</button>
        <ng-container *ngIf="tab!=='اعضا'">
          <a *ngFor="let file of files" class="doc" [href]="file.url" [download]="file.name">
            <img *ngIf="type(file.type)==='image'; else doc" loading="lazy" decoding="async" [src]="file.url" alt=""><ng-template #doc><i gtIcon="file-text"></i></ng-template>
            <span><bdi>{{file.name}}</bdi><small>{{size(file.size)}}</small></span><i gtIcon="download-simple"></i>
          </a>
          <button class="moreItems" *ngIf="room.olderFiles?.media || room.olderFiles?.files" (click)="chat.fetchFiles(room,true)">نمایش پیوست‌های قدیمی‌تر</button>
          <div class="detailsEmpty" *ngIf="!files.length && !room.olderFiles?.media && !room.olderFiles?.files"><i gtIcon="images"></i>هنوز موردی در این بخش نیست.</div>
        </ng-container>
      </div>
    </div>
  </div>`,
                }]
        }], ctorParameters: function () { return [{ type: i1.GtalkChatService }]; }, propDecorators: { room: [{
                type: Input
            }], close: [{
                type: Output
            }] } });
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoiZGV0YWlscy5qcyIsInNvdXJjZVJvb3QiOiIiLCJzb3VyY2VzIjpbIi4uLy4uLy4uLy4uL3Byb2plY3RzL2NoYXQvc3JjL2xpYi9kZXRhaWxzLnRzIl0sIm5hbWVzIjpbXSwibWFwcGluZ3MiOiJBQUFBLE9BQU8sRUFBRSxTQUFTLEVBQUUsWUFBWSxFQUFFLEtBQUssRUFBRSxNQUFNLEVBQUUsTUFBTSxlQUFlLENBQUM7QUFHdkUsT0FBTyxFQUFFLFFBQVEsRUFBRSxjQUFjLEVBQUUsVUFBVSxFQUFFLFNBQVMsRUFBRSxNQUFNLFdBQVcsQ0FBQzs7Ozs7QUFnRDVFLE1BQU0sT0FBTyxnQkFBZ0I7SUFTM0IsWUFBbUIsSUFBc0I7UUFBdEIsU0FBSSxHQUFKLElBQUksQ0FBa0I7UUFQL0IsVUFBSyxHQUFHLElBQUksWUFBWSxFQUFRLENBQUM7UUFDM0MsU0FBSSxHQUFHLENBQUMsT0FBTyxFQUFFLFNBQVMsRUFBRSxLQUFLLENBQUMsQ0FBQztRQUNuQyxRQUFHLEdBQUcsSUFBSSxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsQ0FBQztRQUNuQixXQUFNLEdBQUcsY0FBYyxDQUFDO1FBQ3hCLFdBQU0sR0FBRyxVQUFVLENBQUM7UUFDcEIsU0FBSSxHQUFHLFNBQVMsQ0FBQztRQUNqQixTQUFJLEdBQUcsUUFBUSxDQUFDO0lBQzRCLENBQUM7SUFDN0MsVUFBVSxDQUFDLEVBQVU7UUFDbkIsT0FBTyxDQUNMLEVBQUUsS0FBSyxJQUFJLENBQUMsSUFBSSxDQUFDLE1BQU07WUFDdkIsQ0FBQyxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsVUFBVSxJQUFJLENBQUMsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLFVBQVUsQ0FBQyxFQUFFLENBQUMsQ0FBQyxDQUN0RCxDQUFDO0lBQ0osQ0FBQztJQUNELFFBQVE7UUFDTixJQUFJLENBQUMsSUFBSSxDQUFDLFVBQVUsQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDaEMsSUFBSSxJQUFJLENBQUMsSUFBSSxDQUFDLElBQUksS0FBSyxPQUFPLElBQUksSUFBSSxDQUFDLElBQUksQ0FBQyxJQUFJLEtBQUssU0FBUyxFQUFFO1lBQzlELElBQUksQ0FBQyxJQUFJLENBQUMsT0FBTyxDQUFDLE1BQU0sQ0FBQyxDQUFDO1lBQzFCLElBQUksQ0FBQyxHQUFHLEdBQUcsSUFBSSxDQUFDLElBQUksQ0FBQyxDQUFDLENBQUMsQ0FBQztTQUN6QjtJQUNILENBQUM7SUFDRCxJQUFJLEtBQUs7UUFDUCxNQUFNLEtBQUssR0FBRyxJQUFJLENBQUMsSUFBSSxDQUFDLFFBQVEsQ0FBQyxPQUFPLENBQUMsQ0FBQyxDQUFDLEVBQUUsRUFBRSxDQUFDLENBQUMsQ0FBQyxXQUFXLElBQUksRUFBRSxDQUFDLENBQUM7UUFDckUsTUFBTSxHQUFHLEdBQUcsSUFBSSxHQUFHLENBQUMsQ0FBQyxHQUFHLENBQUMsSUFBSSxDQUFDLElBQUksQ0FBQyxLQUFLLElBQUksRUFBRSxDQUFDLENBQUMsS0FBSyxFQUFFLENBQUMsT0FBTyxFQUFFLEVBQUUsR0FBRyxLQUFLLENBQUMsQ0FBQyxHQUFHLENBQUMsQ0FBQyxDQUFDLEVBQUUsRUFBRSxDQUFDLENBQUMsQ0FBQyxDQUFDLEdBQUcsRUFBRSxDQUFDLENBQUMsQ0FBQyxDQUFDLENBQUM7UUFDckcsT0FBTyxDQUFDLEdBQUcsR0FBRyxDQUFDLE1BQU0sRUFBRSxDQUFDO2FBQ3JCLE1BQU0sQ0FBQyxDQUFDLElBQUksRUFBRSxFQUFFO1lBQ2YsTUFBTSxJQUFJLEdBQUcsUUFBUSxDQUFDLElBQUksQ0FBQyxJQUFJLENBQUMsQ0FBQztZQUNqQyxPQUFPLElBQUksQ0FBQyxHQUFHLEtBQUssQ0FBQyxJQUFJLEtBQUssTUFBTSxDQUFDLENBQUMsQ0FBQyxTQUFTLENBQUMsQ0FBQyxDQUFDLElBQUksS0FBSyxPQUFPLENBQUMsQ0FBQyxDQUFDLEtBQUssQ0FBQyxDQUFDLENBQUMsT0FBTyxDQUFDLENBQUM7UUFDekYsQ0FBQyxDQUFDO2FBQ0QsT0FBTyxFQUFFLENBQUM7SUFDZixDQUFDOzs2R0FoQ1UsZ0JBQWdCO2lHQUFoQixnQkFBZ0IsK0dBNUNqQjs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7O1NBMENIOzJGQUVJLGdCQUFnQjtrQkE5QzVCLFNBQVM7bUJBQUM7b0JBQ1QsUUFBUSxFQUFFLGtCQUFrQjtvQkFDNUIsUUFBUSxFQUFFOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7U0EwQ0g7aUJBQ1I7dUdBRVUsSUFBSTtzQkFBWixLQUFLO2dCQUNJLEtBQUs7c0JBQWQsTUFBTSIsInNvdXJjZXNDb250ZW50IjpbImltcG9ydCB7IENvbXBvbmVudCwgRXZlbnRFbWl0dGVyLCBJbnB1dCwgT3V0cHV0IH0gZnJvbSAnQGFuZ3VsYXIvY29yZSc7XG5pbXBvcnQgeyBDaGF0Um9vbSB9IGZyb20gJy4vY2hhdC5tb2RlbHMnO1xuaW1wb3J0IHsgR3RhbGtDaGF0U2VydmljZSB9IGZyb20gJy4vY2hhdC5zZXJ2aWNlJztcbmltcG9ydCB7IGZpbGVUeXBlLCBwcmVzZW5jZUxhYmVscywgcm9vbVN0YXR1cywgc2l6ZUxhYmVsIH0gZnJvbSAnLi9kaXNwbGF5JztcblxuQENvbXBvbmVudCh7XG4gIHNlbGVjdG9yOiAnYXNpZGVbZ3REZXRhaWxzXScsXG4gIHRlbXBsYXRlOiBgXG4gIDxkaXYgY2xhc3M9XCJkZXRhaWxzXCI+XG4gICAgPGhlYWRlciBjbGFzcz1cImRldGFpbHNIZWFkZXJcIj5cbiAgICAgIDxidXR0b24gY2xhc3M9XCJpY29uQnV0dG9uXCIgZ3RGb2N1cyBhcmlhLWxhYmVsPVwi2KjYs9iq2YYg2KfYt9mE2KfYudin2KpcIiAoY2xpY2spPVwiY2xvc2UuZW1pdCgpXCI+PGkgZ3RJY29uPVwieFwiPjwvaT48L2J1dHRvbj5cbiAgICAgIDxoMj57e3Jvb20ua2luZD09PSdncm91cCc/J9in2LfZhNin2LnYp9iqINqv2LHZiNmHJzpyb29tLmtpbmQ9PT0nY2hhbm5lbCc/J9in2LfZhNin2LnYp9iqINqp2KfZhtin2YQnOifYp9i32YTYp9i52KfYqiDar9mB2KrigIzZiNqv2YgnfX08L2gyPlxuICAgIDwvaGVhZGVyPlxuICAgIDxkaXYgY2xhc3M9XCJkZXRhaWxzU2Nyb2xsXCI+XG4gICAgICA8ZGl2IGNsYXNzPVwiZGV0YWlsc1Byb2ZpbGVcIj5cbiAgICAgICAgPHNwYW4gW2d0QXZhdGFyXT1cInJvb21cIiBbc2F2ZWRdPVwicm9vbS5raW5kPT09J3NhdmVkJ1wiIGNsYXNzPVwiYXZhdGFyX3hsXCI+PC9zcGFuPlxuICAgICAgICA8aDM+e3tyb29tLm5hbWV9fTwvaDM+PHAgW2NsYXNzLm9ubGluZVN0YXR1c109XCJyb29tLnByZXNlbmNlPT09J29ubGluZSdcIj57e3N0YXR1cyhyb29tKX19PC9wPlxuICAgICAgPC9kaXY+XG4gICAgICA8ZGl2IGNsYXNzPVwiaW5mb1Jvd3NcIj5cbiAgICAgICAgPGRpdiAqbmdJZj1cInJvb20uZGVzY3JpcHRpb25cIj48aSBndEljb249XCJpbmZvXCI+PC9pPjxzcGFuPjxwPnt7cm9vbS5kZXNjcmlwdGlvbn19PC9wPjxzbWFsbD7Yr9ix2KjYp9ix2Yc8L3NtYWxsPjwvc3Bhbj48L2Rpdj5cbiAgICAgICAgPGJ1dHRvbiAqbmdJZj1cInJvb20ua2luZCE9PSdzYXZlZCdcIiByb2xlPVwic3dpdGNoXCIgW2F0dHIuYXJpYS1jaGVja2VkXT1cIiFyb29tLm11dGVkXCIgKGNsaWNrKT1cImNoYXQubXV0ZShyb29tKVwiPlxuICAgICAgICAgIDxpIFtndEljb25dPVwicm9vbS5tdXRlZD8nYmVsbC1zbGFzaCc6J2JlbGwnXCI+PC9pPtin2LnZhNin2YbigIzZh9inPHNwYW4gY2xhc3M9XCJ0b2dnbGVcIiBbYXR0ci5kYXRhLW9uXT1cIiFyb29tLm11dGVkXCI+PC9zcGFuPlxuICAgICAgICA8L2J1dHRvbj5cbiAgICAgIDwvZGl2PlxuICAgICAgPGRpdiBjbGFzcz1cImRldGFpbHNUYWJzXCIgcm9sZT1cInRhYmxpc3RcIj5cbiAgICAgICAgPGJ1dHRvbiAqbmdGb3I9XCJsZXQgc2VjdGlvbiBvZiB0YWJzXCIgcm9sZT1cInRhYlwiIFthdHRyLmFyaWEtc2VsZWN0ZWRdPVwidGFiPT09c2VjdGlvblwiIChjbGljayk9XCJ0YWI9c2VjdGlvblwiPnt7c2VjdGlvbn19PC9idXR0b24+XG4gICAgICA8L2Rpdj5cbiAgICAgIDxkaXYgY2xhc3M9XCJkZXRhaWxzQ29udGVudFwiPlxuICAgICAgICA8dWwgKm5nSWY9XCJ0YWI9PT0n2KfYudi22KcnXCIgY2xhc3M9XCJtZW1iZXJMaXN0XCI+XG4gICAgICAgICAgPGxpICpuZ0Zvcj1cImxldCBpZCBvZiByb29tLm1lbWJlcnNcIj5cbiAgICAgICAgICAgIDxuZy1jb250YWluZXIgKm5nSWY9XCJjaGF0LnBlcnNvbihpZCkgYXMgcFwiPlxuICAgICAgICAgICAgICA8YnV0dG9uIGNsYXNzPVwibWVtYmVySWRlbnRpdHlcIiBbZGlzYWJsZWRdPVwiIWNhbkNvbnRhY3QoaWQpXCIgKGNsaWNrKT1cImNoYXQub3BlbkNvbnRhY3QoaWQpICYmIGNsb3NlLmVtaXQoKVwiPlxuICAgICAgICAgICAgICAgIDxzcGFuIFtndEF2YXRhcl09XCJwXCIgY2xhc3M9XCJhdmF0YXJfc21cIj48L3NwYW4+XG4gICAgICAgICAgICAgICAgPHNwYW4+PHN0cm9uZz57e3AubmFtZX19e3tpZD09PWNoYXQuc2VsZklkPycgKNi02YXYpyknOicnfX08L3N0cm9uZz48c21hbGw+e3tsYWJlbHNbcC5wcmVzZW5jZSB8fCAnb2ZmbGluZSddfX08L3NtYWxsPjwvc3Bhbj5cbiAgICAgICAgICAgICAgPC9idXR0b24+XG4gICAgICAgICAgICA8L25nLWNvbnRhaW5lcj5cbiAgICAgICAgICA8L2xpPlxuICAgICAgICA8L3VsPlxuICAgICAgICA8YnV0dG9uIGNsYXNzPVwibW9yZUl0ZW1zXCIgKm5nSWY9XCJ0YWI9PT0n2KfYudi22KcnICYmIHJvb20ubmV4dE1lbWJlclwiIChjbGljayk9XCJjaGF0LmZldGNoTWVtYmVycyhyb29tKVwiPtmG2YXYp9uM2LQg2KfYudi22KfbjCDYqNuM2LTYqtixPC9idXR0b24+XG4gICAgICAgIDxuZy1jb250YWluZXIgKm5nSWY9XCJ0YWIhPT0n2KfYudi22KcnXCI+XG4gICAgICAgICAgPGEgKm5nRm9yPVwibGV0IGZpbGUgb2YgZmlsZXNcIiBjbGFzcz1cImRvY1wiIFtocmVmXT1cImZpbGUudXJsXCIgW2Rvd25sb2FkXT1cImZpbGUubmFtZVwiPlxuICAgICAgICAgICAgPGltZyAqbmdJZj1cInR5cGUoZmlsZS50eXBlKT09PSdpbWFnZSc7IGVsc2UgZG9jXCIgbG9hZGluZz1cImxhenlcIiBkZWNvZGluZz1cImFzeW5jXCIgW3NyY109XCJmaWxlLnVybFwiIGFsdD1cIlwiPjxuZy10ZW1wbGF0ZSAjZG9jPjxpIGd0SWNvbj1cImZpbGUtdGV4dFwiPjwvaT48L25nLXRlbXBsYXRlPlxuICAgICAgICAgICAgPHNwYW4+PGJkaT57e2ZpbGUubmFtZX19PC9iZGk+PHNtYWxsPnt7c2l6ZShmaWxlLnNpemUpfX08L3NtYWxsPjwvc3Bhbj48aSBndEljb249XCJkb3dubG9hZC1zaW1wbGVcIj48L2k+XG4gICAgICAgICAgPC9hPlxuICAgICAgICAgIDxidXR0b24gY2xhc3M9XCJtb3JlSXRlbXNcIiAqbmdJZj1cInJvb20ub2xkZXJGaWxlcz8ubWVkaWEgfHwgcm9vbS5vbGRlckZpbGVzPy5maWxlc1wiIChjbGljayk9XCJjaGF0LmZldGNoRmlsZXMocm9vbSx0cnVlKVwiPtmG2YXYp9uM2LQg2b7bjNmI2LPYquKAjNmH2KfbjCDZgtiv24zZhduM4oCM2KrYsTwvYnV0dG9uPlxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJkZXRhaWxzRW1wdHlcIiAqbmdJZj1cIiFmaWxlcy5sZW5ndGggJiYgIXJvb20ub2xkZXJGaWxlcz8ubWVkaWEgJiYgIXJvb20ub2xkZXJGaWxlcz8uZmlsZXNcIj48aSBndEljb249XCJpbWFnZXNcIj48L2k+2YfZhtmI2LIg2YXZiNix2K/bjCDYr9ixINin24zZhiDYqNiu2LQg2YbbjNiz2KouPC9kaXY+XG4gICAgICAgIDwvbmctY29udGFpbmVyPlxuICAgICAgPC9kaXY+XG4gICAgPC9kaXY+XG4gIDwvZGl2PmAsXG59KVxuZXhwb3J0IGNsYXNzIERldGFpbHNDb21wb25lbnQge1xuICBASW5wdXQoKSByb29tITogQ2hhdFJvb207XG4gIEBPdXRwdXQoKSBjbG9zZSA9IG5ldyBFdmVudEVtaXR0ZXI8dm9pZD4oKTtcbiAgdGFicyA9IFsn2LHYs9in2YbZhycsICfZgdin24zZhOKAjNmH2KcnLCAn2LXYr9inJ107XG4gIHRhYiA9IHRoaXMudGFic1swXTtcbiAgbGFiZWxzID0gcHJlc2VuY2VMYWJlbHM7XG4gIHN0YXR1cyA9IHJvb21TdGF0dXM7XG4gIHNpemUgPSBzaXplTGFiZWw7XG4gIHR5cGUgPSBmaWxlVHlwZTtcbiAgY29uc3RydWN0b3IocHVibGljIGNoYXQ6IEd0YWxrQ2hhdFNlcnZpY2UpIHt9XG4gIGNhbkNvbnRhY3QoaWQ6IHN0cmluZykge1xuICAgIHJldHVybiAoXG4gICAgICBpZCAhPT0gdGhpcy5jaGF0LnNlbGZJZCAmJlxuICAgICAgKCF0aGlzLmNoYXQub25saW5lTW9kZSB8fCAhIXRoaXMuY2hhdC5kaXJlY3RSb29tKGlkKSlcbiAgICApO1xuICB9XG4gIG5nT25Jbml0KCkge1xuICAgIHRoaXMuY2hhdC5mZXRjaEZpbGVzKHRoaXMucm9vbSk7XG4gICAgaWYgKHRoaXMucm9vbS5raW5kID09PSAnZ3JvdXAnIHx8IHRoaXMucm9vbS5raW5kID09PSAnY2hhbm5lbCcpIHtcbiAgICAgIHRoaXMudGFicy51bnNoaWZ0KCfYp9i52LbYpycpO1xuICAgICAgdGhpcy50YWIgPSB0aGlzLnRhYnNbMF07XG4gICAgfVxuICB9XG4gIGdldCBmaWxlcygpIHtcbiAgICBjb25zdCBmaWxlcyA9IHRoaXMucm9vbS5tZXNzYWdlcy5mbGF0TWFwKChtKSA9PiBtLmF0dGFjaG1lbnRzIHx8IFtdKTtcbiAgICBjb25zdCBhbGwgPSBuZXcgTWFwKFsuLi4odGhpcy5yb29tLmZpbGVzIHx8IFtdKS5zbGljZSgpLnJldmVyc2UoKSwgLi4uZmlsZXNdLm1hcCgoZikgPT4gW2YudXJsLCBmXSkpO1xuICAgIHJldHVybiBbLi4uYWxsLnZhbHVlcygpXVxuICAgICAgLmZpbHRlcigoZmlsZSkgPT4ge1xuICAgICAgICBjb25zdCBraW5kID0gZmlsZVR5cGUoZmlsZS50eXBlKTtcbiAgICAgICAgcmV0dXJuIHRoaXMudGFiID09PSAoa2luZCA9PT0gJ2ZpbGUnID8gJ9mB2KfbjNmE4oCM2YfYpycgOiBraW5kID09PSAnYXVkaW8nID8gJ9i12K/YpycgOiAn2LHYs9in2YbZhycpO1xuICAgICAgfSlcbiAgICAgIC5yZXZlcnNlKCk7XG4gIH1cbn1cbiJdfQ==
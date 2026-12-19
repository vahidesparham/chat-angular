import { Component, EventEmitter, Input, Output } from '@angular/core';
import { ChatRoom } from './chat.models';
import { GtalkChatService } from './chat.service';
import { fileType, presenceLabels, roomStatus, sizeLabel } from './display';

@Component({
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
            <img *ngIf="type(file.type)==='image'; else doc" [src]="file.url" alt=""><ng-template #doc><i gtIcon="file-text"></i></ng-template>
            <span><bdi>{{file.name}}</bdi><small>{{size(file.size)}}</small></span><i gtIcon="download-simple"></i>
          </a>
          <button class="moreItems" *ngIf="room.olderFiles?.media || room.olderFiles?.files" (click)="chat.fetchFiles(room,true)">نمایش پیوست‌های قدیمی‌تر</button>
          <div class="detailsEmpty" *ngIf="!files.length && !room.olderFiles?.media && !room.olderFiles?.files"><i gtIcon="images"></i>هنوز موردی در این بخش نیست.</div>
        </ng-container>
      </div>
    </div>
  </div>`,
})
export class DetailsComponent {
  @Input() room!: ChatRoom;
  @Output() close = new EventEmitter<void>();
  tabs = ['رسانه', 'فایل‌ها', 'صدا'];
  tab = this.tabs[0];
  labels = presenceLabels;
  status = roomStatus;
  size = sizeLabel;
  type = fileType;
  constructor(public chat: GtalkChatService) {}
  canContact(id: string) {
    return (
      id !== this.chat.selfId &&
      (!this.chat.onlineMode || this.chat.session?.rooms.some((r) => r.kind === 'direct' && r.members.includes(id)))
    );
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

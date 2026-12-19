import 'zone.js';
import { Component, HostListener, NgModule } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';
import { platformBrowserDynamic } from '@angular/platform-browser-dynamic';
import { ChatTarget, GtalkChatModule, GtalkChatService, GtalkChatTheme } from '@gtalk/chat-angular';
interface Profile {
  slug: string;
  name: string;
  users: { externalId: string; name: string }[];
}

@Component({
  selector: 'demo-root',
  template: `
    <div class="demo" [class.night]="theme==='dark'">
      <header>
        <span class="logo"><svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="1.8"><rect x="2" y="5" width="14" height="14" rx="4" fill="white"/><path d="M17 10l5-3v10l-5-3z" fill="white"/><path d="M6 12l2 2 4-4" stroke="#2864df"/></svg></span>
        <b>گفت‌وگوها</b><span *ngIf="unread" class="count">{{unread.toLocaleString('fa-IR')}}</span>
        <span class="hint" role="status" [class.online]="status==='ready'">{{status==='ready'?'متصل':status==='loading'?'در حال اتصال…':status==='offline'?'ارتباط قطع است':'قطع شده'}}</span>
        <select #org aria-label="تغییر سازمان نمونه" (change)="switchTo(org.value)" *ngIf="profile">
          <option *ngFor="let p of profiles" [value]="p.slug" [selected]="p.slug===profile.slug">{{p.name}}</option>
        </select>
        <select #account aria-label="تغییر کاربر نمونه" *ngIf="profile" (change)="switchTo(profile.slug,account.value)">
          <option *ngFor="let u of profile.users" [value]="u.externalId" [selected]="u.externalId===user">{{u.name}}</option>
        </select>
        <gtalk-chat-notifications *ngIf="chat.session" [theme]="theme"></gtalk-chat-notifications>
        <button type="button" [title]="theme==='dark'?'حالت روشن':'حالت تیره'" [attr.aria-label]="theme==='dark'?'حالت روشن':'حالت تیره'" (click)="theme=theme==='dark'?'light':'dark'">
          <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.6" stroke-linecap="round">
            <ng-container *ngIf="theme==='dark'; else moon"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></ng-container>
            <ng-template #moon><path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z"/></ng-template>
          </svg>
        </button>
      </header>
      <main><gtalk-chat [theme]="theme" (retry)="load()" (connectionChange)="status=$event" (unreadCountChange)="unread=$event"></gtalk-chat></main>
    </div>`,
  styles: [
    `
    .demo{height:100%;height:100dvh;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);background:#f4f7fc;color:#243651;--gtalk-font:GTalkYekan,Tahoma,sans-serif}
    .night{background:#151e2f;color:#e0e7f2;color-scheme:dark}
    main{min-width:0;min-height:0}
    header{display:flex;align-items:center;gap:12px;padding:0 20px;height:53px;font-size:13px;border-bottom:1px solid #879aba35}
    .logo{display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:#2760df}
    .logo svg{width:20px}
    .count{display:grid;place-items:center;flex:none;min-width:20px;height:20px;border-radius:20px;background:#3269d6;color:white;font-size:11px}
    .hint{font-size:11px;opacity:.72;padding-inline-start:12px;border-inline-start:1px solid #879aba55}
    button,select{font:inherit;font-size:12px;color:inherit;background:transparent;border:1px solid #879aba55;border-radius:9px;height:32px;cursor:pointer}
    button{display:grid;place-items:center;width:34px}
    .hint:before{content:'';display:inline-block;width:7px;height:7px;margin-inline-end:6px;border-radius:50%;background:#db9944}
    .online:before{background:#27ba84;box-shadow:0 0 0 3px #27ba8422}
    select:first-of-type{margin-inline-start:auto}
    select{padding:0 9px;min-width:0;text-overflow:ellipsis}
    option{background:Canvas;color:CanvasText}
    button:hover,select:hover{background:#7d9ecc23}
    @media(max-width:700px){.hint,.logo,header b{display:none}header{font-size:12px;gap:7px;padding:0 10px;height:46px}select{font-size:11px;max-width:44vw;padding:0 4px}button{flex-shrink:0}}
    @media(max-width:360px){header{gap:4px;padding:0 6px}select{padding:0 2px}}
  `,
  ],
})
class DemoComponent {
  theme: GtalkChatTheme = 'dark';
  unread = 0;
  status = 'loading';
  profiles: Profile[] = [];
  profile?: Profile;
  user = '';
  private epoch = 0;
  constructor(public chat: GtalkChatService) {
    void this.load();
  }
  async load() {
    const epoch = ++this.epoch;
    this.chat.disconnect('loading');
    try {
      const response = await fetch('/api/chat/profiles', { cache: 'no-store' });
      const data = await response.json();
      if (epoch !== this.epoch) return;
      if (!response.ok || !data.ok || !data.data?.length) throw Error();
      this.profiles = data.data;
      const query = new URLSearchParams(location.search);
      const messageId = query.get('message') || undefined;
      const roomId = query.get('room');
      let target: ChatTarget | undefined;
      if (roomId) target = { kind: 'room', roomId, messageId };
      else for (const kind of ['direct', 'group', 'channel'] as const) {
        const externalId = query.get(kind);
        if (externalId) {
          target = { kind, externalId, messageId };
          break;
        }
      }
      await this.switchTo(query.get('organization') || 'product', query.get('user') || 'manager', target);
    } catch {
      if (epoch === this.epoch) this.chat.disconnect('offline');
    }
  }
  async switchTo(slug: string, user = 'manager', target?: ChatTarget) {
    const epoch = ++this.epoch;
    this.profile = this.profiles.find((p) => p.slug === slug);
    if (!this.profile || !this.profile.users.some((u) => u.externalId === user)) {
      this.chat.disconnect('offline');
      return;
    }
    this.user = user;
    const context = { organization: this.profile.slug, user: this.user };
    const params = new URLSearchParams(context);
    if (target) {
      params.set(target.kind, target.kind === 'room' ? target.roomId : target.externalId);
      if (target.messageId) params.set('message', target.messageId);
    }
    history.replaceState(null, '', '?' + params);
    if (!(await this.chat.connectLive(context)) || epoch !== this.epoch) return;
    if (target) {
      if (!(await this.chat.openTarget(target)) && epoch === this.epoch && !this.chat.view.room)
        this.chat.notify('گفت‌وگو در دسترس نیست.');
    } else if (!matchMedia('(max-width:680px)').matches) {
      const group = this.chat.session?.rooms.find((r) => r.kind === 'group' && !r.archived);
      if (group) this.chat.openConversation(group.id);
    }
  }
  @HostListener('window:pagehide') ngOnDestroy() {
    this.epoch++;
    this.chat.disconnect();
  }
  @HostListener('window:pageshow', ['$event']) restore(event: PageTransitionEvent) {
    if (event.persisted) void this.load();
  }
}

@NgModule({
  imports: [BrowserModule, GtalkChatModule.forRoot({ apiBaseUrl: '/api/chat', language: 'fa', theme: 'system' })],
  declarations: [DemoComponent],
  bootstrap: [DemoComponent],
})
class DemoModule {}
platformBrowserDynamic()
  .bootstrapModule(DemoModule)
  .catch((err) => console.error(err));

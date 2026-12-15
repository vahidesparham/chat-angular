import 'zone.js';
import { Component, NgModule } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';
import { platformBrowserDynamic } from '@angular/platform-browser-dynamic';
import { GtalkChatModule, GtalkChatService, GtalkChatTheme } from '@gtalk/chat-angular';
import { sample } from './sample';

@Component({
  selector: 'demo-root',
  template: `
    <div class="demo" [class.night]="theme==='dark'">
      <header>
        <span class="logo"><svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="1.8"><rect x="2" y="5" width="14" height="14" rx="4" fill="white"/><path d="M17 10l5-3v10l-5-3z" fill="white"/><path d="M6 12l2 2 4-4" stroke="#2864df"/></svg></span>
        <b>گفت‌وگوها</b><span *ngIf="unread" class="count">{{unread.toLocaleString('fa-IR')}}</span>
        <span class="hint">نسخهٔ نمایشی</span>
        <select #org aria-label="تغییر سازمان نمونه" (change)="switchTo(org.value)">
          <option value="product">شرکت توسعهٔ محصول</option>
          <option value="sales">شرکت فروش</option>
        </select>
        <button type="button" [title]="theme==='dark'?'حالت روشن':'حالت تیره'" [attr.aria-label]="theme==='dark'?'حالت روشن':'حالت تیره'" (click)="theme=theme==='dark'?'light':'dark'">
          <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.6" stroke-linecap="round">
            <ng-container *ngIf="theme==='dark'; else moon"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></ng-container>
            <ng-template #moon><path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z"/></ng-template>
          </svg>
        </button>
      </header>
      <main><gtalk-chat [theme]="theme" (unreadCountChange)="unread=$event"></gtalk-chat></main>
    </div>`,
  styles: [
    `
    .demo{height:100%;height:100dvh;display:grid;grid-template-rows:auto minmax(0,1fr);background:#f4f7fc;color:#243651;--gtalk-font:GTalkYekan,Tahoma,sans-serif}
    .night{background:#151e2f;color:#e0e7f2;color-scheme:dark}
    main{min-width:0;min-height:0}
    header{display:flex;align-items:center;gap:12px;padding:0 20px;height:53px;font-size:13px;border-bottom:1px solid #879aba35}
    .logo{display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:#2760df}
    .logo svg{width:20px}
    .count{display:grid;place-items:center;min-width:20px;height:20px;border-radius:20px;background:#3269d6;color:white;font-size:11px}
    .hint{font-size:11px;opacity:.72;padding-inline-start:12px;border-inline-start:1px solid #879aba55}
    button,select{font:inherit;font-size:12px;color:inherit;background:transparent;border:1px solid #879aba55;border-radius:9px;height:32px;cursor:pointer}
    button{display:grid;place-items:center;width:34px}
    select{margin-inline-start:auto;padding:0 9px}
    option{background:Canvas;color:CanvasText}
    button:hover,select:hover{background:#7d9ecc23}
    @media(max-width:540px){.hint,.logo{display:none}header{font-size:12px;gap:7px;padding:0 10px;height:46px}select{font-size:11px;max-width:45vw}}
  `,
  ],
})
class DemoComponent {
  theme: GtalkChatTheme = 'dark';
  unread = 0;
  constructor(private chat: GtalkChatService) {
    this.switchTo('product');
  }
  switchTo(org: string) {
    this.chat.connect(sample(org), matchMedia('(max-width:680px)').matches ? undefined : 'team');
  }
}

@NgModule({
  imports: [BrowserModule, GtalkChatModule.forRoot({ language: 'fa', theme: 'system' })],
  declarations: [DemoComponent],
  bootstrap: [DemoComponent],
})
class DemoModule {}
platformBrowserDynamic()
  .bootstrapModule(DemoModule)
  .catch((err) => console.error(err));

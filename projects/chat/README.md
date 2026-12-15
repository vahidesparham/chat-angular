# @gtalk/chat-angular

کتابخانهٔ چت راست‌به‌چپ برای برنامه‌های Angular 14 با قالب و رفتار چت جی‌تاک. نسخهٔ ۰٫۱٫۰ داده‌های نمونه را از میزبان می‌گیرد و در حافظه نگه می‌دارد. اتصال زنده، ورود سازمانی و آپلود فایل در این نسخه انجام نمی‌شود.

## نصب در برنامهٔ میزبان

فایل بسته را کنار `package.json` بگذارید و در پروژهٔ Angular 14 نصب کنید.

```sh
npm install ./gtalk-chat-angular-0.1.0.tgz
```

این ورودی را به آرایهٔ `projects.<app>.architect.build.options.assets` در `angular.json` اضافه کنید تا آیکن، کاغذدیواری و ایموجی‌ها از همان مبدأ بارگذاری شوند. سایر ورودی‌های موجود را نگه دارید.

```json
{
  "glob": "**/*",
  "input": "node_modules/@gtalk/chat-angular/assets",
  "output": "assets/gtalk-chat/"
}
```

در ماژول اصلی برنامه، `GtalkChatModule.forRoot({ theme: 'system', language: 'fa' })` را به `imports` اضافه کنید. در ماژول‌های فرعی که کامپوننت را مصرف می‌کنند، `GtalkChatModule` را وارد کنید. برای تغییر مسیر فایل‌ها از `assetsBaseUrl` استفاده کنید.

```ts
import { Component } from '@angular/core';
import { GtalkChatService } from '@gtalk/chat-angular';

@Component({
  selector: 'app-messages',
  template: `
    <gtalk-chat
      [style.height.vh]="80"
      (unreadCountChange)="unread = $event">
    </gtalk-chat>
  `
})
export class MessagesComponent {
  unread = 0;

  constructor(private chat: GtalkChatService) {
    this.chat.connect({
      organizationId: 'demo',
      self: { id: 'me', name: 'مریم' },
      contacts: [{ id: 'p1', name: 'سارا' }],
      rooms: [{
        id: 'room-1', kind: 'direct', name: 'سارا', members: ['me', 'p1'],
        messages: [{ id: 'm1', text: 'سلام', sender: 'p1', sentAt: Date.now() }]
      }]
    }, 'room-1');
  }
}
```

## اتصال به میزبان

- کامپوننت به ارتفاع مشخص نیاز دارد. به‌صورت پیش‌فرض ارتفاع ظرف والد را می‌گیرد. تا عرض ۶۸۰ پیکسل نمای تک‌ستونه فعال است.
- `theme` یکی از `dark`، `light` یا `system` است. برای هماهنگی با فونت برنامه متغیر `--gtalk-font` را روی میزبان تنظیم کنید. سبک‌ها در Shadow DOM قرار دارند.
- با `connect(session, initialRoomId?)` دادهٔ محلی تعویض می‌شود. `initialRoomId` به‌عنوان ورودی کامپوننت نیز هنگام ایجاد آن با نشست فعال خوانده می‌شود. بعد از شروع، برای انتخاب مخاطب یا اتاق از `openContact(id)` و `openConversation(id)` استفاده کنید.
- برای هر injector یک نشست فعال وجود دارد. میزبان باید فقط مخاطبان و اتاق‌های مجاز همان سازمان را تأمین کند. خروج یا تغییر سازمان را با `disconnect()` شروع کنید. برای زمان انتظار از `disconnect('loading')` و برای نمایش خطا از `disconnect('offline')` استفاده کنید. پیش‌نویس و فایل موقت نشست قبلی پاک می‌شود.
- رویدادهای `roomChange`، `unreadCountChange`، `connectionChange`، `sessionEnded` و `retry` به میزبان تحویل می‌شوند. آخرین وضعیت از `view$` نیز قابل دریافت است.
- `capabilities.createRooms` فقط برای ایجاد محلی اتاق در نمونه است. `capabilities.calls` در چت شخصی تنها رویداد `callRequest` را به میزبان می‌دهد. هر دو قابلیت به طور پیش‌فرض غیرفعال‌اند. `apiBaseUrl` برای مرحلهٔ اتصال رزرو شده است.
- به‌روزرسانی با نصب نسخهٔ تازهٔ فایل بسته و حفظ تنظیمات assets انجام می‌شود. کلید و گواهی خصوصی نباید وارد دادهٔ ورودی مرورگر شوند.

[مجوزهای دارایی‌ها](./NOTICE.md)

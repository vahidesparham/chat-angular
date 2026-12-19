# @gtalk/chat-angular

کتابخانهٔ چت راست‌به‌چپ برای Angular 14 با ورود سازمانی از طریق بک‌اند میزبان، دریافت زندهٔ رویدادها، تاریخچه، جست‌وجو، وضعیت حضور و انتقال فایل.

## نصب در برنامهٔ میزبان

فایل بسته را کنار `package.json` بگذارید و در پروژهٔ Angular 14 نصب کنید.

```sh
npm install ./gtalk-chat-angular-0.2.0.tgz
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
    <gtalk-chat-notifications theme="system"></gtalk-chat-notifications>
    <gtalk-chat
      [style.height.vh]="80"
      (retry)="connect()" (unreadCountChange)="unread = $event">
    </gtalk-chat>
  `
})
export class MessagesComponent {
  unread = 0;

  constructor(private chat: GtalkChatService) {}
  ngOnInit() { this.connect(); }
  connect() { void this.chat.connectLive(); }
  ngOnDestroy() { this.chat.disconnect(); }
}
```

## اعلان و شمارندهٔ میزبان

کامپوننت اختیاری `<gtalk-chat-notifications>` را در سربرگ قرار دهید. هر دو کامپوننت باید از یک نمونهٔ `GtalkChatService` استفاده کنند. اگر چت در صفحهٔ دیگری است، اشتراک `view# @gtalk/chat-angular

کتابخانهٔ چت راست‌به‌چپ برای Angular 14 با ورود سازمانی از طریق بک‌اند میزبان، دریافت زندهٔ رویدادها، تاریخچه، جست‌وجو، وضعیت حضور و انتقال فایل.

## نصب در برنامهٔ میزبان

فایل بسته را کنار `package.json` بگذارید و در پروژهٔ Angular 14 نصب کنید.

```sh
npm install ./gtalk-chat-angular-0.2.0.tgz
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
    <gtalk-chat-notifications theme="system"></gtalk-chat-notifications>
    <gtalk-chat
      [style.height.vh]="80"
      (retry)="connect()" (unreadCountChange)="unread = $event">
    </gtalk-chat>
  `
})
export class MessagesComponent {
  unread = 0;

  constructor(private chat: GtalkChatService) {}
  ngOnInit() { this.connect(); }
  connect() { void this.chat.connectLive(); }
  ngOnDestroy() { this.chat.disconnect(); }
}
```

 را در پوسته برقرار کنید و در پاسخ به انتخاب اتاق، مسیر چت را نمایش دهید. اتصال مجدد هنگام تغییر مسیر، انتخاب فعلی را پاک می‌کند.

- `view$.unread` در هر مقدار منتشرشده، مجموع پیام‌های خوانده‌نشدهٔ اتاق‌های فعال و بی‌صدا نشده را می‌دهد. خروجی `unreadCountChange` همین مقدار را گزارش می‌کند.
- با اشتراک در `notifications# @gtalk/chat-angular

کتابخانهٔ چت راست‌به‌چپ برای Angular 14 با ورود سازمانی از طریق بک‌اند میزبان، دریافت زندهٔ رویدادها، تاریخچه، جست‌وجو، وضعیت حضور و انتقال فایل.

## نصب در برنامهٔ میزبان

فایل بسته را کنار `package.json` بگذارید و در پروژهٔ Angular 14 نصب کنید.

```sh
npm install ./gtalk-chat-angular-0.2.0.tgz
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
    <gtalk-chat-notifications theme="system"></gtalk-chat-notifications>
    <gtalk-chat
      [style.height.vh]="80"
      (retry)="connect()" (unreadCountChange)="unread = $event">
    </gtalk-chat>
  `
})
export class MessagesComponent {
  unread = 0;

  constructor(private chat: GtalkChatService) {}
  ngOnInit() { this.connect(); }
  connect() { void this.chat.connectLive(); }
  ngOnDestroy() { this.chat.disconnect(); }
}
```

 می‌توانید زنگ اختصاصی بسازید. `unread` تعداد اعلان‌هاست. `items` حداکثر ۵۰ مورد آخر، `available` مجوز سازمان، `enabled` ترجیح کاربر و `busy` و `error` وضعیت دریافت و ثبت را نشان می‌دهند.
- `openNotification(id)` اعلان موجود در نشست جاری را به اتاق و پیام مربوط وصل می‌کند. `markNotificationRead(id)` فقط رسید اعلان را ثبت می‌کند. `refreshNotifications()` فهرست را تازه می‌کند. `setNotificationsEnabled(boolean)` ترجیح دریافت اعلان‌های جدید را ذخیره می‌کند.
- سرویس رویدادهای `notifications` را روی همان جریان SSE دریافت می‌کند. تعداد اعلان‌ها و پیام‌ها ممکن است متفاوت باشد. پیام خصوصی و منشن در شرایط مجاز اعلان می‌سازند. این قابلیت داخل برنامه کار می‌کند و مجوز اعلان سیستم‌عامل درخواست نمی‌کند.

## اتصال به میزبان

در تنظیمات `forRoot` مقدار `apiBaseUrl` را به مسیر هم‌مبدأ بک‌اند میزبان بدهید. پیش‌فرض `/api/chat` است. نمونهٔ کد بالا برای حالتی است که همان صفحه مالک نشست چت است. برای دریافت شمارنده در کل برنامه، مدیریت اتصال را در پوستهٔ برنامه انجام دهید و هنگام خروج کاربر ارتباط را ببندید.

۱. `connectLive(context?, initialRoomId?)` به `POST /api/chat/connect` یک شیء JSON می‌فرستد. میزبان باید از روی نشست احراز‌شده، سازمان و کاربر مجاز را تعیین کند. مقادیر ورودی صرفاً برای انتخاب از بین مجوزهای قبلی‌اند. میزبان درخواست ورود را سمت سرور امضا می‌کند و پاسخ `{ok:true,data:{path:"/api/chat/<id>",organizationId:"..."}}` برمی‌گرداند. شناسهٔ مسیر از حروف لاتین، عدد، خط تیره و زیرخط تشکیل می‌شود. کوکی HttpOnly با مسیر مختص همان اتصال و SameSite تعریف شود. در تولید HTTPS و Secure الزامی است.

۲. درخواست‌ها به مسیر برگشتی می‌روند. سرور باید `/session`، `/contacts`، `/presence`، `GET /notifications`، `POST /notifications/read` با بدنهٔ `{id}`، `POST /notifications/preferences` با بدنهٔ `{notify}` و مسیرهای مجاز `/conversations` را فقط با مجوز همان کاربر عبور دهد، انقضای نشست را مدیریت کند و `POST /logout` را به ابطال نشست متصل کند. بدنهٔ درخواست‌های نوشتن دارای هدر `X-GTalk-Chat: 1` است. مبدأ و مجوز هر درخواست در میزبان بررسی شود. کلید امضا و توکن بالادستی فقط روی سرور می‌مانند.

۳. برای `/conversations/events` بافر پروکسی را خاموش کنید. کتابخانه پس از بازگشت ارتباط، فهرست و تغییرات اتاق را از آخرین زمان همگام‌سازی می‌گیرد. ارسال فایل با بدنهٔ باینری و سپس تأیید انجام می‌شود. پشتیبانی از Range برای پخش صوت و ویدیو لازم است. هر پیوست پیام مجزا دارد و توضیح روی اولین پیوست ثبت می‌شود.

- کامپوننت به ارتفاع مشخص نیاز دارد. به‌صورت پیش‌فرض ارتفاع ظرف والد را می‌گیرد. تا عرض ۶۸۰ پیکسل نمای تک‌ستونه فعال است.
- `theme` یکی از `dark`، `light` یا `system` است. برای هماهنگی با فونت برنامه متغیر `--gtalk-font` را روی میزبان تنظیم کنید. سبک‌ها در Shadow DOM قرار دارند.
- با `connect(session, initialRoomId?)` دادهٔ محلی تعویض می‌شود. `initialRoomId` به‌عنوان ورودی کامپوننت نیز هنگام ایجاد آن با نشست فعال خوانده می‌شود. بعد از شروع، برای انتخاب مخاطب یا اتاق از `openContact(id)` و `openConversation(id)` استفاده کنید.
- برای هر injector یک نشست فعال وجود دارد. میزبان باید فقط مخاطبان و اتاق‌های مجاز همان سازمان را تأمین کند. خروج یا تغییر سازمان را با `disconnect()` شروع کنید. برای زمان انتظار از `disconnect('loading')` و برای نمایش خطا از `disconnect('offline')` استفاده کنید. پیش‌نویس و فایل موقت نشست قبلی پاک می‌شود.
- رویدادهای `roomChange`، `unreadCountChange`، `connectionChange`، `sessionEnded` و `retry` به میزبان تحویل می‌شوند. آخرین وضعیت از `view$` نیز قابل دریافت است.
- در حالت زنده، فهرست اتاق‌ها و اعضا را سرویس سازمانی تعیین می‌کند. ساخت دستی اتاق، دعوت و تماس در قرارداد فعلی فعال نیستند. در حالت محلی `connect`، ایجاد اتاق با `capabilities.createRooms` و رویداد `callRequest` با `capabilities.calls` قابل آزمایش‌اند.
- به‌روزرسانی با نصب نسخهٔ تازهٔ فایل بسته و حفظ تنظیمات assets انجام می‌شود. کلید و گواهی خصوصی نباید وارد دادهٔ ورودی مرورگر شوند.

## نگهداری نشست و ارتقا

در تعویض حساب یا سازمان، مجدداً `connectLive` را با انتخاب مجاز جدید صدا بزنید. هنگام خروج از نرم‌افزار، `disconnect()` را قبل از از بین بردن نشست میزبان فراخوانی کنید. در قطع موقت شبکه، کتابخانه نشست را بررسی و اتصال را بازیابی می‌کند. در صورت ابطال یا تغییر هویت، داده‌های قبلی پاک می‌شوند. اگر `connection === 'offline'` و `session === null` است، پس از تأیید ورود کاربر اتصال تازه بسازید. مسیر درخواست‌های قدیمی را به حساب بعدی وصل نکنید.

در گفت‌وگوی زنده حداکثر ۹۰ پیام در پنجرهٔ فعلی نگهداری می‌شود. از دکمهٔ آخرین پیام برای بازگشت از تاریخچه استفاده کنید. پیش‌نویس متنی فقط تا پایان نشست در حافظه می‌ماند. محدودیت درخواست سرور می‌تواند دریافت بعدی را به تعویق بیندازد. در خطای ارسال، متن برای تلاش مجدد باقی می‌ماند.

برای ارتقا از ۰٫۱ به ۰٫۲ فایل تازه را نصب، قفل وابستگی‌ها را به‌روز و خروجی دارایی‌ها را همراه برنامه منتشر کنید. تغییرات افزایشی با نسخهٔ فرعی و اصلاحات سازگار با نسخهٔ وصله ارائه می‌شوند. پیش از تغییر نسخهٔ Angular، سازگاری وابستگی‌های همتا و نصب در برنامهٔ مستقل را دوباره بررسی کنید.

[مجوزهای دارایی‌ها](./NOTICE.md)

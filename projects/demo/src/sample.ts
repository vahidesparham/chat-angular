import { ChatMessage, ChatPerson, ChatRoom, ChatSession } from '@gtalk/chat-angular';

export function sample(org: string): ChatSession {
  const author = 'me';
  const self: ChatPerson = { id: author, name: 'امیر رضایی', tone: 'blue', presence: 'online' };
  const now = Date.now();
  function message(
    id: string,
    sender: string,
    text: string,
    minutes: number,
    extra: Partial<ChatMessage> = {}
  ): ChatMessage {
    return { id, sender, text, sentAt: now - minutes * 60000, read: true, ...extra };
  }
  const secondary = org === 'sales';
  const contacts: ChatPerson[] = secondary
    ? [
        { id: 'p1', name: 'لیلا بهرامی', tone: 'green', presence: 'online', description: 'مدیر فروش' },
        { id: 'p2', name: 'بابک نادری', tone: 'orange', presence: 'away', description: 'کارشناس فروش' },
      ]
    : [
        { id: 'p1', name: 'سارا نوری', tone: 'rose', presence: 'online', description: 'طراح محصول' },
        { id: 'p2', name: 'نیما احمدی', tone: 'sky', presence: 'online', description: 'توسعه‌دهندهٔ وب' },
        { id: 'p3', name: 'مهسا مرادی', tone: 'purple', presence: 'away', description: 'مدیر محصول' },
        { id: 'p4', name: 'رضا کریمی', tone: 'orange', presence: 'offline', description: 'توسعه‌دهندهٔ موبایل' },
        { id: 'p5', name: 'نگار محمدی', tone: 'green', presence: 'online', description: 'پژوهشگر تجربهٔ کاربر' },
        { id: 'p6', name: 'علی حیدری', tone: 'teal', presence: 'offline', description: 'توسعه‌دهندهٔ بک‌اند' },
        { id: 'p7', name: 'رویا پارسا', tone: 'peach', presence: 'busy', description: 'کارشناس پشتیبانی' },
      ];
  const people = contacts.map((c) => c.id);
  const direct = (i: number, messages: ChatMessage[], extra: Partial<ChatRoom> = {}): ChatRoom => ({
    ...contacts[i],
    id: 'direct-' + i,
    kind: 'direct',
    members: [author, contacts[i].id],
    messages,
    ...extra,
  });
  const saved: ChatRoom = {
    id: 'saved',
    name: 'پیام‌های ذخیره‌شده',
    kind: 'saved',
    members: [author],
    messages: [],
    tone: 'blue',
  };
  const team: ChatRoom = {
    id: 'team',
    kind: 'group',
    name: secondary ? 'تیم فروش' : 'تیم طراحی محصول',
    tone: 'teal',
    members: [author, ...people],
    description: secondary
      ? 'هماهنگی بازدیدها و پیگیری سفارش‌ها'
      : 'هماهنگی طراحی، توسعه و انتشار نسخه‌های جدید محصول',
    messages: secondary
      ? [
          message('1', 'p1', 'گزارش فروش این ماه آماده است. برای مرورش فردا فرصت دارید؟', 40),
          message('2', author, 'بله، فردا ساعت ۹ برای من مناسبه.', 32),
          message('3', 'p2', 'من هم هستم 👍', 4),
        ]
      : [
          message('1', 'p1', 'سلام، برای جلسهٔ فردا چه ساعتی هماهنگ کنیم؟', 48),
          message('2', 'p2', 'سلام، من از ساعت ۱۰ به بعد آزادم.', 44),
          message('3', author, 'ساعت ۱۰:۳۰ چطوره؟ طرح جدید صفحهٔ اصلی رو هم با هم مرور کنیم.', 39),
          message('4', 'p1', 'عالیه، تا اون موقع نسخهٔ موبایل رو هم آماده می‌کنم.', 35, {
            replyTo: '3',
            reactions: { '👍': ['me', 'p2'] },
          }),
          message('5', author, 'من فهرست مواردی که باید بررسی کنیم رو اینجا می‌ذارم.', 18, {
            attachments: [{ name: 'دستور جلسه.txt', size: 206, type: 'text/plain', url: 'assets/agenda.txt' }],
          }),
          message('6', 'p3', 'ممنون، لطفاً نتیجهٔ تست با کاربرها رو هم به برنامه اضافه کنید 🙏', 12),
          message('7', author, 'حتماً، نیم ساعت آخر رو به همین موضوع اختصاص می‌دیم.', 7, { replyTo: '6' }),
          message('8', 'p1', 'پس فردا ساعت ۱۰:۳۰ می‌بینمتون 👋', 1),
        ],
  };
  const rooms: ChatRoom[] = secondary
    ? [
        saved,
        team,
        direct(0, [message('1', 'p1', 'پیشنهاد قیمت رو دیدید؟', 8)], { unread: 1 }),
        direct(1, [message('1', 'p2', 'گزارش امروز رو ارسال کردم.', 17)]),
      ]
    : [
        saved,
        team,
        direct(
          0,
          [
            message('1', author, 'سارا جان، طرح‌ها رو می‌فرستی؟', 41),
            message('2', 'p1', 'بله، حتماً.', 14),
            message('3', 'p1', 'نسخهٔ نهایی آماده شد ✨', 3),
          ],
          { unread: 2 }
        ),
        direct(1, [
          message('1', 'p2', 'تغییرات روی نسخهٔ آزمایشی قرار گرفت.', 32),
          message('2', author, 'مرسی نیما، بررسی می‌کنم.', 21),
        ]),
        {
          id: 'news',
          kind: 'channel',
          name: 'اطلاعیه‌های سازمان',
          tone: 'blue',
          readOnly: true,
          unread: 1,
          description: 'خبرها و اطلاعیه‌های داخلی',
          members: [author, ...people],
          messages: [
            message('1', 'p3', 'جلسهٔ عمومی این هفته روز سه‌شنبه ساعت ۱۴ در سالن همایش برگزار می‌شود.', 36),
          ],
        },
        direct(2, [message('1', 'p3', 'زمان جلسه با تیم پشتیبانی قطعی شد؟', 53)], { unread: 1 }),
        {
          id: 'dev',
          kind: 'group',
          name: 'تیم توسعه',
          tone: 'purple',
          muted: true,
          members: [author, 'p2', 'p4', 'p6'],
          messages: Array.from({ length: 75 }, (_, n) =>
            message(
              'log' + n,
              ['me', 'p2', 'p4', 'p6'][n % 4],
              [
                'سلام، موارد باز جلسه رو بررسی کردید؟',
                'نسخهٔ بعدی برای بررسی آماده است.',
                'تغییرات جدید رو دیدم، ممنون 👌',
                'بازخوردها رو تا عصر جمع می‌کنم.',
                'آخرین تغییرات روی سرور قرار گرفت.',
              ][n % 5],
              120 + (74 - n) * 50
            )
          ),
        },
        direct(3, [message('1', 'p4', 'تا عصر برات می‌فرستم.', 165)]),
        direct(4, [message('1', author, 'ممنون از پیگیریت 🙏', 290)]),
        direct(5, [message('1', 'p6', 'مستندات رو به‌روز کردم.', 1600)], { archived: true }),
        direct(6, [message('1', 'p7', 'سلام، فرصت دارید صحبت کنیم؟', 1800)]),
      ];
  return { organizationId: org, self, contacts, rooms, capabilities: { createRooms: true, calls: false } };
}

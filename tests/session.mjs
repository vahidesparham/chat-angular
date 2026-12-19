// Exercise the compiled Angular service without real user credentials or a network.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import '@angular/compiler';
import { GtalkChatModule, GtalkChatService } from '../dist/chat/fesm2015/gtalk-chat-angular.mjs';

const streams = new Set();
class Source extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    streams.add(this);
  }
  emit(type, payload = {}) {
    this.dispatchEvent(Object.assign(new Event(type), { data: JSON.stringify(payload) }));
  }
  close() {
    streams.delete(this);
  }
}
const stream = () => {
  assert.equal(streams.size, 1);
  return [...streams][0];
};
globalThis.window = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
const tabs = new Set();
globalThis.BroadcastChannel = window.BroadcastChannel = class {
  constructor(name) {
    this.name = name;
    tabs.add(this);
  }
  postMessage(data) {
    assert.equal(data, 'list');
    for (const other of tabs)
      if (other !== this && other.name === this.name) other.onmessage({ data });
  }
  close() { tabs.delete(this); }
};
globalThis.document = new EventTarget();
globalThis.location = { origin: 'http://localhost:4200' };
globalThis.EventSource = Source;
globalThis.File = class {};
globalThis.navigator = { onLine: true };

let receiptCount = 0;
let me = 'a';
let notify = true;
let seenAt = null;
let release;
let holdInbox = false;
let aborted = false;
let version = 0;
let failed = false;
let limitNextUpdate = false;
let updateCalls = 0;
let releaseTarget;
let resolutions = 0;
let roomCount = 1;
let listCalls = 0;
const history = Array.from({ length: 300 }, (_, i) => {
  const time = new Date(Date.UTC(2026, 1, 1, 0, i)).toISOString();
  return {
    id: String(i),
    roomId: 'room',
    sentAt: time,
    updatedAt: time,
    sender: { id: 'friend', name: 'Friend' },
    text: String(i),
  };
});
const send = (data) => ({ ok: true, status: 200, json: async () => ({ ok: true, data }) });
globalThis.fetch = async (url, options) => {
  const { pathname, searchParams: q } = new URL(url, location.origin);
  const post = JSON.parse(options.body || '{}');
  if (pathname === '/api/chat/connect') {
    me = post.user;
    return send({ path: '/api/chat/' + me, organizationId: me, websocket: me === 'socket' });
  }
  const route = pathname.replace(/^\/api\/chat\/[^/]+/, '');
  switch (route) {
    case '/session':
      return send({ organizationId: me, userId: me, name: me, notify, capabilities: { notifications: true } });
    case '/contacts':
      return send({ contacts: [] });
    case '/resolve':
      resolutions++;
      if (post.externalId === 'late') await new Promise((resolve) => { releaseTarget = resolve; });
      return send({ roomId: 'room' });
    case '/conversations':
      listCalls++;
      if (roomCount > 1)
        return send({ conversations: Array.from({ length: roomCount }, (_, i) => ({
          id: 'room' + i, peerId: 'peer' + i, title: 'Person ' + i, kind: 'direct',
          open: true, activityAt: '2026-01-01T00:00:00Z', unread: 0
        })) });
      return send({ conversations: [{ id: 'room', title: 'Room', kind: 'direct', open: true, unread: 0 }] });
    case '/notifications': {
      const data = {
        items: [{ id: me, roomId: 'room', messageId: '20', kind: 'direct', seenAt }],
        unread: seenAt ? 0 : 1,
      };
      if (holdInbox) {
        options.signal.addEventListener('abort', () => {
          aborted = true;
        });
        await new Promise((resolve) => {
          release = resolve;
        });
      }
      return send(data);
    }
    case '/notifications/preferences':
      notify = post.notify;
      return send({ notify });
    case '/notifications/read':
      seenAt = '2026-01-01';
      return send({});
    case '/conversations/room/pins':
      return send({ results: [] });
    case '/conversations/room/messages':
    case '/conversations/room/update': {
      if (route.endsWith('/update')) {
        updateCalls++;
        if (limitNextUpdate) {
          limitNextUpdate = false;
          return {
            ok: false,
            status: 429,
            headers: { get: () => '1' },
            json: async () => ({ ok: false, code: 'CHAT_RATE_LIMITED' }),
          };
        }
      }
      let start = 270;
      if (q.has('previous')) start = Number(q.get('previous')) - 30;
      if (q.has('next')) start = Number(q.get('next'));
      if (q.has('aroundId')) start = Number(q.get('aroundId')) - 15;
      start = Math.max(0, Math.min(270, start));
      const end = start + 30;
      return send({
        messages: history.slice(start, end).reverse(),
        cursor: { previous: start ? String(start) : null, next: end < 300 ? String(end) : null },
        syncSince: String(++version),
        readGuard: !receiptCount && end === 300 ? { unread: 0, messageId: '299', version: '1' } : null,
      });
    }
    case '/conversations/room/read':
      receiptCount++;
      return send({ unread: 0 });
    case '/logout':
      return send({});
    default:
      failed = true;
      throw Error('Unexpected request');
  }
};
const chat = new GtalkChatService({}, {}, { run: (fn) => fn() });
let inbox;
chat.notifications$.subscribe((value) => (inbox = value));
try {
  assert(await chat.connectLive({ user: 'a' }, 'room'));
  const room = chat.view.room;
  stream().emit('ready');
  await wait(10);
  assert.equal(chat.view.connection, 'ready');
  const firstStream = stream();
  assert(!await chat.openTarget({ kind: 'direct', externalId: 'friend', organizationId: 'b' }));
  assert.equal(resolutions, 0);
  assert(!await chat.openTarget({ kind: 'channel', externalId: 'friend' }));
  assert(await chat.openTarget({ kind: 'direct', externalId: 'friend', organizationId: 'a', messageId: '29' }));
  assert.equal(room.focusMessage, '29');
  const stale = chat.openTarget({ kind: 'direct', externalId: 'late', messageId: '15' });
  chat.openConversation('room');
  releaseTarget();
  assert(!await stale);
  assert.equal(room.focusMessage, undefined);
  assert.equal(stream(), firstStream);
  assert.equal(room.messages.length, 30);
  assert.equal(tabs.size, 1);
  const [tab] = tabs;
  const secondTab = new window.BroadcastChannel(tab.name);
  const before = listCalls;
  secondTab.postMessage('list');
  secondTab.postMessage('list');
  secondTab.close();
  await wait(350);
  assert.equal(listCalls, before + 1);
  const file = { id: 'report', name: 'report.txt', media: 'file', type: 'text/plain', size: 15 };
  firstStream.emit('message', { ...history.at(-1), attachments: [file] });
  assert.equal(room.messages.at(-1).attachments[0].url, '/api/chat/a/conversations/room/messages/299/files/report?download=1');
  assert.equal(inbox.unread, 1);
  chat.markRead(room);
  chat.markRead(room);
  await wait(0);
  assert.equal(receiptCount, 1);
  limitNextUpdate = true;
  firstStream.emit('room');
  await wait(400);
  const beforeRetry = updateCalls;
  assert(!limitNextUpdate);
  firstStream.emit('room');
  await wait(500);
  assert.equal(updateCalls, beforeRetry);
  assert.equal(stream(), firstStream);
  assert.equal(chat.view.connection, 'ready');
  await wait(600);
  assert.equal(updateCalls, beforeRetry + 1);
  const contiguous = () => {
    assert(room.messages.length <= 90 && room.messages.length > 0);
    room.messages.forEach((m, i) => assert.equal(+m.id, +room.messages[0].id + i));
  };
  for (let i = 0; room.more; i++) {
    assert(i < 16);
    await chat.fetchPage(room);
    contiguous();
  }
  assert.equal(room.messages[0].id, '0');
  stream().emit('message', history[299]);
  contiguous();
  assert(room.newer);
  for (let i = 0; room.newer; i++) {
    assert(i < 28);
    await chat.fetchPage(room, undefined, 'newer');
    contiguous();
  }
  assert.equal(room.messages.at(-1).id, '299');
  await chat.fetchPage(room, '20');
  assert(room.messages.some((m) => m.id === '20'));
  await chat.fetchPage(room, undefined, 'latest');
  assert.equal(room.messages.at(-1).id, '299');
  assert(chat.openNotification('a'));
  assert.equal(room.focusMessage, '20');
  await wait(5);
  assert.equal(inbox.unread, 0);
  await chat.setNotificationsEnabled(false);
  assert.equal(inbox.enabled, false);
  chat.draft(room).text = 'private draft';
  window.dispatchEvent(new Event('offline'));
  assert.equal(chat.view.connection, 'offline');
  assert.equal(streams.size, 0);
  window.dispatchEvent(new Event('online'));
  window.dispatchEvent(new Event('online'));
  await wait(5);
  stream().emit('ready');
  assert.equal(chat.view.connection, 'ready');
  await wait(5);
  holdInbox = true;
  const late = chat.refreshNotifications();
  await wait(5);
  holdInbox = false;
  const previous = chat.openTarget({ kind: 'direct', externalId: 'late' });
  await chat.connectLive({ user: 'b' }, 'room');
  assert(!tabs.has(tab));
  assert.notEqual([...tabs][0].name, tab.name);
  assert(!chat.view.room.messages.some(m => m.attachments?.length));
  releaseTarget();
  assert(!await previous);
  assert(aborted);
  assert.equal(inbox.items.length, 0);
  release();
  await late;
  stream().emit('ready');
  await wait(5);
  assert.equal(chat.selfId, 'b');
  assert.equal(chat.draft(chat.view.room).text, '');
  assert.equal(inbox.items[0].id, 'b');
  assert(!chat.openNotification('a'));
  firstStream.emit('revoked');
  assert.equal(chat.selfId, 'b');
  chat.closeConversation();
  assert.equal(chat.session.rooms[0].messages.length, 0);
  window.dispatchEvent(new Event('offline'));
  me = 'other';
  window.dispatchEvent(new Event('online'));
  await wait(5);
  assert.equal(chat.session, null);
  assert.equal(tabs.size, 0);
  assert.equal(streams.size, 0);
  assert.equal(inbox.items.length, 0);
  assert(!failed);
  const foreign = new GtalkChatService({ apiBaseUrl: 'https://other.invalid/chat' }, {}, { run: (fn) => fn() });
  assert(!await foreign.connectLive({ user: 'a' }));
  foreign.ngOnDestroy();
  let socket;
  const commands = [];
  globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    constructor(url) {
      socket = this;
      this.url = url;
    }
    send(data) { commands.push(JSON.parse(data)); }
    receive(frame) { this.onmessage?.({ data: JSON.stringify(frame) }); }
    close() { this.readyState = 3; }
  };
  assert(await chat.connectLive({ user: 'socket' }, 'room'));
  assert.equal(socket.url, 'ws://localhost:4200/api/chat/socket/ws?roomId=room');
  assert.equal(streams.size, 0);
  socket.receive({ event: 'ready', data: {} });
  chat.setPresence('busy');
  chat.typing(chat.view.room, true);
  assert.deepEqual(commands.map(c => c.action), ['presence', 'typing']);
  assert.equal(commands[1].roomId, 'room');
  assert(!('roomId' in commands[0]));
  socket.receive({ id: commands[1].id, ok: true, data: { published: true } });
  socket.receive({ id: commands[0].id, ok: true, data: { status: 'busy' } });
  await wait(5);
  assert.equal(chat.session.self.presence, 'busy');
  const oldSocket = socket;
  chat.closeConversation();
  assert.equal(oldSocket.readyState, 3);
  assert.equal(socket.url, 'ws://localhost:4200/api/chat/socket/ws');
  socket.onclose({ code: 1006 });
  assert.equal(stream().url, '/api/chat/socket/conversations/events');
  stream().emit('ready');
  oldSocket.receive({ event: 'revoked' });
  assert.equal(chat.view.connection, 'ready');
  chat.disconnect();
  assert.equal(streams.size, 0);
  assert(!failed);
  roomCount = 10000;
  assert(await chat.connectLive({ user: 'many' }));
  const Sidebar = GtalkChatModule.ɵmod.declarations.find(c => c.prototype.tabKey);
  const sidebar = new Sidebar(chat);
  sidebar.session = chat.session;
  assert.equal(chat.directRoom('peer9999').id, 'room9999');
  assert.equal(sidebar.windowed.total, roomCount);
  assert.equal(sidebar.windowed.items.length, 36);
  sidebar.list = { nativeElement: { scrollTop: 72 * 9990, clientHeight: 720 } };
  sidebar.onScroll();
  assert.equal(sidebar.windowed.items.at(-1).id, 'room9999');
  sidebar.query = 'Person 9999';
  assert.equal(sidebar.windowed.total, 1);
  console.log('Passed: scoped targets, stale responses, 10,000 synthetic rooms and 36 rendered rows');
  console.log('Passed: 300 messages, receipts, notification preferences, reconnection, isolation and cleanup');
} finally {
  chat.ngOnDestroy();
}

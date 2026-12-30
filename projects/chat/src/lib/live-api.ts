import { ApiError, RoomSocket } from './live-socket';
export { ApiError } from './live-socket';
import { ChatRoom, Presence } from './chat.models';

export interface FileInfo {
  id: string;
  name: string;
  size: number;
  type: string;
  media: string;
}
export interface Receipt {
  ts: string;
  id: string;
}
export interface Conversation {
  id: string;
  kind: ChatRoom['kind'];
  title: string;
  description?: string;
  activityAt: string;
  unread: number;
  open: boolean;
  muted: boolean;
  readOnly: boolean;
  blocked: boolean;
  archived: boolean;
  encrypted: boolean;
  peerId?: string;
  peerReadThrough?: Receipt;
  hasAvatar: boolean;
  presence?: Presence;
  lastMessage?: { id: string; text: string; sentAt: string; isOwn: boolean; hasAttachments: boolean };
}
export interface Message {
  systemEvent?: boolean;
  type?: string;
  id: string;
  roomId: string;
  sender: { id: string; name: string };
  text: string;
  sentAt: string;
  updatedAt: string;
  editedAt?: string;
  pinned: boolean;
  forwarded?: { author: string };
  quotes?: { messageId: string; name: string; text: string; attachmentName?: string; sentAt: string }[];
  attachments?: FileInfo[];
  reactions?: { emoji: string; symbol: string; count: number; reacted: boolean; names: string[] }[];
}
export interface Page {
  messages: Message[];
  cursor: { previous?: string; next?: string };
  firstUnreadId?: string;
  readGuard?: { messageId: string; version: string; unread: number };
  syncSince: string;
  updated?: Message[];
  deleted?: string[];
  reset?: boolean;
}
export interface Hits {
  results: { id: string; senderName: string; sentAt: string; snippet: string }[];
  previous?: string;
}
export function segment(id: string) {
  if (typeof id !== 'string' || !/^[\w-][\w.-]{0,127}$/.test(id)) throw Error('Invalid chat identifier');
  return id;
}
export const route = (r: ChatRoom) => '/conversations/' + segment(r.id);
export const postHeaders = { 'Content-Type': 'application/json', 'X-GTalk-Chat': '1' };

/** The embedding application's same-origin backend owns the proof cookie and renews its upstream grant. */
export class LiveApi {
  private base: string;
  private path = '';
  private socket?: RoomSocket;
  private websocket = false;
  private retrySocketAt = 0;
  private requests = new Set<AbortController>();
  closed = false;
  constructor(
    endpoint: string,
    private expired: () => void
  ) {
    const base = new URL(endpoint, location.origin);
    if (!/^https?:$/.test(base.protocol) || base.origin !== location.origin || base.username || base.password ||
        base.search || base.hash || base.pathname.includes('//') || /%2f|%5c/i.test(base.pathname))
      throw Error('Invalid chat host');
    this.base = base.pathname.replace(/\/$/, '');
  }
  async start(context: Record<string, string>) {
    const { path, organizationId, websocket } = await this.request<{ path: string; organizationId: string; websocket?: boolean }>(
      '/connect',
      context
    );
    if (!organizationId || typeof path !== 'string' || !path.startsWith(this.base + '/') ||
        !/^[a-z0-9_-]+$/i.test(path.slice(this.base.length + 1)))
      throw Error('Invalid session path');
    this.path = path;
    this.websocket = websocket === true;
    const me = await this.identity();
    if (me.organizationId !== organizationId || !me.userId) throw Error('Invalid chat scope');
    return me;
  }
  identity() {
    return this.request<{
      organizationId: string;
      userId: string;
      name: string;
      notify: boolean;
      capabilities: { notifications: boolean };
    }>('/session');
  }
  url(path: string) {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) throw Error('Invalid chat path');
    return (this.path || this.base) + path;
  }
  events(roomId: string | undefined, fallback: () => void) {
    const query = roomId ? '?roomId=' + segment(roomId) : '';
    this.socket?.close();
    this.socket = undefined;
    if (this.websocket && typeof WebSocket !== 'undefined' && Date.now() >= this.retrySocketAt) {
      try {
        const socket = new RoomSocket(this.url('/ws' + query), roomId, () => {
          if (this.closed || socket !== this.socket) return;
          this.retrySocketAt = Date.now() + 120000;
          fallback();
        });
        this.socket = socket;
        return socket;
      } catch {
        this.retrySocketAt = Date.now() + 120000;
      }
    }
    return new EventSource(this.url('/conversations/events' + query));
  }
  async request<T = unknown>(path: string, body?: object): Promise<T> {
    if (this.closed) throw Error('Closed');
    const command = body && this.socket?.request<T>(path, body);
    if (command) return command;
    const control = new AbortController();
    this.requests.add(control);
    const file = body instanceof File ? body : undefined;
    const timer = setTimeout(
      () => control.abort(),
      file ? 300000 : path.endsWith('/forward') ? 180000 : path.includes('/uploads/') ? 55000 : 25000
    );
    try {
      const result = await fetch(this.url(path), {
        method: body ? 'POST' : 'GET',
        signal: control.signal,
        credentials: 'same-origin',
        mode: 'same-origin',
        referrerPolicy: 'origin',
        cache: 'no-store',
        redirect: 'error',
        headers: file
          ? {
              'X-GTalk-Chat': '1',
              'Content-Type': 'application/octet-stream',
              'X-File-Name': encodeURIComponent(file.name),
              'X-File-Size': String(file.size),
              'X-File-Type': file.type || 'application/octet-stream',
            }
          : body
            ? postHeaders
            : {},
        body: file || (body ? JSON.stringify(body) : undefined),
      });
      if (this.path && (result.status === 401 || (path === '/session' && result.status === 403))) this.expired();
      const payload = await result.json().catch(() => null);
      if (this.closed) throw Error('Closed');
      if (!result.ok || !payload?.ok) {
        const delay = result.headers?.get('Retry-After');
        const seconds = delay && !/^\d+$/.test(delay) ? Math.ceil((Date.parse(delay) - Date.now()) / 1000) : Number(delay);
        throw new ApiError(result.ok && !payload ? 502 : result.status, payload?.code || 'CHAT_REQUEST_FAILED', seconds || 0);
      }
      return payload.data;
    } finally {
      clearTimeout(timer);
      this.requests.delete(control);
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.socket?.close();
    for (const request of this.requests) request.abort();
    if (this.path)
      void fetch(this.url('/logout'), {
        method: 'POST',
        headers: postHeaders,
        body: '{}',
        keepalive: true,
        credentials: 'same-origin',
        mode: 'same-origin',
        referrerPolicy: 'origin',
        redirect: 'error',
      }).catch(() => {});
  }
}

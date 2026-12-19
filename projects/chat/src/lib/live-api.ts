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
export class ApiError extends Error {
  constructor(
    public status: number,
    code: string,
    public retryAfter = 0
  ) {
    super(code);
  }
}

export const route = (r: ChatRoom) => '/conversations/' + encodeURIComponent(r.id);
export const postHeaders = { 'Content-Type': 'application/json', 'X-GTalk-Chat': '1' };

/** The embedding application's same-origin backend owns the proof cookie and renews its upstream grant. */
export class LiveApi {
  private base: string;
  private path = '';
  private requests = new Set<AbortController>();
  closed = false;
  constructor(
    endpoint: string,
    private expired: () => void
  ) {
    const base = new URL(endpoint, location.origin);
    if (base.origin !== location.origin || base.search || base.hash || base.pathname.includes('//'))
      throw Error('Invalid chat host');
    this.base = base.pathname.replace(/\/$/, '');
  }
  async start(context: Record<string, string>) {
    const { path, organizationId } = await this.request<{ path: string; organizationId: string }>(
      '/connect',
      context
    );
    if (!path.startsWith(this.base + '/') || !/^[a-z0-9_-]+$/i.test(path.slice(this.base.length + 1)))
      throw Error('Invalid session path');
    this.path = path;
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
    return (this.path || this.base) + path;
  }
  async request<T = unknown>(path: string, body?: object): Promise<T> {
    if (this.closed) throw Error('Closed');
    const control = new AbortController();
    this.requests.add(control);
    const file = body instanceof File ? body : undefined;
    const timer = setTimeout(
      () => control.abort(),
      file || path.endsWith('/forward') ? 180000 : path.includes('/uploads/') ? 55000 : 25000
    );
    try {
      const result = await fetch(this.url(path), {
        method: body ? 'POST' : 'GET',
        signal: control.signal,
        credentials: 'same-origin',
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
      const payload = await result.json();
      if (this.closed) throw Error('Closed');
      if (!result.ok || !payload.ok)
        throw new ApiError(result.status, payload.code, Number(result.headers?.get('Retry-After')) || 0);
      return payload.data;
    } finally {
      clearTimeout(timer);
      this.requests.delete(control);
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    for (const request of this.requests) request.abort();
    if (this.path)
      void fetch(this.url('/logout'), {
        method: 'POST',
        headers: postHeaders,
        body: '{}',
        keepalive: true,
        credentials: 'same-origin',
        redirect: 'error',
      }).catch(() => {});
  }
}

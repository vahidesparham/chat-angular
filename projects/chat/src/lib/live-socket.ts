export class ApiError extends Error {
  constructor(
    public status: number,
    code: string,
    public retryAfter = 0
  ) {
    super(code);
  }
}

interface Pending {
  timer: number;
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/** One host path and one selected room. Never replay a command after send(). */
export class RoomSocket {
  private socket: WebSocket;
  private pending = new Map<string, Pending>();
  private listeners = new Map<string, (data: unknown) => void>();
  private timer: number;
  private ready = false;
  private closed = false;
  private opened = false;
  private seq = 0;
  onerror?: () => void;

  constructor(
    path: string,
    private roomId: string | undefined,
    private fallback: () => void
  ) {
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin) throw Error('Invalid chat socket');
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = (this.socket = new WebSocket(url.href));
    this.timer = window.setTimeout(() => this.fail(), 16000);
    socket.onopen = () => {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.fail(), 62000);
    };
    socket.onmessage = ({ data }) => {
      if (this.closed) return;
      let frame;
      try {
        frame = JSON.parse(data);
      } catch {
        return this.fail();
      }
      if (typeof frame?.event === 'string') {
        if (frame.event === 'ready') {
          clearTimeout(this.timer);
          this.ready = this.opened = true;
        }
        if (['revoked', 'reauth', 'offline'].includes(frame.event)) this.ready = false;
        this.listeners.get(frame.event)?.(frame.data ?? {});
        return;
      }
      const request = this.pending.get(frame?.id);
      if (!request) return;
      this.pending.delete(frame.id);
      clearTimeout(request.timer);
      if (frame.ok === true) request.resolve(frame.data);
      else request.reject(new ApiError(frame.status || 503, frame.code || 'CHAT_REQUEST_FAILED', frame.retryAfter));
      if (frame.status === 401) this.listeners.get('reauth')?.({});
    };
    // A failed HTTP Upgrade produces error then close. Only handle close once.
    socket.onclose = ({ code }) => {
      if (this.closed) return;
      if (code === 4403) this.listeners.get('revoked')?.({});
      else if (code === 4401) this.listeners.get('reauth')?.({});
      else this.fail();
    };
  }

  on<T>(name: string, handler: (data: T) => void) {
    this.listeners.set(name, handler as (data: unknown) => void);
  }

  request<T>(path: string, body: object): Promise<T> | undefined {
    if (!this.ready || this.closed || this.socket.readyState !== WebSocket.OPEN) return;
    const match = /^\/conversations\/([^/]+)\/(messages|read|typing)$/.exec(path);
    if (path !== '/presence' && (!match || match[1] !== this.roomId)) return;
    const action = !match ? 'presence' : match[2] === 'messages' ? 'send' : match[2];
    if (this.pending.size >= 8 || this.socket.bufferedAmount > 131072)
      return Promise.reject(new ApiError(429, 'CHAT_RATE_LIMITED', 1));
    const id = String(++this.seq);
    const frame = JSON.stringify({ id, action, roomId: match?.[1], body });
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new ApiError(504, 'CHAT_ACK_TIMEOUT'));
        this.fail();
      }, 25000);
      this.pending.set(id, { timer, resolve: value => resolve(value as T), reject });
      try {
        this.socket.send(frame);
      } catch {
        this.fail();
      }
    });
  }

  private fail() {
    if (this.closed) return;
    this.close();
    if (!this.opened) this.fallback();
    else this.onerror?.();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.socket.onopen = this.socket.onmessage = this.socket.onclose = null;
    this.socket.close();
    this.listeners.clear();
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(new ApiError(503, 'CHAT_ACK_INTERRUPTED'));
    }
    this.pending.clear();
  }
}

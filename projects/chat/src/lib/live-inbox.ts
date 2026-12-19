import { ChatNotificationState } from './chat.models';
import { LiveApi } from './live-api';

export const emptyInbox = (): ChatNotificationState => ({
  available: false,
  enabled: false,
  items: [],
  unread: 0,
  busy: false,
  error: false,
});

/** Serialize reads with preference and receipt writes. The live stream carries counts only. */
export class LiveInbox {
  private state = emptyInbox();
  private queue = Promise.resolve();
  private pending = 0;
  private refreshQueued = false;
  private lastSync = 0;
  constructor(
    private api: LiveApi,
    private publish: (state: ChatNotificationState) => void
  ) {}

  configure(available: boolean, enabled: boolean) {
    if (!available) this.refreshQueued = false;
    this.update(available ? { available, enabled } : emptyInbox());
  }
  private update(patch: Partial<ChatNotificationState>) {
    if (this.api.closed) return;
    this.state = { ...this.state, ...patch };
    this.publish(this.state);
  }
  private enqueue(task: () => Promise<void>) {
    if (!this.state.available || this.api.closed) return;
    this.pending++;
    this.update({ busy: true, error: false });
    this.queue = this.queue
      .then(async () => {
        if (this.api.closed || !this.state.available) return;
        await task();
      })
      .catch(() => this.update({ error: true }))
      .finally(() => {
        if (!--this.pending) this.update({ busy: false });
      });
    return this.queue;
  }
  private async load() {
    const data = await this.api.request<Pick<ChatNotificationState, 'items' | 'unread'>>('/notifications');
    if (!this.state.available) return;
    this.lastSync = Date.now();
    this.update({ items: data.items, unread: data.unread });
  }
  refresh(count?: number) {
    if (this.refreshQueued || !this.state.available) return;
    if (count === this.state.unread && Date.now() - this.lastSync < 30000) return;
    this.refreshQueued = true;
    return this.enqueue(() => {
      this.refreshQueued = false;
      return this.load();
    });
  }
  read(id: string) {
    if (!this.state.items.some((n) => n.id === id && !n.seenAt)) return;
    return this.enqueue(async () => {
      await this.api.request('/notifications/read', { id });
      await this.load();
    });
  }
  setEnabled(notify: boolean) {
    return this.enqueue(async () => {
      const result = await this.api.request<{ notify: boolean }>('/notifications/preferences', { notify });
      this.update({ enabled: result.notify });
      await this.load();
    });
  }
}

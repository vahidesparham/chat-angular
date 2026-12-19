import { ChatNotificationState } from './chat.models';
import { LiveApi } from './live-api';
export declare const emptyInbox: () => ChatNotificationState;
/** Serialize reads with preference and receipt writes. The live stream carries counts only. */
export declare class LiveInbox {
    private api;
    private publish;
    private state;
    private queue;
    private pending;
    private refreshQueued;
    private lastSync;
    constructor(api: LiveApi, publish: (state: ChatNotificationState) => void);
    configure(available: boolean, enabled: boolean): void;
    private update;
    private enqueue;
    private load;
    refresh(count?: number): Promise<void> | undefined;
    read(id: string): Promise<void> | undefined;
    setEnabled(notify: boolean): Promise<void> | undefined;
}

export declare class ApiError extends Error {
    status: number;
    retryAfter: number;
    constructor(status: number, code: string, retryAfter?: number);
}
/** One host path and one selected room. Never replay a command after send(). */
export declare class RoomSocket {
    private roomId;
    private fallback;
    private socket;
    private pending;
    private listeners;
    private timer;
    private ready;
    private closed;
    private opened;
    private seq;
    onerror?: () => void;
    constructor(path: string, roomId: string | undefined, fallback: () => void);
    on<T>(name: string, handler: (data: T) => void): void;
    request<T>(path: string, body: object): Promise<T> | undefined;
    private fail;
    close(): void;
}

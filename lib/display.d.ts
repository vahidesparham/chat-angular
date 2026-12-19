import { ChatMessage, ChatPerson, ChatRoom, Presence } from './chat.models';
export declare const presenceLabels: Record<Presence, string>;
export declare const fa: (value: number) => string;
export declare function normalize(value: string): string;
export declare function initials(person: ChatPerson): string;
export declare const time: (ms: number) => string;
export declare function day(ms: number): string;
export declare function brief(message?: ChatMessage): string;
export declare function roomStatus(room: ChatRoom): string;
export declare function sizeLabel(bytes: number): string;
export declare const keyFor: (_: number, entry: {
    id: string;
}) => string;
export declare const fileType: (type: string) => "audio" | "video" | "image" | "file";

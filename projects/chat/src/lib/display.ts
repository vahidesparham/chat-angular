import { ChatMessage, ChatPerson, ChatRoom, Presence } from './chat.models';

export const presenceLabels: Record<Presence, string> = {
  online: 'آنلاین',
  away: 'دور از دسترس',
  busy: 'مشغول',
  offline: 'آفلاین',
};
export const fa = (value: number) => value.toLocaleString('fa-IR');
export function normalize(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\s]+/g, ' ');
}
export function initials(person: ChatPerson) {
  return person.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join(' ')
    .toUpperCase();
}
const clock = new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const date = new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'long' });
export const time = (ms: number) => clock.format(ms);
export function day(ms: number) {
  const d = new Date();
  const today = d.setHours(0, 0, 0, 0);
  const yesterday = d.setDate(d.getDate() - 1);
  return ms >= today ? 'امروز' : ms >= yesterday ? 'دیروز' : date.format(ms);
}
export function brief(message?: ChatMessage) {
  return message?.text || message?.attachments?.[0]?.name || '';
}
export function roomStatus(room: ChatRoom) {
  if (room.typing) return room.typing + ' در حال نوشتن است…';
  if (room.kind === 'saved') return 'فضای شخصی شما';
  if (room.kind === 'direct') return presenceLabels[room.presence || 'offline'];
  return fa(room.memberCount ?? room.members.length) + ' عضو';
}
export function sizeLabel(bytes: number) {
  return bytes >= 1048576
    ? fa(Math.round(bytes / 104857.6) / 10) + ' مگابایت'
    : fa(Math.ceil(bytes / 1024)) + ' کیلوبایت';
}
export const keyFor = (_: number, entry: { id: string }) => entry.id;
export const fileType = (type: string) => {
  if (/^image\/(jpeg|gif|png|webp|avif|bmp)$/i.test(type)) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  return 'file';
};

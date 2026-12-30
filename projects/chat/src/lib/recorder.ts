import { ChangeDetectorRef, Component, EventEmitter, OnDestroy, Output } from '@angular/core';
import { GtalkChatService } from './chat.service';
import { fa } from './display';

@Component({
  selector: 'gt-recorder',
  template: `
    <div class="recordingStatus" *ngIf="status">
      <div class="recordingStatusRow" role="status">{{status}} <bdi>{{fa(seconds)}} ثانیه</bdi>
        <button class="iconButton" aria-label="لغو ضبط" (click)="cancel()"><i gtIcon="x"></i></button>
      </div>
      <video *ngIf="video && stream" [srcObject]="stream" autoplay playsinline muted class="liveCamera"></video>
    </div>
    <button class="iconButton sendButton recordButton" [title]="label" [attr.aria-label]="label" [attr.data-recording]="!!stream"
      (pointerdown)="press($event)" (pointerup)="release()" (pointercancel)="cancel()"
      (contextmenu)="$event.preventDefault()" (keydown)="keyboard($event)" (keyup.space)="release()" (keyup.enter)="release()"
      (keydown.escape)="cancel();$event.stopPropagation()">
      <i [gtIcon]="video ? 'video-camera' : 'microphone'"></i>
    </button>`,
})
export class RecorderComponent implements OnDestroy {
  @Output() recorded = new EventEmitter<File>();
  video = false;
  status = '';
  seconds = 0;
  fa = fa;
  stream?: MediaStream;
  private recorder?: MediaRecorder;
  private wait?: ReturnType<typeof setTimeout>;
  private clock?: ReturnType<typeof setInterval>;
  private generation = 0;
  constructor(
    private chat: GtalkChatService,
    private cd: ChangeDetectorRef
  ) {}
  get label() {
    return 'برای ضبط ' + (this.video ? 'ویدیو' : 'صدا') + ' نگه دارید، برای تغییر حالت کلیک کنید';
  }
  keyboard(e: KeyboardEvent) {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) this.start();
    }
  }
  press(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.start();
  }
  start() {
    if (this.wait || this.status) return;
    this.wait = setTimeout(() => {
      this.wait = undefined;
      void this.capture(++this.generation);
    }, 300);
  }
  async capture(id: number) {
    this.status = 'در انتظار دسترسی…';
    this.cd.markForCheck();
    try {
      if (!window.MediaRecorder) throw new Error();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: this.video });
      if (id !== this.generation) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      const recorder = (this.recorder = new MediaRecorder(stream));
      const chunks: Blob[] = [];
      let bytes = 0;
      recorder.ondataavailable = (e) => {
        if (id !== this.generation || !e.data.size) return;
        bytes += e.data.size;
        const issue = this.chat.uploadIssue(bytes);
        if (issue) {
          this.cancel();
          this.chat.notify(issue);
          return;
        }
        chunks.push(e.data);
      };
      recorder.onstop = () => {
        if (id !== this.generation) return;
        this.stopTracks();
        const type = recorder.mimeType.split(';')[0];
        if (chunks.length)
          this.recorded.emit(
            new File(chunks, (this.video ? 'video' : 'voice') + (type.includes('mp4') ? '.mp4' : '.webm'), { type })
          );
      };
      recorder.onerror = () => {
        if (id === this.generation) {
          this.cancel();
          this.chat.notify('ضبط متوقف شد.');
        }
      };
      recorder.start(1000);
      this.status = this.video ? 'در حال ضبط ویدیو' : 'در حال ضبط صدا';
      this.seconds = 0;
      this.cd.markForCheck();
      this.clock = setInterval(() => {
        if (++this.seconds >= 300) this.release();
        this.cd.markForCheck();
      }, 1000);
    } catch {
      if (id === this.generation) {
        this.cancel();
        this.chat.notify('دسترسی به دستگاه ضبط امکان‌پذیر نیست.');
      }
    }
  }
  release() {
    if (this.wait) {
      clearTimeout(this.wait);
      this.wait = undefined;
      this.video = !this.video;
      return;
    }
    if (this.recorder?.state === 'recording') this.recorder.stop();
    else if (!this.stream) this.cancel();
  }
  private stopTracks() {
    clearInterval(this.clock);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = undefined;
    this.status = '';
    this.cd.markForCheck();
    this.recorder = undefined;
  }
  cancel() {
    this.generation++;
    clearTimeout(this.wait);
    this.wait = undefined;
    if (this.recorder?.state === 'recording') this.recorder.stop();
    this.stopTracks();
  }
  ngOnDestroy() {
    this.cancel();
  }
}

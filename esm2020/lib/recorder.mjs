import { Component, EventEmitter, Output } from '@angular/core';
import { fa } from './display';
import * as i0 from "@angular/core";
import * as i1 from "./chat.service";
import * as i2 from "@angular/common";
import * as i3 from "./ui";
export class RecorderComponent {
    constructor(chat, cd) {
        this.chat = chat;
        this.cd = cd;
        this.recorded = new EventEmitter();
        this.video = false;
        this.status = '';
        this.seconds = 0;
        this.fa = fa;
        this.generation = 0;
    }
    get label() {
        return 'برای ضبط ' + (this.video ? 'ویدیو' : 'صدا') + ' نگه دارید، برای تغییر حالت کلیک کنید';
    }
    keyboard(e) {
        if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            if (!e.repeat)
                this.start();
        }
    }
    press(event) {
        if (event.button !== 0 || !event.isPrimary)
            return;
        event.currentTarget.setPointerCapture(event.pointerId);
        this.start();
    }
    start() {
        if (this.wait || this.status)
            return;
        this.wait = setTimeout(() => {
            this.wait = undefined;
            void this.capture(++this.generation);
        }, 300);
    }
    async capture(id) {
        this.status = 'در انتظار دسترسی…';
        this.cd.markForCheck();
        try {
            if (!window.MediaRecorder)
                throw new Error();
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: this.video });
            if (id !== this.generation) {
                stream.getTracks().forEach((t) => t.stop());
                return;
            }
            this.stream = stream;
            const recorder = (this.recorder = new MediaRecorder(stream));
            const chunks = [];
            recorder.ondataavailable = (e) => {
                if (e.data.size)
                    chunks.push(e.data);
            };
            recorder.onstop = () => {
                if (id !== this.generation)
                    return;
                this.stopTracks();
                const type = recorder.mimeType.split(';')[0];
                if (chunks.length)
                    this.recorded.emit(new File(chunks, (this.video ? 'video' : 'voice') + (type.includes('mp4') ? '.mp4' : '.webm'), { type }));
            };
            recorder.onerror = () => {
                if (id === this.generation) {
                    this.cancel();
                    this.chat.notify('ضبط متوقف شد.');
                }
            };
            recorder.start();
            this.status = this.video ? 'در حال ضبط ویدیو' : 'در حال ضبط صدا';
            this.seconds = 0;
            this.cd.markForCheck();
            this.clock = setInterval(() => {
                if (++this.seconds >= 300)
                    this.release();
                this.cd.markForCheck();
            }, 1000);
        }
        catch {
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
        if (this.recorder?.state === 'recording')
            this.recorder.stop();
        else if (!this.stream)
            this.cancel();
    }
    stopTracks() {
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
        if (this.recorder?.state === 'recording')
            this.recorder.stop();
        this.stopTracks();
    }
    ngOnDestroy() {
        this.cancel();
    }
}
RecorderComponent.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: RecorderComponent, deps: [{ token: i1.GtalkChatService }, { token: i0.ChangeDetectorRef }], target: i0.ɵɵFactoryTarget.Component });
RecorderComponent.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "14.0.0", version: "14.0.7", type: RecorderComponent, selector: "gt-recorder", outputs: { recorded: "recorded" }, ngImport: i0, template: `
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
    </button>`, isInline: true, dependencies: [{ kind: "directive", type: i2.NgIf, selector: "[ngIf]", inputs: ["ngIf", "ngIfThen", "ngIfElse"] }, { kind: "component", type: i3.IconComponent, selector: "i[gtIcon]", inputs: ["gtIcon"] }] });
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "14.0.7", ngImport: i0, type: RecorderComponent, decorators: [{
            type: Component,
            args: [{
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
                }]
        }], ctorParameters: function () { return [{ type: i1.GtalkChatService }, { type: i0.ChangeDetectorRef }]; }, propDecorators: { recorded: [{
                type: Output
            }] } });
//# sourceMappingURL=data:application/json;base64,eyJ2ZXJzaW9uIjozLCJmaWxlIjoicmVjb3JkZXIuanMiLCJzb3VyY2VSb290IjoiIiwic291cmNlcyI6WyIuLi8uLi8uLi8uLi9wcm9qZWN0cy9jaGF0L3NyYy9saWIvcmVjb3JkZXIudHMiXSwibmFtZXMiOltdLCJtYXBwaW5ncyI6IkFBQUEsT0FBTyxFQUFxQixTQUFTLEVBQUUsWUFBWSxFQUFhLE1BQU0sRUFBRSxNQUFNLGVBQWUsQ0FBQztBQUU5RixPQUFPLEVBQUUsRUFBRSxFQUFFLE1BQU0sV0FBVyxDQUFDOzs7OztBQWtCL0IsTUFBTSxPQUFPLGlCQUFpQjtJQVc1QixZQUNVLElBQXNCLEVBQ3RCLEVBQXFCO1FBRHJCLFNBQUksR0FBSixJQUFJLENBQWtCO1FBQ3RCLE9BQUUsR0FBRixFQUFFLENBQW1CO1FBWnJCLGFBQVEsR0FBRyxJQUFJLFlBQVksRUFBUSxDQUFDO1FBQzlDLFVBQUssR0FBRyxLQUFLLENBQUM7UUFDZCxXQUFNLEdBQUcsRUFBRSxDQUFDO1FBQ1osWUFBTyxHQUFHLENBQUMsQ0FBQztRQUNaLE9BQUUsR0FBRyxFQUFFLENBQUM7UUFLQSxlQUFVLEdBQUcsQ0FBQyxDQUFDO0lBSXBCLENBQUM7SUFDSixJQUFJLEtBQUs7UUFDUCxPQUFPLFdBQVcsR0FBRyxDQUFDLElBQUksQ0FBQyxLQUFLLENBQUMsQ0FBQyxDQUFDLE9BQU8sQ0FBQyxDQUFDLENBQUMsS0FBSyxDQUFDLEdBQUcsdUNBQXVDLENBQUM7SUFDaEcsQ0FBQztJQUNELFFBQVEsQ0FBQyxDQUFnQjtRQUN2QixJQUFJLENBQUMsQ0FBQyxHQUFHLEtBQUssR0FBRyxJQUFJLENBQUMsQ0FBQyxHQUFHLEtBQUssT0FBTyxFQUFFO1lBQ3RDLENBQUMsQ0FBQyxjQUFjLEVBQUUsQ0FBQztZQUNuQixJQUFJLENBQUMsQ0FBQyxDQUFDLE1BQU07Z0JBQUUsSUFBSSxDQUFDLEtBQUssRUFBRSxDQUFDO1NBQzdCO0lBQ0gsQ0FBQztJQUNELEtBQUssQ0FBQyxLQUFtQjtRQUN2QixJQUFJLEtBQUssQ0FBQyxNQUFNLEtBQUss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QyxDQUFDO0lBQ08sVUFBVTtRQUNoQixhQUFhLENBQUMsSUFBSSxDQUFDLEtBQUssQ0FBQyxDQUFDO1FBQzFCLElBQUksQ0FBQyxNQUFNLEVBQUUsU0FBUyxFQUFFLENBQUMsT0FBTyxDQUFDLENBQUMsQ0FBQyxFQUFFLEVBQUUsQ0FBQyxDQUFDLENBQUMsSUFBSSxFQUFFLENBQUMsQ0FBQztRQUNsRCxJQUFJLENBQUMsTUFBTSxHQUFHLFNBQVMsQ0FBQztRQUN4QixJQUFJLENBQUMsTUFBTSxHQUFHLEVBQUUsQ0FBQztRQUNqQixJQUFJLENBQUMsRUFBRSxDQUFDLFlBQVksRUFBRSxDQUFDO1FBQ3ZCLElBQUksQ0FBQyxRQUFRLEdBQUcsU0FBUyxDQUFDO0lBQzVCLENBQUM7SUFDRCxNQUFNO1FBQ0osSUFBSSxDQUFDLFVBQVUsRUFBRSxDQUFDO1FBQ2xCLFlBQVksQ0FBQyxJQUFJLENBQUMsSUFBSSxDQUFDLENBQUM7UUFDeEIsSUFBSSxDQUFDLElBQUksR0FBRyxTQUFTLENBQUM7UUFDdEIsSUFBSSxJQUFJLENBQUMsUUFBUSxFQUFFLEtBQUssS0FBSyxXQUFXO1lBQUUsSUFBSSxDQUFDLFFBQVEsQ0FBQyxJQUFJLEVBQUUsQ0FBQztRQUMvRCxJQUFJLENBQUMsVUFBVSxFQUFFLENBQUM7SUFDcEIsQ0FBQztJQUNELFdBQVc7UUFDVCxJQUFJLENBQUMsTUFBTSxFQUFFLENBQUM7SUFDaEIsQ0FBQzs7OEdBN0dVLGlCQUFpQjtrR0FBakIsaUJBQWlCLHNGQWRsQjs7Ozs7Ozs7Ozs7O2NBWUU7MkZBRUQsaUJBQWlCO2tCQWhCN0IsU0FBUzttQkFBQztvQkFDVCxRQUFRLEVBQUUsYUFBYTtvQkFDdkIsUUFBUSxFQUFFOzs7Ozs7Ozs7Ozs7Y0FZRTtpQkFDYjt1SUFFVyxRQUFRO3NCQUFqQixNQUFNIiwic291cmNlc0NvbnRlbnQiOlsiaW1wb3J0IHsgQ2hhbmdlRGV0ZWN0b3JSZWYsIENvbXBvbmVudCwgRXZlbnRFbWl0dGVyLCBPbkRlc3Ryb3ksIE91dHB1dCB9IGZyb20gJ0Bhbmd1bGFyL2NvcmUnO1xuaW1wb3J0IHsgR3RhbGtDaGF0U2VydmljZSB9IGZyb20gJy4vY2hhdC5zZXJ2aWNlJztcbmltcG9ydCB7IGZhIH0gZnJvbSAnLi9kaXNwbGF5JztcblxuQENvbXBvbmVudCh7XG4gIHNlbGVjdG9yOiAnZ3QtcmVjb3JkZXInLFxuICB0ZW1wbGF0ZTogYFxuICAgIDxkaXYgY2xhc3M9XCJyZWNvcmRpbmdTdGF0dXNcIiAqbmdJZj1cInN0YXR1c1wiPlxuICAgICAgPGRpdiBjbGFzcz1cInJlY29yZGluZ1N0YXR1c1Jvd1wiIHJvbGU9XCJzdGF0dXNcIj57e3N0YXR1c319IDxiZGk+e3tmYShzZWNvbmRzKX19INir2KfZhtuM2Yc8L2JkaT5cbiAgICAgICAgPGJ1dHRvbiBjbGFzcz1cImljb25CdXR0b25cIiBhcmlhLWxhYmVsPVwi2YTYutmIINi22KjYt1wiIChjbGljayk9XCJjYW5jZWwoKVwiPjxpIGd0SWNvbj1cInhcIj48L2k+PC9idXR0b24+XG4gICAgICA8L2Rpdj5cbiAgICAgIDx2aWRlbyAqbmdJZj1cInZpZGVvICYmIHN0cmVhbVwiIFtzcmNPYmplY3RdPVwic3RyZWFtXCIgYXV0b3BsYXkgcGxheXNpbmxpbmUgbXV0ZWQgY2xhc3M9XCJsaXZlQ2FtZXJhXCI+PC92aWRlbz5cbiAgICA8L2Rpdj5cbiAgICA8YnV0dG9uIGNsYXNzPVwiaWNvbkJ1dHRvbiBzZW5kQnV0dG9uIHJlY29yZEJ1dHRvblwiIFt0aXRsZV09XCJsYWJlbFwiIFthdHRyLmFyaWEtbGFiZWxdPVwibGFiZWxcIiBbYXR0ci5kYXRhLXJlY29yZGluZ109XCIhIXN0cmVhbVwiXG4gICAgICAocG9pbnRlcmRvd24pPVwicHJlc3MoJGV2ZW50KVwiIChwb2ludGVydXApPVwicmVsZWFzZSgpXCIgKHBvaW50ZXJjYW5jZWwpPVwiY2FuY2VsKClcIlxuICAgICAgKGNvbnRleHRtZW51KT1cIiRldmVudC5wcmV2ZW50RGVmYXVsdCgpXCIgKGtleWRvd24pPVwia2V5Ym9hcmQoJGV2ZW50KVwiIChrZXl1cC5zcGFjZSk9XCJyZWxlYXNlKClcIiAoa2V5dXAuZW50ZXIpPVwicmVsZWFzZSgpXCJcbiAgICAgIChrZXlkb3duLmVzY2FwZSk9XCJjYW5jZWwoKTskZXZlbnQuc3RvcFByb3BhZ2F0aW9uKClcIj5cbiAgICAgIDxpIFtndEljb25dPVwidmlkZW8gPyAndmlkZW8tY2FtZXJhJyA6ICdtaWNyb3Bob25lJ1wiPjwvaT5cbiAgICA8L2J1dHRvbj5gLFxufSlcbmV4cG9ydCBjbGFzcyBSZWNvcmRlckNvbXBvbmVudCBpbXBsZW1lbnRzIE9uRGVzdHJveSB7XG4gIEBPdXRwdXQoKSByZWNvcmRlZCA9IG5ldyBFdmVudEVtaXR0ZXI8RmlsZT4oKTtcbiAgdmlkZW8gPSBmYWxzZTtcbiAgc3RhdHVzID0gJyc7XG4gIHNlY29uZHMgPSAwO1xuICBmYSA9IGZhO1xuICBzdHJlYW0/OiBNZWRpYVN0cmVhbTtcbiAgcHJpdmF0ZSByZWNvcmRlcj86IE1lZGlhUmVjb3JkZXI7XG4gIHByaXZhdGUgd2FpdD86IFJldHVyblR5cGU8dHlwZW9mIHNldFRpbWVvdXQ+O1xuICBwcml2YXRlIGNsb2NrPzogUmV0dXJuVHlwZTx0eXBlb2Ygc2V0SW50ZXJ2YWw+O1xuICBwcml2YXRlIGdlbmVyYXRpb24gPSAwO1xuICBjb25zdHJ1Y3RvcihcbiAgICBwcml2YXRlIGNoYXQ6IEd0YWxrQ2hhdFNlcnZpY2UsXG4gICAgcHJpdmF0ZSBjZDogQ2hhbmdlRGV0ZWN0b3JSZWZcbiAgKSB7fVxuICBnZXQgbGFiZWwoKSB7XG4gICAgcmV0dXJuICfYqNix2KfbjCDYttio2LcgJyArICh0aGlzLnZpZGVvID8gJ9mI24zYr9uM2YgnIDogJ9i12K/YpycpICsgJyDZhtqv2Ycg2K/Yp9ix24zYr9iMINio2LHYp9uMINiq2LrbjNuM2LEg2K3Yp9mE2Kog2qnZhNuM2qkg2qnZhtuM2K8nO1xuICB9XG4gIGtleWJvYXJkKGU6IEtleWJvYXJkRXZlbnQpIHtcbiAgICBpZiAoZS5rZXkgPT09ICcgJyB8fCBlLmtleSA9PT0gJ0VudGVyJykge1xuICAgICAgZS5wcmV2ZW50RGVmYXVsdCgpO1xuICAgICAgaWYgKCFlLnJlcGVhdCkgdGhpcy5zdGFydCgpO1xuICAgIH1cbiAgfVxuICBwcmVzcyhldmVudDogUG9pbnRlckV2ZW50KSB7XG4gICAgaWYgKGV2ZW50LmJ1dHRvbiAhPT0gMCB8fCAhZXZlbnQuaXNQcmltYXJ5KSByZXR1cm47XG4gICAgKGV2ZW50LmN1cnJlbnRUYXJnZXQgYXMgSFRNTEVsZW1lbnQpLnNldFBvaW50ZXJDYXB0dXJlKGV2ZW50LnBvaW50ZXJJZCk7XG4gICAgdGhpcy5zdGFydCgpO1xuICB9XG4gIHN0YXJ0KCkge1xuICAgIGlmICh0aGlzLndhaXQgfHwgdGhpcy5zdGF0dXMpIHJldHVybjtcbiAgICB0aGlzLndhaXQgPSBzZXRUaW1lb3V0KCgpID0+IHtcbiAgICAgIHRoaXMud2FpdCA9IHVuZGVmaW5lZDtcbiAgICAgIHZvaWQgdGhpcy5jYXB0dXJlKCsrdGhpcy5nZW5lcmF0aW9uKTtcbiAgICB9LCAzMDApO1xuICB9XG4gIGFzeW5jIGNhcHR1cmUoaWQ6IG51bWJlcikge1xuICAgIHRoaXMuc3RhdHVzID0gJ9iv2LEg2KfZhtiq2LjYp9ixINiv2LPYqtix2LPbjOKApic7XG4gICAgdGhpcy5jZC5tYXJrRm9yQ2hlY2soKTtcbiAgICB0cnkge1xuICAgICAgaWYgKCF3aW5kb3cuTWVkaWFSZWNvcmRlcikgdGhyb3cgbmV3IEVycm9yKCk7XG4gICAgICBjb25zdCBzdHJlYW0gPSBhd2FpdCBuYXZpZ2F0b3IubWVkaWFEZXZpY2VzLmdldFVzZXJNZWRpYSh7IGF1ZGlvOiB0cnVlLCB2aWRlbzogdGhpcy52aWRlbyB9KTtcbiAgICAgIGlmIChpZCAhPT0gdGhpcy5nZW5lcmF0aW9uKSB7XG4gICAgICAgIHN0cmVhbS5nZXRUcmFja3MoKS5mb3JFYWNoKCh0KSA9PiB0LnN0b3AoKSk7XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cbiAgICAgIHRoaXMuc3RyZWFtID0gc3RyZWFtO1xuICAgICAgY29uc3QgcmVjb3JkZXIgPSAodGhpcy5yZWNvcmRlciA9IG5ldyBNZWRpYVJlY29yZGVyKHN0cmVhbSkpO1xuICAgICAgY29uc3QgY2h1bmtzOiBCbG9iW10gPSBbXTtcbiAgICAgIHJlY29yZGVyLm9uZGF0YWF2YWlsYWJsZSA9IChlKSA9PiB7XG4gICAgICAgIGlmIChlLmRhdGEuc2l6ZSkgY2h1bmtzLnB1c2goZS5kYXRhKTtcbiAgICAgIH07XG4gICAgICByZWNvcmRlci5vbnN0b3AgPSAoKSA9PiB7XG4gICAgICAgIGlmIChpZCAhPT0gdGhpcy5nZW5lcmF0aW9uKSByZXR1cm47XG4gICAgICAgIHRoaXMuc3RvcFRyYWNrcygpO1xuICAgICAgICBjb25zdCB0eXBlID0gcmVjb3JkZXIubWltZVR5cGUuc3BsaXQoJzsnKVswXTtcbiAgICAgICAgaWYgKGNodW5rcy5sZW5ndGgpXG4gICAgICAgICAgdGhpcy5yZWNvcmRlZC5lbWl0KFxuICAgICAgICAgICAgbmV3IEZpbGUoY2h1bmtzLCAodGhpcy52aWRlbyA/ICd2aWRlbycgOiAndm9pY2UnKSArICh0eXBlLmluY2x1ZGVzKCdtcDQnKSA/ICcubXA0JyA6ICcud2VibScpLCB7IHR5cGUgfSlcbiAgICAgICAgICApO1xuICAgICAgfTtcbiAgICAgIHJlY29yZGVyLm9uZXJyb3IgPSAoKSA9PiB7XG4gICAgICAgIGlmIChpZCA9PT0gdGhpcy5nZW5lcmF0aW9uKSB7XG4gICAgICAgICAgdGhpcy5jYW5jZWwoKTtcbiAgICAgICAgICB0aGlzLmNoYXQubm90aWZ5KCfYttio2Lcg2YXYqtmI2YLZgSDYtNivLicpO1xuICAgICAgICB9XG4gICAgICB9O1xuICAgICAgcmVjb3JkZXIuc3RhcnQoKTtcbiAgICAgIHRoaXMuc3RhdHVzID0gdGhpcy52aWRlbyA/ICfYr9ixINit2KfZhCDYttio2Lcg2YjbjNiv24zZiCcgOiAn2K/YsSDYrdin2YQg2LbYqNi3INi12K/Ypyc7XG4gICAgICB0aGlzLnNlY29uZHMgPSAwO1xuICAgICAgdGhpcy5jZC5tYXJrRm9yQ2hlY2soKTtcbiAgICAgIHRoaXMuY2xvY2sgPSBzZXRJbnRlcnZhbCgoKSA9PiB7XG4gICAgICAgIGlmICgrK3RoaXMuc2Vjb25kcyA+PSAzMDApIHRoaXMucmVsZWFzZSgpO1xuICAgICAgICB0aGlzLmNkLm1hcmtGb3JDaGVjaygpO1xuICAgICAgfSwgMTAwMCk7XG4gICAgfSBjYXRjaCB7XG4gICAgICBpZiAoaWQgPT09IHRoaXMuZ2VuZXJhdGlvbikge1xuICAgICAgICB0aGlzLmNhbmNlbCgpO1xuICAgICAgICB0aGlzLmNoYXQubm90aWZ5KCfYr9iz2KrYsdiz24wg2KjZhyDYr9iz2Krar9in2Ycg2LbYqNi3INin2YXaqdin2YbigIzZvtiw24zYsSDZhtuM2LPYqi4nKTtcbiAgICAgIH1cbiAgICB9XG4gIH1cbiAgcmVsZWFzZSgpIHtcbiAgICBpZiAodGhpcy53YWl0KSB7XG4gICAgICBjbGVhclRpbWVvdXQodGhpcy53YWl0KTtcbiAgICAgIHRoaXMud2FpdCA9IHVuZGVmaW5lZDtcbiAgICAgIHRoaXMudmlkZW8gPSAhdGhpcy52aWRlbztcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgaWYgKHRoaXMucmVjb3JkZXI/LnN0YXRlID09PSAncmVjb3JkaW5nJykgdGhpcy5yZWNvcmRlci5zdG9wKCk7XG4gICAgZWxzZSBpZiAoIXRoaXMuc3RyZWFtKSB0aGlzLmNhbmNlbCgpO1xuICB9XG4gIHByaXZhdGUgc3RvcFRyYWNrcygpIHtcbiAgICBjbGVhckludGVydmFsKHRoaXMuY2xvY2spO1xuICAgIHRoaXMuc3RyZWFtPy5nZXRUcmFja3MoKS5mb3JFYWNoKCh0KSA9PiB0LnN0b3AoKSk7XG4gICAgdGhpcy5zdHJlYW0gPSB1bmRlZmluZWQ7XG4gICAgdGhpcy5zdGF0dXMgPSAnJztcbiAgICB0aGlzLmNkLm1hcmtGb3JDaGVjaygpO1xuICAgIHRoaXMucmVjb3JkZXIgPSB1bmRlZmluZWQ7XG4gIH1cbiAgY2FuY2VsKCkge1xuICAgIHRoaXMuZ2VuZXJhdGlvbisrO1xuICAgIGNsZWFyVGltZW91dCh0aGlzLndhaXQpO1xuICAgIHRoaXMud2FpdCA9IHVuZGVmaW5lZDtcbiAgICBpZiAodGhpcy5yZWNvcmRlcj8uc3RhdGUgPT09ICdyZWNvcmRpbmcnKSB0aGlzLnJlY29yZGVyLnN0b3AoKTtcbiAgICB0aGlzLnN0b3BUcmFja3MoKTtcbiAgfVxuICBuZ09uRGVzdHJveSgpIHtcbiAgICB0aGlzLmNhbmNlbCgpO1xuICB9XG59XG4iXX0=
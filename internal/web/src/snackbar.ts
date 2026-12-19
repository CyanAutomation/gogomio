export type SnackbarTone = "info" | "success" | "warning";

export interface SnackbarView {
    show(text: string, tone: SnackbarTone): void;
    hide(): void;
}

export interface SnackbarScheduler {
    set(callback: () => void, delayMs: number): unknown;
    clear(handle: unknown): void;
}

const browserScheduler: SnackbarScheduler = {
    set: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clear: handle => window.clearTimeout(handle as number),
};

export class SnackbarController {
    private timer: unknown;
    private message: string | null;
    private tone: SnackbarTone | null;
    private paused: boolean;
    private readonly view: SnackbarView;
    private readonly scheduler: SnackbarScheduler;
    private readonly durationMs: number;

    constructor(
        view: SnackbarView,
        scheduler: SnackbarScheduler = browserScheduler,
        durationMs = 4500,
    ) {
        this.view = view;
        this.scheduler = scheduler;
        this.durationMs = durationMs;
        this.timer = null;
        this.message = null;
        this.tone = null;
        this.paused = false;
    }

    show(text: string, tone: SnackbarTone = "info"): void {
        if (this.message !== text || this.tone !== tone) {
            this.message = text;
            this.tone = tone;
            this.view.show(text, tone);
        }
        this.scheduleDismissal();
    }

    pause(): void {
        if (this.message === null || this.paused) return;
        this.paused = true;
        this.clearTimer();
    }

    resume(): void {
        if (this.message === null || !this.paused) return;
        this.paused = false;
        this.scheduleDismissal();
    }

    dismiss(): void {
        this.clearTimer();
        if (this.message !== null) this.view.hide();
        this.message = null;
        this.tone = null;
        this.paused = false;
    }

    private scheduleDismissal(): void {
        this.clearTimer();
        if (this.paused || this.message === null) return;
        this.timer = this.scheduler.set(() => this.dismiss(), this.durationMs);
    }

    private clearTimer(): void {
        if (this.timer === null) return;
        this.scheduler.clear(this.timer);
        this.timer = null;
    }
}

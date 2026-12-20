import {
    getDiagnosticsViewModel,
    renderDiagnosticsContent,
    type DiagnosticsResponse,
} from "./diagnostics-presentation.ts";
import {
    announceLiveStatus,
    setClassModifier,
    setTextContentIfChanged,
    type LiveStatusView,
} from "./ui-components.ts";

export interface DiagnosticsFieldView {
    textContent: string | null;
    className: string;
}

export type DiagnosticsContentView = Pick<HTMLElement, "querySelector">;

/** Updates the refresh message only when the diagnostics request state changes. */
export class DiagnosticsRefreshAnnouncements {
    private state: "unknown" | "available" | "failed" = "unknown";
    private readonly announce: (message: string) => void;

    constructor(announce: (message: string) => void) {
        this.announce = announce;
    }

    refreshed(): void {
        if (this.state === "failed") this.announce("Diagnostics refresh recovered.");
        this.state = "available";
    }

    failed(): boolean {
        if (this.state === "failed") return false;
        this.state = "failed";
        this.announce("Diagnostics refresh failed.");
        return true;
    }
}

/** Updates keyed diagnostic values in place, leaving disclosure and focus nodes intact. */
export function updateDiagnosticsContent(content: DiagnosticsContentView, data: DiagnosticsResponse): void {
    const view = getDiagnosticsViewModel(data);
    const fields: Record<string, string> = {
        "camera-status": view.fields.cameraStatus,
        "system-health": view.fields.systemHealth,
        "system-message": view.fields.systemMessage,
        uptime: view.fields.uptime,
        "error-rate": view.fields.errorRate,
        "frame-rate": view.fields.frameRate,
        "camera-source": view.fields.cameraSource,
        resolution: view.fields.resolution,
        "jpeg-quality": view.fields.jpegQuality,
        "frames-captured": view.fields.framesCaptured,
        "last-frame-age": view.fields.lastFrameAge,
        "active-streams": view.fields.activeStreams,
        "recent-failures": view.fields.recentFailures,
        "total-failures": view.fields.totalFailures,
    };
    for (const [field, value] of Object.entries(fields)) {
        const target = content.querySelector<HTMLElement>(`[data-ui-field="${field}"]`);
        if (target) setTextContentIfChanged(target, value);
    }

    const tones: Array<[string, string, string]> = [
        ["camera-status", "ui-badge--", view.tones.cameraStatus],
        ["system-health", "ui-badge--", view.tones.systemHealth],
        ["system-message", "notice--", view.tones.systemMessage],
        ["error-rate", "metric-card__value--", view.tones.errorRate],
        ["recent-failures", "metric-card__value--", view.tones.recentFailures === "error" ? "error" : ""],
    ];
    for (const [field, prefix, tone] of tones) {
        const target = content.querySelector<HTMLElement>(`[data-ui-tone-field="${field}"]`);
        if (target) setClassModifier(target, prefix, tone || null);
    }
}

/** Stable diagnostics panel: metrics update in place and transition copy has one live region. */
export class DiagnosticsPanel {
    private readonly liveStatus: HTMLDivElement;
    private readonly refreshError: HTMLDivElement;
    private readonly view: HTMLDivElement;
    private readonly announcements: DiagnosticsRefreshAnnouncements;
    private hasData = false;

    constructor(container: HTMLDivElement) {
        container.innerHTML = `
            <div class="sr-only" data-diagnostics-live-status role="status" aria-live="polite" aria-atomic="true"></div>
            <div class="notice notice--error diagnostic-notice" data-diagnostics-refresh-error hidden>
                <strong>Diagnostics unavailable</strong>
                <p>MIO couldn't refresh diagnostics just now. It will try again automatically.</p>
            </div>
            <div data-diagnostics-view></div>
        `;
        this.liveStatus = requirePanelElement<HTMLDivElement>(container, "[data-diagnostics-live-status]");
        this.refreshError = requirePanelElement<HTMLDivElement>(container, "[data-diagnostics-refresh-error]");
        this.view = requirePanelElement<HTMLDivElement>(container, "[data-diagnostics-view]");
        this.announcements = new DiagnosticsRefreshAnnouncements(message => announceLiveStatus(this.liveStatus as LiveStatusView, message));
    }

    update(data: DiagnosticsResponse): void {
        if (this.hasData) {
            updateDiagnosticsContent(this.view, data);
        } else {
            this.view.innerHTML = renderDiagnosticsContent(data);
            this.hasData = true;
        }
        this.refreshError.hidden = true;
        this.announcements.refreshed();
    }

    fail(): boolean {
        this.refreshError.hidden = false;
        return this.announcements.failed();
    }
}

function requirePanelElement<T extends HTMLElement>(container: HTMLElement, selector: string): T {
    const element = container.querySelector<T>(selector);
    if (!element) throw new Error(`Diagnostics panel is missing ${selector}`);
    return element;
}

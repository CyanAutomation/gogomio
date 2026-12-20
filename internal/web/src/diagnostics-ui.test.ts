import assert from "node:assert/strict";
import test from "node:test";

import {
    DiagnosticsPanel,
    DiagnosticsRefreshAnnouncements,
    updateDiagnosticsContent,
    type DiagnosticsContentView,
    type DiagnosticsFieldView,
} from "./diagnostics-ui.ts";
import type { DiagnosticsResponse } from "./diagnostics-presentation.ts";

class FakeElement {
    className = "";
    hidden = false;
    textContent: string | null = "";
    innerHTMLWrites = 0;
    private markup = "";
    readonly elements = new Map<string, FakeElement>();

    set innerHTML(markup: string) {
        this.markup = markup;
        this.innerHTMLWrites++;
    }

    get innerHTML(): string {
        return this.markup;
    }

    querySelector<T extends HTMLElement = HTMLElement>(selector: string): T | null {
        return (this.elements.get(selector) as unknown as T | undefined) ?? null;
    }
}

const healthyDiagnostics: DiagnosticsResponse = {
    camera_ready: true,
    camera_backend: "mock",
    capture_failures_consecutive: 0,
    capture_failures_total: 12,
    error_rate_percent: 0,
    stream_connections: 0,
    max_stream_connections: 2,
    health_status: "Healthy",
    uptime_seconds: 3665,
    fps_current: 24.4,
    resolution: "640x480",
    jpeg_quality: 80,
    frames_captured: 1200,
    last_frame_age_seconds: 0.034,
    message: "Camera ready",
};

function makeContentView(): { view: DiagnosticsContentView; fields: Map<string, DiagnosticsFieldView> } {
    const fields = new Map<string, DiagnosticsFieldView>();
    const view: DiagnosticsContentView = {
        querySelector(selector: string) {
            const match = selector.match(/^\[data-ui-(field|tone-field)="([^"]+)"\]$/);
            return match ? fields.get(`${match[1]}:${match[2]}`) ?? null : null;
        },
    };
    for (const key of [
        "camera-status", "system-health", "system-message", "uptime", "error-rate",
        "frame-rate", "camera-source", "resolution", "jpeg-quality", "frames-captured",
        "last-frame-age", "active-streams", "recent-failures", "total-failures",
    ]) {
        fields.set(`field:${key}`, { textContent: "", className: "" });
    }
    fields.set("tone-field:camera-status", { textContent: "", className: "ui-badge ui-badge--neutral" });
    fields.set("tone-field:system-health", { textContent: "", className: "ui-badge ui-badge--neutral" });
    fields.set("tone-field:system-message", { textContent: "", className: "notice notice--info" });
    fields.set("tone-field:error-rate", { textContent: "", className: "metric-card__value metric-card__value--neutral" });
    fields.set("tone-field:recent-failures", { textContent: "", className: "metric-row__value" });
    return { view, fields };
}

test("diagnostics refresh announcements fire once per failure and recovery transition", () => {
    const messages: string[] = [];
    const announcements = new DiagnosticsRefreshAnnouncements(message => messages.push(message));

    announcements.refreshed();
    announcements.refreshed();
    announcements.failed();
    announcements.failed();
    announcements.failed();
    announcements.refreshed();
    announcements.refreshed();

    assert.deepEqual(messages, ["Diagnostics refresh failed.", "Diagnostics refresh recovered."]);
});

test("diagnostics values and tones update through existing keyed view nodes", () => {
    const { view, fields } = makeContentView();
    const cameraStatus = fields.get("field:camera-status");
    const frameRate = fields.get("field:frame-rate");
    assert.ok(cameraStatus);
    assert.ok(frameRate);

    updateDiagnosticsContent(view, healthyDiagnostics);
    assert.equal(cameraStatus.textContent, "Test camera");
    assert.equal(frameRate.textContent, "24.4 fps");

    updateDiagnosticsContent(view, {
        ...healthyDiagnostics,
        camera_ready: false,
        health_status: "Poor",
        fps_current: 0,
        message: "Camera unavailable",
        capture_failures_consecutive: 4,
    });

    assert.equal(fields.get("field:camera-status"), cameraStatus);
    assert.equal(fields.get("field:frame-rate"), frameRate);
    assert.equal(cameraStatus.textContent, "Unavailable");
    assert.equal(frameRate.textContent, "0.0 fps");
    assert.equal(fields.get("tone-field:camera-status")?.className, "ui-badge ui-badge--error");
    assert.equal(fields.get("tone-field:system-message")?.className, "notice notice--error");
    assert.equal(fields.get("tone-field:recent-failures")?.className, "metric-row__value metric-card__value--error");
});

test("diagnostics panel keeps its metrics subtree and announces only refresh transitions", () => {
    const container = new FakeElement();
    const liveStatus = new FakeElement();
    const refreshError = new FakeElement();
    const view = new FakeElement();
    container.elements.set("[data-diagnostics-live-status]", liveStatus);
    container.elements.set("[data-diagnostics-refresh-error]", refreshError);
    container.elements.set("[data-diagnostics-view]", view);
    const panel = new DiagnosticsPanel(container as unknown as HTMLDivElement);

    assert.match(container.innerHTML, /role="status" aria-live="polite" aria-atomic="true"/);
    assert.doesNotMatch(container.innerHTML, /role="alert"/);
    assert.equal(panel.fail(), true);
    assert.equal(panel.fail(), false);
    assert.equal(liveStatus.textContent, "Diagnostics refresh failed.");
    assert.equal(refreshError.hidden, false);

    panel.update(healthyDiagnostics);
    assert.equal(liveStatus.textContent, "Diagnostics refresh recovered.");
    assert.equal(refreshError.hidden, true);
    assert.equal(view.innerHTMLWrites, 1);
    assert.match(view.innerHTML, /data-ui-field="frames-captured"/);

    const framesCaptured = new FakeElement();
    framesCaptured.textContent = "1,200";
    view.elements.set('[data-ui-field="frames-captured"]', framesCaptured);

    panel.update({ ...healthyDiagnostics, frames_captured: 1201 });
    assert.equal(view.innerHTMLWrites, 1);
    assert.equal(framesCaptured.textContent, "1,201");
    assert.equal(panel.fail(), true);
    assert.equal(panel.fail(), false);
    assert.equal(liveStatus.textContent, "Diagnostics refresh failed.");
});

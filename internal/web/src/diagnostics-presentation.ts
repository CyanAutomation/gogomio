import {
    isCapacitySignal,
    type MioPose,
} from "./dashboard-presentation.ts";
import {
    formatFrameAge,
    formatFrameRate,
    formatResolution,
    formatStreamConnections,
    getHealthTone,
} from "./metrics-presentation.ts";
import {
    renderIcon,
    renderMetricCard,
    renderMetricRow,
    renderNotice,
    renderSectionHeading,
    renderStatusMetricCard,
    type BadgeTone,
    type DynamicUiFieldOptions,
    type NoticeTone,
} from "./ui-components.ts";
import type { MetricTone } from "./dashboard-presentation.ts";
import type { MetricRowTone } from "./ui-components.ts";

export interface DiagnosticsResponse {
    camera_ready: boolean;
    camera_backend?: string;
    capture_failures_consecutive: number;
    capture_failures_total: number;
    error_rate_percent: number;
    stream_connections: number;
    max_stream_connections: number;
    health_status: string;
    uptime_seconds: number;
    fps_current: number;
    resolution: string;
    jpeg_quality: number;
    frames_captured: number;
    last_frame_age_seconds?: number | null;
    message: string;
}

export interface DiagnosticsViewModel {
    fields: {
        cameraStatus: string;
        systemHealth: string;
        systemMessage: string;
        uptime: string;
        errorRate: string;
        frameRate: string;
        cameraSource: string;
        resolution: string;
        jpegQuality: string;
        framesCaptured: string;
        lastFrameAge: string;
        activeStreams: string;
        recentFailures: string;
        totalFailures: string;
    };
    tones: {
        cameraStatus: BadgeTone;
        systemHealth: MetricTone;
        systemMessage: NoticeTone;
        errorRate: MetricTone;
        recentFailures: MetricRowTone;
    };
}

export function getDiagnosticsCompanionPose(data: DiagnosticsResponse): MioPose | "capacity" {
    const consecutiveFailures = Number(data.capture_failures_consecutive || 0);
    const errorRate = Number(data.error_rate_percent || 0);
    const connections = Number(data.stream_connections || 0);

    if (isCapacitySignal(data.stream_connections, data.max_stream_connections, false)) return "capacity";
    if (!data.camera_ready && consecutiveFailures > 3) return "worried";
    if (!data.camera_ready || errorRate > 20 || consecutiveFailures > 0) return "concerned";
    if (connections > 0) return "curious";
    if (errorRate > 5) return "concerned";
    return "happy";
}

export function renderDiagnosticsContent(data: DiagnosticsResponse): string {
    const view = getDiagnosticsViewModel(data);
    return `
        ${renderSectionHeading("Camera health", "camera")}
        ${renderDiagnosticsSummary(view)}
        ${renderDiagnosticsDetails(view)}
        <div class="refresh-indicator">${renderIcon("refresh")}<span>Refreshes every 3 seconds</span></div>
    `;
}

export function getDiagnosticsViewModel(data: DiagnosticsResponse): DiagnosticsViewModel {
    const errorRate = Number(data.error_rate_percent || 0);
    const consecutiveFailures = Number(data.capture_failures_consecutive || 0);
    const healthTone = getHealthTone(
        data.health_status,
        data.camera_ready,
        errorRate,
        consecutiveFailures,
    );
    const fallback = data.camera_backend === "mock-fallback";
    const mock = data.camera_backend === "mock";
    const cameraTone = !data.camera_ready ? "error" : fallback || mock ? "warning" : "success";
    const cameraStatus = !data.camera_ready ? "Unavailable" : fallback ? "Simulated fallback" : mock ? "Test camera" : "Ready";
    const noticeTone = healthTone === "neutral" ? "info" : healthTone;
    const framesCaptured = Number(data.frames_captured || 0);
    const connections = Number(data.stream_connections || 0);
    const maximumConnections = Number(data.max_stream_connections || 0);
    const totalFailures = Number(data.capture_failures_total || 0);

    return {
        fields: {
            cameraStatus,
            systemHealth: data.health_status || "Unknown",
            systemMessage: data.message || "No status details right now.",
            uptime: formatUptime(Number(data.uptime_seconds || 0)),
            errorRate: `${errorRate.toFixed(1)}%`,
            frameRate: formatFrameRate(Number(data.fps_current ?? Number.NaN)),
            cameraSource: data.camera_backend || "Unknown",
            resolution: formatResolution(data.resolution),
            jpegQuality: `${Number(data.jpeg_quality || 0)}%`,
            framesCaptured: framesCaptured.toLocaleString(),
            lastFrameAge: formatFrameAge(data.last_frame_age_seconds),
            activeStreams: formatStreamConnections(connections, maximumConnections),
            recentFailures: String(consecutiveFailures),
            totalFailures: String(totalFailures),
        },
        tones: {
            cameraStatus: cameraTone,
            systemHealth: healthTone,
            systemMessage: noticeTone,
            errorRate: healthTone,
            recentFailures: consecutiveFailures > 0 ? "error" : "neutral",
        },
    };
}

function renderDiagnosticsSummary(view: DiagnosticsViewModel): string {
    const cameraStatusFields: DynamicUiFieldOptions = { valueField: "camera-status", toneField: "camera-status" };
    const systemHealthFields: DynamicUiFieldOptions = { valueField: "system-health", toneField: "system-health" };
    const systemMessageFields: DynamicUiFieldOptions = { valueField: "system-message", toneField: "system-message" };

    return `
        <div class="diagnostic-summary-grid">
            ${renderStatusMetricCard("Camera", view.fields.cameraStatus, view.tones.cameraStatus, cameraStatusFields)}
            ${renderStatusMetricCard("System health", view.fields.systemHealth, view.tones.systemHealth, systemHealthFields)}
        </div>
        ${renderNotice(view.tones.systemMessage, "System status", view.fields.systemMessage, view.tones.systemMessage === "error" ? "alert" : "info", systemMessageFields)}
    `;
}

function renderDiagnosticsDetails(view: DiagnosticsViewModel): string {
    return `
        <details class="diagnostics-details">
            <summary class="disclosure-summary">Detailed metrics</summary>
            <div class="diagnostics-secondary-grid">
                ${renderMetricCard("Uptime", view.fields.uptime, "neutral", { valueField: "uptime" })}
                ${renderMetricCard("Error rate", view.fields.errorRate, view.tones.errorRate, { valueField: "error-rate", toneField: "error-rate" })}
            </div>

            <div class="diagnostic-metric-list">
                ${renderMetricRow("Frame rate", view.fields.frameRate, "camera", "neutral", { valueField: "frame-rate" })}
                ${renderMetricRow("Camera source", view.fields.cameraSource, "camera", "neutral", { valueField: "camera-source" })}
                ${renderMetricRow("Resolution", view.fields.resolution, "grid", "neutral", { valueField: "resolution" })}
                ${renderMetricRow("JPEG quality", view.fields.jpegQuality, "quality", "neutral", { valueField: "jpeg-quality" })}
                ${renderMetricRow("Frames captured", view.fields.framesCaptured, "image", "neutral", { valueField: "frames-captured" })}
                ${renderMetricRow("Last frame age", view.fields.lastFrameAge, "clock", "neutral", { valueField: "last-frame-age" })}
                ${renderMetricRow("Active streams", view.fields.activeStreams, "link", "neutral", { valueField: "active-streams" })}
                ${renderMetricRow("Recent failures", view.fields.recentFailures, "alert", view.tones.recentFailures, { valueField: "recent-failures", toneField: "recent-failures" })}
                ${renderMetricRow("Total failures", view.fields.totalFailures, "chart", "neutral", { valueField: "total-failures" })}
            </div>
        </details>
    `;
}

function formatUptime(seconds: number): string {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);

    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${mins}m`;
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
}

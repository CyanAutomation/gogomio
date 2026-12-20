import type { MetricTone, StatusTone, StreamMascotPresentation } from "./dashboard-presentation.ts";

export type BadgeTone = StatusTone | "info";
export type IconName = "alert" | "camera" | "chart" | "clock" | "close" | "grid" | "image" | "info" | "link" | "play" | "quality" | "refresh" | "settings" | "stop";
export type MetricRowIcon = Exclude<IconName, "close" | "play" | "settings" | "stop">;
export type MetricRowTone = "neutral" | "error";
export type NoticeTone = Exclude<BadgeTone, "neutral">;
export type MascotAvatarSize = "brand" | "footer" | "placeholder" | "viewer" | "fps";

export interface StatusBadgeView {
    root: Pick<HTMLElement, "className">;
    label: Pick<HTMLElement, "textContent">;
}

export interface DynamicUiFieldOptions {
    valueField?: string;
    toneField?: string;
}

export interface TextContentView {
    textContent: string | null;
}

export interface LiveStatusView extends TextContentView {
    hidden: boolean;
}

export interface MascotImageView {
    src: string;
    alt: string;
    className: string;
}

/** Renders an existing decorative SVG symbol from the page's shared icon library. */
export function renderIcon(name: IconName): string {
    return `<svg class="icon icon--small" aria-hidden="true" focusable="false"><use href="#icon-${name}"></use></svg>`;
}

/** Renders a consistent subsection heading for dashboard and diagnostic content. */
export function renderSectionHeading(title: string, icon: IconName): string {
    return `<div class="section-heading"><h3 class="section-title">${renderIcon(icon)}<span>${escapeHTML(title)}</span></h3></div>`;
}

/** Updates a reusable status badge without rewriting an unchanged live-region label. */
export function updateStatusBadge(view: StatusBadgeView, label: string, tone: BadgeTone): void {
    setClassModifier(view.root, "ui-badge--", tone);
    setTextContentIfChanged(view.label, label);
}

/** Updates text without needlessly replacing an unchanged string in the DOM. */
export function setTextContentIfChanged(view: TextContentView, text: string): boolean {
    if (view.textContent === text) return false;
    view.textContent = text;
    return true;
}

/** Announces one changed message through a stable polite status region. */
export function announceLiveStatus(view: LiveStatusView, message: string): boolean {
    const changed = setTextContentIfChanged(view, message);
    view.hidden = message.length === 0;
    return changed;
}

/** Replaces one class modifier while preserving the element's other classes. */
export function setClassModifier(view: Pick<HTMLElement, "className">, prefix: string, modifier: string | null): boolean {
    const classes = view.className.split(/\s+/).filter(Boolean);
    const current = classes.find(className => className.startsWith(prefix)) ?? null;
    const next = modifier === null ? null : `${prefix}${modifier}`;
    if (current === next) return false;

    const updated = classes.filter(className => !className.startsWith(prefix));
    if (next !== null) updated.push(next);
    view.className = updated.join(" ");
    return true;
}

/** Updates a shared MIO avatar while keeping its size and motion as reusable variants. */
export function updateMascotImage(
    image: MascotImageView,
    presentation: StreamMascotPresentation,
    size: MascotAvatarSize,
    decorative = false,
): void {
    image.src = presentation.src;
    image.alt = decorative ? "" : presentation.alt;
    image.className = `mio-avatar mio-avatar--${size} ${presentation.animationClass}`;
}

/** Renders the shared status badge used in dynamically-built diagnostics cards. */
function renderStatusBadge(label: string, tone: BadgeTone, fields: DynamicUiFieldOptions = {}): string {
    return `<span class="ui-badge ui-badge--${tone}"${renderToneField(fields.toneField)}><span class="ui-badge__dot" aria-hidden="true"></span><span class="ui-badge__label"${renderValueField(fields.valueField)}>${escapeHTML(label)}</span></span>`;
}

/** Renders a metric tile that pairs a readable label with the shared status badge. */
export function renderStatusMetricCard(label: string, status: string, tone: BadgeTone, fields: DynamicUiFieldOptions = {}): string {
    return `<div class="metric-card metric-card--status"><div class="metric-card__label">${escapeHTML(label)}</div>${renderStatusBadge(status, tone, fields)}</div>`;
}

/** Renders a tone-coded notice with escaped copy and a decorative shared icon. */
export function renderNotice(tone: NoticeTone, title: string, message: unknown, icon: IconName, fields: DynamicUiFieldOptions = {}): string {
    return `<div class="notice notice--${tone} diagnostic-notice"${renderToneField(fields.toneField)}><strong>${renderIcon(icon)} ${escapeHTML(title)}</strong><p${renderValueField(fields.valueField)}>${escapeHTML(message)}</p></div>`;
}

/** Renders a shared metric card with escaped content and a constrained semantic tone. */
export function renderMetricCard(label: string, value: unknown, tone: MetricTone = "neutral", fields: DynamicUiFieldOptions = {}): string {
    return `<div class="metric-card"><div class="metric-card__label">${escapeHTML(label)}</div><div class="metric-card__value metric-card__value--${tone}"${renderValueField(fields.valueField)}${renderToneField(fields.toneField)}>${escapeHTML(value)}</div></div>`;
}

/** Renders a diagnostics row with escaped text and constrained icon and tone values. */
export function renderMetricRow(
    label: string,
    value: unknown,
    icon: MetricRowIcon,
    tone: MetricRowTone = "neutral",
    fields: DynamicUiFieldOptions = {},
): string {
    const toneClass = tone === "error" ? " metric-card__value--error" : "";
    return `<div class="metric-row"><span class="metric-row__label">${renderIcon(icon)}<span>${escapeHTML(label)}</span></span><span class="metric-row__value${toneClass}"${renderValueField(fields.valueField)}${renderToneField(fields.toneField)}>${escapeHTML(value)}</span></div>`;
}

function renderValueField(field?: string): string {
    return field ? ` data-ui-field="${escapeHTML(field)}"` : "";
}

function renderToneField(field?: string): string {
    return field ? ` data-ui-tone-field="${escapeHTML(field)}"` : "";
}

function escapeHTML(value: unknown): string {
    const entities: Record<string, string> = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
    };
    return String(value ?? "").replace(/[&<>"']/g, (character) => entities[character]!);
}

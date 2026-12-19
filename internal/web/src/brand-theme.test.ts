import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { getStreamMascotPresentation, type StreamState } from "./dashboard-presentation.ts";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("./app.ts", import.meta.url), "utf8");

function themeBlock(pattern: RegExp): string {
    const match = html.match(pattern);
    if (!match?.[1]) throw new Error("expected a theme token block in the dashboard stylesheet");
    return match[1];
}

function token(block: string, name: string): string {
    const match = block.match(new RegExp(`--${name}:\\s*(#[\\da-fA-F]{6}|var\\(--([\\w-]+)\\));`));
    if (!match?.[1]) throw new Error(`expected --${name} to resolve to a six digit hex color`);
    if (match[1].startsWith("var(")) {
        if (!match[2]) throw new Error(`expected --${name} to reference a color token`);
        return token(block, match[2]);
    }
    return match[1].toLowerCase();
}

function cssRule(selector: string): string {
    const marker = `${selector} {`;
    const start = html.indexOf(marker);
    if (start < 0) throw new Error(`expected CSS rule ${selector}`);
    const end = html.indexOf("}", start + marker.length);
    if (end < 0) throw new Error(`expected closing brace for ${selector}`);
    return html.slice(start + marker.length, end);
}

function colorToken(rule: string, property: string): string {
    const match = rule.match(new RegExp(`(?:^|\\s|;)${property}:\\s*var\\(--([\\w-]+)\\)`));
    if (!match?.[1]) throw new Error(`expected ${property} to use a semantic color token`);
    return match[1];
}

function luminance(hex: string): number {
    const channels = hex.slice(1).match(/.{2}/g)!.map(channel => parseInt(channel, 16) / 255);
    const linear = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrastRatio(foreground: string, background: string): number {
    const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
    return (values[0]! + 0.05) / (values[1]! + 0.05);
}

const lightTheme = themeBlock(/:root\s*\{([^}]+)\}/);
const darkTheme = themeBlock(/@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]+)\}/);

test("dashboard tokens restore MIO blues and soft ocean surfaces", () => {
    assert.equal(token(lightTheme, "color-brand-accent"), "#5fa8d3");
    assert.equal(token(lightTheme, "color-brand-secondary"), "#3c7dc4");
    assert.equal(token(lightTheme, "color-brand-ink"), "#0f1a2b");
    assert.equal(token(lightTheme, "color-primary-light"), "#a7d3e8");
    assert.equal(token(lightTheme, "color-bg"), "#f0f7fc");
    assert.equal(token(lightTheme, "color-surface"), "#ffffff");
    assert.equal(token(darkTheme, "color-bg"), "#142b3b");
    assert.equal(token(darkTheme, "color-surface"), "#1d3748");
});

test("primary action text stays readable in light and dark mode", () => {
    const buttonRule = html.match(/\.button--primary\s*\{([^}]+)\}/);
    if (!buttonRule?.[1]) throw new Error("expected a primary button rule");
    assert.match(buttonRule[1], /background:\s*var\(--color-action-background\)/);
    assert.match(buttonRule[1], /color:\s*var\(--color-action-foreground\)/);
    const hoverRule = html.match(/\.button--primary:hover:not\(:disabled\)\s*\{([^}]+)\}/);
    if (!hoverRule?.[1]) throw new Error("expected a primary button hover rule");
    assert.match(hoverRule[1], /background:\s*var\(--color-action-hover-background\)/);
    const activeRule = html.match(/\.button--primary:active:not\(:disabled\)\s*\{([^}]+)\}/);
    if (!activeRule?.[1]) throw new Error("expected a primary button active rule");
    assert.match(activeRule[1], /background:\s*var\(--color-action-active-background\)/);

    for (const theme of [lightTheme, darkTheme]) {
        for (const [background, foreground] of [
            ["color-action-background", "color-action-foreground"],
            ["color-action-hover-background", "color-action-hover-foreground"],
            ["color-action-active-background", "color-action-active-foreground"],
        ]) {
            assert.ok(
                contrastRatio(token(theme, foreground!), token(theme, background!)) >= 4.5,
                `primary action foreground must have WCAG AA contrast against --${background}`,
            );
        }
        for (const background of ["color-brand-accent", "color-primary-light"]) {
            assert.ok(
                contrastRatio(token(theme, "color-brand-ink"), token(theme, background)) >= 4.5,
                `brand text must have WCAG AA contrast against --${background}`,
            );
        }
    }
});

// Contract: TC-WEB-07 (docs/testing/test-contracts.md).
test("status badge text meets WCAG AA contrast in light and dark modes", () => {
    const themes = [
        ["light", lightTheme],
        ["dark", darkTheme],
    ] as const;
    for (const tone of ["neutral", "success", "warning", "error", "info"] as const) {
        const rule = cssRule(`.ui-badge--${tone}`);
        const background = colorToken(rule, "background");
        const foreground = colorToken(rule, "color");

        for (const [themeName, theme] of themes) {
            const foregroundColor = token(theme, foreground);
            const backgroundColor = token(theme, background);
            const ratio = contrastRatio(foregroundColor, backgroundColor);
            assert.ok(
                ratio >= 4.5,
                `${tone} badge text in ${themeName} mode has ${ratio.toFixed(2)}:1 contrast (${foregroundColor} on ${backgroundColor})`,
            );
        }
    }
});

test("MIO stays in the header and viewer with accessible decorative companions", () => {
    assert.match(html, /<img[^>]*id="header-mio"[^>]*data-mio-pose="idle"[^>]*width="48" height="48"/);
    assert.match(html, /<img[^>]*id="stream-placeholder-mio"[^>]*data-mio-pose="idle"[^>]*width="200" height="200" alt="" aria-hidden="true"/);
    assert.match(html, /<img[^>]*id="stream-companion"[^>]*width="68" height="68" alt="" aria-hidden="true" hidden/);
    assert.doesNotMatch(html, /id="stream-status-mascot"/);
    assert.match(html, /MIO's ready when you are\./);
    assert.match(app, /MIO is warming things up/);
    assert.match(html, /id="page-description"/);
    assert.equal((html.match(/<h1\b/g) ?? []).length, 1);
});

test("the idle frame-rate tile gives a readable next step and a decorative sleeping MIO", () => {
    assert.match(html, /id="stat-fps-idle"/);
    assert.match(html, /Start the stream to see fps/);
    assert.match(html, /id="fps-idle-mio"[^>]*data-mio-pose="sleeping"[^>]*alt="" aria-hidden="true"/);
});

test("camera details are expanded on first load so key metrics stay visible", () => {
    const details = html.match(/<details class="overview-details" open>([\s\S]*?)<\/details>/);
    assert.ok(details?.[1], "expected the camera detail tiles to be visible by default");
    assert.match(details[1], /id="stat-resolution"/);
    assert.match(details[1], /id="stat-quality"/);
    assert.match(details[1], /id="stat-connections"/);
    assert.match(details[1], /<div class="metric-card metric-card--wide">[\s\S]*id="stat-connections"/);
});

test("every state mascot pose is backed by a bundled MIO asset", () => {
    const states: StreamState[] = ["ready", "connecting", "live", "reconnecting", "unavailable", "capacity"];
    for (const state of states) {
        const pose = getStreamMascotPresentation(state);
        const filename = pose.src.split("?")[0]!.replace("/static/mio/", "");
        assert.ok(existsSync(new URL(`../mio/${filename}`, import.meta.url)), `missing MIO pose ${filename}`);
    }
});

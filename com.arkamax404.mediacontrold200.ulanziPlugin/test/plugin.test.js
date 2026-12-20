import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { win32 as pathWin32 } from "node:path";
import test from "node:test";

import {
  ANIMATION_INTERVAL_MS,
  BRIDGE_ORIGIN,
  DEFAULT_AUDIO_DEVICE,
  DEFAULT_AUDIO_ICON_COLOR,
  DEFAULT_BADGE_COLOR,
  DEFAULT_NOW_PLAYING_SETTINGS,
  DEFAULT_PROGRESS_SETTINGS,
  DEFAULT_LARGEITEM_SETTINGS,
  SpotifyGSMTCPlugin,
  actionFromEvent,
  artworkDataUri,
  artworkTileDataUri,
  centeredTextPlacement,
  escapeXml,
  extrapolatePosition,
  formatProgressTime,
  formatRemaining,
  loadBridgeToken,
  nextProgressMode,
  normalizeArtworkBundle,
  normalizeAudioDevice,
  normalizeAudioDevices,
  normalizeAudioIconColor,
  normalizeBadgeColor,
  normalizeNowPlayingSettings,
  normalizeSecondaryAction,
  normalizeBridgeState,
  normalizeProgressSettings,
  normalizeLargeItemSettings,
  progressTextLayout,
  renderProgressSvg,
  renderLargeItemSvg,
  renderAudioIconSvg,
  renderArtworkTileSvg,
  renderMuteToggleSvg,
  renderNowPlayingArtworkSvg,
  renderTransportIconSvg,
  svgDataUri,
} from "../src/plugin.js";
import {
  DEFAULT_AUDIO_DEVICE as INSPECTOR_DEFAULT_AUDIO_DEVICE,
  DEFAULT_AUDIO_ICON_COLOR as INSPECTOR_DEFAULT_AUDIO_ICON_COLOR,
  DEFAULT_AUDIO_TARGET,
  normalizeAudioDevice as normalizeInspectorAudioDevice,
  normalizeAudioDevices as normalizeInspectorAudioDevices,
  normalizeAudioIconColor as normalizeInspectorAudioIconColor,
  normalizeAudioSources,
  normalizeAudioTarget,
} from "../property-inspector/mute/inspector.js";
import { DEFAULT_ICON_COLOR, normalizeIconColor } from "../property-inspector/shared/icon-color.js";
import {
  NOW_PLAYING_DEFAULTS,
  normalizeNowPlayingSettings as normalizeNowPlayingInspectorSettings,
} from "../property-inspector/nowplaying/inspector.js";
import {
  DEFAULT_BADGE_COLOR as INSPECTOR_DEFAULT_BADGE_COLOR,
  normalizeTileSettings,
} from "../property-inspector/artwork-tile/inspector.js";
import {
  normalizeInspectorSettings,
  serializeInspectorSettings,
} from "../property-inspector/progress/inspector.js";
import {
  LARGEITEM_DEFAULTS,
  normalizeLargeItemSettings as normalizeLargeItemInspectorSettings,
} from "../property-inspector/largeitem/inspector.js";
import { normalizeSetupStatus, startInspector as startSetupInspector } from "../property-inspector/setup/inspector.js";

const PNG_ARTWORK = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8Dwn6HhvwMAELoDvkeWIKAAAAAASUVORK5CYII=";
const GRAYSCALE_ARTWORK = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP08fH5LyMj4wgADIYCeqb1R30AAAAASUVORK5CYII=";
const MOSAIC_TILES = Object.freeze([
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNg+M9wAgADygHI/iVYRQAAAABJRU5ErkJggg==",
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPjfAAACgwGAQ7v4AwAAAABJRU5ErkJggg==",
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4/5/BAQAHPgI/KNNAygAAAABJRU5ErkJggg==",
]);
const MOSAIC_ACTIONS = Object.freeze([
  "artwork-top-left", "artwork-top-right", "artwork-bottom-left", "artwork-bottom-right",
]);
const ARTWORK_ID_A = "a".repeat(64);
const ARTWORK_ID_B = "b".repeat(64);
const TOKEN = "A".repeat(43);
const TOKEN_B = "B".repeat(43);
const INSTANCE_ID = "123e4567-e89b-42d3-a456-426614174000";

function artworkBundle(id = ARTWORK_ID_A, overrides = {}) {
  return {
    id,
    color: PNG_ARTWORK,
    grayscale: GRAYSCALE_ARTWORK,
    tiles: MOSAIC_TILES,
    ...overrides,
  };
}

function createSdk() {
  const calls = [];
  const handlers = {};
  return {
    calls, handlers,
    onConnected(fn) { handlers.connected = fn; },
    onAdd(fn) { handlers.add = fn; },
    onRun(fn) { handlers.run = fn; },
    onClear(fn) { handlers.clear = fn; },
    onSetActive(fn) { handlers.setactive = fn; },
    onParamFromApp(fn) { handlers.paramfromapp = fn; },
    onParamFromPlugin(fn) { handlers.paramfromplugin = fn; },
    onDidReceiveSettings(fn) { handlers.settings = fn; },
    onSendToPlugin(fn) { handlers.sendtoplugin = fn; },
    onClose(fn) { handlers.close = fn; },
    setPathIcon(...args) { calls.push(["path", ...args]); },
    setBaseDataIcon(...args) { calls.push(["base64", ...args]); },
    setSettings(...args) { calls.push(["settings", ...args]); },
    sendToPropertyInspector(...args) { calls.push(["inspector", ...args]); },
  };
}

function response(payload, ok = true) {
  return { ok, async json() { return payload; } };
}

function state(overrides = {}) {
  return {
    available: true,
    revision: 4,
    is_playing: true,
    title: "Track",
    artist: "Artist",
    artwork_id: null,
    audio_available: true,
    volume_percent: 65,
    is_muted: false,
    audio_session_count: 1,
    audio_mixed: false,
    timeline_available: true,
    position_seconds: 30,
    duration_seconds: 180,
    playback_rate: 1,
    position_updated_at: "2026-08-23T12:00:00.000Z",
    updated_at: "2026-08-23T12:00:00.000Z",
    ...overrides,
  };
}

function health(overrides = {}) {
  return { service: "d200-gsmtc-bridge", api_major: 1, api_minor: 1,
    status: "ready", instance_id: INSTANCE_ID, ...overrides };
}

function createPlugin(options = {}) {
  const { fetchImpl = async () => response(state()), healthImpl = async () => response(health()),
    tokenLoader = () => TOKEN, ...rest } = options;
  return new SpotifyGSMTCPlugin({ ...rest, tokenLoader,
    fetchImpl: (url, init) => url.endsWith("/health") ? healthImpl(url, init) : fetchImpl(url, init) });
}

test("loads only a canonical injected token path and strict regular file", () => {
  const calls = [];
  const metadata = { size: 43, nlink: 1, dev: 2, ino: 3,
    isFile: () => true, isSymbolicLink: () => false };
  const fsImpl = {
    lstatSync(path) { calls.push(["lstat", path]); return metadata; },
    statSync(path) { calls.push(["stat", path]); return metadata; },
    readFileSync(path, options) { calls.push(["read", path, options]); return TOKEN; },
  };
  assert.equal(loadBridgeToken({ localAppData: "C:\\Users\\José Name\\Local Data",
    fsImpl, pathImpl: pathWin32 }), TOKEN);
  assert.equal(calls[0][1], "C:\\Users\\José Name\\Local Data\\GSMTCD200Controller\\config\\bridge-token");
  for (const root of ["relative", "C:/x/./y", "C:/x//y", "C:/x\\y", "C:\\x\\..\\y", "C:\\x\\\\y",
    "C:\\x\\", "C:\\x.\\y", "C:\\x \\y", "C:\\CON\\y", "C:\\com1.txt\\y",
    "\\\\server\\share", "\\\\?\\C:\\device"])
    assert.equal(loadBridgeToken({ localAppData: root, fsImpl, pathImpl: pathWin32 }), null);
  for (const changes of [{ size: 42 }, { nlink: 2 }, { isFile: () => false },
    { isSymbolicLink: () => true }, { dev: 9 }, { ino: 9 }]) {
    const changed = { ...metadata, ...changes };
    assert.equal(loadBridgeToken({ localAppData: "C:\\Valid\\Root",
      fsImpl: { ...fsImpl, lstatSync: () => changed }, pathImpl: pathWin32 }), null);
  }
  for (const value of ["", "A".repeat(42), "+".repeat(43), "é".repeat(43)])
    assert.equal(loadBridgeToken({ localAppData: "C:\\Valid\\Root",
      fsImpl: { ...fsImpl, readFileSync: () => value }, pathImpl: pathWin32 }), null);
  assert.equal(loadBridgeToken({ localAppData: "C:\\Valid\\Root",
    fsImpl: { ...fsImpl, lstatSync: () => { throw new Error("missing"); } }, pathImpl: pathWin32 }), null);
});

test("missing or invalid token renders setup required and sends zero requests", async () => {
  for (const loaded of [null, "invalid"]) {
    const sdk = createSdk(); let requests = 0;
    const plugin = new SpotifyGSMTCPlugin({ sdk, tokenLoader: () => loaded,
      fetchImpl: async () => { requests += 1; throw new Error("must not fetch"); } });
    plugin.contexts.set("next", "next"); await plugin.poll();
    assert.equal(await plugin.run({ context: "next" }), false); assert.equal(requests, 0);
    assert.deepEqual(sdk.calls.at(-1), ["path", "next", "./assets/offline.svg", "Companion setup required"]);
    assert.ok(!JSON.stringify(sdk.calls).includes(TOKEN));
  }
});

test("reloads created, rotated, and invalid replacement tokens without stale fallback", async () => {
  const loaded = [null, TOKEN, TOKEN_B, "invalid"]; const requests = [];
  const plugin = new SpotifyGSMTCPlugin({ sdk: createSdk(), tokenLoader: () => loaded.shift(),
    now: () => Date.parse("2026-08-23T12:00:01.000Z"), fetchImpl: async (url, init) => {
      requests.push([url, init.headers.Authorization]);
      return url.endsWith("/health") ? response(health()) : response(state());
    } });
  plugin.contexts.set("next", "next");
  await plugin.poll(); assert.equal(requests.length, 0);
  await plugin.poll(); await plugin.poll();
  assert.deepEqual(requests.map(([, auth]) => auth),
    [`Bearer ${TOKEN}`, `Bearer ${TOKEN}`, `Bearer ${TOKEN_B}`, `Bearer ${TOKEN_B}`]);
  plugin.artworkBundle = artworkBundle(); await plugin.poll();
  assert.equal(requests.length, 4); assert.equal(plugin.artworkBundle, null);
  assert.equal(plugin.lastState.reason, "configuration");
});

test("uses one token and instance snapshot from health through dependent request", async () => {
  let loaded = TOKEN; const requests = [];
  const plugin = new SpotifyGSMTCPlugin({ sdk: createSdk(), tokenLoader: () => loaded,
    now: () => Date.parse("2026-08-23T12:00:01.000Z"), fetchImpl: async (url, init) => {
      requests.push([url, init.headers]);
      if (url.endsWith("/health")) { loaded = TOKEN_B; return response(health()); }
      return response(state());
    } });
  plugin.contexts.set("next", "next"); await plugin.poll();
  assert.equal(requests[1][1].Authorization, `Bearer ${TOKEN}`);
  assert.equal(requests[1][1]["X-Companion-Instance"], INSTANCE_ID);
  await plugin.poll(); assert.equal(requests[2][1].Authorization, `Bearer ${TOKEN_B}`);
});

test("authenticates health state artwork and commands in strict order", async () => {
  const requests = []; const sdk = createSdk();
  const plugin = new SpotifyGSMTCPlugin({ sdk, tokenLoader: () => TOKEN,
    now: () => Date.parse("2026-08-23T12:00:01.000Z"), fetchImpl: async (url, init) => {
      requests.push([url, init]);
      if (url.endsWith("/health")) return response(health());
      if (url.endsWith("/state")) return response(state({ artwork_id: ARTWORK_ID_A }));
      if (url.includes("/artwork/")) return response(artworkBundle());
      return response({ ok: true });
    } });
  plugin.contexts.set("cover", {
    action: "nowplaying", active: true, settings: { showProgress: false },
  }); await plugin.poll();
  assert.deepEqual(requests.map(([url]) => url), [`${BRIDGE_ORIGIN}/health`, `${BRIDGE_ORIGIN}/state`,
    `${BRIDGE_ORIGIN}/artwork/${ARTWORK_ID_A}`]);
  plugin.contexts.set("next", "next"); await plugin.run({ context: "next" });
  assert.deepEqual(requests.slice(3, 5).map(([url]) => url),
    [`${BRIDGE_ORIGIN}/health`, `${BRIDGE_ORIGIN}/command/next`]);
  assert.ok(requests.every(([, init]) => init.headers.Authorization === `Bearer ${TOKEN}`));
  assert.equal(requests[4][1].headers["Content-Type"], "application/json");
  assert.equal(requests[4][1].headers["X-Companion-Instance"], INSTANCE_ID);
  assert.ok(!JSON.stringify(sdk.calls).includes(TOKEN));
});

test("reevaluates compatibility, clears stale artwork, and recovers", async () => {
  const sdk = createSdk(); const versions = [health(), health({ api_major: 2 }), health()];
  let healthIndex = 0; let stateCalls = 0;
  const plugin = new SpotifyGSMTCPlugin({ sdk, tokenLoader: () => TOKEN,
    now: () => Date.parse("2026-08-23T12:00:01.000Z"), fetchImpl: async (url) => {
      if (url.endsWith("/health")) return response(versions[healthIndex++]);
      if (url.endsWith("/state")) { stateCalls += 1; return response(state({ artwork_id: ARTWORK_ID_A })); }
      return response(artworkBundle());
    } });
  plugin.contexts.set("cover", {
    action: "nowplaying", active: true, settings: { showProgress: false },
  }); await plugin.poll();
  plugin.artworkBundle = normalizeArtworkBundle(artworkBundle(), ARTWORK_ID_A);
  await plugin.poll();
  assert.equal(plugin.lastState.reason, "incompatible"); assert.equal(plugin.artworkBundle, null);
  assert.deepEqual(sdk.calls.at(-1), ["path", "cover", "./assets/offline.svg", "Incompatible companion"]);
  await plugin.poll();
  assert.equal(plugin.lastState.online, true); assert.equal(stateCalls, 2);
});

test("fresh command health suppresses every unavailable or incompatible case", async () => {
  const cases = [[health({ api_major: 2 }), "incompatible"], [health({ api_minor: 0 }), "incompatible"], [health({ api_minor: -1 }), "unavailable"],
    [health({ service: "wrong" }), "unavailable"], [health({ api_major: 1.5 }), "unavailable"], [health({ api_minor: "0" }), "unavailable"],
    [health({ api_major: Number.MAX_SAFE_INTEGER }), "unavailable"], [health({ api_minor: 65536 }), "unavailable"],
    [health({ instance_id: "bad" }), "unavailable"], [health({ status: "starting" }), "unavailable"],
    [health({ status: "stopping" }), "unavailable"], [health({ status: "unknown" }), "unavailable"]];
  for (const [payload, reason] of cases) {
    const requests = []; const plugin = new SpotifyGSMTCPlugin({ sdk: createSdk(), tokenLoader: () => TOKEN,
      fetchImpl: async (url) => { requests.push(url); return response(payload); } });
    plugin.contexts.set("next", "next"); assert.equal(await plugin.run({ context: "next" }), false);
    assert.deepEqual(requests, [`${BRIDGE_ORIGIN}/health`]); assert.equal(plugin.lastState.reason, reason);
  }
  for (const failure of ["non-ok", "network"]) {
    const requests = []; const plugin = new SpotifyGSMTCPlugin({ sdk: createSdk(), tokenLoader: () => TOKEN,
      fetchImpl: async (url) => { requests.push(url); if (failure === "network") throw new Error();
        return response({}, false); } });
    plugin.contexts.set("next", "next"); assert.equal(await plugin.run({ context: "next" }), false);
    assert.deepEqual(requests, [`${BRIDGE_ORIGIN}/health`]); assert.equal(plugin.lastState.reason, "unavailable");
  }
});

test("maps all fourteen declared action suffixes in the approved namespace", () => {
  assert.equal(actionFromEvent({ uuid: "com.arkamax404.ulanzi.mediacontrol.nowplaying" }), "nowplaying");
  assert.equal(actionFromEvent({ uuid: "com.arkamax404.ulanzi.mediacontrol.largeitem-nowplaying" }), "largeitem-nowplaying");
  assert.equal(actionFromEvent({ uuid: "com.arkamax404.ulanzi.mediacontrol.previous" }), "previous");
  assert.equal(actionFromEvent({ uuid: "com.arkamax404.ulanzi.mediacontrol.toggle" }), "toggle");
  assert.equal(actionFromEvent({ uuid: "com.arkamax404.ulanzi.mediacontrol.next" }), "next");
  assert.equal(actionFromEvent({ uuid: "com.arkamax404.ulanzi.mediacontrol.volume-up" }), "volume-up");
  assert.equal(actionFromEvent({ uuid: "com.arkamax404.ulanzi.mediacontrol.volume-down" }), "volume-down");
  assert.equal(actionFromEvent({ uuid: "com.arkamax404.ulanzi.mediacontrol.mute-toggle" }), "mute-toggle");
  assert.equal(actionFromEvent({ uuid: "com.arkamax404.ulanzi.mediacontrol.progress" }), "progress");
  assert.equal(actionFromEvent({ uuid: "com.arkamax404.ulanzi.mediacontrol.setup-large-display" }), "setup-large-display");
  for (const action of MOSAIC_ACTIONS) {
    assert.equal(actionFromEvent({ uuid: `com.arkamax404.ulanzi.mediacontrol.${action}` }), action);
  }
  assert.equal(actionFromEvent({ uuid: "com.arkamax404.ulanzi.mediacontrol.volume" }), null);
});

test("normalizes media and audio availability independently", () => {
  const normalized = normalizeBridgeState(
    state({ available: false, audio_available: true, volume_percent: 65 }),
    Date.parse("2026-08-23T12:00:01.000Z"),
  );
  assert.equal(normalized.online, true);
  assert.equal(normalized.available, false);
  assert.equal(normalized.audioAvailable, true);
  assert.equal(normalized.volumePercent, 65);
});

test("normalizes timeline values and rejects non-finite data", () => {
  const now = Date.parse("2026-08-23T12:00:01.000Z");
  const valid = normalizeBridgeState(state(), now);
  assert.equal(valid.timelineAvailable, true);
  assert.equal(valid.positionSeconds, 30);
  const invalid = normalizeBridgeState(state({
    position_seconds: Number.NaN,
    duration_seconds: Number.POSITIVE_INFINITY,
    playback_rate: Number.NaN,
  }), now);
  assert.equal(invalid.timelineAvailable, false);
});

test("extrapolates playing rates, freezes pause, and clamps at duration", () => {
  const anchor = 1_000_000;
  const playing = {
    timelineAvailable: true, isPlaying: true, positionSeconds: 20,
    durationSeconds: 30, playbackRate: 2, positionUpdatedAt: anchor,
  };
  assert.equal(extrapolatePosition(playing, anchor + 3000), 26);
  assert.equal(extrapolatePosition(playing, anchor + 10000), 30);
  assert.equal(extrapolatePosition({ ...playing, isPlaying: false }, anchor + 10000), 20);
});

test("formats remaining time with ceil and hour support", () => {
  assert.equal(formatRemaining(0), "0:00");
  assert.equal(formatRemaining(0.01), "0:01");
  assert.equal(formatRemaining(65), "1:05");
  assert.equal(formatRemaining(3661), "1:01:01");
});

test("cycles progress modes and formats each mode with its rounding semantics", () => {
  assert.equal(nextProgressMode("remaining"), "elapsed");
  assert.equal(nextProgressMode("elapsed"), "total");
  assert.equal(nextProgressMode("total"), "remaining");
  assert.equal(nextProgressMode(undefined), "elapsed");

  assert.equal(formatProgressTime("remaining", 60.9, 3661.2), "1:00:01");
  assert.equal(formatProgressTime("elapsed", 60.9, 3661.2), "1:00");
  assert.equal(formatProgressTime("total", 60.9, 3661.2), "1:01:02");
  assert.equal(formatProgressTime("elapsed", 4000, 3661.2), "1:01:01");
  assert.equal(formatProgressTime("remaining", -1, 65), "1:05");
});

test("builds secure 196px circular SVG and data URI", () => {
  const svg = renderProgressSvg({
    progress: 0.5,
    text: "<&\"'>",
    settings: { ...DEFAULT_PROGRESS_SETTINGS, progressColor: "#ABCDEF" },
  });
  assert.match(svg, /width="196" height="196" viewBox="0 0 196 196"/);
  assert.match(svg, /stroke="#ABCDEF"/);
  assert.match(svg, /rotate\(-90 98 98\)/);
  assert.match(svg, /stroke-linecap="round"/);
  assert.ok(!svg.includes("<&"));
  assert.equal(escapeXml("<&\"'>"), "&lt;&amp;&quot;&apos;&gt;");
  const uri = svgDataUri(svg);
  assert.match(uri, /^data:image\/svg\+xml;base64,/);
  assert.equal(Buffer.from(uri.split(",")[1], "base64").toString("utf8"), svg);
});

test("sizes duration labels within the padded circle chord at default and max stroke", () => {
  const expectedSizes = {
    14: { "3:02": 42, "0:00": 42, "10:00": 42, "59:59": 42,
      "1:00:00": 32, "12:34:56": 28 },
    30: { "3:02": 42, "0:00": 42, "10:00": 36, "59:59": 36,
      "1:00:00": 28, "12:34:56": 24 },
  };

  for (const strokeWidth of [14, 30]) {
    for (const [text, expectedFontSize] of Object.entries(expectedSizes[strokeWidth])) {
      const layout = progressTextLayout(text, strokeWidth);
      assert.equal(layout.fontSize, expectedFontSize, `${text} at stroke ${strokeWidth}`);
      assert.ok(layout.renderedWidth <= layout.maxWidth, `${text} fits stroke ${strokeWidth}`);
      assert.equal(layout.constrained, false);
    }
  }
  assert.deepEqual(progressTextLayout("12:34:56", 99), progressTextLayout("12:34:56", 30));
});

test("uses deterministic production sizing and constrains impossible hour labels", () => {
  const first = renderProgressSvg({ text: "12:34:56", settings: { strokeWidth: 30 } });
  const second = renderProgressSvg({ text: "12:34:56", settings: { strokeWidth: 30 } });
  assert.equal(first, second);
  assert.match(first, /font-size="24"/);
  assert.ok(!first.includes("textLength="));

  const extreme = "123456789012345678901234567890:00:00";
  const layout = progressTextLayout(extreme, 30);
  const svg = renderProgressSvg({ text: extreme, settings: { strokeWidth: 30 } });
  assert.equal(layout.fontSize, 16);
  assert.equal(layout.constrained, true);
  assert.equal(layout.renderedWidth, layout.maxWidth);
  assert.match(svg, /font-size="16"[^>]*textLength="[\d.]+" lengthAdjust="spacingAndGlyphs"/);
});

test("centers progress labels with canvas alignment and measured glyph bounds", () => {
  const context = {
    measureText(text) {
      assert.ok(["3:02", "0:00", "12:34:56"].includes(text));
      return this.font.includes("28px")
        ? { actualBoundingBoxAscent: 21, actualBoundingBoxDescent: 6 }
        : { actualBoundingBoxAscent: 31, actualBoundingBoxDescent: 9 };
    },
  };

  for (const [text, fontSize, baseline] of [
    ["3:02", 42, 109], ["0:00", 42, 109], ["12:34:56", 28, 105.5],
  ]) {
    const svg = renderProgressSvg({ text, textContext: context });
    assert.match(svg, new RegExp(`<text x="98" y="${baseline}"[^>]*font-size="${fontSize}"`));
  }
  assert.equal(context.textAlign, "center");
  assert.equal(context.textBaseline, "alphabetic");
  assert.equal(context.font, "700 28px Arial, sans-serif");
});

test("uses a deterministic em-box baseline for production and unusable glyph bounds", () => {
  const productionSvg = renderProgressSvg({ text: "3:02" });
  assert.match(productionSvg, /<text x="98" y="110\.6"/);

  for (const metrics of [
    { width: 84 },
    { actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0 },
    { actualBoundingBoxAscent: -1, actualBoundingBoxDescent: 9 },
  ]) {
    const context = { measureText: () => metrics };
    assert.deepEqual(centeredTextPlacement(context, "0:00", 42), { x: 98, y: 110.6 });
  }
  assert.match(productionSvg, /text-anchor="middle"/);
  assert.ok(!productionSvg.includes("dominant-baseline"));
});

test("cycles progress contexts independently with immediate local-only renders", async () => {
  const sdk = createSdk();
  let requests = 0;
  const plugin = createPlugin({
    sdk,
    fetchImpl: async () => { requests += 1; throw new Error("unexpected request"); },
    now: () => 5000,
  });
  const settings = normalizeProgressSettings();
  plugin.contexts.set("one", { action: "progress", active: true, settings, mode: "remaining" });
  plugin.contexts.set("two", { action: "progress", active: true, settings, mode: "remaining" });
  plugin.lastState = { online: true, available: true, timelineAvailable: true,
    isPlaying: true, positionSeconds: 60.9, durationSeconds: 125.4,
    playbackRate: 1, positionUpdatedAt: 5000 };
  plugin.render("one", "progress", plugin.lastState, true);
  plugin.render("two", "progress", plugin.lastState, true);
  const seededRenders = sdk.calls.length;
  plugin.rendered.delete("one");
  plugin.render("one", "progress", plugin.lastState);
  assert.equal(sdk.calls.length, seededRenders, "normal advancing render is throttled");

  const renderedSvg = () => Buffer.from(
    sdk.calls.at(-1)[2].split(",")[1], "base64",
  ).toString("utf8");
  const arcs = [];
  for (const [mode, text] of [["elapsed", "1:00"], ["total", "2:06"], ["remaining", "1:05"]]) {
    const rendersBefore = sdk.calls.length;
    assert.equal(await plugin.run({ context: "one" }), true);
    assert.equal(plugin.entry("one").mode, mode);
    assert.equal(sdk.calls.length, rendersBefore + 1);
    const svg = renderedSvg();
    assert.match(svg, new RegExp(`>${text}</text>`));
    arcs.push(svg.match(/stroke-dasharray="([^"]+)"/)?.[1]);
  }
  assert.ok(arcs[0]);
  assert.deepEqual(arcs, [arcs[0], arcs[0], arcs[0]]);
  assert.equal(plugin.entry("two").mode, "remaining");
  assert.equal(await plugin.run({ context: "two" }), true);
  assert.equal(plugin.entry("two").mode, "elapsed");
  assert.equal(plugin.entry("one").mode, "remaining");
  assert.equal(requests, 0);
  assert.equal(sdk.calls.filter(([type]) => type === "settings").length, 0);
});

test("keeps total text stable while one-second animation advances the ring", () => {
  const sdk = createSdk();
  let clock = 5000;
  let nextId = 0;
  const timers = new Map();
  const plugin = createPlugin({
    sdk,
    now: () => clock,
    setIntervalImpl(fn, ms) { const id = ++nextId; timers.set(id, { fn, ms }); return id; },
    clearIntervalImpl(id) { timers.delete(id); },
  });
  plugin.contexts.set("progress", {
    action: "progress", active: true, settings: normalizeProgressSettings(), mode: "total",
  });
  plugin.lastState = { online: true, available: true, timelineAvailable: true,
    isPlaying: true, positionSeconds: 8, durationSeconds: 10,
    playbackRate: 1, positionUpdatedAt: clock };

  plugin.render("progress", "progress", plugin.lastState, true);
  const first = Buffer.from(sdk.calls.at(-1)[2].split(",")[1], "base64").toString("utf8");
  plugin.manageAnimation();
  assert.equal(timers.size, 1);
  const timerId = plugin.animationTimer;
  const timer = timers.get(timerId);
  assert.equal(timer.ms, ANIMATION_INTERVAL_MS);
  clock += ANIMATION_INTERVAL_MS;
  timer.fn();
  const second = Buffer.from(sdk.calls.at(-1)[2].split(",")[1], "base64").toString("utf8");

  assert.match(first, />0:10</);
  assert.match(second, />0:10</);
  assert.notEqual(
    first.match(/stroke-dasharray="([^"]+)"/)?.[1],
    second.match(/stroke-dasharray="([^"]+)"/)?.[1],
  );
  assert.equal(sdk.calls.length, 2);
  assert.equal(plugin.animationTimer, timerId);
  assert.equal(timers.size, 1);
  assert.equal(timers.get(timerId), timer);
  plugin.stop();
  assert.equal(timers.size, 0);
});

test("cycles mode without replacing offline or missing-timeline labels", async () => {
  const sdk = createSdk();
  const plugin = createPlugin({
    sdk,
    fetchImpl: async () => { throw new Error("unexpected request"); },
  });
  const settings = normalizeProgressSettings();
  plugin.contexts.set("progress", {
    action: "progress", active: true, settings, mode: "remaining",
  });
  plugin.lastState = { online: false };
  assert.equal(await plugin.run({ context: "progress" }), true);
  let svg = Buffer.from(sdk.calls.at(-1)[2].split(",")[1], "base64").toString("utf8");
  assert.match(svg, />Offline</);
  assert.equal(plugin.entry("progress").mode, "elapsed");

  plugin.lastState = { online: true, available: true, timelineAvailable: false };
  assert.equal(await plugin.run({ context: "progress" }), true);
  svg = Buffer.from(sdk.calls.at(-1)[2].split(",")[1], "base64").toString("utf8");
  assert.match(svg, />No timeline</);
  assert.equal(plugin.entry("progress").mode, "total");
});

test("initializes and recreates progress contexts in remaining mode", async () => {
  const sdk = createSdk();
  let nextId = 0;
  const plugin = createPlugin({
    sdk,
    fetchImpl: async () => ({ ok: true, async json() { return state({ is_playing: false }); } }),
    now: () => Date.parse("2026-08-23T12:00:01.000Z"),
    setIntervalImpl: () => ++nextId,
    clearIntervalImpl() {},
  });
  const event = {
    uuid: "com.arkamax404.ulanzi.mediacontrol.progress",
    context: "progress",
    param: DEFAULT_PROGRESS_SETTINGS,
  };
  plugin.add(event);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(plugin.entry("progress").mode, "remaining");
  plugin.entry("progress").mode = "total";
  plugin.clear({ param: [{ context: "progress" }] });
  assert.equal(plugin.entry("progress"), undefined);
  plugin.add(event);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(plugin.entry("progress").mode, "remaining");
  plugin.entry("progress").mode = "elapsed";
  plugin.stop();
  assert.equal(plugin.entry("progress"), undefined);
  plugin.add(event);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(plugin.entry("progress").mode, "remaining");
  assert.equal(sdk.calls.filter(([type]) => type === "settings").length, 0);
  plugin.stop();
});

test("uses one global animation timer, limits updates, deduplicates, and ends once", () => {
  const sdk = createSdk();
  let clock = 1_000_000;
  let nextId = 0;
  const timers = new Map();
  const cleared = [];
  const plugin = createPlugin({
    sdk,
    now: () => clock,
    setIntervalImpl(fn, ms) { const id = ++nextId; timers.set(id, { fn, ms }); return id; },
    clearIntervalImpl(id) { cleared.push(id); timers.delete(id); },
  });
  const settings = normalizeProgressSettings();
  plugin.contexts.set("one", { action: "progress", active: true, settings });
  plugin.contexts.set("two", { action: "progress", active: true, settings });
  plugin.lastState = {
    online: true, available: true, timelineAvailable: true, isPlaying: true,
    positionSeconds: 8, durationSeconds: 10, playbackRate: 1, positionUpdatedAt: clock,
  };
  plugin.manageAnimation();
  plugin.manageAnimation();
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].ms, ANIMATION_INTERVAL_MS);
  plugin.animationTick();
  const firstCount = sdk.calls.length;
  plugin.animationTick();
  assert.equal(sdk.calls.length, firstCount);
  clock += 1000;
  plugin.animationTick();
  assert.equal(sdk.calls.length, firstCount + 2);
  clock += 1000;
  plugin.animationTick();
  const endedCount = sdk.calls.length;
  plugin.animationTick();
  assert.equal(sdk.calls.length, endedCount);
  assert.equal(plugin.animationTimer, null);
  assert.equal(cleared.length, 1);
});

test("renders offline, missing timeline, pause, and end states clearly", () => {
  const sdk = createSdk();
  const plugin = createPlugin({ sdk, now: () => 5000 });
  const settings = normalizeProgressSettings();
  plugin.contexts.set("progress", { action: "progress", active: true, settings });
  const renderText = (stateValue) => {
    plugin.rendered.clear();
    plugin.render("progress", "progress", stateValue, true);
    const uri = sdk.calls.at(-1)[2];
    return Buffer.from(uri.split(",")[1], "base64").toString("utf8");
  };
  assert.match(renderText({ online: false }), />Offline</);
  assert.match(renderText({ online: true, available: true, timelineAvailable: false }), />No timeline</);
  assert.match(renderText({ online: true, available: true, timelineAvailable: true,
    isPlaying: false, positionSeconds: 4, durationSeconds: 10,
    playbackRate: 1, positionUpdatedAt: 0 }), />0:06</);
  assert.match(renderText({ online: true, available: true, timelineAvailable: true,
    isPlaying: true, positionSeconds: 10, durationSeconds: 10,
    playbackRate: 1, positionUpdatedAt: 5000 }), />0:00</);
});

test("setactive, clear, close, and stop clean contexts and global timers", () => {
  const sdk = createSdk();
  let nextId = 0;
  const timers = new Set();
  const plugin = createPlugin({
    sdk,
    now: () => 1000,
    setIntervalImpl() { const id = ++nextId; timers.add(id); return id; },
    clearIntervalImpl(id) { timers.delete(id); },
  });
  plugin.connect();
  plugin.contexts.set("progress", {
    action: "progress", active: true, settings: normalizeProgressSettings(),
  });
  plugin.lastState = { online: true, available: true, timelineAvailable: true,
    isPlaying: true, positionSeconds: 1, durationSeconds: 10,
    playbackRate: 1, positionUpdatedAt: 1000 };
  plugin.startPolling();
  plugin.manageAnimation();
  assert.equal(timers.size, 2);
  sdk.handlers.setactive({ context: "progress", active: false });
  assert.equal(plugin.entry("progress").active, false);
  assert.equal(timers.size, 1);
  sdk.handlers.setactive({ context: "progress", active: true });
  assert.equal(timers.size, 2);
  sdk.handlers.clear({ param: [{ context: "progress" }] });
  assert.equal(plugin.contexts.size, 0);
  assert.equal(timers.size, 0);
  sdk.handlers.close();
  plugin.stop();
  assert.equal(timers.size, 0);
});

test("normalizes and persists progress settings once with immediate render", async () => {
  const sdk = createSdk();
  let nextId = 0;
  const plugin = createPlugin({
    sdk,
    fetchImpl: async () => ({ ok: true, async json() { return state(); } }),
    now: () => Date.parse("2026-08-23T12:00:01.000Z"),
    setIntervalImpl() { return ++nextId; },
    clearIntervalImpl() {},
  });
  plugin.connect();
  sdk.handlers.add({
    uuid: "com.arkamax404.ulanzi.mediacontrol.progress",
    context: "progress",
    param: { progressColor: "javascript:bad", strokeWidth: 99 },
  });
  await new Promise((resolve) => setImmediate(resolve));
  const initialWrites = sdk.calls.filter(([type]) => type === "settings");
  assert.equal(initialWrites.length, 1);
  assert.deepEqual(initialWrites[0][2], "progress");
  assert.deepEqual(initialWrites[0][1], { ...DEFAULT_PROGRESS_SETTINGS, strokeWidth: 30 });
  const rendersBefore = sdk.calls.filter(([type]) => type === "base64").length;
  sdk.handlers.paramfromplugin({
    context: "progress",
    param: { ...DEFAULT_PROGRESS_SETTINGS, progressColor: "#abcdef", strokeWidth: "8" },
  });
  assert.equal(sdk.calls.filter(([type]) => type === "settings").length, 2);
  assert.equal(sdk.calls.filter(([type]) => type === "base64").length, rendersBefore + 1);
  assert.equal(plugin.entry("progress").settings.progressColor, "#ABCDEF");
  plugin.stop();
});

test("inspector normalization and serialization match plugin settings", () => {
  assert.deepEqual(normalizeInspectorSettings({}), DEFAULT_PROGRESS_SETTINGS);
  assert.deepEqual(serializeInspectorSettings({
    progressColor: "#000000", progressColorHex: "#abcdef",
    trackColorHex: "bad", textColor: "#123456", backgroundColor: "#654321",
    strokeWidth: "5.6",
  }), {
    progressColor: "#ABCDEF", trackColor: "#333333", textColor: "#123456",
    backgroundColor: "#654321", strokeWidth: 6,
  });
  assert.deepEqual(normalizeProgressSettings({ strokeWidth: Number.NaN }), DEFAULT_PROGRESS_SETTINGS);
});

test("composes artwork with playback badge and optional progress", () => {
  const sdk = createSdk();
  const now = Date.parse("2026-08-23T12:00:15.000Z");
  const plugin = createPlugin({ sdk, now: () => now });
  plugin.contexts.set("cover", {
    action: "nowplaying", active: true,
    settings: { showProgress: true, accentColor: "#ABCDEF" },
  });
  plugin.artworkBundle = normalizeArtworkBundle(artworkBundle(), ARTWORK_ID_A);
  const thumbnail = PNG_ARTWORK;
  const current = {
    available: true, revision: 9, isPlaying: true, artworkId: ARTWORK_ID_A,
    timelineAvailable: true, positionSeconds: 45, durationSeconds: 180,
    playbackRate: 1, positionUpdatedAt: now,
    title: "Track", artist: "Artist",
  };
  plugin.render("cover", "nowplaying", current);
  plugin.render("cover", "nowplaying", current);
  plugin.render("cover", "nowplaying", { ...current, isPlaying: false });
  plugin.render("cover", "nowplaying", current);

  assert.equal(plugin.artworkBundle.color, thumbnail, "the validated bundle remains untouched");
  assert.deepEqual(sdk.calls[0], ["base64", "cover", svgDataUri(
    renderNowPlayingArtworkSvg(thumbnail, true, 0.25, true, "#ABCDEF"),
  ), "Track\nArtist"]);
  assert.deepEqual(sdk.calls[1], ["base64", "cover", svgDataUri(
    renderNowPlayingArtworkSvg(GRAYSCALE_ARTWORK, false, 0.25, true, "#ABCDEF"),
  ), "Track\nArtist"]);
  assert.deepEqual(sdk.calls[2], sdk.calls[0]);
  const svg = Buffer.from(sdk.calls[0][2].split(",", 2)[1], "base64").toString("utf8");
  assert.match(svg, /<circle cx="168" cy="28" r="18" fill="#ABCDEF"\/>/);
  assert.equal((svg.match(/fill="#ABCDEF"/g) || []).length, 2);
  assert.match(svg, /fill="#121212" opacity="0\.72"/);
  assert.match(svg, /width="49\.000" height="7"/);

  assert.deepEqual(normalizeNowPlayingSettings({}), DEFAULT_NOW_PLAYING_SETTINGS);
  assert.deepEqual(normalizeNowPlayingInspectorSettings({}), NOW_PLAYING_DEFAULTS);
  assert.deepEqual(normalizeNowPlayingSettings({ showProgress: false }), {
    showProgress: false, accentColor: "#1DB954",
  });
  assert.deepEqual(normalizeNowPlayingSettings({ accentColor: "#abcdef" }), {
    showProgress: true, accentColor: "#ABCDEF",
  });
  assert.deepEqual(normalizeNowPlayingInspectorSettings({ accentColor: "#abcdef" }), {
    showProgress: true, accentColor: "#ABCDEF",
  });
  for (const invalid of [null, "green", "#123", "#12345678", 123456]) {
    assert.equal(normalizeNowPlayingSettings({ accentColor: invalid }).accentColor, "#1DB954");
    assert.equal(normalizeNowPlayingInspectorSettings({ accentColor: invalid }).accentColor,
      "#1DB954");
  }
  const inspectorHtml = readFileSync(new URL(
    "../property-inspector/nowplaying/inspector.html", import.meta.url,
  ), "utf8");
  assert.equal((inspectorHtml.match(/<input[^>]*type="color"/g) || []).length, 1);
  assert.match(inspectorHtml, /name="accentColor"[^>]*value="#1DB954"/);
  assert.match(inspectorHtml, /name="accentColorHex"[^>]*pattern="#\[0-9A-Fa-f\]\{6\}"/);
  assert.equal(renderNowPlayingArtworkSvg(thumbnail, true, 0.25, false).includes('y="189"'), false);
  plugin.lastState = current;
  const rendersBeforeSettings = sdk.calls.filter(([kind]) => kind === "base64").length;
  plugin.receiveSettings({
    context: "cover", param: { showProgress: false, accentColor: "#123abc" },
  }, true);
  assert.deepEqual(sdk.calls.find(([kind]) => kind === "settings"), [
    "settings", { showProgress: false, accentColor: "#123ABC" }, "cover",
  ]);
  assert.equal(sdk.calls.filter(([kind]) => kind === "base64").length,
    rendersBeforeSettings + 1);
  const rerenderedSvg = Buffer.from(sdk.calls.at(-1)[2].split(",", 2)[1], "base64").toString("utf8");
  assert.match(rerenderedSvg, /fill="#123ABC"/);
  assert.equal(rerenderedSvg.includes('y="189"'), false);
  plugin.stop();
});

test("accepts only canonical bounded PNG bridge artwork byte-for-byte", () => {
  assert.equal(artworkDataUri(PNG_ARTWORK), PNG_ARTWORK);
  assert.equal(artworkDataUri(GRAYSCALE_ARTWORK), GRAYSCALE_ARTWORK);
  assert.equal(artworkDataUri("data:image/png;base64,iVBORw0KGgo="), null);
  const corrupted = Buffer.from(PNG_ARTWORK.split(",")[1], "base64");
  corrupted[corrupted.length - 5] ^= 1;
  assert.equal(artworkDataUri(
    `data:image/png;base64,${corrupted.toString("base64")}`,
  ), null);
  const original = Buffer.from(PNG_ARTWORK.split(",")[1], "base64");
  const duplicateHeader = Buffer.concat([original.subarray(0, 33),
    original.subarray(8, 33), original.subarray(33)]);
  assert.equal(artworkDataUri(
    `data:image/png;base64,${duplicateHeader.toString("base64")}`,
  ), null);
});

test("rejects malformed or disguised artwork into the existing fallback", () => {
  const script = Buffer.from("<script>alert(1)</script>").toString("base64");
  const svg = Buffer.from("<svg><script/></svg>").toString("base64");
  const invalidArtwork = [
    "https://remote.invalid/cover.png",
    "javascript:alert(1)",
    `data:image/svg+xml;base64,${svg}`,
    `data:image/bmp;base64,${Buffer.from("BM").toString("base64")}`,
    `data:image/jpeg;base64,${Buffer.from([0xFF, 0xD8, 0xFF]).toString("base64")}`,
    `data:image/gif;base64,${Buffer.from("GIF89a", "ascii").toString("base64")}`,
    `data:image/webp;base64,${Buffer.from("RIFF0000WEBP", "ascii").toString("base64")}`,
    `data:image/PNG;base64,${PNG_ARTWORK.split(",")[1]}`,
    `data:image/png;charset=utf-8;base64,${PNG_ARTWORK.split(",")[1]}`,
    `data:image/png;base64, ${PNG_ARTWORK.split(",")[1]}`,
    "data:image/png;base64,",
    "data:image/png;base64,AB==",
    "data:image/png;base64,@@@@",
    'data:image/png;base64,iVBORw0KGgo=" onload="alert(1)',
    'data:image/png;base64,iVBORw0KGgo="><script>alert(1)</script>',
    `data:image/png;base64,${script}`,
    `data:image/jpeg;base64,${script}`,
    `data:image/gif;base64,${script}`,
    `data:image/webp;base64,${script}`,
    `data:image/png;base64,${"A".repeat(1_333_340)}`,
    `${PNG_ARTWORK}trailing`,
    `data:image/png;base64,${Buffer.from(
      Buffer.from(PNG_ARTWORK.split(",")[1], "base64").subarray(0, -1),
    ).toString("base64")}`,
  ];
  const sdk = createSdk();
  const plugin = createPlugin({ sdk });
  for (const [revision, thumbnail] of invalidArtwork.entries()) {
    assert.equal(artworkDataUri(thumbnail), null);
    plugin.render(`cover-${revision}`, "nowplaying", {
      online: true, available: true, revision, isPlaying: false,
      title: "Track", artist: "Artist", thumbnail,
    });
  }
  assert.equal(sdk.calls.length, invalidArtwork.length);
  assert.ok(sdk.calls.every(([type, , path, text]) => type === "path"
    && path === "./assets/music.svg" && text === "Track\nArtist"));
});

test("normalizes strict artwork IDs and atomic six-PNG bundles", () => {
  const now = Date.parse("2026-08-23T12:00:01.000Z");
  assert.equal(normalizeBridgeState(state({ artwork_id: ARTWORK_ID_A }), now).artworkId,
    ARTWORK_ID_A);
  for (const invalid of ["A".repeat(64), "a".repeat(63), `../${ARTWORK_ID_A}`]) {
    assert.equal(normalizeBridgeState(state({ artwork_id: invalid }), now).artworkId, null);
  }
  const valid = normalizeArtworkBundle(artworkBundle(), ARTWORK_ID_A);
  assert.equal(valid.color, PNG_ARTWORK);
  assert.equal(valid.grayscale, GRAYSCALE_ARTWORK);
  assert.deepEqual(valid.tiles, MOSAIC_TILES);
  assert.equal(normalizeArtworkBundle(artworkBundle(ARTWORK_ID_B), ARTWORK_ID_A), null);
  assert.equal(normalizeArtworkBundle(artworkBundle(ARTWORK_ID_A, {
    tiles: [...MOSAIC_TILES.slice(0, 3), "data:image/png;base64,iVBORw0KGgo="],
  }), ARTWORK_ID_A), null);
});

test("renders each direct color PNG tile in exact TL TR BL BR order", () => {
  const sdk = createSdk();
  const plugin = createPlugin({ sdk });
  plugin.artworkBundle = normalizeArtworkBundle(artworkBundle(), ARTWORK_ID_A);
  const current = {
    online: true, available: true, revision: 1, isPlaying: true, artworkId: ARTWORK_ID_A,
  };
  MOSAIC_ACTIONS.forEach((action, index) => {
    plugin.contexts.set(`tile-${index}`, action);
    plugin.render(`tile-${index}`, action, current);
  });
  assert.deepEqual(sdk.calls, MOSAIC_TILES.map((tile, index) => [
    "base64", `tile-${index}`, tile, "",
  ]));
  assert.ok(sdk.calls.every(([, , uri]) => uri.startsWith("data:image/png;base64,")));
  assert.ok(sdk.calls.every(([, , uri]) => !uri.startsWith("data:image/svg+xml")));
});

test("rejects a missing or one-invalid bundle atomically into local fallbacks", () => {
  for (const bundle of [null, normalizeArtworkBundle(artworkBundle(ARTWORK_ID_A, {
    tiles: [...MOSAIC_TILES.slice(0, 3), "data:image/png;base64,iVBORw0KGgo="],
  }), ARTWORK_ID_A)]) {
    const sdk = createSdk();
    const plugin = createPlugin({ sdk });
    plugin.artworkBundle = bundle;
    const current = { online: true, available: true, artworkId: ARTWORK_ID_A };
    MOSAIC_ACTIONS.forEach((action, index) => plugin.render(`tile-${index}`, action, current));
    assert.deepEqual(sdk.calls.map(([type, , path]) => [type, path]), [
      ["path", "./assets/artwork-top-left.svg"],
      ["path", "./assets/artwork-top-right.svg"],
      ["path", "./assets/artwork-bottom-left.svg"],
      ["path", "./assets/artwork-bottom-right.svg"],
    ]);
  }
});

test("mosaic presses are inert and pause does not alter or rerender color tiles", async () => {
  const sdk = createSdk();
  let requests = 0;
  const plugin = createPlugin({
    sdk,
    fetchImpl: async () => { requests += 1; throw new Error("unexpected request"); },
  });
  plugin.artworkBundle = normalizeArtworkBundle(artworkBundle(), ARTWORK_ID_A);
  const playing = { online: true, available: true, revision: 1, isPlaying: true,
    artworkId: ARTWORK_ID_A };
  for (const [index, action] of MOSAIC_ACTIONS.entries()) {
    const context = `tile-${index}`;
    plugin.contexts.set(context, action);
    plugin.render(context, action, playing);
  }
  const before = structuredClone(sdk.calls);
  for (const [index, action] of MOSAIC_ACTIONS.entries()) {
    assert.equal(await plugin.run({
      context: `tile-${index}`,
      uuid: `com.arkamax404.ulanzi.mediacontrol.${action}`,
    }), false);
    plugin.render(`tile-${index}`, action, { ...playing, revision: 2, isPlaying: false });
  }
  assert.equal(requests, 0);
  assert.deepEqual(sdk.calls, before);
  assert.equal(sdk.calls.filter(([type]) => type === "settings").length, 0);
});

test("uses one quiet offline fallback and recovers", async () => {
  const sdk = createSdk();
  let fail = true;
  const plugin = createPlugin({
    sdk,
    fetchImpl: async (url) => {
      if (fail) throw new Error("offline");
      return url.endsWith("/state")
        ? response(state({ artwork_id: ARTWORK_ID_A }))
        : response(artworkBundle());
    },
    now: () => Date.parse("2026-08-23T12:00:01.000Z"),
  });
  plugin.contexts.set("cover", {
    action: "nowplaying", active: true, settings: { showProgress: false },
  });
  await plugin.poll();
  await plugin.poll();
  assert.deepEqual(sdk.calls, [["path", "cover", "./assets/offline.svg", "Offline"]]);
  fail = false;
  await plugin.poll();
  assert.equal(sdk.calls.at(-1)[0], "base64");
});

test("fetches one shared bundle per artwork ID and skips it on unchanged polls", async () => {
  const sdk = createSdk();
  const requests = [];
  const plugin = createPlugin({
    sdk,
    fetchImpl: async (url) => {
      requests.push(url);
      return url.endsWith("/state")
        ? response(state({ artwork_id: ARTWORK_ID_A }))
        : response(artworkBundle());
    },
    now: () => Date.parse("2026-08-23T12:00:01.000Z"),
  });
  plugin.contexts.set("cover", {
    action: "nowplaying", active: true, settings: { showProgress: false },
  });
  MOSAIC_ACTIONS.forEach((action, index) => plugin.contexts.set(`tile-${index}`, action));
  await plugin.poll();
  await plugin.poll();
  assert.deepEqual(requests, [
    `${BRIDGE_ORIGIN}/state`,
    `${BRIDGE_ORIGIN}/artwork/${ARTWORK_ID_A}`,
    `${BRIDGE_ORIGIN}/state`,
  ]);
  assert.equal(plugin.artworkBundle.id, ARTWORK_ID_A);
  const displays = sdk.calls.filter(([type]) => ["base64", "path"].includes(type));
  assert.deepEqual(displays.slice(-5).map(([type]) => type), Array(5).fill("base64"));
});

test("bundle failure falls back atomically and retries on the next poll", async () => {
  const sdk = createSdk();
  let bundleAttempts = 0;
  const plugin = createPlugin({
    sdk,
    fetchImpl: async (url) => {
      if (url.endsWith("/state")) return response(state({ artwork_id: ARTWORK_ID_A }));
      bundleAttempts += 1;
      return bundleAttempts === 1 ? response({}, false) : response(artworkBundle());
    },
    now: () => Date.parse("2026-08-23T12:00:01.000Z"),
  });
  plugin.contexts.set("cover", {
    action: "nowplaying", active: true, settings: { showProgress: false },
  });
  MOSAIC_ACTIONS.forEach((action, index) => plugin.contexts.set(`tile-${index}`, action));
  await plugin.poll();
  assert.equal(plugin.artworkBundle, null);
  assert.deepEqual(sdk.calls.slice(-5).map(([type]) => type), Array(5).fill("path"));
  await plugin.poll();
  assert.equal(bundleAttempts, 2);
  assert.equal(plugin.artworkBundle.id, ARTWORK_ID_A);
  assert.deepEqual(sdk.calls.slice(-5).map(([type]) => type), Array(5).fill("base64"));
});

test("ID changes clear old artwork before fetch and stale responses cannot install", async () => {
  const sdk = createSdk();
  let releaseBundle;
  const pendingBundle = new Promise((resolve) => { releaseBundle = resolve; });
  const plugin = createPlugin({
    sdk,
    fetchImpl: async (url) => {
      if (url.endsWith("/state")) return response(state({ artwork_id: ARTWORK_ID_B }));
      await pendingBundle;
      return response(artworkBundle(ARTWORK_ID_B));
    },
    now: () => Date.parse("2026-08-23T12:00:01.000Z"),
  });
  plugin.contexts.set("cover", {
    action: "nowplaying", active: true, settings: { showProgress: false },
  });
  plugin.lastState = normalizeBridgeState(
    state({ artwork_id: ARTWORK_ID_A }), Date.parse("2026-08-23T12:00:01.000Z"),
  );
  plugin.artworkBundle = normalizeArtworkBundle(artworkBundle(), ARTWORK_ID_A);
  const polling = plugin.poll();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(plugin.lastState.artworkId, ARTWORK_ID_B);
  assert.equal(plugin.artworkBundle, null);
  assert.deepEqual(sdk.calls.at(-1), ["path", "cover", "./assets/music.svg", "Track\nArtist"]);
  releaseBundle();
  await polling;
  assert.equal(plugin.artworkBundle.id, ARTWORK_ID_B);

  let releaseStale;
  const staleGate = new Promise((resolve) => { releaseStale = resolve; });
  plugin.fetchImpl = async () => { await staleGate; return response(artworkBundle()); };
  plugin.lastState = { ...plugin.lastState, artworkId: ARTWORK_ID_A };
  plugin.artworkBundle = null;
  const stale = plugin.fetchArtwork(ARTWORK_ID_A);
  plugin.lastState = { ...plugin.lastState, artworkId: ARTWORK_ID_B };
  releaseStale();
  assert.equal(await stale, false);
  assert.equal(plugin.artworkBundle, null);
});

test("routes nowplaying and toggle through shared toggle flow and rerenders polled state", async () => {
  const sdk = createSdk();
  const requests = [];
  const plugin = createPlugin({
    sdk,
    fetchImpl: async (url, options) => {
      requests.push([url, options.method]);
      return response(state({
        is_playing: false, revision: 5, artwork_id: ARTWORK_ID_A,
      }));
    },
    now: () => Date.parse("2026-08-23T12:00:01.000Z"),
  });
  plugin.contexts.set("cover-key", {
    action: "nowplaying", active: true, settings: { showProgress: false },
  });
  plugin.contexts.set("toggle-key", "toggle");
  plugin.lastState = normalizeBridgeState(
    state({ artwork_id: ARTWORK_ID_A }), Date.parse("2026-08-23T12:00:01.000Z"),
  );
  plugin.artworkBundle = normalizeArtworkBundle(artworkBundle(), ARTWORK_ID_A);
  plugin.renderAll();
  await plugin.run({ context: "cover-key" });
  assert.equal(plugin.lastState.isPlaying, false);
  const pausedUri = sdk.calls.findLast(([type, context]) => (
    type === "base64" && context === "cover-key"
  ))[2];
  assert.equal(pausedUri, svgDataUri(renderNowPlayingArtworkSvg(
    GRAYSCALE_ARTWORK, false, 30 / 180, false,
  )));
  await plugin.run({ context: "toggle-key" });
  assert.deepEqual(requests, [
    [`${BRIDGE_ORIGIN}/command/toggle`, "POST"],
    [`${BRIDGE_ORIGIN}/state`, "GET"],
    [`${BRIDGE_ORIGIN}/command/toggle`, "POST"],
    [`${BRIDGE_ORIGIN}/state`, "GET"],
  ]);
  plugin.stop();
});

test("composes artwork badges in each outer corner with action and state glyphs", () => {
  const corners = [[22, 22], [174, 22], [22, 174], [174, 174]];
  MOSAIC_ACTIONS.forEach((tileAction, index) => {
    const svg = renderArtworkTileSvg(
      MOSAIC_TILES[index], tileAction, "next", false, false, "#abcdef",
    );
    const [cx, cy] = corners[index];
    assert.match(svg, new RegExp(`<circle cx="${cx}" cy="${cy}" r="18" fill="#ABCDEF"/>`));
    assert.match(svg, /fill="#FFFFFF"/);
  });
  const markers = new Map([
    ["previous", "M25 25h9v50h-9zm11 25 39-25v50z"],
    ["next", "m25 25 39 25-39 25zm41 0h9v50h-9z"],
    ["volume-up", "M78 40v20M68 50h20"],
    ["volume-down", "M68 50h20"],
    ["mute-toggle", "m64 39 22 22m0-22L64 61"],
  ]);
  for (const [secondaryAction, marker] of markers) {
    assert.ok(renderArtworkTileSvg(
      MOSAIC_TILES[0], MOSAIC_ACTIONS[0], secondaryAction,
    ).includes(marker), secondaryAction);
  }
  assert.match(renderArtworkTileSvg(MOSAIC_TILES[0], MOSAIC_ACTIONS[0], "toggle", true),
    /M29 24h15v52H29zm27 0h15v52H56z/);
  assert.match(renderArtworkTileSvg(MOSAIC_TILES[0], MOSAIC_ACTIONS[0], "toggle", false),
    /m34 24 45 26-45 26z/);
  assert.match(renderArtworkTileSvg(
    MOSAIC_TILES[0], MOSAIC_ACTIONS[0], "mute-toggle", false, true,
  ), /M61 37a19 19 0 0 1 0 26M72 27a33 33 0 0 1 0 46/);
  assert.equal(artworkTileDataUri(MOSAIC_TILES[0], MOSAIC_ACTIONS[0], "none"), MOSAIC_TILES[0]);
  assert.equal(renderArtworkTileSvg(MOSAIC_TILES[0], MOSAIC_ACTIONS[0], "none"), "");

  const sdk = createSdk();
  const plugin = createPlugin({ sdk });
  plugin.artworkBundle = normalizeArtworkBundle(artworkBundle(), ARTWORK_ID_A);
  plugin.contexts.set("missing-source", {
    action: MOSAIC_ACTIONS[0], active: true, secondaryAction: "mute-toggle",
    audioTarget: DEFAULT_AUDIO_TARGET, badgeColor: DEFAULT_BADGE_COLOR,
  });
  plugin.render("missing-source", MOSAIC_ACTIONS[0], {
    online: true, available: true, artworkId: ARTWORK_ID_A, isMuted: true,
    audioSources: [{ target: "system", isMuted: true }],
  });
  const missingSourceSvg = Buffer.from(
    sdk.calls.at(-1)[2].split(",")[1], "base64",
  ).toString("utf8");
  assert.match(missingSourceSvg, /m64 39 22 22m0-22L64 61/);
  assert.ok(!missingSourceSvg.includes("M61 37a19"));
});

test("normalizes badge settings and exposes color controls on all tile inspectors", () => {
  assert.equal(DEFAULT_BADGE_COLOR, "#1DB954");
  assert.equal(INSPECTOR_DEFAULT_BADGE_COLOR, DEFAULT_BADGE_COLOR);
  assert.equal(normalizeBadgeColor("#abcdef"), "#ABCDEF");
  for (const invalid of [null, "green", "#123", "#12345678", 123456]) {
    assert.equal(normalizeBadgeColor(invalid), DEFAULT_BADGE_COLOR);
  }
  assert.deepEqual(normalizeTileSettings({ badgeColor: "#abcdef" }), {
    secondaryAction: "none", audioTarget: DEFAULT_AUDIO_TARGET, badgeColor: "#ABCDEF",
  });
  for (const action of MOSAIC_ACTIONS) {
    const html = readFileSync(new URL(
      `../property-inspector/artwork-tile/${action.slice(8)}.html`, import.meta.url,
    ), "utf8");
    assert.match(html, /id="badge-color"[^>]*type="color"[^>]*value="#1DB954"/);
    assert.ok(html.includes('id="badge-color-hex"'));
    assert.ok(html.includes('pattern="#[0-9A-Fa-f]{6}"'));
  }
});

test("artwork tiles execute configured plugin actions without changing their image", async () => {
  assert.equal(normalizeSecondaryAction("toggle"), "toggle");
  assert.equal(normalizeSecondaryAction("open-url"), "none");
  assert.deepEqual(normalizeTileSettings({
    secondaryAction: "mute-toggle", audioTarget: "system",
    badgeColor: "#abcdef",
  }), { secondaryAction: "mute-toggle", audioTarget: "system", badgeColor: "#ABCDEF" });
  const sdk = createSdk();
  const requests = [];
  const plugin = createPlugin({
    sdk,
    fetchImpl: async (url, options) => {
      requests.push([url, options]);
      return response(state({ artwork_id: ARTWORK_ID_A }));
    },
    now: () => Date.parse("2026-08-23T12:00:01.000Z"),
  });
  plugin.contexts.set("tile", {
    action: "artwork-top-left", active: true,
    secondaryAction: "mute-toggle", audioTarget: "system", badgeColor: "#ABCDEF",
  });
  plugin.lastState = normalizeBridgeState(
    state({ artwork_id: ARTWORK_ID_A }), Date.parse("2026-08-23T12:00:01.000Z"),
  );
  plugin.artworkBundle = normalizeArtworkBundle(artworkBundle(), ARTWORK_ID_A);
  plugin.render("tile", "artwork-top-left", plugin.lastState);
  const before = structuredClone(sdk.calls.filter(([kind]) => ["path", "base64"].includes(kind)));
  assert.equal(await plugin.run({ context: "tile" }), true);
  const command = requests.find(([url]) => url.endsWith("/command/mute-toggle"));
  assert.equal(command[1].body, '{"audio_target":"system"}');
  assert.deepEqual(sdk.calls.filter(([kind]) => ["path", "base64"].includes(kind)), before,
    "secondary actions do not replace tile artwork");
  plugin.receiveSettings({
    context: "tile", param: {
      secondaryAction: "next", audioTarget: "bad", badgeColor: "#123456",
    },
  }, true);
  assert.deepEqual(sdk.calls.findLast(([kind]) => kind === "settings"), [
    "settings", {
      secondaryAction: "next", audioTarget: DEFAULT_AUDIO_TARGET, badgeColor: "#123456",
    }, "tile",
  ]);
  plugin.stop();
});

test("failed toggle commands preserve last state and rendered output", async () => {
  for (const [action, failure] of [
    ["nowplaying", "non-ok"], ["nowplaying", "exception"],
    ["toggle", "non-ok"], ["toggle", "exception"],
  ]) {
    const sdk = createSdk();
    const plugin = createPlugin({
      sdk,
      fetchImpl: async () => {
        if (failure === "exception") throw new Error("command unavailable");
        return { ok: false };
      },
    });
    plugin.contexts.set("control", action);
    plugin.lastState = {
      online: true, available: true, revision: 9, isPlaying: true,
      title: "Track", artist: "Artist", artworkId: ARTWORK_ID_A,
    };
    plugin.artworkBundle = normalizeArtworkBundle(artworkBundle(), ARTWORK_ID_A);
    plugin.renderAll();
    const previousState = plugin.lastState;
    const previousCalls = structuredClone(sdk.calls);

    const scenario = `${action} ${failure}`;
    assert.equal(await plugin.run({ context: "control" }), false, scenario);
    assert.equal(plugin.lastState, previousState, scenario);
    assert.deepEqual(sdk.calls, previousCalls, scenario);
  }
});

test("preserves unrelated transport command behavior", async () => {
  const requests = [];
  const plugin = createPlugin({
    sdk: createSdk(),
    fetchImpl: async (url, options) => {
      requests.push([url, options.method]);
      return { ok: true, async json() { return state(); } };
    },
    now: () => Date.parse("2026-08-23T12:00:01.000Z"),
  });
  for (const action of ["previous", "next"]) {
    plugin.contexts.clear();
    plugin.contexts.set(action, action);
    await plugin.run({ context: action });
  }
  assert.deepEqual(requests.filter(([, method]) => method === "POST"), [
    [`${BRIDGE_ORIGIN}/command/previous`, "POST"],
    [`${BRIDGE_ORIGIN}/command/next`, "POST"],
  ]);
});

test("targets every audio command at its fixed loopback endpoint", async () => {
  const requests = [];
  const plugin = createPlugin({
    sdk: createSdk(),
    fetchImpl: async (url, options) => {
      requests.push([url, options.method]);
      return { ok: true, async json() { return state(); } };
    },
    now: () => Date.parse("2026-08-23T12:00:01.000Z"),
  });
  for (const action of ["volume-up", "volume-down", "mute-toggle"]) {
    plugin.contexts.clear();
    plugin.contexts.set(action, action);
    await plugin.run({ context: action });
  }
  assert.deepEqual(requests.filter(([, method]) => method === "POST"), [
    [`${BRIDGE_ORIGIN}/command/volume-up`, "POST"],
    [`${BRIDGE_ORIGIN}/command/volume-down`, "POST"],
    [`${BRIDGE_ORIGIN}/command/mute-toggle`, "POST"],
  ]);
});

test("renders and persists per-button transport icon colors", () => {
  assert.equal(DEFAULT_ICON_COLOR, DEFAULT_AUDIO_ICON_COLOR);
  assert.equal(normalizeIconColor("#abcdef"), "#ABCDEF");
  assert.equal(normalizeIconColor("blue"), DEFAULT_ICON_COLOR);
  const sdk = createSdk();
  const plugin = createPlugin({ sdk });
  const available = { online: true, available: true, revision: 1, isPlaying: false };
  plugin.contexts.set("previous", { action: "previous", active: true, iconColor: "#ABCDEF" });
  plugin.contexts.set("toggle", { action: "toggle", active: true, iconColor: "#123456" });
  plugin.contexts.set("next", { action: "next", active: true, iconColor: DEFAULT_ICON_COLOR });
  plugin.render("previous", "previous", available);
  plugin.render("toggle", "toggle", available);
  plugin.render("toggle", "toggle", { ...available, revision: 2, isPlaying: true });
  plugin.render("next", "next", available);
  assert.deepEqual(sdk.calls, [
    ["base64", "previous", svgDataUri(renderTransportIconSvg("previous", false, "#ABCDEF")), "Previous"],
    ["base64", "toggle", svgDataUri(renderTransportIconSvg("toggle", false, "#123456")), "Play"],
    ["base64", "toggle", svgDataUri(renderTransportIconSvg("toggle", true, "#123456")), "Pause"],
    ["base64", "next", svgDataUri(renderTransportIconSvg("next")), "Next"],
  ]);
  plugin.receiveSettings({ context: "previous", param: { iconColor: "#fedcba" } }, true);
  assert.deepEqual(sdk.calls.find(([kind]) => kind === "settings"), [
    "settings", { iconColor: "#FEDCBA" }, "previous",
  ]);
});

test("renders and configures the large center action only for key 3_2", () => {
  const normalized = normalizeLargeItemSettings({
    showArtwork: false, pausedArtwork: "bad", backgroundColor: "#abcdef", fit: "cover",
  });
  assert.deepEqual(normalized, normalizeLargeItemInspectorSettings(normalized));
  assert.equal(normalized.backgroundColor, "#ABCDEF");
  assert.equal(normalized.pausedArtwork, DEFAULT_LARGEITEM_SETTINGS.pausedArtwork);
  assert.deepEqual(DEFAULT_LARGEITEM_SETTINGS, LARGEITEM_DEFAULTS);
  const svg = renderLargeItemSvg(normalizeBridgeState(state(), Date.parse("2026-08-23T12:00:01Z")), null,
    normalized, Date.parse("2026-08-23T12:00:01Z"));
  assert.match(svg, /^<svg[^>]*width="458" height="196" viewBox="0 0 458 196"/);
  assert.match(svg, />Track<\/text>/);
  assert.match(svg, /font-size="22"[^>]*>Artist<\/text>/);
  assert.match(svg, /<circle cx="430" cy="28"/);
  const offline = renderLargeItemSvg({ online: false, available: false, reason: "configuration" });
  assert.match(offline, />Setup required<\/text>/);
  assert.ok(!offline.includes('<circle cx="430"'));
  assert.doesNotThrow(() => Buffer.from(svgDataUri(svg).split(",")[1], "base64"));

  const sdk = createSdk();
  const plugin = createPlugin({ sdk });
  plugin.add({ uuid: "com.arkamax404.ulanzi.mediacontrol.largeitem-nowplaying",
    context: "action___1_1___wrong", param: {} });
  assert.equal(plugin.contexts.size, 0);
  plugin.add({ uuid: "com.arkamax404.ulanzi.mediacontrol.largeitem-nowplaying",
    context: "action___3_2___large", param: {} });
  assert.equal(plugin.entry("action___3_2___large").action, "largeitem-nowplaying");
  plugin.stop();
});

test("renders the setup probe without starting media polling", async () => {
  assert.deepEqual(normalizeSetupStatus({ status: "Failed", reason: " Not unique " }),
    { status: "Failed", reason: "Not unique", profileName: "" });
  assert.equal(normalizeSetupStatus({ status: "Restored" }).status, "Restored");
  assert.equal(normalizeSetupStatus({ status: "unknown" }).status, "Ready");
  const sdk = createSdk();
  let intervals = 0;
  const plugin = createPlugin({ sdk, setIntervalImpl: () => { intervals += 1; return 1; } });
  const context = "setup___1_1___30000000-0000-4000-8000-000000000000";
  plugin.add({ uuid: "com.arkamax404.ulanzi.mediacontrol.setup-large-display", context });
  assert.equal(intervals, 0);
  assert.deepEqual(sdk.calls.at(-1), ["path", context, "./assets/setup-large-display.svg", "Failed"]);
  assert.equal(await plugin.run({ context }), false);
  plugin.receiveInspectorMessage({ context, payload: { type: "requestSetupStatus" } });
  assert.deepEqual(sdk.calls.at(-1), ["inspector", {
    setupStatus: { status: "Failed", reason: "Use the packaged plugin to run this check" },
  }, context]);
  plugin.stop();
});

test("setup inspector consumes every settings channel and polls without leaking its timer", () => {
  const handlers = {};
  const calls = [];
  const operation = { value: "install", addEventListener(type, callback) { handlers[`operation-${type}`] = callback; } };
  const nodes = {
    "#status": { textContent: "", style: {} }, "#reason": { textContent: "" },
    "#profile": { textContent: "" }, "#operation": operation,
  };
  const windowHandlers = {};
  const documentRef = {
    querySelector(selector) { return nodes[selector]; },
    defaultView: { addEventListener(type, callback) { windowHandlers[type] = callback; } },
  };
  const sdk = {
    sendToPlugin(value) { calls.push(["request", value]); },
    sendParamFromPlugin(value) { calls.push(["param", value]); },
    onConnected(fn) { handlers.connected = fn; }, onAdd(fn) { handlers.add = fn; },
    onParamFromApp(fn) { handlers.app = fn; }, onParamFromPlugin(fn) { handlers.plugin = fn; },
    onDidReceiveSettings(fn) { handlers.settings = fn; },
    onSendToPropertyInspector(fn) { handlers.status = fn; }, connect() {},
  };
  let intervalCallback; const cleared = [];
  startSetupInspector(sdk, documentRef, {
    setIntervalImpl(fn, milliseconds) { intervalCallback = fn; assert.equal(milliseconds, 1000); return 7; },
    clearIntervalImpl(id) { cleared.push(id); },
  });
  handlers.plugin({ param: { operation: "repair" } }); assert.equal(operation.value, "repair");
  handlers.settings({ settings: { operation: "restore" } }); assert.equal(operation.value, "restore");
  handlers.app({ param: { operation: "install" } }); assert.equal(operation.value, "install");
  intervalCallback();
  assert.deepEqual(calls.at(-1), ["request", { type: "requestSetupStatus" }]);
  windowHandlers.beforeunload();
  assert.deepEqual(cleared, [7]);
});

test("normalizes mute sources and sends the selected target", async () => {
  assert.equal(INSPECTOR_DEFAULT_AUDIO_ICON_COLOR, DEFAULT_AUDIO_ICON_COLOR);
  assert.equal(normalizeInspectorAudioIconColor("#abcdef"), "#ABCDEF");
  assert.equal(normalizeInspectorAudioIconColor("red"), DEFAULT_AUDIO_ICON_COLOR);
  assert.equal(normalizeAudioIconColor("#abcdef"), "#ABCDEF");
  assert.equal(normalizeAudioIconColor("#abcd"), DEFAULT_AUDIO_ICON_COLOR);
  assert.equal(normalizeAudioTarget("process:SPOTIFY.EXE"), DEFAULT_AUDIO_TARGET);
  assert.equal(normalizeAudioTarget("process:bad/path.exe"), null);
  assert.equal(normalizeAudioTarget(`process:${"\u{1F3B5}".repeat(70)}.exe`),
    `process:${"\u{1F3B5}".repeat(70)}.exe`);
  assert.equal(normalizeAudioTarget(`process:${"\u{1F3B5}".repeat(129)}`), null);
  assert.deepEqual(normalizeAudioSources([
    { device: "dev-1", target: "system", label: "System volume" },
    { device: "dev-2", target: "system", label: "Headphones" },
    { device: "dev-1", target: "system", label: "Duplicate" },
    { target: "process:Browser.EXE", label: "Browser" },
    { target: "process:browser.exe", label: "Default-device duplicate" },
  ]), [
    { device: "dev-1", target: "system", label: "System volume" },
    { device: "dev-2", target: "system", label: "Headphones" },
    { device: "", target: "process:browser.exe", label: "Browser" },
  ]);

  const requests = [];
  const sdk = createSdk();
  const plugin = createPlugin({ sdk, fetchImpl: async (url, options) => {
    requests.push([url, options]);
    return response(state());
  }, now: () => Date.parse("2026-08-23T12:00:01.000Z") });
  plugin.add({ uuid: "com.arkamax404.ulanzi.mediacontrol.mute-toggle",
    context: "mute", param: { audioTarget: "system", iconColor: "#abcdef" } });
  plugin.receiveSettings({ context: "mute",
    param: { audioTarget: "system", iconColor: "#123456" } }, true);
  assert.deepEqual(sdk.calls.find(([kind]) => kind === "settings"), [
    "settings", { audioTarget: "system", audioDevice: "", iconColor: "#123456" }, "mute",
  ]);
  await plugin.run({ context: "mute" });

  const command = requests.find(([url]) => url.endsWith("/command/mute-toggle"));
  assert.equal(command[1].body, '{"audio_target":"system"}');
  plugin.contexts.set("volume", { action: "volume-up", active: true,
    settings: null, audioTarget: "process:browser.exe" });
  await plugin.run({ context: "volume" });
  const volumeCommand = requests.find(([url]) => url.endsWith("/command/volume-up"));
  assert.equal(volumeCommand[1].body, '{"audio_target":"process:browser.exe"}');
  plugin.stop();
});

test("normalizes opaque output device ids and device lists everywhere", () => {
  assert.equal(DEFAULT_AUDIO_DEVICE, "");
  assert.equal(INSPECTOR_DEFAULT_AUDIO_DEVICE, "");
  assert.equal(normalizeAudioDevice(null), "");
  assert.equal(normalizeAudioDevice(undefined), "");
  assert.equal(normalizeAudioDevice(""), "");
  assert.equal(normalizeAudioDevice("  dev-2  "), "dev-2");
  assert.equal(normalizeAudioDevice("x".repeat(256)), "x".repeat(256));
  for (const invalid of [42, {}, true, "   ", "a/b", "a\\b", "a\nb", "a\x00b",
    "x".repeat(257), ` ${"x".repeat(257)} `]) {
    assert.equal(normalizeAudioDevice(invalid), null);
    assert.equal(normalizeInspectorAudioDevice(invalid), null);
  }
  assert.equal(normalizeInspectorAudioDevice(" dev-2 "), "dev-2");

  assert.deepEqual(normalizeAudioDevices(null), []);
  assert.deepEqual(normalizeAudioDevices("nope"), []);
  assert.deepEqual(normalizeAudioDevices([
    { device: " dev-1 ", label: "  Speakers  ", is_default: true },
    { device: "dev-1", label: "Duplicate" },
    { device: "", label: "Empty" },
    { device: "bad/dev", label: "Invalid" },
    { device: "dev-2", label: "   " },
    { device: "dev-2", label: "Headphones" },
    { device: "dev-3", label: "y".repeat(60) },
  ]), [
    { device: "dev-1", label: "Speakers", isDefault: true },
    { device: "dev-2", label: "Headphones", isDefault: false },
    { device: "dev-3", label: "y".repeat(48), isDefault: false },
  ]);
  assert.equal(normalizeAudioDevices(Array.from({ length: 20 }, (_, index) => (
    { device: `dev-${index}`, label: `Device ${index}` }
  ))).length, 16);
  assert.deepEqual(normalizeInspectorAudioDevices([
    { device: "dev-1", label: "Speakers", is_default: true },
  ]), [{ device: "dev-1", label: "Speakers", isDefault: true }]);
});

test("keeps device scope through bridge and inspector sources", () => {
  const now = Date.parse("2026-08-23T12:00:01.000Z");
  const normalized = normalizeBridgeState(state({
    audio_devices: [{ device: "dev-1", label: "Speakers", is_default: true }],
    audio_sources: [
      { device: "dev-1", target: "system", label: "Speakers",
        volume_percent: 40, is_muted: true, mixed: false },
      { device: "dev-1", target: "system", label: "Duplicate",
        volume_percent: 1, is_muted: false, mixed: false },
      { device: "dev-2", target: "system", label: "Headphones",
        volume_percent: 70, is_muted: false, mixed: false },
      { target: "system", label: "Default device",
        volume_percent: 60, is_muted: false, mixed: false },
      { device: "bad/dev", target: "system", label: "Invalid device",
        volume_percent: 60, is_muted: false, mixed: false },
    ],
  }), now);
  assert.deepEqual(normalized.audioDevices, [
    { device: "dev-1", label: "Speakers", isDefault: true },
  ]);
  assert.deepEqual(normalized.audioSources.map(({ device, target, label, volumePercent,
    isMuted }) => ({ device, target, label, volumePercent, isMuted })), [
    { device: "dev-1", target: "system", label: "Speakers", volumePercent: 40, isMuted: true },
    { device: "dev-2", target: "system", label: "Headphones", volumePercent: 70, isMuted: false },
    { device: "", target: "system", label: "Default device", volumePercent: 60, isMuted: false },
  ]);
});

test("scopes audio commands to the selected output device and persists it", async () => {
  const requests = [];
  const sdk = createSdk();
  const plugin = createPlugin({ sdk, fetchImpl: async (url, options) => {
    requests.push([url, options]);
    return response(state());
  }, now: () => Date.parse("2026-08-23T12:00:01.000Z") });
  plugin.add({ uuid: "com.arkamax404.ulanzi.mediacontrol.volume-up", context: "volume",
    param: { audioTarget: "process:browser.exe", audioDevice: " dev-2 ",
      iconColor: "#abcdef" } });
  assert.equal(plugin.entry("volume").audioDevice, "dev-2");
  await plugin.run({ context: "volume" });
  assert.equal(requests.find(([url]) => url.endsWith("/command/volume-up"))[1].body,
    '{"audio_target":"process:browser.exe","audio_device":"dev-2"}');
  plugin.receiveSettings({ context: "volume", param: {
    audioTarget: "process:browser.exe", audioDevice: "dev-1", iconColor: "#abcdef",
  } }, true);
  assert.deepEqual(sdk.calls.findLast(([kind]) => kind === "settings"), [
    "settings", { audioTarget: "process:browser.exe", audioDevice: "dev-1",
      iconColor: "#ABCDEF" }, "volume",
  ]);
  await plugin.run({ context: "volume" });
  assert.equal(requests.findLast(([url]) => url.endsWith("/command/volume-up"))[1].body,
    '{"audio_target":"process:browser.exe","audio_device":"dev-1"}');
  plugin.receiveSettings({ context: "volume", param: {
    audioTarget: "process:browser.exe", audioDevice: "", iconColor: "#abcdef",
  } }, true);
  assert.equal(plugin.entry("volume").audioDevice, "");
  await plugin.run({ context: "volume" });
  assert.equal(requests.findLast(([url]) => url.endsWith("/command/volume-up"))[1].body,
    '{"audio_target":"process:browser.exe"}');
  plugin.stop();
});

test("publishes device lists and device-scoped sources to inspectors", async () => {
  const sdk = createSdk();
  const plugin = createPlugin({ sdk, fetchImpl: async () => response(state({
    audio_devices: [
      { device: "dev-1", label: "Speakers", is_default: true },
      { device: "dev-2", label: "Headphones", is_default: false },
    ],
    audio_sources: [
      { device: "dev-1", target: "system", label: "Speakers",
        volume_percent: 40, is_muted: false, mixed: false },
      { device: "dev-1", target: "process:browser.exe", label: "Browser",
        volume_percent: 55, is_muted: false, mixed: true },
      { device: "dev-2", target: "system", label: "Headphones",
        volume_percent: 75, is_muted: true, mixed: false },
    ],
  })), now: () => Date.parse("2026-08-23T12:00:01.000Z") });
  plugin.contexts.set("mute", { action: "mute-toggle", active: true, settings: null,
    audioTarget: "system", audioDevice: "", iconColor: DEFAULT_AUDIO_ICON_COLOR });
  plugin.contexts.set("tile", { action: "artwork-top-left", active: true,
    secondaryAction: "none", audioTarget: "system", audioDevice: "",
    badgeColor: DEFAULT_BADGE_COLOR });
  await plugin.poll();
  const payloads = sdk.calls.filter(([kind]) => kind === "inspector")
    .map(([, payload]) => payload);
  assert.equal(payloads.length, 2);
  const expected = {
    audioSources: [
      { device: "dev-1", target: "system", label: "Speakers" },
      { device: "dev-1", target: "process:browser.exe", label: "Browser" },
      { device: "dev-2", target: "system", label: "Headphones" },
    ],
    audioDevices: [
      { device: "dev-1", label: "Speakers", isDefault: true },
      { device: "dev-2", label: "Headphones", isDefault: false },
    ],
  };
  for (const payload of payloads) assert.deepEqual(payload, expected);
  plugin.stop();
});

test("renders audio state from the selected device with default-device fallback", () => {
  const sdk = createSdk();
  const plugin = createPlugin({ sdk });
  const current = {
    online: true, available: false, audioAvailable: true, revision: 1,
    audioDevices: [
      { device: "dev-1", label: "Speakers", isDefault: true },
      { device: "dev-2", label: "Headphones", isDefault: false },
    ],
    audioSources: [
      { device: "dev-1", target: "system", label: "Speakers",
        volumePercent: 40, isMuted: false, audioMixed: false },
      { device: "dev-2", target: "system", label: "Headphones",
        volumePercent: 75, isMuted: false, audioMixed: false },
    ],
  };
  plugin.contexts.set("default-key", { action: "volume-up", active: true, settings: null,
    audioTarget: "system", audioDevice: "", iconColor: DEFAULT_AUDIO_ICON_COLOR });
  plugin.contexts.set("device-key", { action: "volume-up", active: true, settings: null,
    audioTarget: "system", audioDevice: "dev-2", iconColor: DEFAULT_AUDIO_ICON_COLOR });
  plugin.render("default-key", "volume-up", current);
  plugin.render("device-key", "volume-up", current);
  assert.equal(sdk.calls[0][3], "40%");
  assert.equal(sdk.calls[1][3], "75%");

  plugin.contexts.set("gone-key", { action: "mute-toggle", active: true, settings: null,
    audioTarget: "system", audioDevice: "dev-3", iconColor: DEFAULT_AUDIO_ICON_COLOR });
  plugin.render("gone-key", "mute-toggle", { ...current, revision: 2 });
  assert.match(Buffer.from(sdk.calls.at(-1)[2].split(",", 2)[1], "base64").toString("utf8"),
    />No audio</);

  plugin.artworkBundle = normalizeArtworkBundle(artworkBundle(), ARTWORK_ID_A);
  const tileState = { ...current, revision: 3, available: true,
    artworkId: ARTWORK_ID_A, isPlaying: true,
    audioSources: [
      { device: "dev-1", target: "system", label: "Speakers",
        volumePercent: 40, isMuted: true, audioMixed: false },
      { device: "dev-2", target: "system", label: "Headphones",
        volumePercent: 75, isMuted: false, audioMixed: false },
    ] };
  plugin.contexts.set("tile-default", { action: "artwork-top-left", active: true,
    secondaryAction: "mute-toggle", audioTarget: "system", audioDevice: "",
    badgeColor: DEFAULT_BADGE_COLOR });
  plugin.contexts.set("tile-device", { action: "artwork-top-left", active: true,
    secondaryAction: "mute-toggle", audioTarget: "system", audioDevice: "dev-2",
    badgeColor: DEFAULT_BADGE_COLOR });
  plugin.render("tile-default", "artwork-top-left", tileState);
  plugin.render("tile-device", "artwork-top-left", tileState);
  const tileDefaultSvg = Buffer.from(
    sdk.calls.at(-2)[2].split(",")[1], "base64").toString("utf8");
  const tileDeviceSvg = Buffer.from(
    sdk.calls.at(-1)[2].split(",")[1], "base64").toString("utf8");
  assert.match(tileDefaultSvg, /M61 37a19 19 0 0 1 0 26M72 27a33 33 0 0 1 0 46/);
  assert.match(tileDeviceSvg, /m64 39 22 22m0-22L64 61/);
});

test("volume and mute inspectors expose an output device selector", () => {
  for (const name of ["volume-up", "volume-down", "mute"]) {
    const html = readFileSync(new URL(
      `../property-inspector/${name}/inspector.html`, import.meta.url,
    ), "utf8");
    assert.match(html, /<label for="audio-device">Output device<\/label>/);
    assert.match(html, /<select id="audio-device" name="audioDevice"[^>]*aria-describedby="device-hint"/);
    assert.ok(html.includes('<p id="device-hint" class="hint">'));
    assert.ok(html.indexOf('id="audio-device"') < html.indexOf('id="audio-target"'));
  }
});

test("renders volume, mute, mixed, no-audio, and offline states", () => {
  const sdk = createSdk();
  const plugin = createPlugin({ sdk });
  const audio = { online: true, available: false, audioAvailable: true,
    revision: 1, volumePercent: 65, isMuted: false, audioMixed: false };
  plugin.render("volume", "volume-up", audio);
  plugin.render("muted", "mute-toggle", { ...audio, revision: 2, isMuted: true });
  plugin.render("mixed", "volume-down", { ...audio, revision: 3, audioMixed: true });
  plugin.render("none", "volume-up", { ...audio, revision: 4, audioAvailable: false });
  plugin.render("offline", "mute-toggle", { ...audio, revision: 5, online: false });
  assert.deepEqual(sdk.calls, [
    ["base64", "volume", svgDataUri(renderAudioIconSvg("volume-up")), "65%"],
    ["base64", "muted", svgDataUri(renderMuteToggleSvg("Muted", true)), ""],
    ["base64", "mixed", svgDataUri(renderAudioIconSvg("volume-down")), "Mixed"],
    ["base64", "none", svgDataUri(renderAudioIconSvg("volume-up")), "No audio"],
    ["path", "offline", "./assets/offline.svg", "Offline"],
  ]);

  plugin.contexts.set("custom", { action: "volume-up", active: true,
    audioTarget: DEFAULT_AUDIO_TARGET, iconColor: "#ABCDEF" });
  plugin.render("custom", "volume-up", { ...audio, revision: 6 });
  const customSvg = Buffer.from(sdk.calls.at(-1)[2].split(",", 2)[1], "base64").toString("utf8");
  assert.match(customSvg, /fill="#ABCDEF"/);
  assert.match(customSvg, /stroke="#ABCDEF"/);
});

test("stale bridge state is rendered as unavailable", async () => {
  const sdk = createSdk();
  const plugin = createPlugin({
    sdk,
    fetchImpl: async () => ({ ok: true, async json() { return state({ updated_at: "2026-08-23T11:00:00.000Z" }); } }),
    now: () => Date.parse("2026-08-23T12:00:00.000Z"),
  });
  plugin.contexts.set("toggle-key", "toggle");
  await plugin.poll();
  assert.deepEqual(sdk.calls, [["path", "toggle-key", "./assets/offline.svg", "Offline"]]);
});

test("prefixes every local icon path passed to the SDK", () => {
  const sdk = createSdk();
  const plugin = createPlugin({ sdk });
  const available = {
    available: true, revision: 1, isPlaying: false,
    title: "Track", artist: "Artist", thumbnail: null,
  };

  plugin.render("offline", "nowplaying", { available: false, revision: 1 });
  plugin.render("music", "nowplaying", available);
  plugin.render("play", "toggle", available);
  plugin.render("pause", "toggle", { ...available, revision: 2, isPlaying: true });
  plugin.render("previous", "previous", available);
  plugin.render("next", "next", available);
  plugin.render("volume-up", "volume-up", { ...available, audioAvailable: true,
    volumePercent: 50, isMuted: false, audioMixed: false });
  plugin.render("volume-down", "volume-down", { ...available, audioAvailable: true,
    volumePercent: 50, isMuted: false, audioMixed: false });
  plugin.render("mute", "mute-toggle", { ...available, audioAvailable: true,
    volumePercent: 50, isMuted: false, audioMixed: false });
  plugin.render("unmute", "mute-toggle", { ...available, revision: 2,
    audioAvailable: true, volumePercent: 50, isMuted: true, audioMixed: false });

  const paths = sdk.calls.filter(([kind]) => kind === "path").map(([, , path]) => path);
  assert.deepEqual(paths, [
    "./assets/offline.svg",
    "./assets/music.svg",
  ]);
  assert.ok(paths.every((path) => path.startsWith("./")));
});

test("custom SVG icons declare SDK-sized intrinsic dimensions", () => {
  const icons = ["music", "play", "pause", "previous", "next", "offline",
    "volume-up", "volume-down", "mute", "unmute"];

  for (const icon of icons) {
    const svg = readFileSync(new URL(`../assets/${icon}.svg`, import.meta.url), "utf8");
    const root = svg.match(/^<svg\b[^>]*>/)?.[0];
    assert.ok(root, `${icon}.svg has an SVG root`);
    assert.match(root, /\bwidth="196"/);
    assert.match(root, /\bheight="196"/);
    assert.match(root, /\bviewBox="0 0 100 100"/);
  }
});

test("manifest declares approved identity, functional entrypoint, and unique action UUIDs", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.Author, "Santiago Pérez");
  assert.equal(manifest.Name, "Media Control for D200");
  assert.equal(manifest.Category, "Media Control for D200");
  assert.equal(manifest.UUID, "com.arkamax404.ulanzi.mediacontrol");
  assert.equal(manifest.CodePath, "src/app.js");
  assert.equal(manifest.Version, "1.8.0");
  const inspectors = Object.fromEntries(manifest.Actions.map((action) => [
    action.UUID.split(".").at(-1), action.PropertyInspectorPath,
  ]));
  assert.deepEqual({
    nowplaying: inspectors.nowplaying,
    previous: inspectors.previous,
    toggle: inspectors.toggle,
    next: inspectors.next,
  }, {
    nowplaying: "property-inspector/nowplaying/inspector.html",
    previous: "property-inspector/transport/previous.html",
    toggle: "property-inspector/transport/toggle.html",
    next: "property-inspector/transport/next.html",
  });
  const uuids = [manifest.UUID, ...manifest.Actions.map(({ UUID }) => UUID)];
  assert.equal(new Set(uuids).size, uuids.length);
  assert.deepEqual(manifest.Actions.map(({ UUID }) => UUID), [
    "nowplaying", "largeitem-nowplaying", "artwork-top-left", "artwork-top-right", "artwork-bottom-left",
    "artwork-bottom-right", "previous", "toggle", "next", "volume-up", "volume-down",
    "mute-toggle", "progress", "setup-large-display",
  ].map((suffix) => `${manifest.UUID}.${suffix}`));
  readFileSync(new URL(`../${manifest.CodePath}`, import.meta.url));
  const assetPaths = new Set([
    manifest.Icon,
    manifest.CategoryIcon,
    ...manifest.Actions.flatMap((action) => [
      action.Icon,
      ...action.States.map(({ Image }) => Image),
    ]),
  ]);
  for (const assetPath of assetPaths) readFileSync(new URL(`../${assetPath}`, import.meta.url));

  const mosaic = manifest.Actions.filter(({ UUID }) => MOSAIC_ACTIONS.some(
    (action) => UUID === `com.arkamax404.ulanzi.mediacontrol.${action}`,
  ));
  assert.deepEqual(mosaic.map(({ Name }) => Name), [
    "Artwork Top Left", "Artwork Top Right", "Artwork Bottom Left", "Artwork Bottom Right",
  ]);
  for (const [index, action] of mosaic.entries()) {
    assert.equal(action.Icon, `assets/${MOSAIC_ACTIONS[index]}.svg`);
    assert.equal(action.States[0].Image, action.Icon);
    const svg = readFileSync(new URL(`../${action.Icon}`, import.meta.url), "utf8");
    const root = svg.match(/^<svg\b[^>]*>/)?.[0];
    assert.match(root, /\bwidth="196"/);
    assert.match(root, /\bheight="196"/);
    assert.match(root, /\bviewBox="0 0 196 196"/);
    assert.ok(!/<script\b|\bon\w+\s*=|\b(?:href|src)\s*=/i.test(svg));
    assert.equal((svg.match(/#1DB954/g) || []).length, 1);
  }
});

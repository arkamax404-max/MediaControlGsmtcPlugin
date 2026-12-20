import * as nodeFs from "node:fs";
import nodePath from "node:path";

export const BRIDGE_ORIGIN = "http://127.0.0.1:43821";
export const API_MAJOR = 1;
export const MIN_API_MINOR = 1;
export const POLL_INTERVAL_MS = 1500;
export const ANIMATION_INTERVAL_MS = 1000;
export const STATE_MAX_AGE_MS = 15000;

export const DEFAULT_PROGRESS_SETTINGS = Object.freeze({
  progressColor: "#1DB954",
  trackColor: "#333333",
  textColor: "#FFFFFF",
  backgroundColor: "#000000",
  strokeWidth: 14,
});
export const DEFAULT_AUDIO_TARGET = "process:spotify.exe";
export const DEFAULT_AUDIO_ICON_COLOR = "#1DB954";
export const DEFAULT_BADGE_COLOR = "#1DB954";
export const DEFAULT_NOW_PLAYING_SETTINGS = Object.freeze({
  showProgress: true,
  accentColor: "#1DB954",
});

const ACTIONS = Object.freeze({
  nowplaying: { command: "toggle", icon: "./assets/music.svg" },
  "largeitem-nowplaying": { command: null, icon: "./assets/largeitem-nowplaying.svg" },
  "artwork-top-left": { command: null, icon: "./assets/artwork-top-left.svg", tile: 0,
    title: "Artwork Top Left" },
  "artwork-top-right": { command: null, icon: "./assets/artwork-top-right.svg", tile: 1,
    title: "Artwork Top Right" },
  "artwork-bottom-left": { command: null, icon: "./assets/artwork-bottom-left.svg", tile: 2,
    title: "Artwork Bottom Left" },
  "artwork-bottom-right": { command: null, icon: "./assets/artwork-bottom-right.svg", tile: 3,
    title: "Artwork Bottom Right" },
  previous: { command: "previous", icon: "./assets/previous.svg" },
  toggle: { command: "toggle", icon: "./assets/play.svg" },
  next: { command: "next", icon: "./assets/next.svg" },
  "volume-up": { command: "volume-up", icon: "./assets/volume-up.svg" },
  "volume-down": { command: "volume-down", icon: "./assets/volume-down.svg" },
  "mute-toggle": { command: "mute-toggle", icon: "./assets/mute.svg" },
  progress: { command: null, icon: "./assets/progress.svg" },
  "setup-large-display": { command: null, icon: "./assets/setup-large-display.svg" },
});

const isAudioAction = (action) => action === "mute-toggle" || action?.startsWith("volume-");
const isTransportAction = (action) => ["previous", "toggle", "next"].includes(action);
const isColorAction = (action) => isAudioAction(action) || isTransportAction(action);
const SECONDARY_ACTIONS = new Set([
  "none", "previous", "toggle", "next", "volume-up", "volume-down", "mute-toggle",
]);

const COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const ARTWORK_PATTERN = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/;
const ARTWORK_ID_PATTERN = /^[0-9a-f]{64}$/;
const MAX_ARTWORK_BYTES = 1_000_000;
const MAX_ARTWORK_BASE64_LENGTH = 4 * Math.ceil(MAX_ARTWORK_BYTES / 3);
const MAX_ARTWORK_PIXELS = 4_194_304;
const MAX_ARTWORK_DIMENSION = 4096;
const PROGRESS_MODES = Object.freeze(["remaining", "elapsed", "total"]);
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const LOCAL_ROOT_PATTERN = /^[A-Z]:\\[^\x00-\x1f\\/:*?"<>|]+(?:\\[^\x00-\x1f\\/:*?"<>|]+)*$/;
const INSTANCE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const WINDOWS_ALIAS_PATTERN = /^(?:con|prn|aux|nul|clock\$|com[1-9]|lpt[1-9])(?:\.|$)/i;
const compatibilitySnapshot = (classification, token = null, instanceId = null) => (
  Object.freeze({ classification, token, instanceId })
);
const CRC32_TABLE = Object.freeze(Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value >>> 1) ^ ((value & 1) ? 0xEDB88320 : 0);
  }
  return value >>> 0;
}));

export function actionFromEvent(event) {
  const uuid = String(event?.uuid || event?.action || "");
  const name = uuid.split(".").at(-1);
  return Object.hasOwn(ACTIONS, name) ? name : null;
}

export function loadBridgeToken({ localAppData, fsImpl = nodeFs,
  pathImpl = nodePath.win32 } = {}) {
  try {
    const segments = String(localAppData || "").slice(3).split("\\");
    if (!LOCAL_ROOT_PATTERN.test(localAppData) || segments.some((part) => (
      part === "." || part === ".." || /[. ]$/.test(part) || WINDOWS_ALIAS_PATTERN.test(part)
    ))) return null;
    const tokenPath = pathImpl.join(
      localAppData, "GSMTCD200Controller", "config", "bridge-token",
    );
    const before = fsImpl.lstatSync(tokenPath);
    if (!before.isFile() || before.isSymbolicLink() || before.size !== 43 || before.nlink !== 1) return null;
    const after = fsImpl.statSync(tokenPath);
    if (!after.isFile() || after.size !== 43 || after.nlink !== 1
      || before.dev !== after.dev || before.ino !== after.ino) return null;
    const token = fsImpl.readFileSync(tokenPath, { encoding: "utf8", flag: "r" });
    return Buffer.byteLength(token, "utf8") === 43 && TOKEN_PATTERN.test(token) ? token : null;
  } catch {
    return null;
  }
}

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function normalizeProgressSettings(raw = {}) {
  const color = (name) => COLOR_PATTERN.test(String(raw?.[name] || ""))
    ? String(raw[name]).toUpperCase()
    : DEFAULT_PROGRESS_SETTINGS[name];
  const width = Math.round(finiteNumber(raw?.strokeWidth, DEFAULT_PROGRESS_SETTINGS.strokeWidth));
  return {
    progressColor: color("progressColor"),
    trackColor: color("trackColor"),
    textColor: color("textColor"),
    backgroundColor: color("backgroundColor"),
    strokeWidth: Math.max(6, Math.min(30, width)),
  };
}

export function normalizeAudioTarget(value) {
  if (value === "system") return value;
  if (typeof value !== "string" || !value.startsWith("process:")) return null;
  const process = value.slice(8).trim().toLocaleLowerCase("en-US");
  if (!process || Array.from(process).length > 128 || /[\\/\x00-\x1f]/.test(process)) return null;
  return `process:${process}`;
}

export const DEFAULT_AUDIO_DEVICE = "";

export function normalizeAudioDevice(value) {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value !== "string") return null;
  const device = value.trim();
  if (!device || Array.from(device).length > 256 || /[\\/\x00-\x1f]/.test(device)) return null;
  return device;
}

export function normalizeAudioDevices(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  return raw.slice(0, 16).flatMap((item) => {
    const device = normalizeAudioDevice(item?.device);
    const label = String(item?.label || "").trim().slice(0, 48);
    if (!device || !label || seen.has(device)) return [];
    seen.add(device);
    return [{ device, label, isDefault: item.is_default === true }];
  });
}

export function normalizeSecondaryAction(value) {
  return SECONDARY_ACTIONS.has(value) ? value : "none";
}

export function normalizeAudioIconColor(value) {
  return COLOR_PATTERN.test(String(value || ""))
    ? String(value).toUpperCase() : DEFAULT_AUDIO_ICON_COLOR;
}

export function normalizeBadgeColor(value) {
  return COLOR_PATTERN.test(String(value || ""))
    ? String(value).toUpperCase() : DEFAULT_BADGE_COLOR;
}

export function normalizeNowPlayingSettings(raw = {}) {
  return {
    showProgress: typeof raw?.showProgress === "boolean" ? raw.showProgress : true,
    accentColor: typeof raw?.accentColor === "string" && COLOR_PATTERN.test(raw.accentColor)
      ? raw.accentColor.toUpperCase() : DEFAULT_NOW_PLAYING_SETTINGS.accentColor,
  };
}

export function renderAudioIconSvg(action, color = DEFAULT_AUDIO_ICON_COLOR) {
  const safeColor = normalizeAudioIconColor(color);
  const detail = action === "volume-up"
    ? "M59 38a18 18 0 0 1 0 24M78 40v20M68 50h20"
    : "M59 38a18 18 0 0 1 0 24M68 50h20";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="196" height="196" viewBox="0 0 100 100">`
    + `<rect width="100" height="100" rx="18" fill="#121212"/>`
    + `<path fill="${safeColor}" d="M18 42h14l18-15v46L32 58H18z"/>`
    + `<path fill="none" stroke="${safeColor}" stroke-width="7" stroke-linecap="round" d="${detail}"/></svg>`;
}

export function renderMuteToggleSvg(label, waves, color = DEFAULT_AUDIO_ICON_COLOR) {
  const safeColor = normalizeAudioIconColor(color);
  const glyph = waves
    ? `<path fill="none" stroke="${safeColor}" stroke-width="7" stroke-linecap="round" d="M61 37a19 19 0 0 1 0 26M72 27a33 33 0 0 1 0 46"/>`
    : `<path fill="none" stroke="${safeColor}" stroke-width="8" stroke-linecap="round" d="m64 39 22 22m0-22L64 61"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="196" height="196" viewBox="0 0 196 196">`
    + `<rect width="196" height="196" rx="35.28" fill="#121212"/>`
    + `<text x="98" y="38" fill="#ffffff" font-family="Arial, sans-serif" font-size="38" font-weight="700" text-anchor="middle">${escapeXml(label)}</text>`
    + `<g transform="translate(-5 -2) scale(2)"><path fill="${safeColor}" d="M17 42h15l19-16v48L32 58H17z"/>${glyph}</g></svg>`;
}

export function renderTransportIconSvg(action, playing = false,
  color = DEFAULT_AUDIO_ICON_COLOR) {
  const safeColor = normalizeAudioIconColor(color);
  let path;
  if (action === "toggle") {
    path = playing ? "M29 24h15v52H29zm27 0h15v52H56z" : "m34 24 45 26-45 26z";
  } else if (action === "previous") {
    path = "M25 25h9v50h-9zm11 25 39-25v50z";
  } else {
    path = "m25 25 39 25-39 25zm41 0h9v50h-9z";
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="196" height="196" viewBox="0 0 100 100">`
    + `<rect width="100" height="100" rx="18" fill="#121212"/>`
    + `<path fill="${safeColor}" d="${path}"/></svg>`;
}

export function renderArtworkTileSvg(artwork, tileAction, secondaryAction,
  playing = false, muted = false, badgeColor = DEFAULT_BADGE_COLOR) {
  const safeArtwork = artworkDataUri(artwork);
  const action = normalizeSecondaryAction(secondaryAction);
  if (!safeArtwork || !Number.isInteger(ACTIONS[tileAction]?.tile) || action === "none") return "";
  const cx = tileAction.includes("left") ? 22 : 174;
  const cy = tileAction.includes("top") ? 22 : 174;
  let glyph;
  if (action === "toggle") {
    const path = playing ? "M29 24h15v52H29zm27 0h15v52H56z" : "m34 24 45 26-45 26z";
    glyph = `<path fill="#FFFFFF" d="${path}"/>`;
  } else if (action === "previous") {
    glyph = `<path fill="#FFFFFF" d="M25 25h9v50h-9zm11 25 39-25v50z"/>`;
  } else if (action === "next") {
    glyph = `<path fill="#FFFFFF" d="m25 25 39 25-39 25zm41 0h9v50h-9z"/>`;
  } else {
    const detail = action === "volume-up" ? "M59 38a18 18 0 0 1 0 24M78 40v20M68 50h20"
      : action === "volume-down" ? "M59 38a18 18 0 0 1 0 24M68 50h20"
        : muted ? "M61 37a19 19 0 0 1 0 26M72 27a33 33 0 0 1 0 46"
          : "m64 39 22 22m0-22L64 61";
    glyph = `<path fill="#FFFFFF" d="M18 42h14l18-15v46L32 58H18z"/>`
      + `<path fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linecap="round" d="${detail}"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="196" height="196" viewBox="0 0 196 196">`
    + `<image width="196" height="196" href="${safeArtwork}"/>`
    + `<circle cx="${cx}" cy="${cy}" r="18" fill="${normalizeBadgeColor(badgeColor)}"/>`
    + `<g transform="translate(${cx - 15} ${cy - 15}) scale(0.3)">${glyph}</g></svg>`;
}

export function artworkTileDataUri(artwork, tileAction, secondaryAction,
  playing = false, muted = false, badgeColor = DEFAULT_BADGE_COLOR) {
  if (normalizeSecondaryAction(secondaryAction) === "none") return artworkDataUri(artwork) || "";
  const svg = renderArtworkTileSvg(
    artwork, tileAction, secondaryAction, playing, muted, badgeColor,
  );
  return svg ? svgDataUri(svg) : "";
}

export function renderNowPlayingArtworkSvg(artwork, playing, progress = null,
  showProgress = true, accentColor = DEFAULT_NOW_PLAYING_SETTINGS.accentColor) {
  const safeArtwork = artworkDataUri(artwork);
  if (!safeArtwork) return "";
  const safeAccentColor = normalizeNowPlayingSettings({ accentColor }).accentColor;
  const glyph = playing
    ? `<path d="M162 19l14 9-14 9z" fill="#FFFFFF"/>`
    : `<path d="M161 19h5v18h-5zm10 0h5v18h-5z" fill="#FFFFFF"/>`;
  const ratio = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : null;
  const progressBar = showProgress && ratio !== null
    ? `<rect x="0" y="189" width="196" height="7" fill="#121212" opacity="0.72"/>`
      + `<rect x="0" y="189" width="${(196 * ratio).toFixed(3)}" height="7" fill="${safeAccentColor}"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="196" height="196" viewBox="0 0 196 196">`
    + `<image width="196" height="196" href="${safeArtwork}"/>`
    + `<circle cx="168" cy="28" r="18" fill="${safeAccentColor}"/>${glyph}${progressBar}</svg>`;
}

function defaultAudioDeviceId(state) {
  const devices = Array.isArray(state?.audioDevices) ? state.audioDevices : [];
  return (devices.find((item) => item.isDefault) || devices[0])?.device || "";
}

function normalizeAudioSources(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  return raw.slice(0, 64).flatMap((item) => {
    const target = normalizeAudioTarget(item?.target);
    const device = normalizeAudioDevice(item?.device);
    const label = String(item?.label || "").trim().slice(0, 48);
    const volumePercent = Number.isInteger(item?.volume_percent)
      ? Math.max(0, Math.min(100, item.volume_percent)) : null;
    if (!target || device === null || !label || volumePercent === null) return [];
    const key = `${device}\0${target}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ device, target, label, volumePercent, isMuted: item.is_muted === true,
      audioMixed: item.mixed === true }];
  });
}

export function normalizeBridgeState(payload, now = Date.now()) {
  const updated = Date.parse(payload?.updated_at || "");
  const fresh = Number.isFinite(updated) && now >= updated && now - updated <= STATE_MAX_AGE_MS;
  if (!payload || !fresh) {
    return { online: false, available: false, audioAvailable: false,
      timelineAvailable: false, revision: finiteNumber(payload?.revision) };
  }
  const duration = finiteNumber(payload.duration_seconds, -1);
  const position = finiteNumber(payload.position_seconds, -1);
  const rate = finiteNumber(payload.playback_rate, 1);
  const positionUpdatedAt = Date.parse(payload.position_updated_at || "");
  const timelineAvailable = payload.timeline_available === true
    && duration > 0 && position >= 0 && Number.isFinite(positionUpdatedAt);
  return {
    online: true,
    available: payload.available === true,
    revision: finiteNumber(payload.revision),
    isPlaying: payload.available === true && payload.is_playing === true,
    title: String(payload.title || "").trim().slice(0, 48),
    artist: String(payload.artist || "").trim().slice(0, 48),
    artworkId: ARTWORK_ID_PATTERN.test(String(payload.artwork_id || ""))
      ? payload.artwork_id : null,
    audioAvailable: payload.audio_available === true,
    volumePercent: Number.isInteger(payload.volume_percent)
      ? Math.max(0, Math.min(100, payload.volume_percent))
      : null,
    isMuted: payload.is_muted === true,
    audioMixed: payload.audio_mixed === true,
    audioSources: normalizeAudioSources(payload.audio_sources),
    audioDevices: normalizeAudioDevices(payload.audio_devices),
    timelineAvailable,
    positionSeconds: timelineAvailable ? Math.min(position, duration) : 0,
    durationSeconds: timelineAvailable ? duration : 0,
    playbackRate: rate > 0 ? rate : 1,
    positionUpdatedAt: timelineAvailable ? positionUpdatedAt : 0,
  };
}

export function extrapolatePosition(state, now = Date.now()) {
  if (!state?.timelineAvailable) return 0;
  let position = finiteNumber(state.positionSeconds);
  if (state.isPlaying && Number.isFinite(state.positionUpdatedAt)) {
    const elapsed = Math.max(0, now - state.positionUpdatedAt) / 1000;
    position += elapsed * finiteNumber(state.playbackRate, 1);
  }
  return Math.max(0, Math.min(state.durationSeconds, position));
}

function formatDuration(total) {
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export function formatRemaining(seconds) {
  return formatDuration(Math.max(0, Math.ceil(finiteNumber(seconds))));
}

export function nextProgressMode(mode) {
  const current = PROGRESS_MODES.includes(mode) ? mode : "remaining";
  return PROGRESS_MODES[(PROGRESS_MODES.indexOf(current) + 1) % PROGRESS_MODES.length];
}

export function formatProgressTime(mode, position, duration) {
  const safeDuration = Math.max(0, finiteNumber(duration));
  const safePosition = Math.max(0, Math.min(safeDuration, finiteNumber(position)));
  if (mode === "elapsed") return formatDuration(Math.floor(safePosition));
  if (mode === "total") return formatDuration(Math.ceil(safeDuration));
  return formatRemaining(safeDuration - safePosition);
}

export function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
  })[character]);
}

export function artworkDataUri(value) {
  const artwork = typeof value === "string" ? value : "";
  const match = artwork.match(ARTWORK_PATTERN);
  if (!match) return null;
  const [, encoded] = match;
  if (encoded.length % 4 !== 0 || encoded.length > MAX_ARTWORK_BASE64_LENGTH) return null;
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length === 0 || bytes.length > MAX_ARTWORK_BYTES
    || bytes.toString("base64") !== encoded) return null;
  return validBridgePng(bytes) ? artwork : null;
}

function crc32(...parts) {
  let crc = 0xFFFFFFFF;
  for (const bytes of parts) {
    for (const byte of bytes) {
      crc = CRC32_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8);
    }
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function validBridgePng(bytes) {
  const signature = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(signature)) return false;
  let offset = 8;
  let sawHeader = false;
  let idatBytes = 0;
  let sawEnd = false;
  while (offset < bytes.length) {
    if (bytes.length - offset < 12) return false;
    const length = bytes.readUInt32BE(offset);
    const typeBytes = bytes.subarray(offset + 4, offset + 8);
    const type = typeBytes.toString("ascii");
    const end = offset + 12 + length;
    if (end > bytes.length) return false;
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = bytes.readUInt32BE(offset + 8 + length);
    if (crc32(typeBytes, data) !== expectedCrc) return false;
    if (!sawHeader) {
      if (type !== "IHDR" || length !== 13) return false;
      const width = data.readUInt32BE(0);
      const height = data.readUInt32BE(4);
      if (width === 0 || height === 0
        || width > MAX_ARTWORK_DIMENSION || height > MAX_ARTWORK_DIMENSION
        || width * height > MAX_ARTWORK_PIXELS
        || !data.subarray(8).equals(Buffer.from([8, 6, 0, 0, 0]))) return false;
      sawHeader = true;
    } else if (type === "IDAT" && !sawEnd) {
      idatBytes += length;
    } else if (type === "IEND" && length === 0 && idatBytes > 0 && !sawEnd) {
      sawEnd = true;
      if (end !== bytes.length) return false;
    } else {
      return false;
    }
    offset = end;
  }
  return sawHeader && idatBytes > 0 && sawEnd;
}

export function normalizeArtworkBundle(payload, expectedId) {
  if (!ARTWORK_ID_PATTERN.test(String(expectedId || "")) || payload?.id !== expectedId) {
    return null;
  }
  const color = artworkDataUri(payload.color);
  const grayscale = artworkDataUri(payload.grayscale);
  const tiles = Array.isArray(payload.tiles) && payload.tiles.length === 4
    ? payload.tiles.map(artworkDataUri) : [];
  if (!color || !grayscale || tiles.length !== 4 || !tiles.every(Boolean)) return null;
  return Object.freeze({ id: expectedId, color, grayscale, tiles: Object.freeze(tiles) });
}

export function centeredTextPlacement(context, text, fontSize, center = 98) {
  context.textAlign = "center";
  context.textBaseline = "alphabetic";
  context.font = `700 ${fontSize}px Arial, sans-serif`;
  const metrics = context.measureText(String(text));
  const measuredAscent = metrics.actualBoundingBoxAscent;
  const measuredDescent = metrics.actualBoundingBoxDescent;
  const measuredHeight = measuredAscent + measuredDescent;
  const hasBoundingBox = Number.isFinite(measuredAscent) && measuredAscent >= 0
    && Number.isFinite(measuredDescent) && measuredDescent >= 0
    && Number.isFinite(measuredHeight) && measuredHeight > 0;
  // Keep the fallback proportional to the selected font's em box.
  const ascent = hasBoundingBox ? measuredAscent : fontSize * 0.8;
  const descent = hasBoundingBox ? measuredDescent : fontSize * 0.2;
  return { x: center, y: center + (ascent - descent) / 2 };
}

export function progressTextLayout(text, strokeWidth = DEFAULT_PROGRESS_SETTINGS.strokeWidth) {
  const value = String(text);
  if (!value.includes(":")) {
    return { fontSize: value.length > 6 ? 34 : 42, constrained: false };
  }
  const safeStrokeWidth = normalizeProgressSettings({ strokeWidth }).strokeWidth;
  const availableRadius = 70 - safeStrokeWidth / 2 - 4;
  // Conservative Arial Bold advances exceed the measured Windows digit widths.
  const widthEm = [...value].reduce((width, character) => (
    width + (character === ":" || character === "." ? 0.29 : 0.58)
  ), 0);
  // The full-em height is conservative; its circle chord prevents corner overlap.
  const geometryLimit = Math.floor((2 * availableRadius) / Math.sqrt(widthEm ** 2 + 1));
  const fontSize = Math.max(16, Math.min(42, geometryLimit));
  const estimatedWidth = widthEm * fontSize;
  const maxWidth = 2 * Math.sqrt(availableRadius ** 2 - (fontSize / 2) ** 2);
  const constrained = estimatedWidth > maxWidth;
  return {
    fontSize,
    estimatedWidth,
    maxWidth,
    renderedWidth: constrained ? maxWidth : estimatedWidth,
    constrained,
  };
}

export function renderProgressSvg({ progress = 0, text = "No timeline", settings = {},
  textContext = { measureText: () => ({}) } } = {}) {
  const safe = normalizeProgressSettings(settings);
  const ratio = Math.max(0, Math.min(1, finiteNumber(progress)));
  const radius = 70;
  const circumference = 2 * Math.PI * radius;
  const arc = ratio * circumference;
  const layout = progressTextLayout(text, safe.strokeWidth);
  const placement = centeredTextPlacement(textContext, text, layout.fontSize);
  const widthConstraint = layout.constrained
    ? ` textLength="${layout.maxWidth.toFixed(3)}" lengthAdjust="spacingAndGlyphs"`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="196" height="196" viewBox="0 0 196 196">`
    + `<rect width="196" height="196" fill="${safe.backgroundColor}"/>`
    + `<circle cx="98" cy="98" r="${radius}" fill="none" stroke="${safe.trackColor}" stroke-width="${safe.strokeWidth}"/>`
    + `<circle cx="98" cy="98" r="${radius}" fill="none" stroke="${safe.progressColor}" stroke-width="${safe.strokeWidth}" stroke-linecap="round" transform="rotate(-90 98 98)" stroke-dasharray="${arc.toFixed(3)} ${circumference.toFixed(3)}"/>`
    + `<text x="${placement.x}" y="${placement.y}" fill="${safe.textColor}" font-family="Arial, sans-serif" font-size="${layout.fontSize}" font-weight="700" text-anchor="middle"${widthConstraint}>${escapeXml(text)}</text>`
    + "</svg>";
}

export function svgDataUri(svg) {
  return `data:image/svg+xml;base64,${Buffer.from(String(svg), "utf8").toString("base64")}`;
}

export const DEFAULT_LARGEITEM_SETTINGS = Object.freeze({
  showArtwork: true, pausedArtwork: "grayscale", showProgress: true,
  showElapsed: false, showRemaining: true, backgroundColor: "#0B0D10",
  primaryColor: "#FFFFFF", secondaryColor: "#B8BEC8", accentColor: "#1DB954",
  fit: "contain", SmallViewMode: 2,
});

export function normalizeLargeItemSettings(raw = {}) {
  const safe = { ...DEFAULT_LARGEITEM_SETTINGS };
  for (const name of ["showArtwork", "showProgress", "showElapsed", "showRemaining"]) {
    if (typeof raw?.[name] === "boolean") safe[name] = raw[name];
  }
  for (const name of ["backgroundColor", "primaryColor", "secondaryColor", "accentColor"]) {
    if (COLOR_PATTERN.test(String(raw?.[name] || ""))) safe[name] = raw[name].toUpperCase();
  }
  if (["color", "grayscale"].includes(raw?.pausedArtwork)) safe.pausedArtwork = raw.pausedArtwork;
  if (["contain", "cover"].includes(raw?.fit)) safe.fit = raw.fit;
  return safe;
}

function largeItemSettingsMatch(raw, normalized) {
  return Object.keys(DEFAULT_LARGEITEM_SETTINGS).every((key) => raw?.[key] === normalized[key]);
}

function largeItemContext(event) {
  const explicit = typeof event?.key === "string" ? event.key : null;
  const parts = typeof event?.context === "string" ? event.context.split("___") : [];
  return (explicit || (parts.length === 3 ? parts[1] : null)) === "3_2";
}

export function renderLargeItemSvg(state, bundle, settings = {}, now = Date.now()) {
  const safe = normalizeLargeItemSettings(settings);
  const ready = state?.online === true && state?.available === true;
  const statusTitle = state?.reason === "configuration" ? "Setup required"
    : state?.reason === "incompatible" ? "Update required"
      : state?.online === false ? "Media service offline" : "Nothing playing";
  const title = normalizeLargeItemText(ready ? state.title || "Unknown track" : statusTitle);
  const artist = normalizeLargeItemText(
    ready ? state.artist || "Unknown artist" : "Media Control for D200",
  );
  const image = safe.showArtwork && ready
    ? (state.isPlaying || safe.pausedArtwork === "color" ? bundle?.color : bundle?.grayscale)
    : null;
  const validImage = artworkDataUri(image);
  const x = safe.showArtwork && ready ? 204 : 16;
  const width = safe.showArtwork && ready ? 246 : 426;
  const titleCapacity = Math.max(1, Math.floor((width - (ready ? 42 : 0)) / 14));
  const titleLines = largeItemLines(title, titleCapacity, 2);
  const artistLine = largeItemLines(artist, Math.max(1, Math.floor(width / 12.32)), 1)[0];
  const position = extrapolatePosition(state, now);
  const ratio = state?.timelineAvailable && state.durationSeconds > 0
    ? Math.max(0, Math.min(1, position / state.durationSeconds)) : 0;
  const artwork = safe.showArtwork && ready
    ? validImage
      ? `<image x="8" y="8" width="180" height="180" preserveAspectRatio="xMidYMid ${safe.fit === "cover" ? "slice" : "meet"}" href="${validImage}"/>`
      : `<rect x="8" y="8" width="180" height="180" rx="12" fill="${safe.backgroundColor}" stroke="${safe.secondaryColor}" stroke-width="2"/>`
        + `<path d="M70 70v58c0 13-22 13-22 0s22-13 22 0V82l58-12v46c0 13-22 13-22 0s22-13 22 0V58z" fill="${safe.secondaryColor}"/>`
    : "";
  const playback = ready ? `<circle cx="430" cy="28" r="18" fill="${safe.accentColor}"/>`
    + (state.isPlaying ? `<path d="M424 19l14 9-14 9z" fill="#FFFFFF"/>`
      : `<path d="M423 19h5v18h-5zm10 0h5v18h-5z" fill="#FFFFFF"/>`) : "";
  const times = state?.timelineAvailable
    ? `${safe.showElapsed ? `<text x="${x}" y="158" fill="${safe.secondaryColor}" font-family="Arial, sans-serif" font-size="18" font-weight="700">${formatProgressTime("elapsed", position, state.durationSeconds)}</text>` : ""}`
      + `${safe.showRemaining ? `<text x="${x + width}" y="158" fill="${safe.secondaryColor}" font-family="Arial, sans-serif" font-size="18" font-weight="700" text-anchor="end">${formatProgressTime("remaining", position, state.durationSeconds)}</text>` : ""}`
    : "";
  const progress = safe.showProgress && ready
    ? `${times}<rect x="${x}" y="170" width="${width}" height="8" rx="4" fill="${safe.secondaryColor}" opacity="0.35"/>`
      + `<rect x="${x}" y="170" width="${(width * ratio).toFixed(3)}" height="8" rx="4" fill="${safe.accentColor}"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="458" height="196" viewBox="0 0 458 196">`
    + `<rect width="458" height="196" fill="${safe.backgroundColor}"/>${artwork}${playback}`
    + titleLines.map((line, index) => `<text x="${x}" y="${54 + index * 30}" fill="${safe.primaryColor}" font-family="Arial, sans-serif" font-size="25" font-weight="700"${largeItemTextConstraint(line, width - (ready ? 42 : 0), 25)}>${escapeXml(line)}</text>`).join("")
    + `<text x="${x}" y="${titleLines.length === 2 ? 118 : 94}" fill="${safe.secondaryColor}" font-family="Arial, sans-serif" font-size="22" font-weight="700"${largeItemTextConstraint(artistLine, width, 22)}>${escapeXml(artistLine)}</text>`
    + `${progress}</svg>`;
}

function largeItemLines(value, capacity, maxLines) {
  let remaining = Array.from(String(value || "").trim());
  const lines = [];
  for (let index = 0; index < maxLines && remaining.length; index += 1) {
    if (remaining.length <= capacity) {
      lines.push(remaining.join(""));
      break;
    }
    let cut = remaining.slice(0, capacity + 1).lastIndexOf(" ");
    if (cut < Math.floor(capacity / 2)) cut = capacity;
    lines.push(remaining.slice(0, cut).join("").trimEnd());
    remaining = Array.from(remaining.slice(cut).join("").trimStart());
    if (index === maxLines - 1 && remaining.length) {
      lines[index] = `${Array.from(lines[index]).slice(0, -1).join("").trimEnd()}…`;
    }
  }
  return lines.length ? lines : [""];
}

function normalizeLargeItemText(value) {
  const repaired = Array.from(String(value || ""), (character) => {
    const point = character.codePointAt(0);
    return point >= 0xD800 && point <= 0xDFFF ? "�" : character;
  }).join("");
  const normalized = repaired.normalize("NFC");
  return Array.from(normalized.replace(/\0/g, "").trim().replace(/\s+/gu, " ")).slice(0, 192).join("");
}

function largeItemTextConstraint(value, width, fontSize) {
  const units = Array.from(value).reduce((total, character) => {
    if (/\p{Mark}/u.test(character)) return total;
    if (/[WM@%&]/.test(character) || /[^\u0000-\u024F]/u.test(character)) return total + 1;
    if (/[ilI.,:;|']/u.test(character)) return total + 0.3;
    return total + 0.56;
  }, 0);
  return units * fontSize > width
    ? ` textLength="${width}" lengthAdjust="spacingAndGlyphs"` : "";
}

function settingsMatch(raw, normalized) {
  return Object.keys(DEFAULT_PROGRESS_SETTINGS).every((key) => raw?.[key] === normalized[key]);
}

export class SpotifyGSMTCPlugin {
  constructor({ sdk, fetchImpl = globalThis.fetch, setIntervalImpl = setInterval,
    clearIntervalImpl = clearInterval, now = Date.now,
    localAppData = process.env.LOCALAPPDATA, fsImpl = nodeFs, pathImpl = nodePath.win32,
    tokenLoader = loadBridgeToken } = {}) {
    this.sdk = sdk;
    this.fetchImpl = fetchImpl;
    this.setIntervalImpl = setIntervalImpl;
    this.clearIntervalImpl = clearIntervalImpl;
    this.now = now;
    this.tokenLoader = tokenLoader;
    this.tokenOptions = { localAppData, fsImpl, pathImpl };
    this.contexts = new Map();
    this.rendered = new Map();
    this.progressRenderedAt = new Map();
    this.lastState = { online: false, available: false, audioAvailable: false,
      timelineAvailable: false, revision: 0, reason: "unavailable" };
    this.artworkBundle = null;
    this.pollTimer = null;
    this.animationTimer = null;
    this.polling = false;
  }

  connect() {
    this.sdk.onConnected(() => {});
    this.sdk.onAdd((event) => this.add(event));
    this.sdk.onRun((event) => void this.run(event));
    this.sdk.onClear((event) => this.clear(event));
    this.sdk.onSetActive((event) => this.setActive(event));
    this.sdk.onParamFromApp((event) => this.receiveSettings(event, false));
    this.sdk.onParamFromPlugin((event) => this.receiveSettings(event, true));
    this.sdk.onDidReceiveSettings?.((event) => this.receiveSettings(event, false));
    this.sdk.onSendToPlugin?.((event) => this.receiveInspectorMessage(event));
    this.sdk.onClose?.(() => this.stop());
  }

  entry(context) {
    const value = this.contexts.get(context);
    if (typeof value === "string") {
      return { action: value, active: true, settings: normalizeProgressSettings() };
    }
    return value;
  }

  add(event) {
    const action = actionFromEvent(event);
    if (!action || !event?.context) return;
    if (action === "largeitem-nowplaying" && !largeItemContext(event)) return;
    const settings = action === "progress" ? normalizeProgressSettings(event.param)
      : action === "largeitem-nowplaying" ? normalizeLargeItemSettings(event.param)
        : action === "nowplaying" ? normalizeNowPlayingSettings(event.param) : null;
    const mosaicAction = Number.isInteger(ACTIONS[action]?.tile);
    const audioTarget = isAudioAction(action) || mosaicAction
      ? normalizeAudioTarget(event.param?.audioTarget) || DEFAULT_AUDIO_TARGET : null;
    const audioDevice = isAudioAction(action)
      ? normalizeAudioDevice(event.param?.audioDevice) || DEFAULT_AUDIO_DEVICE
      : DEFAULT_AUDIO_DEVICE;
    const iconColor = isColorAction(action)
      ? normalizeAudioIconColor(event.param?.iconColor) : null;
    this.contexts.set(event.context, {
      action,
      active: true,
      settings,
      audioTarget,
      audioDevice,
      iconColor,
      secondaryAction: mosaicAction
        ? normalizeSecondaryAction(event.param?.secondaryAction) : "none",
      badgeColor: mosaicAction ? normalizeBadgeColor(event.param?.badgeColor) : null,
      ...(action === "progress" ? { mode: "remaining" } : {}),
    });
    if ((action === "progress" && !settingsMatch(event.param, settings))
      || (action === "largeitem-nowplaying" && !largeItemSettingsMatch(event.param, settings))) {
      this.sdk.setSettings?.(settings, event.context);
    }
    this.render(event.context, action, this.lastState, true);
    if (action === "setup-large-display") return;
    this.startPolling();
    void this.poll();
  }

  clear(event) {
    for (const item of event?.param || []) {
      if (item.context) {
        this.contexts.delete(item.context);
        this.rendered.delete(item.context);
        this.progressRenderedAt.delete(item.context);
      }
    }
    if (this.contexts.size === 0) this.stop();
    else this.manageAnimation();
  }

  setActive(event) {
    const entry = this.entry(event?.context);
    if (!entry) return;
    entry.active = event.active !== false;
    if (entry.active) this.render(event.context, entry.action, this.lastState, true);
    this.manageAnimation();
  }

  receiveSettings(event, persist) {
    const entry = this.entry(event?.context);
    if (!entry) return;
    const raw = event.param || event.settings || {};
    if (Number.isInteger(ACTIONS[entry.action]?.tile)) {
      entry.secondaryAction = normalizeSecondaryAction(raw.secondaryAction);
      entry.audioTarget = normalizeAudioTarget(raw.audioTarget) || DEFAULT_AUDIO_TARGET;
      entry.badgeColor = normalizeBadgeColor(raw.badgeColor);
      if (persist) this.sdk.setSettings?.({
        secondaryAction: entry.secondaryAction, audioTarget: entry.audioTarget,
        badgeColor: entry.badgeColor,
      }, event.context);
      this.rendered.delete(event.context);
      this.render(event.context, entry.action, this.lastState, true);
      return;
    }
    if (entry.action === "nowplaying") {
      entry.settings = normalizeNowPlayingSettings(raw);
      if (persist) this.sdk.setSettings?.(entry.settings, event.context);
      this.rendered.delete(event.context);
      this.render(event.context, entry.action, this.lastState, true);
      this.manageAnimation();
      return;
    }
    if (isColorAction(entry.action)) {
      if (isAudioAction(entry.action)) {
        entry.audioTarget = normalizeAudioTarget(raw.audioTarget) || DEFAULT_AUDIO_TARGET;
        entry.audioDevice = normalizeAudioDevice(raw.audioDevice) || DEFAULT_AUDIO_DEVICE;
      }
      entry.iconColor = normalizeAudioIconColor(raw.iconColor);
      if (persist) this.sdk.setSettings?.(isAudioAction(entry.action)
        ? { audioTarget: entry.audioTarget, audioDevice: entry.audioDevice,
            iconColor: entry.iconColor }
        : { iconColor: entry.iconColor }, event.context);
      this.rendered.delete(event.context);
      this.render(event.context, entry.action, this.lastState, true);
      return;
    }
    if (entry.action !== "progress" && entry.action !== "largeitem-nowplaying") return;
    entry.settings = entry.action === "progress"
      ? normalizeProgressSettings(raw) : normalizeLargeItemSettings(raw);
    const matches = entry.action === "progress"
      ? settingsMatch(raw, entry.settings) : largeItemSettingsMatch(raw, entry.settings);
    if (persist || !matches) {
      this.sdk.setSettings?.(entry.settings, event.context);
    }
    this.rendered.delete(event.context);
    this.render(event.context, entry.action, this.lastState, true);
  }

  async run(event) {
    const entry = this.entry(event?.context);
    const action = entry?.action || actionFromEvent(event);
    if (action === "progress" && entry) {
      entry.mode = nextProgressMode(entry.mode);
      this.rendered.delete(event.context);
      this.render(event.context, action, this.lastState, true);
      return true;
    }
    if (action === "setup-large-display" && entry) {
      this.rendered.delete(event.context);
      this.render(event.context, action, this.lastState, true);
      return false;
    }
    const command = ACTIONS[action]?.command
      || (Number.isInteger(ACTIONS[action]?.tile) && entry?.secondaryAction !== "none"
        ? entry?.secondaryAction : null);
    if (!command) return false;
    try {
      const snapshot = await this.checkCompatibility();
      if (snapshot.classification !== "compatible") {
        this.setOffline(snapshot.classification);
        return false;
      }
      const response = await this.fetchImpl(`${BRIDGE_ORIGIN}/command/${command}`, {
        method: "POST",
        headers: this.requestHeaders(snapshot, { "Content-Type": "application/json" }),
        body: JSON.stringify(isAudioAction(command)
          ? {
            audio_target: entry?.audioTarget || DEFAULT_AUDIO_TARGET,
            ...(entry?.audioDevice ? { audio_device: entry.audioDevice } : {}),
          } : {}),
        signal: AbortSignal.timeout(1000),
      });
      if (!response.ok) return false;
      await this.poll();
      return true;
    } catch {
      return false;
    }
  }

  startPolling() {
    if (this.pollTimer !== null) return;
    this.pollTimer = this.setIntervalImpl(() => void this.poll(), POLL_INTERVAL_MS);
  }

  stop() {
    if (this.pollTimer !== null) this.clearIntervalImpl(this.pollTimer);
    if (this.animationTimer !== null) this.clearIntervalImpl(this.animationTimer);
    this.pollTimer = null;
    this.animationTimer = null;
    this.contexts.clear();
    this.rendered.clear();
    this.progressRenderedAt.clear();
    this.artworkBundle = null;
  }

  async poll() {
    if (this.polling || this.contexts.size === 0) return;
    this.polling = true;
    try {
      const snapshot = await this.checkCompatibility();
      if (snapshot.classification !== "compatible") {
        this.setOffline(snapshot.classification);
        return;
      }
      const response = await this.fetchImpl(`${BRIDGE_ORIGIN}/state`, {
        method: "GET",
        headers: this.requestHeaders(snapshot),
        signal: AbortSignal.timeout(1000),
      });
      if (!response.ok) throw new Error("Bridge unavailable");
      const nextState = normalizeBridgeState(await response.json(), this.now());
      const artworkChanged = nextState.artworkId !== this.lastState.artworkId;
      this.lastState = nextState;
      this.publishAudioSources();
      if (artworkChanged) {
        this.artworkBundle = null;
        this.renderAll();
      }
      if (nextState.artworkId && this.artworkBundle?.id !== nextState.artworkId) {
        await this.fetchArtwork(nextState.artworkId, snapshot);
      }
      this.renderAll();
    } catch {
      this.setOffline();
    } finally {
      this.polling = false;
      this.manageAnimation();
    }
  }

  async fetchArtwork(artworkId, snapshot) {
    try {
      const response = await this.fetchImpl(`${BRIDGE_ORIGIN}/artwork/${artworkId}`, {
        method: "GET",
        headers: this.requestHeaders(snapshot),
        signal: AbortSignal.timeout(1000),
      });
      if (!response.ok) return false;
      const bundle = normalizeArtworkBundle(await response.json(), artworkId);
      if (!bundle || this.lastState.artworkId !== artworkId) return false;
      this.artworkBundle = bundle;
      return true;
    } catch {
      return false;
    }
  }

  renderAll() {
    for (const [context] of this.contexts) {
      const entry = this.entry(context);
      if (entry) this.render(context, entry.action, this.lastState);
    }
  }

  receiveInspectorMessage(event) {
    const entry = this.entry(event?.context);
    if (entry?.action === "setup-large-display"
      && event?.payload?.type === "requestSetupStatus") {
      this.sdk.sendToPropertyInspector?.({ setupStatus: {
        status: "Failed", reason: "Use the packaged plugin to run this check",
      } }, event.context);
      return;
    }
    if (!(isAudioAction(entry?.action) || Number.isInteger(ACTIONS[entry?.action]?.tile))
      || event?.payload?.type !== "requestAudioSources") return;
    this.publishAudioSources(event.context);
    void this.poll();
  }

  publishAudioSources(onlyContext = null) {
    const payload = {
      audioSources: (this.lastState.audioSources || []).map(({ device, target, label }) => (
        { device, target, label }
      )),
      audioDevices: (this.lastState.audioDevices || []).map(({ device, label, isDefault }) => (
        { device, label, isDefault }
      )),
    };
    for (const [context] of this.contexts) {
      if ((onlyContext === null || context === onlyContext)
        && (isAudioAction(this.entry(context)?.action)
          || Number.isInteger(ACTIONS[this.entry(context)?.action]?.tile))) {
        this.sdk.sendToPropertyInspector?.(payload, context);
      }
    }
  }

  requestHeaders(snapshot, extra = {}) {
    const headers = { ...extra, Authorization: `Bearer ${snapshot.token}` };
    if (snapshot.instanceId) headers["X-Companion-Instance"] = snapshot.instanceId;
    return headers;
  }

  async checkCompatibility() {
    let token;
    try {
      token = this.tokenLoader(this.tokenOptions);
    } catch {
      token = null;
    }
    if (!TOKEN_PATTERN.test(String(token || ""))) return compatibilitySnapshot("configuration");
    try {
      const response = await this.fetchImpl(`${BRIDGE_ORIGIN}/health`, {
        method: "GET", headers: this.requestHeaders({ token }), signal: AbortSignal.timeout(1000),
      });
      if (!response.ok) return compatibilitySnapshot("unavailable", token);
      const health = await response.json();
      if (health?.service !== "d200-gsmtc-bridge"
        || ![health.api_major, health.api_minor].every((value) => (
          Number.isSafeInteger(value) && value >= 0 && value <= 65535
        )) || !INSTANCE_ID_PATTERN.test(String(health.instance_id || ""))) {
        return compatibilitySnapshot("unavailable", token);
      }
      const instanceId = health.instance_id;
      if (health.api_major !== API_MAJOR || health.api_minor < MIN_API_MINOR) {
        return compatibilitySnapshot("incompatible", token, instanceId);
      }
      const classification = health.status === "ready" || health.status === "degraded"
        ? "compatible" : "unavailable";
      return compatibilitySnapshot(classification, token, instanceId);
    } catch {
      return compatibilitySnapshot("unavailable", token);
    }
  }

  offlineLabel(state) {
    if (state?.reason === "configuration") return "Companion setup required";
    if (state?.reason === "incompatible") return "Incompatible companion";
    return "Offline";
  }

  setOffline(reason = "unavailable") {
    const changed = this.lastState.online !== false || this.lastState.reason !== reason;
    this.artworkBundle = null;
    this.lastState = { online: false, available: false, audioAvailable: false,
      timelineAvailable: false, revision: this.lastState.revision, reason };
    if (changed) this.rendered.clear();
    this.renderAll();
    this.manageAnimation();
  }

  shouldAnimate() {
    if (!this.lastState.online || !this.lastState.available
      || !this.lastState.timelineAvailable || !this.lastState.isPlaying) return false;
    if (extrapolatePosition(this.lastState, this.now()) >= this.lastState.durationSeconds) return false;
    for (const [context] of this.contexts) {
      const entry = this.entry(context);
      if ((["progress", "largeitem-nowplaying"].includes(entry?.action)
        || (entry?.action === "nowplaying" && entry.settings?.showProgress !== false))
        && entry.active) return true;
    }
    return false;
  }

  manageAnimation() {
    if (this.shouldAnimate()) {
      if (this.animationTimer === null) {
        this.animationTimer = this.setIntervalImpl(
          () => this.animationTick(), ANIMATION_INTERVAL_MS,
        );
      }
    } else if (this.animationTimer !== null) {
      this.clearIntervalImpl(this.animationTimer);
      this.animationTimer = null;
    }
  }

  animationTick() {
    for (const [context] of this.contexts) {
      const entry = this.entry(context);
      if ((["progress", "largeitem-nowplaying"].includes(entry?.action)
        || (entry?.action === "nowplaying" && entry.settings?.showProgress !== false))
        && entry.active) {
        this.render(context, entry.action, this.lastState);
      }
    }
    this.manageAnimation();
  }

  renderProgress(context, state, settings, mode, force = false) {
    const now = this.now();
    let text = this.offlineLabel(state);
    let progress = 0;
    let advancing = false;
    if (state.online && state.available && state.timelineAvailable) {
      const position = extrapolatePosition(state, now);
      progress = position / state.durationSeconds;
      text = formatProgressTime(mode, position, state.durationSeconds);
      advancing = state.isPlaying && position < state.durationSeconds;
    } else if (state.online) {
      text = "No timeline";
    }
    const svg = renderProgressSvg({ progress, text, settings });
    const signature = svg;
    if (this.rendered.get(context) === signature) return;
    const lastRendered = this.progressRenderedAt.get(context) ?? -Infinity;
    if (!force && advancing && now - lastRendered < ANIMATION_INTERVAL_MS) return;
    this.rendered.set(context, signature);
    this.progressRenderedAt.set(context, now);
    this.sdk.setBaseDataIcon(context, svgDataUri(svg), "");
  }

  render(context, action, state, force = false) {
    const entry = this.entry(context);
    if (action === "setup-large-display") {
      if (entry?.active === false) return;
      const signature = "setup-packaged-only";
      if (!force && this.rendered.get(context) === signature) return;
      this.rendered.set(context, signature);
      this.sdk.setPathIcon(context, ACTIONS[action].icon, "Failed");
      return;
    }
    if (action === "progress") {
      if (entry?.active === false) return;
      this.renderProgress(context, state, entry?.settings, entry?.mode, force);
      return;
    }
    if (action === "largeitem-nowplaying") {
      if (entry?.active === false) return;
      const bundle = this.artworkBundle?.id === state.artworkId ? this.artworkBundle : null;
      const svg = renderLargeItemSvg(state, bundle, entry?.settings, this.now());
      if (!force && this.rendered.get(context) === svg) return;
      this.rendered.set(context, svg);
      this.sdk.setBaseDataIcon(context, svgDataUri(svg), "");
      return;
    }
    const mosaic = ACTIONS[action];
    if (Number.isInteger(mosaic?.tile)) {
      const bundle = this.artworkBundle?.id === state.artworkId ? this.artworkBundle : null;
      const tile = state.online && state.available ? bundle?.tiles[mosaic.tile] : null;
      let image = tile;
      if (tile) {
        const target = entry?.audioTarget || DEFAULT_AUDIO_TARGET;
        const sources = Array.isArray(state.audioSources) ? state.audioSources : [];
        const effectiveDevice = entry?.audioDevice || defaultAudioDeviceId(state);
        const source = sources.find((item) => (
          item.device === effectiveDevice && item.target === target
        ));
        const muted = entry?.secondaryAction === "mute-toggle"
          ? (source?.isMuted ?? (sources.length === 0 && target === DEFAULT_AUDIO_TARGET
            ? state.isMuted === true : false))
          : false;
        image = artworkTileDataUri(tile, action, entry?.secondaryAction,
          state.isPlaying === true, muted, entry?.badgeColor);
      }
      const signature = image || `${state.online}:${state.available}:${mosaic.icon}`;
      if (this.rendered.get(context) === signature) return;
      this.rendered.set(context, signature);
      if (image) this.sdk.setBaseDataIcon(context, image, "");
      else if (state.online === false) this.sdk.setPathIcon(
        context, "./assets/offline.svg", this.offlineLabel(state),
      );
      else this.sdk.setPathIcon(context, mosaic.icon, mosaic.title);
      return;
    }
    if (isAudioAction(action) && Array.isArray(state.audioSources)) {
      const target = entry?.audioTarget || DEFAULT_AUDIO_TARGET;
      const effectiveDevice = entry?.audioDevice || defaultAudioDeviceId(state);
      const source = state.audioSources.find((item) => (
        item.device === effectiveDevice && item.target === target
      ));
      state = source ? { ...state, audioAvailable: true, ...source }
        : { ...state, audioAvailable: false, volumePercent: null, isMuted: false, audioMixed: false };
    }
    const signature = [state.online, state.available, state.audioAvailable, state.revision,
      state.isPlaying, state.volumePercent, state.isMuted, state.audioMixed,
      state.artworkId, this.artworkBundle?.id,
      action === "nowplaying" && entry?.settings?.showProgress !== false
        && state.timelineAvailable && state.durationSeconds > 0
        ? (extrapolatePosition(state, this.now()) / state.durationSeconds).toFixed(3) : "",
    ].join(":");
    if (this.rendered.get(context) === signature) return;
    this.rendered.set(context, signature);

    if (state.online === false || (state.online === undefined
      && !state.available && !state.audioAvailable)) {
      this.sdk.setPathIcon(context, "./assets/offline.svg", this.offlineLabel(state));
      return;
    }
    if (ACTIONS[action]?.command?.startsWith("volume") || action === "mute-toggle") {
      const iconColor = entry?.iconColor || DEFAULT_AUDIO_ICON_COLOR;
      if (!state.audioAvailable) {
        if (action === "mute-toggle") {
          this.sdk.setBaseDataIcon(context, svgDataUri(
            renderMuteToggleSvg("No audio", false, iconColor),
          ), "");
        } else {
          this.sdk.setBaseDataIcon(context, svgDataUri(renderAudioIconSvg(action, iconColor)), "No audio");
        }
        return;
      }
      const text = state.audioMixed ? "Mixed"
        : state.isMuted ? "Muted" : `${state.volumePercent}%`;
      if (action === "mute-toggle") {
        this.sdk.setBaseDataIcon(context, svgDataUri(
          renderMuteToggleSvg(text, state.isMuted, iconColor),
        ), "");
      } else {
        this.sdk.setBaseDataIcon(context, svgDataUri(renderAudioIconSvg(action, iconColor)), text);
      }
      return;
    }
    if (!state.available) {
      this.sdk.setPathIcon(context, "./assets/offline.svg", "Offline");
      return;
    }
    if (action === "nowplaying") {
      const text = [state.title, state.artist].filter(Boolean).join("\n") || "Playing";
      const bundle = this.artworkBundle?.id === state.artworkId ? this.artworkBundle : null;
      const colorArtwork = bundle?.color || null;
      const pausedArtwork = bundle?.grayscale || colorArtwork;
      const artwork = state.isPlaying ? colorArtwork : pausedArtwork;
      const progress = state.timelineAvailable && state.durationSeconds > 0
        ? extrapolatePosition(state, this.now()) / state.durationSeconds : null;
      if (artwork) this.sdk.setBaseDataIcon(context, svgDataUri(renderNowPlayingArtworkSvg(
        artwork, state.isPlaying, progress, entry?.settings?.showProgress !== false,
        entry?.settings?.accentColor,
      )), text);
      else this.sdk.setPathIcon(context, "./assets/music.svg", text);
      return;
    }
    if (action === "toggle") {
      this.sdk.setBaseDataIcon(context, svgDataUri(renderTransportIconSvg(
        action, state.isPlaying, entry?.iconColor,
      )), state.isPlaying ? "Pause" : "Play");
      return;
    }
    this.sdk.setBaseDataIcon(context, svgDataUri(renderTransportIconSvg(
      action, false, entry?.iconColor,
    )), action === "previous" ? "Previous" : "Next");
  }
}

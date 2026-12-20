export const DEFAULT_AUDIO_TARGET = "process:spotify.exe";
export const DEFAULT_AUDIO_DEVICE = "";

export function normalizeAudioTarget(value) {
  if (value === "system") return value;
  if (typeof value !== "string" || !value.startsWith("process:")) return null;
  const process = value.slice(8).trim().toLocaleLowerCase("en-US");
  if (!process || Array.from(process).length > 128 || /[\\/\x00-\x1f]/.test(process)) return null;
  return `process:${process}`;
}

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

export function normalizeAudioSources(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  return raw.slice(0, 64).flatMap((item) => {
    const target = normalizeAudioTarget(item?.target);
    const device = normalizeAudioDevice(item?.device);
    const label = String(item?.label || "").trim().slice(0, 48);
    if (!target || device === null || !label) return [];
    const key = `${device}\0${target}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ device, target, label }];
  });
}

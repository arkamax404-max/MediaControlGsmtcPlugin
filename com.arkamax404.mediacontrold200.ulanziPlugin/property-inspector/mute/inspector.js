import { DEFAULT_ICON_COLOR, normalizeIconColor } from "../shared/icon-color.js";
import {
  DEFAULT_AUDIO_DEVICE, DEFAULT_AUDIO_TARGET, normalizeAudioDevice,
  normalizeAudioDevices, normalizeAudioSources, normalizeAudioTarget,
} from "../shared/audio-source.js";

export {
  DEFAULT_AUDIO_DEVICE, DEFAULT_AUDIO_TARGET, normalizeAudioDevice,
  normalizeAudioDevices, normalizeAudioSources, normalizeAudioTarget,
};
export const DEFAULT_AUDIO_ICON_COLOR = DEFAULT_ICON_COLOR;
const AUDIO_ACTIONS = new Set(["volume-up", "volume-down", "mute-toggle"]);

export function normalizeAudioIconColor(value) {
  return normalizeIconColor(value);
}

function startInspector(sdk, documentRef) {
  const select = documentRef.querySelector("#audio-target");
  const deviceSelect = documentRef.querySelector("#audio-device");
  const color = documentRef.querySelector("#icon-color");
  const colorHex = documentRef.querySelector("#icon-color-hex");
  if (!select || !deviceSelect || !color || !colorHex) return;
  let selected = DEFAULT_AUDIO_TARGET;
  let selectedDevice = DEFAULT_AUDIO_DEVICE;
  let iconColor = DEFAULT_AUDIO_ICON_COLOR;
  let sources = [];
  let devices = [];
  const action = AUDIO_ACTIONS.has(documentRef.documentElement.dataset.action)
    ? documentRef.documentElement.dataset.action : "mute-toggle";

  const render = () => {
    deviceSelect.replaceChildren(...devices.map((item) => {
      const option = documentRef.createElement("option");
      option.value = item.device;
      option.textContent = item.label;
      return option;
    }));
    if (devices.some((item) => item.device === selectedDevice)) {
      deviceSelect.value = selectedDevice;
    }
    const options = sources.filter((item) => item.device === selectedDevice);
    if (!options.some((item) => item.target === selected)) {
      const label = selected === "system" ? "System volume (not active)"
        : selected === DEFAULT_AUDIO_TARGET ? "Spotify (not active)"
          : `${selected.slice(8)} (not active)`;
      options.push({ device: selectedDevice, target: selected, label });
    }
    select.replaceChildren(...options.map((item) => {
      const option = documentRef.createElement("option");
      option.value = item.target;
      option.textContent = item.label;
      return option;
    }));
    select.value = selected;
  };

  const apply = (raw) => {
    selected = normalizeAudioTarget(raw?.audioTarget) || DEFAULT_AUDIO_TARGET;
    selectedDevice = normalizeAudioDevice(raw?.audioDevice) ?? DEFAULT_AUDIO_DEVICE;
    iconColor = normalizeAudioIconColor(raw?.iconColor);
    color.value = iconColor;
    colorHex.value = iconColor;
    render();
  };
  const requestSources = () => sdk.sendToPlugin({ type: "requestAudioSources" });

  sdk.onConnected(() => requestSources());
  sdk.onAdd((event) => { apply(event?.param); requestSources(); });
  sdk.onParamFromApp((event) => apply(event?.param));
  sdk.onParamFromPlugin((event) => apply(event?.param));
  sdk.onDidReceiveSettings?.((event) => apply(event?.settings));
  sdk.onSendToPropertyInspector((event) => {
    sources = normalizeAudioSources(event?.payload?.audioSources);
    devices = normalizeAudioDevices(event?.payload?.audioDevices);
    if (devices.length > 0 && !devices.some((item) => item.device === selectedDevice)) {
      selectedDevice = (devices.find((item) => item.isDefault) || devices[0]).device;
    }
    render();
  });
  documentRef.querySelector("form")?.addEventListener("change", (event) => {
    if (event.target === deviceSelect) {
      selectedDevice = normalizeAudioDevice(deviceSelect.value) ?? DEFAULT_AUDIO_DEVICE;
      render();
    } else if (event.target === select) {
      selected = normalizeAudioTarget(select.value) || DEFAULT_AUDIO_TARGET;
    } else if (event.target === color) {
      iconColor = normalizeAudioIconColor(color.value);
      colorHex.value = iconColor;
    } else if (event.target === colorHex) {
      iconColor = normalizeAudioIconColor(colorHex.value);
      color.value = iconColor;
      colorHex.value = iconColor;
    } else {
      return;
    }
    sdk.sendParamFromPlugin({ audioTarget: selected, audioDevice: selectedDevice, iconColor });
  });
  apply({});
  sdk.connect(`com.arkamax404.ulanzi.mediacontrol.${action}`);
}

if (typeof document !== "undefined" && typeof $UD !== "undefined") {
  startInspector($UD, document);
}

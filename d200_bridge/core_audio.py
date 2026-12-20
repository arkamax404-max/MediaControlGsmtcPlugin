from contextlib import contextmanager
from dataclasses import dataclass
from threading import Lock
from typing import Callable, Protocol


VOLUME_STEP = 0.05
DEFAULT_AUDIO_TARGET = "process:spotify.exe"
SYSTEM_AUDIO_TARGET = "system"
DEFAULT_AUDIO_DEVICE = ""
MAX_AUDIO_SOURCES = 64
MAX_AUDIO_DEVICES = 16


class AudioSession(Protocol):
    @property
    def process_name(self) -> str: ...

    def get_volume(self) -> float: ...

    def set_volume(self, value: float) -> None: ...

    def get_mute(self) -> bool: ...

    def set_mute(self, value: bool) -> None: ...


class AudioEndpoint(Protocol):
    def get_volume(self) -> float: ...

    def set_volume(self, value: float) -> None: ...

    def get_mute(self) -> bool: ...

    def set_mute(self, value: bool) -> None: ...


class DeviceEnumerator(Protocol):
    def devices(self): ...


class _PycawSession:
    def __init__(self, session, psutil_module):
        self._session = session
        self._psutil = psutil_module

    @property
    def process_name(self):
        pid = int(self._session.ProcessId)
        if pid <= 0:
            raise ValueError("Audio session has no process")
        return self._psutil.Process(pid).name()

    def get_volume(self):
        return float(self._session.SimpleAudioVolume.GetMasterVolume())

    def set_volume(self, value):
        self._session.SimpleAudioVolume.SetMasterVolume(float(value), None)

    def get_mute(self):
        return bool(self._session.SimpleAudioVolume.GetMute())

    def set_mute(self, value):
        self._session.SimpleAudioVolume.SetMute(bool(value), None)


class _PycawEndpoint:
    def __init__(self, endpoint):
        self._endpoint = endpoint

    def get_volume(self):
        return float(self._endpoint.GetMasterVolumeLevelScalar())

    def set_volume(self, value):
        self._endpoint.SetMasterVolumeLevelScalar(float(value), None)

    def get_mute(self):
        return bool(self._endpoint.GetMute())

    def set_mute(self, value):
        self._endpoint.SetMute(bool(value), None)


@dataclass(frozen=True)
class AudioDeviceSnapshot:
    device_id: str
    label: str
    is_default: bool
    endpoint: AudioEndpoint | None
    sessions: tuple


class PycawDeviceEnumerator:
    """Enumerates active render devices and their audio sessions."""

    @contextmanager
    def devices(self):
        import comtypes
        import psutil
        from pycaw.pycaw import (AudioSession, AudioUtilities, DEVICE_STATE,
                                 EDataFlow, IAudioSessionControl2)

        comtypes.CoInitialize()
        try:
            default_id = None
            try:
                default_id = str(AudioUtilities.GetSpeakers().id)
            except Exception:
                pass
            snapshots = []
            for device in AudioUtilities.GetAllDevices(
                    EDataFlow.eRender.value, DEVICE_STATE.ACTIVE.value):
                try:
                    endpoint = _PycawEndpoint(device.EndpointVolume)
                except Exception:
                    endpoint = None
                try:
                    sessions = self._sessions(
                        device, psutil, AudioSession, IAudioSessionControl2)
                except Exception:
                    sessions = ()
                snapshots.append(AudioDeviceSnapshot(
                    str(device.id),
                    str(device.FriendlyName or ""),
                    str(device.id) == default_id,
                    endpoint,
                    tuple(sessions),
                ))
            yield snapshots
        finally:
            comtypes.CoUninitialize()

    @staticmethod
    def _sessions(device, psutil, AudioSession, IAudioSessionControl2):
        manager = device.AudioSessionManager
        session_enumerator = manager.GetSessionEnumerator()
        count = session_enumerator.GetCount()
        sessions = []
        for index in range(count):
            control = session_enumerator.GetSession(index)
            if control is None:
                continue
            control2 = control.QueryInterface(IAudioSessionControl2)
            if control2 is not None:
                sessions.append(_PycawSession(AudioSession(control2), psutil))
        return sessions


@dataclass(frozen=True)
class AudioCommandResult:
    status: str
    applied_count: int
    failed_count: int
    state: dict

    @property
    def ok(self):
        return self.status == "ok"

    def public(self):
        return {
            "ok": self.ok,
            "status": self.status,
            "applied_count": self.applied_count,
            "failed_count": self.failed_count,
            **self.state,
        }


class CoreAudioController:
    def __init__(self, cache, enumerator=None):
        self.cache = cache
        self._enumerator = enumerator or PycawDeviceEnumerator()
        self._transaction_lock = Lock()

    def refresh(self):
        with self._transaction_lock:
            return self._refresh_locked()

    def _refresh_locked(self):
        try:
            with self._enumerator.devices() as devices:
                spotify = self._default_device_sessions(devices)
                state, failures = self._read_state(spotify)
                self._attach_device_inventory(state, devices)
        except Exception:
            self.cache.audio_unavailable()
            return False
        self.cache.update_audio(state)
        return bool(spotify) and failures == 0

    def command(self, action, audio_target=DEFAULT_AUDIO_TARGET, audio_device=None):
        methods: dict[str, Callable] = {
            "volume-up": lambda sessions: self._adjust_volume(sessions, VOLUME_STEP),
            "volume-down": lambda sessions: self._adjust_volume(sessions, -VOLUME_STEP),
            "mute-toggle": self._toggle_mute,
        }
        operation = methods.get(action)
        if operation is None:
            raise ValueError("Unsupported audio command")
        target = self.normalize_target(audio_target)
        if target is None:
            raise ValueError("Unsupported audio target")
        device = self.normalize_device(audio_device)
        if device is None:
            raise ValueError("Unsupported audio device")

        with self._transaction_lock:
            return self._command_locked(operation, target, device)

    def _command_locked(self, operation, target, device):
        try:
            with self._enumerator.devices() as devices:
                selected_device = self._select_device(devices, device)
                selected = (self._selected_sessions(selected_device, target)
                            if selected_device is not None else [])
                if not selected:
                    default_sessions = self._default_device_sessions(devices)
                    default, _default_failures = self._read_state(default_sessions)
                    self._attach_device_inventory(default, devices)
                    self.cache.update_audio(default)
                    return AudioCommandResult("no_audio", 0, 0,
                                              self._unavailable_state())
                applied, failures = operation(selected)
                state, read_failures = self._read_state(selected)
                failures += read_failures
                default_sessions = self._default_device_sessions(devices)
                default, _default_failures = self._read_state(default_sessions)
                self._attach_device_inventory(default, devices)
        except Exception:
            self.cache.audio_unavailable()
            return AudioCommandResult("failed", 0, 1, self._unavailable_state())

        self.cache.update_audio(default)
        if failures:
            status = "partial_failure" if applied else "failed"
        else:
            status = "ok"
        return AudioCommandResult(status, applied, failures, state)

    def stop(self):
        self.cache.audio_unavailable()

    @classmethod
    def _default_device(cls, devices):
        if not devices:
            return None
        return next((device for device in devices if device.is_default), devices[0])

    @classmethod
    def _select_device(cls, devices, device_id):
        if not devices:
            return None
        if not device_id:
            return cls._default_device(devices)
        return next((device for device in devices if device.device_id == device_id), None)

    @classmethod
    def _default_device_sessions(cls, devices):
        device = cls._default_device(devices)
        if device is None:
            return []
        return cls._session_groups(device.sessions).get(DEFAULT_AUDIO_TARGET, [])

    @classmethod
    def _selected_sessions(cls, device, target):
        if target == SYSTEM_AUDIO_TARGET:
            return [device.endpoint] if device.endpoint is not None else []
        groups = cls._session_groups(device.sessions)
        return groups.get(target, [])

    @staticmethod
    def normalize_target(value):
        if value == SYSTEM_AUDIO_TARGET:
            return value
        if not isinstance(value, str) or not value.startswith("process:"):
            return None
        process = value[8:].strip().casefold()
        if (not process or len(process) > 128 or any(ord(char) < 32 for char in process)
                or "/" in process or "\\" in process):
            return None
        return "process:" + process

    @staticmethod
    def normalize_device(value):
        if value is None or value == "":
            return DEFAULT_AUDIO_DEVICE
        if not isinstance(value, str):
            return None
        device = value.strip()
        if (not device or len(device) > 256 or "/" in device or "\\" in device
                or any(ord(char) < 32 for char in device)):
            return None
        return device

    @classmethod
    def _session_groups(cls, sessions):
        groups = {}
        for session in sessions:
            try:
                target = cls.normalize_target("process:" + session.process_name)
                if target is not None:
                    groups.setdefault(target, []).append(session)
            except Exception:
                continue
        return groups

    @classmethod
    def _attach_device_inventory(cls, state, devices):
        state["audio_devices"] = cls._device_states(devices)
        state["audio_sources"] = cls._source_states(devices)

    @classmethod
    def _device_states(cls, devices):
        result = []
        for device in devices[:MAX_AUDIO_DEVICES]:
            label = (device.label or "").strip()
            if not label or not device.device_id:
                continue
            result.append({
                "device": device.device_id,
                "label": label,
                "is_default": bool(device.is_default),
            })
        return result

    @classmethod
    def _source_states(cls, devices):
        sources = []
        for device in devices:
            if len(sources) >= MAX_AUDIO_SOURCES:
                break
            groups = cls._session_groups(device.sessions)
            if device.endpoint is not None:
                state, failures = cls._read_state([device.endpoint])
                if state["audio_available"] and failures == 0:
                    sources.append(cls._source_payload(
                        device.device_id, SYSTEM_AUDIO_TARGET, "System volume", state))
            ordered = sorted(groups.items(),
                             key=lambda item: (item[0] != DEFAULT_AUDIO_TARGET, item[0]))
            for target, sessions in ordered:
                if len(sources) >= MAX_AUDIO_SOURCES:
                    break
                state, failures = cls._read_state(sessions)
                if not state["audio_available"] or failures:
                    continue
                process = target[8:]
                label = process[:-4] if process.endswith(".exe") else process
                sources.append(cls._source_payload(device.device_id, target, label, state))
        return sources

    @staticmethod
    def _source_payload(device, target, label, state):
        return {
            "device": device,
            "target": target,
            "label": label,
            "volume_percent": state["volume_percent"],
            "is_muted": state["is_muted"],
            "session_count": state["audio_session_count"],
            "mixed": state["audio_mixed"],
        }

    @staticmethod
    def _adjust_volume(sessions, delta):
        applied = 0
        failures = 0
        for session in sessions:
            try:
                current = session.get_volume()
                session.set_volume(max(0.0, min(1.0, current + delta)))
                applied += 1
            except Exception:
                failures += 1
        return applied, failures

    @staticmethod
    def _toggle_mute(sessions):
        mute_states = []
        try:
            for session in sessions:
                mute_states.append(session.get_mute())
        except Exception:
            return 0, 1

        target = not all(mute_states)
        applied = 0
        failures = 0
        for session in sessions:
            try:
                session.set_mute(target)
                applied += 1
            except Exception:
                failures += 1
        return applied, failures

    @classmethod
    def _read_state(cls, sessions):
        readings = []
        failures = 0
        for session in sessions:
            try:
                readings.append((session.get_volume(), session.get_mute()))
            except Exception:
                failures += 1
        if not readings:
            return cls._unavailable_state(), failures

        volumes = [max(0, min(100, round(volume * 100))) for volume, _mute in readings]
        mutes = [mute for _volume, mute in readings]
        return {
            "audio_available": True,
            "volume_percent": round(sum(volumes) / len(volumes)),
            "is_muted": all(mutes),
            "audio_session_count": len(readings),
            "audio_mixed": len(set(volumes)) > 1 or len(set(mutes)) > 1,
        }, failures

    @staticmethod
    def _unavailable_state():
        return {
            "audio_available": False,
            "volume_percent": None,
            "is_muted": False,
            "audio_session_count": 0,
            "audio_mixed": False,
        }

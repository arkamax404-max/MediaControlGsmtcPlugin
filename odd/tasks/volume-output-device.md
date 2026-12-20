# Volume output-device selection (Windows)

Add per-key output-device selection to the volume controls (Volume Up / Volume Down / Mute Toggle), alongside the existing audio-source selector. Windows-only; scope volume/mute to the chosen device without switching the Windows default device.

## Specs

- **S1** — "vamos a incorporar una mejora al repo del MediaControl, inicialmente en la version de Windows únicamente. Quiero que en los controles del control volumen pueda ademas de seleccionar una fuente de sonido porder elegir tambien el dispositivo de salida"
- **S2** (clarification) — Selecting an output device **scopes** the volume/mute control to that device (its master volume and the app sessions playing on it); it does **not** change the Windows default output device. The audio-source list is filtered by the chosen device.
- **S3** — Contract: `audio_device` is an opaque Windows MMDevice id string; empty/absent means the default render device. Source `system` = selected device's master volume; `process:<name>` = that process's sessions on the selected device.

## Tasks

- **T1** Backend: enumerate render devices and per-device sessions; device-aware `command(action, target, device)` (S1 S2 S3) — inline — commit `feat(audio): enumerate output devices and scope volume`
- **T2** Backend: publish `audio_devices` and add `device` to each `audio_sources` item in state (S3) — inline — same commit
- **T3** Backend: accept `audio_device` in the bridge command payload and route it (S3) — inline — same commit
- **T4** Backend tests: rewrite/expand `test_core_audio.py`, update `test_d200_bridge.py` (S2 S3) — inline — same commit
- **T5** Node plugin: `normalizeAudioDevice`/`normalizeAudioDevices`, `entry.audioDevice`, command body, publish, device-aware render (S2 S3) — subagent — commit `feat(plugin): select output device in volume controls`
- **T6** Property inspector: device dropdown + source filtering + persist `audioDevice` (S2 S3) — subagent — same commit
- **T7** Node/PI tests: expand `test/plugin.test.js` (S2 S3) — subagent — same commit
- **T8** Python runtime: device handling in `now_playing_action.py`, `transport_actions.py`, `bridge_client.py`, `progress_scheduler.py` (S2 S3) — subagent — commit `feat(runtime): select output device in volume controls`
- **T9** Python runtime tests: `test_python_artwork.py`, `test_python_progress.py`, `test_python_transport.py`, `test_ulanzi_runtime.py` (S2 S3) — subagent — same commit

## Log

- **L1** — "vamos a incorporar una mejora al repo del MediaControl, inicialmente en la version de Windows únicamente. Quiero que en los controles del control volumen pueda ademas de seleccionar una fuente de sonido porder elegir tambien el dispositivo de salida"
- **L2** — Clarification: user chose "Aplicar volumen a ese dispositivo" (scope; do not switch the Windows default device; source list filtered by device).
- **L3** — Backend work unit committed as `a880ddc` (`feat(audio): enumerate output devices and scope volume`): core_audio.py, state.py, server.py, test_core_audio.py, test_d200_bridge.py.
- **L4** — Frontends committed: `bc8f694` (`feat(plugin): select output device in volume controls`, Node plugin + property inspectors) and `e6fcaaf` (`feat(runtime): select output device in volume controls`, Python runtime). Full suite green: 306 Python + 70 Node.

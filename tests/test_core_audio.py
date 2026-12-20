import inspect
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

import d200_bridge.core_audio as core_audio
from d200_bridge.core_audio import CoreAudioController
from d200_bridge.state import MediaStateCache


class FakeSession:
    def __init__(self, name="Spotify.exe", volume=0.5, muted=False):
        self.name = name
        self.volume = volume
        self.muted = muted
        self.volume_sets = []
        self.mute_sets = []
        self.fail_name = False
        self.fail_get_volume = False
        self.fail_set_volume = False
        self.fail_get_mute = False
        self.fail_set_mute = False

    @property
    def process_name(self):
        if self.fail_name:
            raise RuntimeError("process disappeared")
        return self.name

    def get_volume(self):
        if self.fail_get_volume:
            raise RuntimeError("session disappeared")
        return self.volume

    def set_volume(self, value):
        self.volume_sets.append(value)
        if self.fail_set_volume:
            raise RuntimeError("set failed")
        self.volume = value

    def get_mute(self):
        if self.fail_get_mute:
            raise RuntimeError("session disappeared")
        return self.muted

    def set_mute(self, value):
        self.mute_sets.append(value)
        if self.fail_set_mute:
            raise RuntimeError("set failed")
        self.muted = value


class FakeDevice:
    def __init__(self, device_id="dev0", label="Speakers", is_default=True,
                 sessions=(), endpoint=None):
        self.device_id = device_id
        self.label = label
        self.is_default = is_default
        self.sessions = tuple(sessions)
        self.endpoint = endpoint


class FakeEnumerator:
    def __init__(self, batches):
        self.batches = list(batches)
        self.calls = 0

    @contextmanager
    def devices(self):
        batch = self.batches[min(self.calls, len(self.batches) - 1)]
        self.calls += 1
        if isinstance(batch, Exception):
            raise batch
        yield batch


class ConcurrentReadSession(FakeSession):
    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self.volume_reads = threading.Barrier(2)
        self.mute_reads = threading.Barrier(2)

    @staticmethod
    def _meet_concurrent_reader(barrier):
        try:
            barrier.wait(timeout=0.5)
        except threading.BrokenBarrierError:
            pass

    def get_volume(self):
        self._meet_concurrent_reader(self.volume_reads)
        return super().get_volume()

    def get_mute(self):
        self._meet_concurrent_reader(self.mute_reads)
        return super().get_mute()


class TransactionProbe:
    def __init__(self):
        self.active = False

    def __enter__(self):
        if self.active:
            raise AssertionError("transaction lock was re-entered")
        self.active = True

    def __exit__(self, exc_type, exc_value, traceback):
        self.active = False


class LockAwareEnumerator(FakeEnumerator):
    def __init__(self, batches, probe):
        super().__init__(batches)
        self.probe = probe

    @contextmanager
    def devices(self):
        if not self.probe.active:
            raise AssertionError("devices enumerated outside transaction lock")
        with super().devices() as devices:
            yield devices


class LockAwareCache(MediaStateCache):
    def __init__(self, probe):
        super().__init__()
        self.probe = probe

    def update_audio(self, state):
        if not self.probe.active:
            raise AssertionError("audio state published outside transaction lock")
        return super().update_audio(state)


class CoreAudioTests(unittest.TestCase):
    def controller(self, batches):
        cache = MediaStateCache()
        enumerator = FakeEnumerator(batches)
        return CoreAudioController(cache, enumerator), cache, enumerator

    @staticmethod
    def run_concurrently(operation):
        start = threading.Barrier(3)

        def invoke():
            start.wait()
            return operation()

        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = [executor.submit(invoke) for _ in range(2)]
            start.wait()
            return [future.result(timeout=5) for future in futures]

    def test_filters_spotify_case_insensitively_and_skips_other_or_invalid_processes(self):
        spotify = FakeSession("sPoTiFy.ExE", 0.4)
        other = FakeSession("browser.exe", 0.8)
        invalid = FakeSession()
        invalid.fail_name = True
        controller, cache, _ = self.controller(
            [[FakeDevice(sessions=[other, invalid, spotify])]])

        self.assertTrue(controller.refresh())
        state = cache.get()
        self.assertEqual(state.audio_session_count, 1)
        self.assertEqual(state.volume_percent, 40)

    def test_lists_current_processes_and_targets_selected_process_or_system(self):
        spotify = FakeSession("Spotify.exe", 0.4)
        browser_one = FakeSession("Browser.exe", 0.7)
        browser_two = FakeSession("browser.EXE", 0.5, muted=True)
        master = FakeSession("system", 0.8)
        cache = MediaStateCache()
        device = FakeDevice(sessions=[spotify, browser_one, browser_two], endpoint=master)
        controller = CoreAudioController(cache, FakeEnumerator([[device]]))

        self.assertTrue(controller.refresh())
        self.assertEqual([(item.target, item.label) for item in cache.get().audio_sources], [
            ("system", "System volume"),
            ("process:spotify.exe", "spotify"),
            ("process:browser.exe", "browser"),
        ])
        browser_result = controller.command("mute-toggle", "process:BROWSER.exe")
        volume_result = controller.command("volume-up", "process:browser.exe")
        system_result = controller.command("mute-toggle", "system")

        self.assertTrue(browser_result.ok)
        self.assertEqual((browser_one.muted, browser_two.muted), (True, True))
        self.assertTrue(volume_result.ok)
        self.assertEqual((browser_one.volume, browser_two.volume), (0.75, 0.55))
        self.assertTrue(system_result.ok)
        self.assertTrue(master.muted)
        self.assertFalse(spotify.muted)

    def test_lists_active_devices_and_scopes_sources_per_device(self):
        speakers = FakeSession("system", 0.8)
        spotify_speakers = FakeSession("Spotify.exe", 0.4)
        headphones = FakeSession("system", 0.6)
        browser_headphones = FakeSession("Browser.exe", 0.3)
        device_a = FakeDevice("devA", "Speakers", True, [spotify_speakers], speakers)
        device_b = FakeDevice("devB", "Headphones", False, [browser_headphones], headphones)
        controller, cache, _ = self.controller([[device_a, device_b]])

        self.assertTrue(controller.refresh())
        state = cache.get()
        self.assertEqual(
            [(item.device, item.label, item.is_default) for item in state.audio_devices], [
                ("devA", "Speakers", True),
                ("devB", "Headphones", False),
            ])
        sources = [(item.device, item.target) for item in state.audio_sources]
        self.assertIn(("devA", "system"), sources)
        self.assertIn(("devA", "process:spotify.exe"), sources)
        self.assertIn(("devB", "system"), sources)
        self.assertIn(("devB", "process:browser.exe"), sources)

    def test_command_targets_the_selected_device(self):
        speakers = FakeSession("system", 0.8)
        spotify_a = FakeSession("Spotify.exe", 0.4)
        headphones = FakeSession("system", 0.6)
        spotify_b = FakeSession("Spotify.exe", 0.9)
        device_a = FakeDevice("devA", "Speakers", True, [spotify_a], speakers)
        device_b = FakeDevice("devB", "Headphones", False, [spotify_b], headphones)
        controller, _cache, _ = self.controller([[device_a, device_b]])

        result = controller.command("volume-up", "process:spotify.exe", "devB")
        self.assertTrue(result.ok)
        self.assertEqual(spotify_a.volume, 0.4)
        self.assertAlmostEqual(spotify_b.volume, 0.95)

        system_b = controller.command("volume-down", "system", "devB")
        self.assertTrue(system_b.ok)
        self.assertAlmostEqual(headphones.volume, 0.55)
        self.assertEqual(speakers.volume, 0.8)

    def test_command_without_device_targets_the_default_device(self):
        speakers = FakeSession("system", 0.8)
        spotify = FakeSession("Spotify.exe", 0.4)
        device = FakeDevice("devA", "Speakers", True, [spotify], speakers)
        controller, _cache, _ = self.controller([[device]])

        result = controller.command("volume-up", "process:spotify.exe")
        self.assertTrue(result.ok)
        self.assertEqual(spotify.volume, 0.45)
        self.assertEqual(speakers.volume, 0.8)

    def test_unknown_device_returns_no_audio(self):
        spotify = FakeSession("Spotify.exe", 0.4)
        device = FakeDevice("devA", "Speakers", True, [spotify])
        controller, _cache, _ = self.controller([[device]])

        result = controller.command("volume-up", "process:spotify.exe", "devB")
        self.assertEqual(result.status, "no_audio")

    def test_normalize_device_accepts_ids_and_rejects_paths_or_control_chars(self):
        self.assertEqual(CoreAudioController.normalize_device(None), "")
        self.assertEqual(CoreAudioController.normalize_device(""), "")
        self.assertEqual(
            CoreAudioController.normalize_device("{0.0.0.00000000}.{guid}"),
            "{0.0.0.00000000}.{guid}")
        self.assertIsNone(CoreAudioController.normalize_device("a/b"))
        self.assertIsNone(CoreAudioController.normalize_device("a\\b"))
        self.assertIsNone(CoreAudioController.normalize_device("a\x01b"))
        self.assertIsNone(CoreAudioController.normalize_device(123))

    def test_refresh_holds_transaction_lock_until_state_is_published(self):
        probe = TransactionProbe()
        cache = LockAwareCache(probe)
        device = FakeDevice(sessions=[FakeSession(volume=0.4)])
        enumerator = LockAwareEnumerator([[device]], probe)
        controller = CoreAudioController(cache, enumerator)
        controller._transaction_lock = probe

        self.assertTrue(controller.refresh())
        self.assertFalse(probe.active)
        self.assertEqual(cache.get().volume_percent, 40)

    def test_adjusts_each_session_once_by_five_percent_clamps_and_does_not_touch_mute(self):
        low = FakeSession(volume=0.02, muted=True)
        high = FakeSession(volume=0.98, muted=False)
        controller, _cache, enumerator = self.controller([[FakeDevice(sessions=[low, high])]])

        down = controller.command("volume-down")
        self.assertEqual((low.volume, high.volume), (0.0, 0.9299999999999999))
        up = controller.command("volume-up")
        up_again = controller.command("volume-up")

        self.assertTrue(down.ok)
        self.assertTrue(up.ok)
        self.assertTrue(up_again.ok)
        self.assertEqual(high.volume, 1.0)
        self.assertEqual(len(low.volume_sets), 3)
        self.assertEqual(len(high.volume_sets), 3)
        self.assertEqual(low.mute_sets + high.mute_sets, [])
        self.assertEqual(enumerator.calls, 3)

    def test_mute_toggle_mutes_all_if_any_unmuted_then_unmutes_if_all_muted(self):
        first = FakeSession(muted=True)
        second = FakeSession(muted=False)
        controller, cache, _ = self.controller([[FakeDevice(sessions=[first, second])]])

        muted = controller.command("mute-toggle")
        self.assertTrue(muted.ok)
        self.assertEqual((first.muted, second.muted), (True, True))
        self.assertTrue(cache.get().is_muted)

        unmuted = controller.command("mute-toggle")
        self.assertTrue(unmuted.ok)
        self.assertEqual((first.muted, second.muted), (False, False))

    def test_concurrent_volume_up_commands_apply_both_increments(self):
        session = ConcurrentReadSession(volume=0.5)
        controller, _cache, _ = self.controller([[FakeDevice(sessions=[session])]])

        results = self.run_concurrently(lambda: controller.command("volume-up"))

        self.assertAlmostEqual(session.volume, 0.6)
        self.assertEqual([result.status for result in results], ["ok", "ok"])
        self.assertEqual([result.applied_count for result in results], [1, 1])
        self.assertEqual([result.failed_count for result in results], [0, 0])
        self.assertEqual(sorted(result.state["volume_percent"] for result in results), [55, 60])

    def test_concurrent_mute_toggles_restore_original_state(self):
        session = ConcurrentReadSession(muted=False)
        controller, _cache, _ = self.controller([[FakeDevice(sessions=[session])]])

        results = self.run_concurrently(lambda: controller.command("mute-toggle"))

        self.assertFalse(session.muted)
        self.assertEqual([result.status for result in results], ["ok", "ok"])
        self.assertEqual([result.applied_count for result in results], [1, 1])
        self.assertEqual([result.failed_count for result in results], [0, 0])
        self.assertEqual(sorted(result.state["is_muted"] for result in results), [False, True])

    def test_reports_mixed_multi_session_state(self):
        controller, cache, _ = self.controller([[
            FakeDevice(sessions=[FakeSession(volume=0.4, muted=True),
                                 FakeSession(volume=0.6, muted=False)])
        ]])
        controller.refresh()
        state = cache.get()
        self.assertTrue(state.audio_available)
        self.assertTrue(state.audio_mixed)
        self.assertEqual(state.volume_percent, 50)
        self.assertFalse(state.is_muted)
        self.assertEqual(state.audio_session_count, 2)

    def test_absence_returns_no_audio_and_clears_only_audio_state(self):
        controller, cache, _ = self.controller([[FakeDevice()]])
        cache.update({"available": True, "title": "Track"})
        result = controller.command("volume-up")
        self.assertEqual(result.status, "no_audio")
        self.assertTrue(cache.get().available)
        self.assertFalse(cache.get().audio_available)

    def test_disappearance_and_partial_failure_do_not_retry_applied_increment(self):
        applied = FakeSession(volume=0.5)
        failed = FakeSession(volume=0.5)
        failed.fail_set_volume = True
        controller, cache, _ = self.controller([[FakeDevice(sessions=[applied, failed])]])

        result = controller.command("volume-up")
        self.assertEqual(result.status, "partial_failure")
        self.assertEqual(result.applied_count, 1)
        self.assertEqual(result.failed_count, 1)
        self.assertEqual(applied.volume_sets, [0.55])
        self.assertEqual(failed.volume_sets, [0.55])
        self.assertTrue(cache.get().audio_available)

    def test_total_enumeration_failure_returns_failed(self):
        controller, cache, _ = self.controller(
            [[FakeDevice(sessions=[FakeSession()])], RuntimeError("COM")])
        controller.refresh()
        result = controller.command("volume-down")
        self.assertEqual(result.status, "failed")
        self.assertFalse(cache.get().audio_available)

    def test_mute_read_failure_makes_no_changes(self):
        healthy = FakeSession(muted=False)
        vanished = FakeSession(muted=False)
        vanished.fail_get_mute = True
        controller, _cache, _ = self.controller([[FakeDevice(sessions=[healthy, vanished])]])
        result = controller.command("mute-toggle")
        self.assertEqual(result.status, "failed")
        self.assertEqual(healthy.mute_sets, [])
        self.assertEqual(vanished.mute_sets, [])

    def test_implementation_never_references_endpoint_volume(self):
        self.assertNotIn("IAudiEndpointVolume", inspect.getsource(core_audio))


if __name__ == "__main__":
    unittest.main()

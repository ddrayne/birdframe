import sys
from types import SimpleNamespace

import numpy as np
import pytest

from birdframe.listener import AudioListener, Chunker, SignalMonitor, inspect_signal


def test_chunker_emits_when_full():
    chunker = Chunker(chunk_samples=4, overlap_samples=1)
    assert chunker.push(np.array([1, 2], dtype=np.float32)) == []
    out = chunker.push(np.array([3, 4, 5], dtype=np.float32))
    assert len(out) == 1
    np.testing.assert_array_equal(out[0], [1, 2, 3, 4])


def test_chunker_retains_overlap_for_next_chunk():
    chunker = Chunker(chunk_samples=4, overlap_samples=1)
    chunker.push(np.arange(4, dtype=np.float32))          # emits [0,1,2,3], keeps [3]
    out = chunker.push(np.array([4, 5, 6], dtype=np.float32))  # [3,4,5,6]
    assert len(out) == 1
    np.testing.assert_array_equal(out[0], [3, 4, 5, 6])


def test_chunker_emits_multiple_when_backlogged():
    chunker = Chunker(chunk_samples=4, overlap_samples=0)
    out = chunker.push(np.arange(8, dtype=np.float32))
    assert len(out) == 2
    np.testing.assert_array_equal(out[0], [0, 1, 2, 3])
    np.testing.assert_array_equal(out[1], [4, 5, 6, 7])


def test_signal_inspection_accepts_changing_audio():
    t = np.arange(48000, dtype=np.float32) / 48000
    audio = (0.08 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)
    reading = inspect_signal(audio)
    assert reading.suspicious_reason is None
    assert reading.dynamic_rms_dbfs > -30
    assert abs(reading.dc_offset) < 1e-4


def test_signal_monitor_rejects_repeated_flat_usb_feed_after_confirmation():
    monitor = SignalMonitor(bad_chunks=3)
    stuck = np.full(48000, 0.0075, dtype=np.float32)
    assert monitor.observe(stuck)[1] is None
    assert monitor.observe(stuck)[1] is None
    reason = monitor.observe(stuck)[1]
    assert reason is not None


def test_signal_monitor_does_not_confuse_quiet_noise_with_a_dead_mic():
    monitor = SignalMonitor(bad_chunks=3)
    noise = np.random.default_rng(7).normal(0, 0.0002, 48000).astype(np.float32)
    for _ in range(5):
        reading, reason = monitor.observe(noise + np.random.default_rng().normal(
            0, 1e-7, noise.shape).astype(np.float32))
        assert reason is None
    assert reading.dynamic_rms_dbfs > -90


def _listener(clock, **kwargs):
    return AudioListener(
        sample_rate=48000, chunk_seconds=15, overlap_seconds=1.5,
        device="USB Microphone", on_chunk=lambda audio, when: None,
        monotonic=lambda: clock[0], **kwargs)


def test_callback_status_requests_a_fresh_stream_after_usb_cycle():
    clock = [10.0]
    listener = _listener(clock)

    class BadStatus:
        def __bool__(self): return True
        def __str__(self): return "device changed"

    listener._sd_callback(np.zeros((32, 1), dtype=np.float32), 32, None, BadStatus())
    assert listener._restart_stream.is_set()
    health = listener.health_snapshot()
    assert health["last_callback_status"] == "device changed"


def test_health_requests_process_restart_when_detector_stalls():
    clock = [200.0]
    listener = _listener(clock, detector_timeout_seconds=120)
    with listener._lock:
        listener._state = "listening"
        listener._last_callback_at = 200.0
        listener._processing_started_at = 50.0
    health = listener.health_snapshot()
    assert health["state"] == "detector stalled"
    assert health["healthy"] is False
    assert health["restart_required"] is True


def test_health_catches_callback_stall_even_if_stream_is_still_open():
    clock = [30.0]
    listener = _listener(clock, callback_timeout_seconds=10)
    with listener._lock:
        listener._state = "listening"
        listener._stream_started_at = 0.0
        listener._last_callback_at = 5.0
    health = listener.health_snapshot()
    assert health["state"] == "audio stalled"
    assert health["healthy"] is False


def test_repeated_reopen_failure_escalates_after_a_working_device_was_unplugged():
    clock = [30.0]
    listener = _listener(clock, process_restart_failures=2)
    listener._stop.set()  # make recovery backoff return immediately in the unit test
    listener._ever_received_callback = True
    listener._open_failures = 1
    listener._recover(
        "audio error: Error opening InputStream: Internal PortAudio error")
    health = listener.health_snapshot()
    assert health["state"] == "restart required"
    assert health["restart_required"] is True
    assert "PortAudio" in health["restart_reason"]


OPEN_FAILURE = "audio error: Error opening InputStream: Internal PortAudio error"


@pytest.mark.parametrize(("device", "error"), [
    ("USB Microphone", "No input device matching 'USB Microphone'"),
    (None, "Error querying device -1"),
])
def test_watchdog_waits_for_missing_input_then_restarts_when_it_appears(
        monkeypatch, device, error):
    attempts, probes, budget = [], [], []

    def missing_stream(**kwargs):
        attempts.append(kwargs["device"])
        raise ValueError(error)

    def probe(device_name):
        probes.append(device_name)
        return len(probes) > 1  # the mic appears between two retries

    listener = AudioListener(
        sample_rate=48000, chunk_seconds=15, overlap_seconds=1.5, device=device,
        on_chunk=lambda *_: None, ensure_unmuted=lambda _: False,
        probe_input=probe, allow_cold_restart=lambda: budget.append(1) or True)
    monkeypatch.setitem(sys.modules, "sounddevice", SimpleNamespace(InputStream=missing_stream))

    def after_attempt(_delay):
        health = listener.health_snapshot()
        assert health["consecutive_open_failures"] == len(attempts)
        assert health["restart_required"] == (len(attempts) == 3)
        if len(attempts) == 3:
            listener.stop()

    monkeypatch.setattr(listener._wake, "wait", after_attempt)
    listener._capture_run()
    assert attempts == [device] * 3
    assert probes == [device] * 2
    assert budget == [1]
    assert "stale device list" in listener.health_snapshot()["restart_reason"]


def test_missing_input_waits_for_restart_budget_to_become_available():
    budget = iter([False, True])
    listener = _listener([30.0], process_restart_failures=1,
                         probe_input=lambda _: True,
                         allow_cold_restart=lambda: next(budget))
    listener._stop.set()
    reason = "audio error: No input device matching 'USB Microphone'"
    listener._recover(reason)
    assert listener.health_snapshot()["restart_required"] is False
    listener._recover(reason)
    assert listener.health_snapshot()["restart_required"] is True


def _fail_open(listener, clock, seconds):
    listener._open_started_at = clock[0]
    clock[0] += seconds
    listener._recover(OPEN_FAILURE)


def test_instant_open_failures_in_a_fresh_process_restart_when_budget_allows():
    # coreaudiod restarted: the mic answers but PortAudio's device list is stale.
    clock = [30.0]
    budget = []
    listener = _listener(clock, process_restart_failures=2,
                         allow_cold_restart=lambda: budget.append(1) or True)
    listener._stop.set()
    _fail_open(listener, clock, 0.2)
    assert listener.health_snapshot()["restart_required"] is False
    _fail_open(listener, clock, 0.2)
    health = listener.health_snapshot()
    assert health["restart_required"] is True
    assert "stale device list" in health["restart_reason"]
    assert budget == [1]


def test_cold_restart_respects_the_budget_and_reports_the_stuck_mic_once():
    clock = [30.0]
    stuck = []
    listener = _listener(clock, process_restart_failures=2,
                         allow_cold_restart=lambda: False, on_stuck=stuck.append)
    listener._stop.set()
    for _ in range(4):
        _fail_open(listener, clock, 0.2)
    assert listener.health_snapshot()["restart_required"] is False
    assert stuck == [OPEN_FAILURE]


def test_hanging_open_failures_report_a_wedged_mic_instead_of_restarting():
    # CoreAudio itself is wedged: each open hangs for minutes. A restart can't
    # fix that, so tell the person rather than spend the restart budget.
    clock = [30.0]
    budget, stuck = [], []
    listener = _listener(clock, process_restart_failures=2,
                         allow_cold_restart=lambda: budget.append(1) or True,
                         on_stuck=stuck.append)
    listener._stop.set()
    _fail_open(listener, clock, 840)
    _fail_open(listener, clock, 840)
    assert listener.health_snapshot()["restart_required"] is False
    assert budget == []
    assert stuck == [OPEN_FAILURE]


def test_missing_microphone_at_startup_does_not_create_process_restart_loop():
    clock = [30.0]
    listener = _listener(clock, process_restart_failures=2)
    listener._stop.set()
    listener._open_failures = 1
    listener._recover(
        "audio error: Error opening InputStream: Internal PortAudio error")
    assert listener.health_snapshot()["restart_required"] is False


def test_pause_closes_stream_and_discards_partial_audio_on_resume(monkeypatch):
    import threading
    import time

    streams, chunks = [], []
    opened = threading.Event()

    class Stream:
        def __init__(self, **kwargs):
            self.callback = kwargs['callback']
            self.closed = threading.Event()
            streams.append(self)

        def __enter__(self):
            opened.set()
            return self

        def __exit__(self, *args):
            self.closed.set()

        def feed(self, values):
            a = np.asarray(values, dtype=np.float32).reshape(-1, 1)
            self.callback(a, len(a), None, None)

    monkeypatch.setitem(sys.modules, 'sounddevice', SimpleNamespace(InputStream=Stream))
    listener = AudioListener(sample_rate=1, chunk_seconds=4, overlap_seconds=0,
                             device='test', on_chunk=lambda audio, when: chunks.append(audio),
                             ensure_unmuted=lambda _: False)

    def until(predicate):
        deadline = time.monotonic() + 3
        while not predicate() and time.monotonic() < deadline:
            time.sleep(.01)
        assert predicate()

    listener.start()
    try:
        assert opened.wait(2)
        first = streams[0]
        first.feed([1, 2])
        until(lambda: len(listener._chunker._buf) == 2)
        listener.pause()
        assert first.closed.wait(2)
        assert listener.health_snapshot()['state'] == 'paused'
        assert not listener.health_snapshot()['restart_required']
        first.feed([20, 21])  # late callback from the old stream
        time.sleep(.15)
        assert len(streams) == 1
        listener.resume()
        until(lambda: len(streams) == 2)
        streams[1].feed([3, 4, 5, 6])
        until(lambda: len(chunks) == 1)
        np.testing.assert_array_equal(chunks[0], [3, 4, 5, 6])
    finally:
        listener.stop()
        listener.join(2)


def test_pause_masks_watchdog_restart_while_intentionally_paused():
    listener = _listener([200.0], detector_timeout_seconds=10)
    with listener._lock:
        listener._processing_started_at = 1.0
    listener.pause()
    health = listener.health_snapshot()
    assert health['state'] == 'paused'
    assert not health['healthy'] and not health['restart_required']
    assert health['detector_processing_ago_s'] == 199


def test_default_input_is_reported_muted_without_repair(monkeypatch):
    import threading
    import time
    calls = []
    opened = threading.Event()
    class Stream:
        def __init__(self, **kwargs): pass
        def __enter__(self): opened.set(); return self
        def __exit__(self, *args): pass
    monkeypatch.setitem(sys.modules, 'sounddevice', SimpleNamespace(InputStream=Stream))
    listener = AudioListener(10, 1, 0, None, lambda *_: None,
                             ensure_unmuted=lambda name: calls.append(name),
                             input_muted=lambda name: True)
    listener.start()
    try:
        assert opened.wait(2)
        deadline = time.monotonic() + 2
        while listener.health_snapshot()['state'] != 'muted' and time.monotonic() < deadline:
            time.sleep(.01)
        assert listener.health_snapshot()['state'] == 'muted'
        assert not listener.health_snapshot()['healthy']
        assert calls == []
    finally:
        listener.stop()
        listener.join(2)


def test_pause_before_open_prevents_mute_repair(monkeypatch):
    import threading
    import time
    repairs = []
    monkeypatch.setitem(sys.modules, 'sounddevice', SimpleNamespace(InputStream=lambda **kw: None))
    listener = AudioListener(10, 1, 0, 'USB Microphone', lambda *_: None,
                             ensure_unmuted=lambda name: repairs.append(name),
                             input_muted=lambda name: True)
    listener.pause()
    thread = threading.Thread(target=listener._capture_run, daemon=True)
    thread.start()
    try:
        time.sleep(.15)
        assert repairs == []
        assert listener.health_snapshot()['state'] == 'paused'
    finally:
        listener.stop()
        thread.join(2)

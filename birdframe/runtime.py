"""Thread orchestration and the shared runtime state (no rumps/macOS here)."""
from __future__ import annotations

import logging
import math
import os
import tempfile
from contextlib import nullcontext
import threading
from dataclasses import replace
from datetime import datetime
from pathlib import Path
from typing import Callable

from birdframe.styles import slugify
from birdframe.delivery import record_delivery

log = logging.getLogger("birdframe")


class Runtime:
    def __init__(self, config, store, detector, artist, publisher,
                 now: Callable[[], datetime] = datetime.now,
                 clips_dir=None, backup_dir=None, on_first_ever=None, notify=None):
        self.config = config
        self.store = store
        self.detector = detector
        self.artist = artist
        self.publisher = publisher
        self.now = now
        self.clips_dir = Path(clips_dir) if clips_dir else None
        self.backup_dir = Path(backup_dir) if backup_dir else None
        self.on_first_ever = on_first_ever    # callback(common_name) for notifications
        self.notify = notify or (lambda title, msg: None)
        self.new_species_today = False
        # Rehydrate from the store so a mid-day restart doesn't re-fire a
        # schedule slot that was already handled. A failed delivery still
        # counts as handled: its image remains archived and the shared frame
        # must not be revisited later.
        handled = []
        if store:
            handled = [store.last_posted_at(), store.last_automatic_image_at(),
                       store.last_scheduled_slot_at()]
        self.last_post: datetime | None = max(
            (when for when in handled if when is not None), default=None)
        self.last_detection_at: datetime | None = None
        self.status = "starting"
        self._seen_today: set[str] = set()
        self._today = now().date()
        self._started = now()
        self._last_backup_day = None
        self._lock = threading.Lock()

    @classmethod
    def for_test(cls, store, detector, now):
        rt = cls.__new__(cls)
        rt.config = None
        rt.store = store
        rt.detector = detector
        rt.artist = None
        rt.publisher = None
        rt.now = now
        rt.clips_dir = None
        rt.backup_dir = None
        rt.on_first_ever = None
        rt.notify = lambda title, msg: None
        rt.new_species_today = False
        rt.last_post = None
        rt.last_detection_at = None
        rt.status = "starting"
        rt._seen_today = set()
        rt._today = now().date()
        rt._started = now()
        rt._last_backup_day = None
        rt._lock = threading.Lock()
        return rt

    def should_restart_for_freshness(self, now: datetime) -> bool:
        """True once a day at the configured quiet hour, after a few hours up —
        a clean self-restart bounds any slow resource creep (memory, TF state).
        The LaunchAgent brings it right back."""
        hour = getattr(self.config, "daily_restart_hour", -1)
        if hour is None or hour < 0:
            return False
        up_hours = (now - self._started).total_seconds() / 3600
        return now.hour == hour and up_hours >= 3

    def on_chunk(self, audio, when: datetime) -> None:
        self.on_chunk_guarded(audio, when, lambda: nullcontext(True))

    def on_chunk_guarded(self, audio, when: datetime, commit_guard) -> None:
        from birdframe.acoustics import measure_detection
        dets = self.detector.predict_chunk(audio, self.detector.sample_rate, when)
        with commit_guard() as valid:
            if not valid:
                return
            self.roll_day(when)
            if len(audio):
                self.store.record_listening(when, len(audio) / self.detector.sample_rate)
            with self._lock:
                for raw_det in dets:
                    metrics = measure_detection(
                        audio, self.detector.sample_rate,
                        raw_det.segment_start_s, raw_det.segment_end_s)
                    det = replace(raw_det, **vars(metrics)) if metrics else raw_det
                    first_ever = self.store.first_ever(det.common_name)
                    self.store.add_detection(det)
                    self.last_detection_at = det.timestamp
                    self._save_clip(audio, det, det.timestamp)
                    if det.common_name not in self._seen_today:
                        self._seen_today.add(det.common_name)
                        self.new_species_today = True
                        if first_ever and self.on_first_ever:
                            try:
                                self.on_first_ever(det.common_name)
                            except Exception:
                                pass

    def _save_clip(self, audio, det, when: datetime) -> None:
        """Keep the best-sounding clip per species per day, so you can listen back."""
        if self.clips_dir is None:
            return
        day = when.strftime("%Y-%m-%d")
        best = self.store.best_clip_confidence(day, det.common_name)
        if best is not None and det.confidence <= best:
            return
        try:
            import soundfile as sf
            day_dir = self.clips_dir / day
            day_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
            path = day_dir / f"{slugify(det.common_name)}.ogg"
            rate = self.detector.sample_rate
            start, end = det.segment_start_s, det.segment_end_s
            samples = audio
            if (start is not None and end is not None and math.isfinite(start)
                    and math.isfinite(end) and 0 <= start < end <= len(audio) / rate):
                left = max(0, math.floor((start - 1) * rate))
                right = min(len(audio), math.ceil((end + 1) * rate))
                samples = audio[left:right]
            fd, temporary = tempfile.mkstemp(prefix=".clip-", suffix=".ogg", dir=day_dir)
            try:
                with os.fdopen(fd, "wb") as file:
                    sf.write(file, samples, rate, format="OGG", subtype="VORBIS")
                os.replace(temporary, path)
            finally:
                if os.path.exists(temporary):
                    os.unlink(temporary)
            self.store.upsert_clip(day, det.common_name, det.scientific_name,
                                   det.confidence, str(path), when)
        except Exception as exc:  # never let clip-saving break detection
            log.warning("Could not save clip for %s: %s", det.common_name, exc)

    def roll_day(self, when: datetime) -> None:
        if when.date() != self._today:
            self._today = when.date()
            self._seen_today = set()
            self.new_species_today = False

    def scheduler_state(self, now: datetime):
        from birdframe.scheduler import SchedulerState, parse_slots
        c = self.config
        return SchedulerState(
            mode=c.post_mode,
            slots=parse_slots(getattr(c, "post_times", ""), c.post_time),
            last_post=self.last_post,
            live_min_gap_minutes=c.live_min_gap_minutes,
            live_window_start=c.live_window_start, live_window_end=c.live_window_end,
            new_species_today=self.new_species_today,
        )

    def tick(self, now: datetime | None = None) -> None:
        from birdframe.scheduler import decide
        now = now or self.now()
        self.ensure_backup(now)
        decision = decide(self.scheduler_state(now), now)
        if decision:
            trigger, slot = decision
            self.scheduled_post(now, trigger, slot)

    def scheduled_post(self, when: datetime, trigger: str,
                       slot: tuple[str, str] | None) -> str:
        """An automatic post (schedule slot or live edition), with the guards a
        manual 'Post now' deliberately skips: never repost an unchanged picture,
        and never replace a real painting with a fallback poster."""
        if trigger == "daily":
            if not slot:
                raise ValueError("Daily posts require a schedule slot")
            if not self.store.reserve_scheduled_slot(when, slot[0]):
                self.last_post = when
                return "already handled"
            try:
                result = self._scheduled_post_once(when, trigger, slot)
            except Exception:
                self.store.finish_scheduled_slot(when, slot[0], "error")
                raise
            self.store.finish_scheduled_slot(when, slot[0], result)
            return result
        return self._scheduled_post_once(when, trigger, slot)

    def _scheduled_post_once(self, when: datetime, trigger: str,
                             slot: tuple[str, str] | None) -> str:
        # Handled up front: a skipped or failed slot must not re-fire every tick.
        self.last_post = when
        label = slot[1] if slot else ""
        rec = self.artist.generate(
            when, trigger="scheduled" if trigger == "daily" else "live",
            slot_label=label, slot_time=slot[0] if slot else "")
        if rec is None:
            return "nothing to post"          # no reliable birds yet
        edition = label or (slot[0] if slot else "live")
        if rec.posted_at is not None:
            # The artist reused the picture already on the frame — same birds.
            self.notify("Nothing new to post",
                        f"The {edition} picture was already sent.")
            return "unchanged"
        if "(fallback)" in rec.style and self.store.real_posted_on_day(
                when.strftime("%Y-%m-%d")):
            # Budget spent or the painter failed; a poster never covers a painting.
            self.notify("Kept today's painting",
                        f"The {edition} edition would have been a text poster, "
                        "so it was skipped.")
            return "kept painting"
        with open(rec.path, "rb") as fh:
            result = self.publisher.publish(fh.read())
        record_delivery(self.store, self.publisher, rec.id, when, result)
        if result.status == "unreachable":
            self.notify("Couldn't reach the frame",
                        "The picture is saved in the archive. The frame was left alone.")
        self.new_species_today = False
        return result.status

    def ensure_backup(self, now: datetime | None = None):
        """Create at most one consistent database snapshot per calendar day."""
        if self.backup_dir is None:
            return None
        now = now or self.now()
        if self._last_backup_day == now.date():
            return None
        from birdframe.backups import create_daily_backup
        try:
            path, created = create_daily_backup(
                self.store, self.backup_dir, now,
                keep_days=getattr(self.config, "backup_keep_days", 30),
            )
            self._last_backup_day = now.date()
            if created:
                log.info("Database backup created: %s", path)
            return path
        except Exception as exc:
            log.warning("Database backup failed: %s", exc)
            return None

    def post_now(self, when: datetime | None = None, force_paid: bool = False) -> str:
        when = when or self.now()
        rec = self.artist.generate(when, force_paid=force_paid)
        if rec is None:
            return "nothing to post"          # no birds, or nothing changed
        with open(rec.path, "rb") as fh:
            # An explicit user post (force_paid) also overrides any frame hold.
            result = self.publisher.publish(fh.read(), force=force_paid)
        record_delivery(self.store, self.publisher, rec.id, when, result)
        if result.status == "unreachable":
            self.notify("Couldn't reach the frame",
                        "Today's picture is saved in the archive. The frame was left alone.")
        self.last_post = when
        self.new_species_today = False
        return result.status

    def species_today(self):
        return self.store.species_for_day(self.now())

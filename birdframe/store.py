"""SQLite persistence for detections and generated images."""
from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from functools import wraps
from pathlib import Path


@dataclass
class Detection:
    timestamp: datetime
    scientific_name: str
    common_name: str
    confidence: float
    id: int | None = None
    segment_start_s: float | None = None
    segment_end_s: float | None = None
    rms_dbfs: float | None = None
    peak_dbfs: float | None = None
    noise_floor_dbfs: float | None = None
    snr_db: float | None = None
    occurred_at: str | None = None


@dataclass
class SpeciesDay:
    common_name: str
    scientific_name: str
    count: int
    first_heard: datetime
    last_heard: datetime
    peak_hour: int
    best_confidence: float


@dataclass
class ImageRecord:
    id: int
    generated_at: datetime
    path: str
    style: str
    prompt: str
    species: list[str]
    posted_at: datetime | None
    source_day: str | None = None
    style_reason: str = ""
    art_profile: dict | None = None
    trigger: str | None = None


_ISO = "%Y-%m-%dT%H:%M:%S"


def _pack_time_species(counts: dict[str, int], limit: int = 8) -> dict:
    """Compact a time bucket while preserving how many voices it contained."""
    ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return {
        "species_count": len(ranked),
        "species": [{"common_name": name, "count": count}
                    for name, count in ranked[:limit]],
    }


def _serialize_public_methods(cls):
    """Keep one shared sqlite3 connection safe across app worker threads.

    A store call may execute and consume several cursors.  Locking only writes
    still lets dashboard requests interleave those cursor operations on the
    same connection, which can produce transiently corrupt ``sqlite3.Row``
    values.  The re-entrant lock also permits store methods to call one another;
    ``Condition.wait`` releases it fully while a realtime query is waiting.
    """
    def synchronized(method):
        @wraps(method)
        def wrapper(self, *args, **kwargs):
            with self._lock:
                return method(self, *args, **kwargs)
        return wrapper

    for name, method in tuple(vars(cls).items()):
        if not name.startswith("_") and callable(method):
            setattr(cls, name, synchronized(method))
    return cls


@_serialize_public_methods
class Store:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._new_detection = threading.Condition(self._lock)
        self._conn = sqlite3.connect(str(self.path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._migrate()

    def _migrate(self) -> None:
        with self._conn:
            self._conn.execute(
                """CREATE TABLE IF NOT EXISTS detections (
                    id INTEGER PRIMARY KEY,
                    ts TEXT NOT NULL,
                    day TEXT NOT NULL,
                    scientific_name TEXT NOT NULL,
                    common_name TEXT NOT NULL,
                    confidence REAL NOT NULL)"""
            )
            detection_columns = {r["name"] for r in self._conn.execute(
                "PRAGMA table_info(detections)").fetchall()}
            for name in ("rms_dbfs", "peak_dbfs", "noise_floor_dbfs", "snr_db"):
                if name not in detection_columns:
                    self._conn.execute(f"ALTER TABLE detections ADD COLUMN {name} REAL")
            if "occurred_at" not in detection_columns:
                self._conn.execute("ALTER TABLE detections ADD COLUMN occurred_at TEXT")
            # Deleting the last row in a plain INTEGER PRIMARY KEY table lets
            # SQLite reuse its id. Keep the stream watermark across vetoes.
            self._conn.execute(
                "CREATE TABLE IF NOT EXISTS stream_state (singleton INTEGER PRIMARY KEY,"
                " epoch TEXT NOT NULL, cursor INTEGER NOT NULL)")
            self._conn.execute(
                "INSERT OR IGNORE INTO stream_state SELECT 1, ?, COALESCE(MAX(id), 0)"
                " FROM detections", (uuid.uuid4().hex,))
            self._conn.execute(
                "CREATE TABLE IF NOT EXISTS listening_intervals (start REAL PRIMARY KEY, end REAL NOT NULL)")
            self._conn.execute("CREATE INDEX IF NOT EXISTS idx_listened_end ON listening_intervals(end)")
            self._conn.execute(
                "CREATE TABLE IF NOT EXISTS frame_delivery (image_id INTEGER PRIMARY KEY,"
                " requested_at TEXT NOT NULL, job_id TEXT, item_id TEXT, state TEXT NOT NULL,"
                " simulated INTEGER)")
            self._conn.execute(
                "CREATE TABLE IF NOT EXISTS render_attempts (id INTEGER PRIMARY KEY,"
                " started TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,"
                " trigger TEXT NOT NULL, slot TEXT UNIQUE, state TEXT NOT NULL,"
                " prompt_hash TEXT NOT NULL, receipt TEXT)")
            self._conn.execute("CREATE INDEX IF NOT EXISTS idx_render_time ON render_attempts(started)")
            self._conn.execute(
                "CREATE TABLE IF NOT EXISTS scheduled_slots ("
                " day TEXT NOT NULL, slot TEXT NOT NULL, started TEXT NOT NULL,"
                " state TEXT NOT NULL, PRIMARY KEY (day, slot))")
            self._conn.execute("CREATE INDEX IF NOT EXISTS idx_scheduled_started ON scheduled_slots(started)")
            self._conn.execute("CREATE INDEX IF NOT EXISTS idx_det_day ON detections(day)")
            # Read-only dashboard exploration grows much faster than the original
            # day view. These indexes do not alter a detection; they keep species
            # dossiers and date-range charts responsive as the archive reaches
            # hundreds of thousands of rows.
            self._conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_det_species_ts"
                " ON detections(common_name, ts)"
            )
            self._conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_det_day_species"
                " ON detections(day, common_name)"
            )
            # The live feed, the rolling capture window and "last heard" all
            # order or range-scan by timestamp. Without this, every 5-second
            # dashboard poll sorted the whole table under the store lock.
            self._conn.execute("CREATE INDEX IF NOT EXISTS idx_det_ts ON detections(ts)")
            # Best audio clip per species per day (a recording you can listen to).
            self._conn.execute(
                """CREATE TABLE IF NOT EXISTS clips (
                    day TEXT NOT NULL,
                    common_name TEXT NOT NULL,
                    scientific_name TEXT NOT NULL,
                    confidence REAL NOT NULL,
                    path TEXT NOT NULL,
                    ts TEXT NOT NULL,
                    PRIMARY KEY (day, common_name))"""
            )
            self._conn.execute(
                """CREATE TABLE IF NOT EXISTS private_clips (
                    day TEXT NOT NULL, common_name TEXT NOT NULL,
                    PRIMARY KEY (day, common_name))"""
            )
            self._conn.execute(
                """CREATE TABLE IF NOT EXISTS images (
                    id INTEGER PRIMARY KEY,
                    generated_at TEXT NOT NULL,
                    path TEXT NOT NULL,
                    style TEXT NOT NULL,
                    prompt TEXT NOT NULL,
                    species TEXT NOT NULL,
                    posted_at TEXT)"""
            )
            # Art-direction provenance is additive: old archives remain valid,
            # while new editions can explain the day they portray and why their
            # visual language was chosen.
            image_columns = {r["name"] for r in self._conn.execute(
                "PRAGMA table_info(images)").fetchall()}
            for name, definition in (
                ("source_day", "TEXT"),
                ("style_reason", "TEXT NOT NULL DEFAULT ''"),
                ("art_profile", "TEXT"),
                # Who asked for the render: scheduled | live | manual | studio.
                # Legacy rows stay NULL; the paid-image budget counts only
                # automatic renders, so user actions never starve the schedule.
                ("trigger", "TEXT"),
            ):
                if name not in image_columns:
                    self._conn.execute(f"ALTER TABLE images ADD COLUMN {name} {definition}")
            self._conn.execute("CREATE INDEX IF NOT EXISTS idx_images_day ON images("
                               "COALESCE(source_day, substr(generated_at,1,10)), generated_at)")

    def backup_to(self, path: Path) -> None:
        """Write a transactionally consistent copy, including committed WAL data."""
        destination = sqlite3.connect(str(path))
        try:
            with self._lock:
                self._conn.backup(destination)
            result = destination.execute("PRAGMA quick_check").fetchone()
            if not result or result[0] != "ok":
                raise sqlite3.DatabaseError("backup failed SQLite quick_check")
        finally:
            destination.close()

    def add_detection(self, det: Detection) -> int:
        with self._new_detection, self._conn:
            self._conn.execute(
                "UPDATE stream_state SET cursor=MAX(cursor, COALESCE((SELECT MAX(id) FROM detections),0))+1"
                " WHERE singleton=1")
            cur = self._conn.execute(
                "INSERT INTO detections (id, occurred_at, ts, day, scientific_name, common_name, confidence,"
                " rms_dbfs, peak_dbfs, noise_floor_dbfs, snr_db)"
                " VALUES ((SELECT cursor FROM stream_state WHERE singleton=1), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (det.timestamp.astimezone().isoformat(timespec="seconds"),
                 det.timestamp.strftime(_ISO), det.timestamp.strftime("%Y-%m-%d"),
                 det.scientific_name, det.common_name, det.confidence,
                 det.rms_dbfs, det.peak_dbfs, det.noise_floor_dbfs, det.snr_db),
            )
            detection_id = int(cur.lastrowid)
            self._new_detection.notify_all()
            return detection_id

    @staticmethod
    def _aggregate(rows, min_confidence: float = 0.0) -> list[SpeciesDay]:
        """Roll raw detection rows up into per-species summaries, most-heard first.

        A species is only included if its *best* detection clears min_confidence,
        so a one-off low-confidence guess (a classic BirdNET false positive) is
        dropped from what we report — without deleting the raw data."""
        agg: dict[str, dict] = {}
        for r in rows:
            # ISO timestamps sort as text, so only each species' first and last
            # are parsed — strptime per row dominated busy-day rollups.
            ts = r["ts"]
            hour = int(ts[11:13])
            a = agg.setdefault(r["common_name"], {
                "scientific_name": r["scientific_name"], "count": 0,
                "first": ts, "last": ts, "best": 0.0, "hours": {},
            })
            a["count"] += 1
            a["first"] = min(a["first"], ts)
            a["last"] = max(a["last"], ts)
            a["best"] = max(a["best"], r["confidence"])
            a["hours"][hour] = a["hours"].get(hour, 0) + 1
        result = [
            SpeciesDay(
                common_name=name, scientific_name=a["scientific_name"], count=a["count"],
                first_heard=datetime.strptime(a["first"], _ISO),
                last_heard=datetime.strptime(a["last"], _ISO),
                peak_hour=max(a["hours"], key=a["hours"].get), best_confidence=a["best"],
            )
            for name, a in agg.items()
            if a["best"] >= min_confidence
        ]
        result.sort(key=lambda s: s.count, reverse=True)
        return result

    def species_for_day(self, when: datetime, min_confidence: float = 0.0) -> list[SpeciesDay]:
        rows = self._conn.execute(
            "SELECT ts, scientific_name, common_name, confidence FROM detections WHERE day = ?",
            (when.strftime("%Y-%m-%d"),),
        ).fetchall()
        return self._aggregate(rows, min_confidence)

    def hours_for_day(self, when: datetime, species_names=None) -> list[int]:
        """24-hour activity for a day, optionally limited to an assessed set.

        This is a read-only lens over existing detections. Passing an empty set
        intentionally produces an empty clock rather than falling back to all.
        """
        rows = self._conn.execute(
            "SELECT ts, common_name FROM detections WHERE day = ?",
            (when.strftime("%Y-%m-%d"),),
        ).fetchall()
        allowed = None if species_names is None else set(species_names)
        hours = [0] * 24
        for row in rows:
            if allowed is None or row["common_name"] in allowed:
                hours[int(row["ts"][11:13])] += 1
        return hours

    def species_in_window(self, start: datetime, end: datetime,
                          min_confidence: float = 0.0) -> list[SpeciesDay]:
        """Species heard within an arbitrary [start, end] window — powers the
        'capture current birds' snapshot of the recent live soundscape."""
        rows = self._conn.execute(
            "SELECT ts, scientific_name, common_name, confidence FROM detections"
            " WHERE ts >= ? AND ts <= ? AND confidence >= ?",
            (start.strftime(_ISO), end.strftime(_ISO), min_confidence),
        ).fetchall()
        return self._aggregate(rows, min_confidence)

    def recent_detections(self, limit: int = 50, min_confidence: float = 0.0,
                          *, through: datetime | None = None) -> list[Detection]:
        """The most recent individual detections, newest first — the live feed."""
        rows = self._conn.execute(
            "SELECT id, ts, occurred_at, scientific_name, common_name, confidence,"
            " rms_dbfs, peak_dbfs, noise_floor_dbfs, snr_db FROM detections"
            " WHERE confidence >= ? AND ts <= ? ORDER BY ts DESC, id DESC LIMIT ?",
            (min_confidence, (through or datetime.max).strftime(_ISO), limit),
        ).fetchall()
        return [
            Detection(datetime.strptime(r["ts"], _ISO), r["scientific_name"],
                      r["common_name"], r["confidence"], id=r["id"],
                      rms_dbfs=r["rms_dbfs"], peak_dbfs=r["peak_dbfs"],
                      noise_floor_dbfs=r["noise_floor_dbfs"], snr_db=r["snr_db"],
                      occurred_at=r["occurred_at"])
            for r in rows
        ]

    def query_detections(self, *, after_id: int | None = None,
                         before_id: int | None = None,
                         start_day: str | None = None,
                         end_day: str | None = None,
                         common_name: str | None = None,
                         min_confidence: float = 0.0,
                         limit: int = 100,
                         wait_seconds: float = 0.0, display: bool = False) -> list[dict]:
        """Cursor-friendly raw observations; optionally wait for a new row."""
        limit = max(1, min(int(limit), 250))
        wait_seconds = max(0.0, min(float(wait_seconds), 30.0))
        deadline = time.monotonic() + wait_seconds

        def fetch() -> list[dict]:
            clauses = ["confidence >= ?"]
            params: list[object] = [float(min_confidence)]
            for sql, value in (
                ("id > ?", after_id), ("id < ?", before_id),
                ("day >= ?", start_day), ("day <= ?", end_day),
                ("common_name = ?", common_name),
            ):
                if value is not None:
                    clauses.append(sql)
                    params.append(value)
            params.append(limit)
            direction = "ASC" if after_id is not None else "DESC"
            rows = self._conn.execute(
                "SELECT id, ts, day, common_name, scientific_name, confidence,"
                + (" occurred_at," if display else "") +
                " rms_dbfs, peak_dbfs, noise_floor_dbfs, snr_db FROM detections WHERE "
                + " AND ".join(clauses) + f" ORDER BY id {direction} LIMIT ?", params,
            ).fetchall()
            return [dict(r) for r in rows]

        with self._new_detection:
            while True:
                rows = fetch()
                if rows or after_id is None or wait_seconds <= 0:
                    return rows
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return []
                self._new_detection.wait(remaining)

    def rank_species(self, metric: str = "detections", *,
                     start_day: str | None = None,
                     end_day: str | None = None,
                     min_confidence: float = 0.0,
                     limit: int = 100) -> list[dict]:
        """General ranking primitive for agent questions and the REST API."""
        ordering = {
            "detections": ("detections", "DESC", None),
            "days": ("days", "DESC", None),
            "first_heard": ("first_heard", "ASC", None),
            "earliest_time": ("earliest_time", "ASC", None),
            "latest_time": ("latest_time", "DESC", None),
            "confidence": ("best_confidence", "DESC", None),
            "rms_dbfs": ("loudest_rms_dbfs", "DESC", "MAX(rms_dbfs) IS NOT NULL"),
            "peak_dbfs": ("loudest_peak_dbfs", "DESC", "MAX(peak_dbfs) IS NOT NULL"),
            "snr_db": ("best_snr_db", "DESC", "MAX(snr_db) IS NOT NULL"),
        }
        if metric not in ordering:
            raise ValueError(f"unknown ranking metric: {metric}")
        clauses = ["confidence >= ?"]
        params: list[object] = [float(min_confidence)]
        if start_day:
            clauses.append("day >= ?")
            params.append(start_day)
        if end_day:
            clauses.append("day <= ?")
            params.append(end_day)
        alias, direction, having = ordering[metric]
        sql = (
            "SELECT common_name, MIN(scientific_name) AS scientific_name,"
            " COUNT(*) AS detections, COUNT(DISTINCT day) AS days,"
            " MIN(ts) AS first_heard, MAX(ts) AS last_heard,"
            " MIN(substr(ts,12,8)) AS earliest_time,"
            " MAX(substr(ts,12,8)) AS latest_time,"
            " MAX(confidence) AS best_confidence, AVG(confidence) AS avg_confidence,"
            " MAX(rms_dbfs) AS loudest_rms_dbfs,"
            " MAX(peak_dbfs) AS loudest_peak_dbfs, MAX(snr_db) AS best_snr_db"
            " FROM detections WHERE " + " AND ".join(clauses) +
            " GROUP BY common_name" + (f" HAVING {having}" if having else "") +
            f" ORDER BY {alias} {direction}, common_name LIMIT ?"
        )
        params.append(max(1, min(int(limit), 500)))
        return [dict(r) for r in self._conn.execute(sql, params).fetchall()]

    def activity_buckets(self, start: datetime, end: datetime, n: int = 24,
                         min_confidence: float = 0.0) -> list[int]:
        """Detection counts split into n equal time buckets across [start, end] —
        a little sparkline of the recent rhythm of song."""
        rows = self._conn.execute(
            "SELECT ts FROM detections WHERE ts >= ? AND ts <= ? AND confidence >= ?",
            (start.strftime(_ISO), end.strftime(_ISO), min_confidence),
        ).fetchall()
        span = max(1.0, (end - start).total_seconds())
        buckets = [0] * n
        for r in rows:
            ts = datetime.strptime(r["ts"], _ISO)
            idx = int((ts - start).total_seconds() / span * n)
            buckets[min(n - 1, max(0, idx))] += 1
        return buckets

    def best_clip_confidence(self, day: str, common_name: str) -> float | None:
        r = self._conn.execute(
            "SELECT confidence FROM clips WHERE day = ? AND common_name = ?",
            (day, common_name),
        ).fetchone()
        return r["confidence"] if r else None

    def upsert_clip(self, day, common_name, scientific_name, confidence, path, ts) -> None:
        with self._lock, self._conn:
            self._conn.execute(
                "INSERT INTO clips (day, common_name, scientific_name, confidence, path, ts)"
                " VALUES (?, ?, ?, ?, ?, ?)"
                " ON CONFLICT(day, common_name) DO UPDATE SET"
                "   confidence=excluded.confidence, path=excluded.path, ts=excluded.ts,"
                "   scientific_name=excluded.scientific_name",
                (day, common_name, scientific_name, confidence, path, ts.strftime(_ISO)),
            )

    def set_clip_private(self, day: str, common_name: str, private: bool) -> None:
        """Withhold a species-day and any future replacement, without deleting audio."""
        try:
            valid_day = isinstance(day, str) and date.fromisoformat(day).isoformat() == day
        except ValueError:
            valid_day = False
        if not valid_day or not isinstance(common_name, str) or not common_name or common_name != common_name.strip():
            raise ValueError("Use a valid YYYY-MM-DD date and an exact species name")
        with self._conn:
            if private:
                exists = self._conn.execute(
                    "SELECT 1 FROM clips WHERE day=? AND common_name=? UNION ALL "
                    "SELECT 1 FROM detections WHERE day=? AND common_name=? LIMIT 1",
                    (day, common_name, day, common_name)).fetchone()
                if not exists:
                    raise ValueError("No matching species record for that day")
                self._conn.execute("INSERT OR IGNORE INTO private_clips VALUES (?, ?)",
                                   (day, common_name))
            else:
                result = self._conn.execute(
                    "DELETE FROM private_clips WHERE day=? AND common_name=?", (day, common_name))
                if not result.rowcount:
                    raise ValueError("No matching private recording exclusion")

    def private_clips(self) -> list[dict]:
        """Owner-only exclusions; publication must fail if this query fails."""
        return [dict(row) for row in self._conn.execute(
            "SELECT day, common_name FROM private_clips ORDER BY day DESC, common_name")]

    def clip_path(self, day: str, common_name: str) -> str | None:
        r = self._conn.execute(
            "SELECT path FROM clips WHERE day = ? AND common_name = ?",
            (day, common_name),
        ).fetchone()
        return r["path"] if r else None

    def species_with_clips(self, day: str) -> set[str]:
        rows = self._conn.execute(
            "SELECT common_name FROM clips WHERE day = ?", (day,)
        ).fetchall()
        return {r["common_name"] for r in rows}

    def delete_species(self, common_name: str) -> int:
        """Purge all recorded detections (and clips) of a species (a vetoed false positive)."""
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM clips WHERE common_name = ?", (common_name,))
            cur = self._conn.execute(
                "DELETE FROM detections WHERE common_name = ?", (common_name,))
            if cur.rowcount:
                self._conn.execute("UPDATE stream_state SET epoch=?", (uuid.uuid4().hex,))
                self._new_detection.notify_all()
            return cur.rowcount

    def stream_position(self) -> tuple[str, int]:
        row = self._conn.execute("SELECT epoch, cursor FROM stream_state WHERE singleton=1").fetchone()
        return row["epoch"], row["cursor"]

    def display_snapshot(self, when: datetime, window_minutes: int, floor: float) -> dict:
        """Fast local reads under one lock. The cursor includes hidden events."""
        start = when - timedelta(minutes=window_minutes)
        day = when.strftime("%Y-%m-%d")
        epoch, cursor = self.stream_position()
        cols = "SELECT ts, scientific_name, common_name, confidence FROM detections"
        today = self._aggregate(self._conn.execute(
            cols + " WHERE day=? AND confidence>=? AND ts<=?",
            (day, floor, when.strftime(_ISO))))
        window = self._aggregate(self._conn.execute(
            cols + " WHERE ts BETWEEN ? AND ? AND confidence>=?",
            (start.strftime(_ISO), when.strftime(_ISO), floor)))
        previous = {}
        for s in today:
            row = self._conn.execute(
                "SELECT day FROM detections WHERE common_name=? AND ts < ?"
                " ORDER BY ts DESC LIMIT 1", (s.common_name, day)).fetchone()
            previous[s.common_name] = row[0] if row else None
        return {"source_epoch": epoch, "raw_cursor": cursor, "today": today,
                "prior_heard": previous, "window": window,
                "recent": self.recent_detections(40, floor, through=when),
                "activity": self.activity_buckets(start, when, n=24, min_confidence=floor)}

    def record_listening(self, when: datetime, duration_s: float) -> None:
        """Merge intervals of analysed samples, including quiet and overlapping chunks."""
        if duration_s <= 0:
            return
        end = when.timestamp()
        start = end - duration_s
        with self._conn:
            # Intervals are disjoint. Only the predecessor and the following
            # starts within this chunk can touch it, even for a late arrival.
            prior = self._conn.execute(
                "SELECT start, end FROM listening_intervals WHERE start<=?"
                " ORDER BY start DESC LIMIT 1", (start,)).fetchone()
            if prior and prior["end"] >= start:
                start = prior["start"]
            newest = self._conn.execute(
                "SELECT end FROM listening_intervals WHERE start BETWEEN ? AND ?"
                " ORDER BY start DESC LIMIT 1", (start, end)).fetchone()
            if newest:
                end = max(end, newest["end"])
                self._conn.execute("DELETE FROM listening_intervals WHERE start BETWEEN ? AND ?",
                                   (start, end))
            self._conn.execute("INSERT INTO listening_intervals(start,end) VALUES (?,?)", (start, end))

    def listening_coverage(self, day: str, through: datetime | None = None) -> dict:
        """Union length in real seconds, allowing for 23/25-hour local dates."""
        local = datetime.strptime(day, "%Y-%m-%d")
        lo, hi = local.timestamp(), (local + timedelta(days=1)).timestamp()
        if through is not None:
            hi = max(lo, min(hi, through.timestamp()))
        rows = self._conn.execute(
            "SELECT start, end FROM listening_intervals WHERE start>=? AND start<?"
            " UNION ALL SELECT * FROM (SELECT start, end FROM listening_intervals"
            " WHERE start<? ORDER BY start DESC LIMIT 1) WHERE end>?", (lo, hi, lo, lo)).fetchall()
        tracked = self._conn.execute("SELECT MIN(start) FROM listening_intervals").fetchone()[0]
        seconds = sum(max(0, min(hi, r[1]) - max(lo, r[0])) for r in rows)
        return {"seconds": round(seconds, 1) if tracked is not None and tracked < hi else None,
                "elapsed_seconds": round(hi - lo, 1),
                "analysed_through": (datetime.fromtimestamp(min(hi, max(r[1] for r in rows)))
                                     .astimezone().isoformat(timespec="seconds") if rows else None)}

    def life_list(self) -> list[dict]:
        """Every species ever heard: first/last date, total count, best confidence,
        earliest & latest time-of-day heard, and the hour it's most active."""
        rows = self._conn.execute(
            "SELECT common_name, scientific_name, MIN(day) AS first_day,"
            " MAX(day) AS last_day, COUNT(*) AS total, MAX(confidence) AS best,"
            " COUNT(DISTINCT day) AS days,"
            " MIN(substr(ts, 12, 5)) AS earliest, MAX(substr(ts, 12, 5)) AS latest"
            " FROM detections GROUP BY common_name ORDER BY first_day, common_name"
        ).fetchall()
        # peak hour per species (a small extra pass; datasets are modest)
        peak = {}
        for r in self._conn.execute(
                "SELECT common_name, substr(ts,12,2) AS hh, COUNT(*) n"
                " FROM detections GROUP BY common_name, hh").fetchall():
            cur = peak.get(r["common_name"])
            if cur is None or r["n"] > cur[1]:
                peak[r["common_name"]] = (int(r["hh"]), r["n"])
        out = []
        for r in rows:
            d = dict(r)
            d["peak_hour"] = peak.get(r["common_name"], (0, 0))[0]
            out.append(d)
        return out

    def species_with_any_clip(self) -> set[str]:
        rows = self._conn.execute("SELECT DISTINCT common_name FROM clips").fetchall()
        return {r["common_name"] for r in rows}

    def best_clip_for_species(self, common_name: str) -> dict | None:
        """The clearest recording of a species across all days (highest confidence)."""
        r = self._conn.execute(
            "SELECT day, path, confidence FROM clips WHERE common_name = ?"
            " ORDER BY confidence DESC LIMIT 1", (common_name,)).fetchone()
        return dict(r) if r else None

    def clips_for_species(self, common_name: str) -> list[dict]:
        """Every saved best-of-day clip for a species, newest first."""
        rows = self._conn.execute(
            "SELECT day, confidence, path, ts FROM clips WHERE common_name = ?"
            " ORDER BY day DESC", (common_name,)
        ).fetchall()
        return [dict(r) for r in rows]

    def clips_for_day(self, day: str) -> list[dict]:
        """Saved clips for a day, clearest first."""
        rows = self._conn.execute(
            "SELECT common_name, scientific_name, confidence, path, ts"
            " FROM clips WHERE day = ? ORDER BY confidence DESC, common_name",
            (day,),
        ).fetchall()
        return [dict(r) for r in rows]

    def activity_matrix(self, days: int = 14) -> list[dict]:
        """Recent day × hour detection counts — a heatmap of when the garden sings."""
        recent_days = [r["day"] for r in self._conn.execute(
            "SELECT DISTINCT day FROM detections ORDER BY day DESC LIMIT ?", (days,)).fetchall()]
        recent_days = sorted(recent_days)
        idx = {d: i for i, d in enumerate(recent_days)}
        grid = [[0] * 24 for _ in recent_days]
        if recent_days:
            rows = self._conn.execute(
                "SELECT day, substr(ts,12,2) AS hh, COUNT(*) n FROM detections"
                " WHERE day >= ? GROUP BY day, hh", (recent_days[0],)).fetchall()
            for r in rows:
                if r["day"] in idx:
                    grid[idx[r["day"]]][int(r["hh"])] += r["n"]
        return [{"day": d, "hours": grid[i]} for i, d in enumerate(recent_days)]

    def species_detail(self, common_name: str) -> dict | None:
        """Everything about one species: its activity clock, span, and daily counts."""
        rows = self._conn.execute(
            "SELECT ts, day, confidence FROM detections WHERE common_name = ? ORDER BY ts",
            (common_name,)).fetchall()
        if not rows:
            return None
        hours = [0] * 24
        daily: dict[str, int] = {}
        for r in rows:
            hours[int(r["ts"][11:13])] += 1
            daily[r["day"]] = daily.get(r["day"], 0) + 1
        sci = self._conn.execute(
            "SELECT scientific_name FROM detections WHERE common_name=? LIMIT 1",
            (common_name,)).fetchone()["scientific_name"]
        return {
            "common_name": common_name, "scientific_name": sci,
            "total": len(rows), "days": len(daily),
            "first_day": rows[0]["day"], "last_day": rows[-1]["day"],
            "earliest": min(r["ts"][11:16] for r in rows),   # earliest time-of-day ever heard
            "latest": max(r["ts"][11:16] for r in rows),     # latest time-of-day ever heard
            "best_confidence": max(r["confidence"] for r in rows),
            "hours": hours,
            "daily": [{"day": d, "n": daily[d]} for d in sorted(daily)],
        }

    def species_dossier(self, common_name: str, start_day: str | None = None) -> dict | None:
        """Longitudinal aggregates for one species without changing raw rows.

        ``start_day`` scopes charts and observations while lifetime first/last
        remain available to the caller through ``species_detail``/life-list data.
        Counts are BirdNET detections, deliberately not inferred bird counts.
        """
        where = "common_name = ?"
        params: list[object] = [common_name]
        if start_day:
            where += " AND day >= ?"
            params.append(start_day)

        summary = self._conn.execute(
            "SELECT common_name, MIN(scientific_name) AS scientific_name,"
            " COUNT(*) AS total, COUNT(DISTINCT day) AS days,"
            " MIN(day) AS first_day, MAX(day) AS last_day,"
            " MIN(substr(ts,12,5)) AS earliest, MAX(substr(ts,12,5)) AS latest,"
            " MAX(confidence) AS best_confidence, AVG(confidence) AS avg_confidence"
            f" FROM detections WHERE {where}", params,
        ).fetchone()
        if summary is None or not summary["total"]:
            return None

        hours = [0] * 24
        for r in self._conn.execute(
                "SELECT CAST(substr(ts,12,2) AS INTEGER) AS hour, COUNT(*) AS n"
                f" FROM detections WHERE {where} GROUP BY hour", params).fetchall():
            hours[r["hour"]] = r["n"]

        daily_rows = self._conn.execute(
            "SELECT day, COUNT(*) AS detections, MAX(confidence) AS best_confidence,"
            " AVG(confidence) AS avg_confidence, MIN(substr(ts,12,5)) AS first_time,"
            " MAX(substr(ts,12,5)) AS last_time"
            f" FROM detections WHERE {where} GROUP BY day ORDER BY day", params,
        ).fetchall()

        confidence = [0] * 10
        for r in self._conn.execute(
                "SELECT confidence" f" FROM detections WHERE {where}", params).fetchall():
            confidence[min(9, max(0, int(r["confidence"] * 10)))] += 1

        # A companion means both species appeared in the same 15-minute soundscape
        # bucket. It is an exploratory relationship, not a biological claim.
        # Each row's bucket key is matched against the target's own buckets as
        # an IN-list: one pass over the target's days, instead of a join on
        # computed expressions that took seconds for a common species.
        bucket = "substr(ts,1,13) || ':' || (CAST(substr(ts,15,2) AS INTEGER) / 15)"
        scope = " AND day >= ?" if start_day else ""
        scope_params = [start_day] if start_day else []
        companions = self._conn.execute(
            f"WITH target AS (SELECT DISTINCT {bucket} AS w FROM detections"
            f" WHERE common_name = ?{scope}),"
            " target_days AS (SELECT DISTINCT day FROM detections"
            f" WHERE common_name = ?{scope})"
            " SELECT common_name, MIN(scientific_name) AS scientific_name,"
            f" COUNT(DISTINCT {bucket}) AS shared_windows FROM detections"
            f" WHERE common_name != ? AND day IN target_days AND {bucket} IN target"
            " GROUP BY common_name ORDER BY shared_windows DESC, common_name LIMIT 8",
            [common_name, *scope_params, common_name, *scope_params, common_name],
        ).fetchall()

        return {
            **dict(summary),
            "hours": hours,
            "confidence_histogram": confidence,
            "daily": [dict(r) for r in daily_rows],
            "companions": [dict(r) for r in companions],
        }

    def species_observations(self, common_name: str, limit: int = 100,
                             before: str | None = None,
                             start_day: str | None = None) -> list[dict]:
        """Newest raw detection rows for a species, cursor-paginated by timestamp."""
        params: list[object] = [common_name]
        extra = ""
        if before:
            extra = " AND ts < ?"
            params.append(before)
        if start_day:
            extra += " AND day >= ?"
            params.append(start_day)
        params.append(max(1, min(int(limit), 250)))
        rows = self._conn.execute(
            "SELECT id, ts, day, confidence FROM detections"
            " WHERE common_name = ?" + extra + " ORDER BY ts DESC, id DESC LIMIT ?",
            params,
        ).fetchall()
        return [dict(r) for r in rows]

    def species_image_appearances(self, common_name: str, limit: int = 24) -> list[dict]:
        """Generated artworks whose stored species list contains this species."""
        rows = self._conn.execute(
            "SELECT id, generated_at, source_day, style, species, posted_at FROM images"
            " ORDER BY generated_at DESC"
        ).fetchall()
        out = []
        for r in rows:
            try:
                names = json.loads(r["species"])
            except (TypeError, json.JSONDecodeError):
                names = []
            if common_name in names:
                item = dict(r)
                item["species"] = names
                out.append(item)
                if len(out) >= limit:
                    break
        return out

    def images_for_day(self, day: str) -> list[dict]:
        """Generated artworks for a journal day, newest first."""
        rows = self._conn.execute(
            "SELECT id, generated_at, source_day, style, species, posted_at FROM images"
            " WHERE COALESCE(source_day, substr(generated_at,1,10)) = ?"
            " ORDER BY generated_at DESC",
            (day,),
        ).fetchall()
        out = []
        for r in rows:
            item = dict(r)
            try:
                item["species"] = json.loads(item["species"])
            except (TypeError, json.JSONDecodeError):
                item["species"] = []
            out.append(item)
        return out

    def journal_days(self, limit: int = 90) -> list[dict]:
        """Compact newest-first day summaries for the field journal index."""
        day_rows = self._conn.execute(
            "SELECT day, COUNT(*) AS detections, COUNT(DISTINCT common_name) AS species,"
            " MIN(substr(ts,12,5)) AS first_time, MAX(substr(ts,12,5)) AS last_time"
            " FROM detections GROUP BY day ORDER BY day DESC LIMIT ?",
            (max(1, min(int(limit), 366)),),
        ).fetchall()
        days = [r["day"] for r in day_rows]
        if not days:
            return []
        placeholders = ",".join("?" for _ in days)
        species_rows = self._conn.execute(
            "SELECT day, common_name, MIN(scientific_name) AS scientific_name,"
            " COUNT(*) AS count, MAX(confidence) AS best_confidence"
            f" FROM detections WHERE day IN ({placeholders})"
            " GROUP BY day, common_name ORDER BY day DESC, count DESC",
            days,
        ).fetchall()
        by_day: dict[str, list[dict]] = {d: [] for d in days}
        for r in species_rows:
            by_day[r["day"]].append(dict(r))

        # Answered from the (common_name, ts) index alone, without the table.
        first_rows = self._conn.execute(
            "SELECT common_name, substr(MIN(ts), 1, 10) AS first_day"
            " FROM detections GROUP BY common_name"
        ).fetchall()
        debuts: dict[str, list[str]] = {d: [] for d in days}
        for r in first_rows:
            if r["first_day"] in debuts:
                debuts[r["first_day"]].append(r["common_name"])

        image_rows = self._conn.execute(
            "SELECT id, COALESCE(source_day, substr(generated_at,1,10)) AS day,"
            " generated_at, style, posted_at"
            f" FROM images WHERE COALESCE(source_day, substr(generated_at,1,10))"
            f" IN ({placeholders})"
            " ORDER BY generated_at DESC", days,
        ).fetchall()
        images: dict[str, list[dict]] = {d: [] for d in days}
        for r in image_rows:
            images[r["day"]].append(dict(r))

        return [{
            **dict(r),
            "top_species": by_day[r["day"]][:5],
            "new_species": sorted(debuts[r["day"]]),
            "images": images[r["day"]],
        } for r in day_rows]

    def day_detail(self, day: str) -> dict | None:
        """A complete historical day assembled from existing detections."""
        rows = self._conn.execute(
            "SELECT ts, scientific_name, common_name, confidence"
            " FROM detections WHERE day = ? ORDER BY ts", (day,),
        ).fetchall()
        if not rows:
            return None
        species = self._aggregate(rows)
        hours = [0] * 24
        quarters = [0] * 96
        hour_voices: list[dict[str, int]] = [{} for _ in range(24)]
        quarter_voices: list[dict[str, int]] = [{} for _ in range(96)]
        for r in rows:
            hour = int(r["ts"][11:13])
            minute = int(r["ts"][14:16])
            quarter = hour * 4 + minute // 15
            hours[hour] += 1
            quarters[quarter] += 1
            name = r["common_name"]
            hour_voices[hour][name] = hour_voices[hour].get(name, 0) + 1
            quarter_voices[quarter][name] = quarter_voices[quarter].get(name, 0) + 1
        return {
            "day": day,
            "detections": len(rows),
            "species_count": len(species),
            "first_detection": {
                "at": rows[0]["ts"][11:19], "common_name": rows[0]["common_name"],
                "scientific_name": rows[0]["scientific_name"],
            },
            "last_detection": {
                "at": rows[-1]["ts"][11:19], "common_name": rows[-1]["common_name"],
                "scientific_name": rows[-1]["scientific_name"],
            },
            "hours": hours,
            "quarters": quarters,
            "hour_species": [_pack_time_species(bucket) for bucket in hour_voices],
            "quarter_species": [_pack_time_species(bucket) for bucket in quarter_voices],
            "species": species,
        }

    def pattern_summary(self, start_day: str | None = None,
                        species_names: list[str] | None = None) -> dict:
        """Range/tier-filterable aggregates for the Patterns view."""
        clauses = []
        params: list[object] = []
        if start_day:
            clauses.append("day >= ?")
            params.append(start_day)
        if species_names is not None:
            if not species_names:
                return {"totals": {"species": 0, "detections": 0, "days": 0, "since": None},
                        "hours": [0] * 24, "hour_species": [], "daily": [],
                        "heatmap": [], "by_species": []}
            placeholders = ",".join("?" for _ in species_names)
            clauses.append(f"common_name IN ({placeholders})")
            params.extend(species_names)
        where = (" WHERE " + " AND ".join(clauses)) if clauses else ""

        total = self._conn.execute(
            "SELECT COUNT(DISTINCT common_name) AS species, COUNT(*) AS detections,"
            " COUNT(DISTINCT day) AS days, MIN(day) AS since FROM detections" + where,
            params,
        ).fetchone()
        hours = [0] * 24
        for r in self._conn.execute(
                "SELECT CAST(substr(ts,12,2) AS INTEGER) AS hour, COUNT(*) AS n"
                " FROM detections" + where + " GROUP BY hour", params).fetchall():
            hours[r["hour"]] = r["n"]
        daily = [dict(r) for r in self._conn.execute(
            "SELECT day, COUNT(DISTINCT common_name) AS species, COUNT(*) AS detections"
            " FROM detections" + where + " GROUP BY day ORDER BY day", params,
        ).fetchall()]
        by_species = [dict(r) for r in self._conn.execute(
            "SELECT common_name, MIN(scientific_name) AS scientific_name,"
            " COUNT(*) AS detections, COUNT(DISTINCT day) AS days,"
            " MAX(confidence) AS best_confidence, MAX(day) AS last_day"
            " FROM detections" + where +
            " GROUP BY common_name ORDER BY detections DESC, common_name", params,
        ).fetchall()]
        rhythms = {row["common_name"]: [0] * 24 for row in by_species}
        hour_voices: list[dict[str, int]] = [{} for _ in range(24)]
        for r in self._conn.execute(
                "SELECT common_name, CAST(substr(ts,12,2) AS INTEGER) AS hour,"
                " COUNT(*) AS n FROM detections" + where +
                " GROUP BY common_name, hour", params).fetchall():
            rhythms[r["common_name"]][r["hour"]] = r["n"]
            hour_voices[r["hour"]][r["common_name"]] = r["n"]
        for row in by_species:
            row["hours"] = rhythms[row["common_name"]]

        heatmap = []
        for d in daily[-30:]:
            heatmap.append({"day": d["day"], "hours": [0] * 24,
                            "species": [None] * 24})
        heat_idx = {r["day"]: r for r in heatmap}
        if heatmap:
            heat_clauses = list(clauses) + ["day >= ?"]
            heat_params = list(params) + [heatmap[0]["day"]]
            heat_where = " WHERE " + " AND ".join(heat_clauses)
            heat_voices = {r["day"]: [{} for _ in range(24)] for r in heatmap}
            for r in self._conn.execute(
                    "SELECT day, CAST(substr(ts,12,2) AS INTEGER) AS hour,"
                    " common_name, COUNT(*) AS n FROM detections" + heat_where +
                    " GROUP BY day, hour, common_name",
                    heat_params).fetchall():
                if r["day"] in heat_idx:
                    heat_idx[r["day"]]["hours"][r["hour"]] += r["n"]
                    heat_voices[r["day"]][r["hour"]][r["common_name"]] = r["n"]
            for row in heatmap:
                row["species"] = [_pack_time_species(bucket, limit=5)
                                  for bucket in heat_voices[row["day"]]]
        return {"totals": dict(total), "hours": hours,
                "hour_species": [_pack_time_species(bucket) for bucket in hour_voices],
                "daily": daily, "heatmap": heatmap, "by_species": by_species}

    def species_days_heard(self) -> dict[str, list[str]]:
        """The days each species was heard, oldest first (from the
        (common_name, ts) index alone) — the public seasons chart."""
        days: dict[str, list[str]] = {}
        for r in self._conn.execute(
                "SELECT common_name, substr(ts,1,10) AS day FROM detections"
                " GROUP BY common_name, day ORDER BY common_name, day").fetchall():
            days.setdefault(r["common_name"], []).append(r["day"])
        return days

    def dawn_openers(self, after: str = "03:00") -> dict[str, int]:
        """How many days each species was the first heard after `after` —
        who opens the dawn chorus, ignoring the odd night-time call."""
        rows = self._conn.execute(
            "SELECT d.common_name, COUNT(DISTINCT d.day) AS n FROM detections d"
            " JOIN (SELECT day, MIN(ts) AS ts FROM detections"
            "       WHERE substr(ts,12,5) >= ? GROUP BY day) first"
            " ON d.day = first.day AND d.ts = first.ts GROUP BY d.common_name",
            (after,),
        ).fetchall()
        return {r["common_name"]: r["n"] for r in rows}

    def latest_image_id(self) -> int | None:
        row = self._conn.execute("SELECT MAX(id) AS id FROM images").fetchone()
        return row["id"]

    def hour_histogram(self) -> list[int]:
        """All-time detection counts by hour of day (0–23) — the daily rhythm."""
        buckets = [0] * 24
        for r in self._conn.execute(
                "SELECT CAST(substr(ts,12,2) AS INTEGER) AS hour, COUNT(*) AS n"
                " FROM detections GROUP BY hour").fetchall():
            buckets[r["hour"]] = r["n"]
        return buckets

    def daily_counts(self, limit: int = 60) -> list[dict]:
        rows = self._conn.execute(
            "SELECT day, COUNT(DISTINCT common_name) AS species, COUNT(*) AS detections"
            " FROM detections GROUP BY day ORDER BY day DESC LIMIT ?", (limit,)
        ).fetchall()
        return [dict(r) for r in reversed(rows)]

    def totals(self) -> dict:
        r = self._conn.execute(
            "SELECT COUNT(DISTINCT common_name) AS species, COUNT(*) AS detections,"
            " COUNT(DISTINCT day) AS days, MIN(day) AS since FROM detections"
        ).fetchone()
        return dict(r)

    def detection_count(self, start_day: str | None = None) -> int:
        """Cheap denominator for date-scoped shares without building chart data."""
        if start_day:
            row = self._conn.execute(
                "SELECT COUNT(*) AS n FROM detections WHERE day >= ?", (start_day,),
            ).fetchone()
        else:
            row = self._conn.execute("SELECT COUNT(*) AS n FROM detections").fetchone()
        return int(row["n"])

    def all_detections(self):
        """Every detection, oldest first — for CSV export."""
        return self._conn.execute(
            "SELECT id, ts, common_name, scientific_name, confidence,"
            " rms_dbfs, peak_dbfs, noise_floor_dbfs, snr_db"
            " FROM detections ORDER BY ts"
        ).fetchall()

    def last_detection_time(self) -> datetime | None:
        r = self._conn.execute("SELECT MAX(ts) AS ts FROM detections").fetchone()
        return datetime.strptime(r["ts"], _ISO) if r and r["ts"] else None

    def first_ever(self, common_name: str) -> bool:
        """True if this species has never been detected before (a life-list first)."""
        r = self._conn.execute(
            "SELECT 1 FROM detections WHERE common_name = ? LIMIT 1", (common_name,)
        ).fetchone()
        return r is None

    def first_ever_on_day(self, when: datetime) -> set[str]:
        """Species whose earliest-ever detection date is this day."""
        day = when.strftime("%Y-%m-%d")
        # One index probe per species heard that day ("anything earlier?")
        # rather than grouping the whole archive on every live poll. ISO
        # timestamps before the day's date string are exactly the earlier days.
        rows = self._conn.execute(
            "SELECT DISTINCT d.common_name FROM detections d WHERE d.day = ?"
            " AND NOT EXISTS (SELECT 1 FROM detections e"
            " WHERE e.common_name = d.common_name AND e.ts < ?)",
            (day, day),
        ).fetchall()
        return {r["common_name"] for r in rows}

    def has_day(self, day: str) -> bool:
        """Whether anything was heard on a day — an index probe, not a rollup."""
        return self._conn.execute(
            "SELECT 1 FROM detections WHERE day = ? LIMIT 1", (day,)
        ).fetchone() is not None

    def day_neighbours(self, day: str) -> tuple[str | None, str | None]:
        """The nearest older and newer listening days, for paging the journal."""
        row = self._conn.execute(
            "SELECT (SELECT MAX(day) FROM detections WHERE day < ?) AS older,"
            " (SELECT MIN(day) FROM detections WHERE day > ?) AS newer",
            (day, day),
        ).fetchone()
        return row["older"], row["newer"]

    def listening_span(self) -> tuple[str | None, str | None]:
        """The first and last days anything was heard. Two index probes: a
        single SELECT MIN(day), MAX(day) would scan the whole table."""
        row = self._conn.execute(
            "SELECT (SELECT MIN(day) FROM detections) AS first,"
            " (SELECT MAX(day) FROM detections) AS last"
        ).fetchone()
        return row["first"], row["last"]

    def listening_day_profile(self, day: str, through: datetime,
                              min_confidence: float) -> tuple[list[dict], dict]:
        """Read the journal's counts and coverage together, releasing the lock after the day."""
        return (self.day_profile(day, through=through, min_confidence=min_confidence,
                                 include_metrics=False),
                self.listening_coverage(day, through))

    def day_profile(self, day: str, *, through: datetime | None = None,
                    min_confidence: float = 0.0, include_metrics: bool = True) -> list[dict]:
        """One day's detections folded to species × quarter-hour: a count, the
        best confidence and the first/last timestamp in each 15-minute slot.

        The building block of the season view. It reads one day through the
        (day, common_name) index, so summarising an archive day by day lets the
        detector take the lock between days instead of waiting on one long scan.
        """
        metrics = (
            ", SUM(confidence) AS confidence_sum,"
            + ",".join(f"SUM(CASE WHEN MIN(9, MAX(0, CAST(confidence * 10 AS INTEGER))) = {i}"
                       f" THEN 1 ELSE 0 END) AS c{i}" for i in range(10)) + ","
            " COUNT(snr_db) AS snr_n, SUM(snr_db) AS snr_sum, MAX(snr_db) AS snr_best,"
            " COUNT(rms_dbfs) AS level_n, SUM(rms_dbfs) AS level_sum,"
            " MAX(peak_dbfs) AS peak_best, COUNT(noise_floor_dbfs) AS noise_n,"
            " SUM(noise_floor_dbfs) AS noise_sum"
        ) if include_metrics else ""
        rows = self._conn.execute(
            "SELECT common_name, MIN(scientific_name) AS scientific_name,"
            " CAST(substr(ts,12,2) AS INTEGER) * 4"
            " + CAST(substr(ts,15,2) AS INTEGER) / 15 AS quarter,"
            " COUNT(*) AS n, MAX(confidence) AS best, MIN(ts) AS first, MAX(ts) AS last"
            + metrics + " FROM detections WHERE day = ? AND confidence >= ?"
            + (" AND ts <= ?" if through is not None else "")
            + " GROUP BY common_name, quarter",
            (day, min_confidence, through.strftime(_ISO)) if through is not None
            else (day, min_confidence),
        ).fetchall()
        return [dict(r) for r in rows]

    def add_image(self, generated_at, path, style, prompt, species,
                  source_day: str | None = None, style_reason: str = "",
                  art_profile: dict | None = None,
                  trigger: str | None = None) -> int:
        with self._lock, self._conn:
            cur = self._conn.execute(
                "INSERT INTO images (generated_at, path, style, prompt, species,"
                " source_day, style_reason, art_profile, trigger)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (generated_at.strftime(_ISO), path, style, prompt, json.dumps(species),
                 source_day or generated_at.strftime("%Y-%m-%d"), style_reason,
                 json.dumps(art_profile) if art_profile is not None else None,
                 trigger),
            )
            return cur.lastrowid

    def get_image(self, image_id: int) -> ImageRecord | None:
        r = self._conn.execute("SELECT * FROM images WHERE id = ?", (image_id,)).fetchone()
        if r is None:
            return None
        return self._image_record(r)

    @staticmethod
    def _image_record(r: sqlite3.Row) -> ImageRecord:
        return ImageRecord(
            id=r["id"], generated_at=datetime.strptime(r["generated_at"], _ISO),
            path=r["path"], style=r["style"], prompt=r["prompt"],
            species=json.loads(r["species"]),
            posted_at=datetime.strptime(r["posted_at"], _ISO) if r["posted_at"] else None,
            source_day=r["source_day"] or r["generated_at"][:10],
            style_reason=r["style_reason"] or "",
            art_profile=json.loads(r["art_profile"]) if r["art_profile"] else None,
            trigger=r["trigger"],
        )

    def count_paid_images_for_day(self, when: datetime) -> int:
        """Paid renders that count against the automatic budget today.

        Fallback posters are free. Manual/studio renders are explicit user
        actions and don't count either — otherwise a 'paint this moment' click
        would starve the scheduled posts into posting posters. Legacy rows
        (NULL trigger) still count, conservatively."""
        day = when.strftime("%Y-%m-%d")
        row = self._conn.execute(
            "SELECT COUNT(*) AS n FROM images WHERE substr(generated_at, 1, 10) = ?"
            " AND style NOT LIKE '%(fallback)%'"
            " AND (trigger IS NULL OR trigger IN ('scheduled', 'live'))",
            (day,),
        ).fetchone()
        return row["n"]

    def reserve_scheduled_slot(self, when: datetime, slot: str) -> bool:
        """Reserve a daily slot once, even across restarts and processes."""
        try:
            parsed = datetime.strptime(slot, "%H:%M")
        except (ValueError, TypeError):
            raise ValueError("Invalid scheduled slot") from None
        if parsed.strftime("%H:%M") != slot:
            raise ValueError("Invalid scheduled slot")
        with self._conn:
            result = self._conn.execute(
                "INSERT OR IGNORE INTO scheduled_slots (day, slot, started, state) VALUES (?, ?, ?, ?)",
                (when.date().isoformat(), slot, when.isoformat(timespec="microseconds"), "reserved"))
            return result.rowcount == 1

    def finish_scheduled_slot(self, when: datetime, slot: str, state: str) -> None:
        with self._conn:
            result = self._conn.execute(
                "UPDATE scheduled_slots SET state=? WHERE day=? AND slot=? AND state='reserved'",
                (state, when.date().isoformat(), slot))
            if result.rowcount != 1:
                raise ValueError("Scheduled slot was not reserved")

    def last_scheduled_slot_at(self) -> datetime | None:
        row = self._conn.execute("SELECT MAX(started) AS latest FROM scheduled_slots").fetchone()
        return datetime.fromisoformat(row["latest"]) if row and row["latest"] else None

    def last_posted_at(self) -> datetime | None:
        """When the most recent image was accepted by the frame — used to
        rehydrate the scheduler after a restart so a slot doesn't re-fire."""
        row = self._conn.execute(
            "SELECT MAX(posted_at) AS t FROM images WHERE posted_at IS NOT NULL"
        ).fetchone()
        return datetime.strptime(row["t"], _ISO) if row["t"] else None

    def last_automatic_image_at(self) -> datetime | None:
        """When the scheduler last produced an edition, posted or not.

        An unreachable frame must not turn a process restart into a second
        attempt at the same slot. Manual and studio images are user actions,
        so they do not advance the automatic schedule here.
        """
        row = self._conn.execute(
            "SELECT MAX(generated_at) AS t FROM images"
            " WHERE trigger IN ('scheduled', 'live')"
        ).fetchone()
        return datetime.strptime(row["t"], _ISO) if row["t"] else None

    def real_posted_on_day(self, day: str) -> bool:
        """Whether a real painting (not a fallback poster) has been posted to
        the frame for this day — a poster must never replace one."""
        row = self._conn.execute(
            "SELECT COUNT(*) AS n FROM images WHERE posted_at IS NOT NULL"
            " AND COALESCE(source_day, substr(generated_at, 1, 10)) = ?"
            " AND style NOT LIKE '%(fallback)%'",
            (day,),
        ).fetchone()
        return row["n"] > 0

    def recent_images(self, limit: int = 50) -> list[ImageRecord]:
        rows = self._conn.execute(
            "SELECT id FROM images ORDER BY generated_at DESC LIMIT ?", (limit,)
        ).fetchall()
        return [self.get_image(r["id"]) for r in rows]

    def image_archive_page(self, before: int = 0, limit: int = 100
                           ) -> tuple[list[ImageRecord], int | None]:
        """Page by the integer primary key. Zero starts at the newest ID."""
        if before:
            rows = self._conn.execute(
                "SELECT * FROM images WHERE id < ? ORDER BY id DESC LIMIT ?",
                (before, limit + 1),
            ).fetchall()
        else:
            rows = self._conn.execute(
                "SELECT * FROM images ORDER BY id DESC LIMIT ?", (limit + 1,)
            ).fetchall()
        more = len(rows) > limit
        page = [self._image_record(row) for row in rows[:limit]]
        return page, page[-1].id if more else None

    def mark_posted(self, image_id: int, when: datetime) -> None:
        with self._lock, self._conn:
            self._conn.execute(
                "UPDATE images SET posted_at = ? WHERE id = ?",
                (when.strftime(_ISO), image_id),
            )

    def update_delivery(self, image_id: int, when: datetime, job_id: str | None,
                        item_id: str | None, state: str, simulated: bool | None) -> None:
        """A late worker for an older job must not change the latest receipt."""
        with self._conn:
            self._conn.execute(
                "INSERT INTO frame_delivery VALUES (?,?,?,?,?,?)"
                " ON CONFLICT(image_id) DO UPDATE SET requested_at=excluded.requested_at,"
                " job_id=excluded.job_id,item_id=excluded.item_id,state=excluded.state,"
                " simulated=excluded.simulated WHERE excluded.requested_at>frame_delivery.requested_at"
                " OR (excluded.requested_at=frame_delivery.requested_at"
                " AND excluded.job_id IS frame_delivery.job_id)",
                (image_id, when.isoformat(timespec="microseconds"), job_id, item_id, state, simulated))

    def delivery(self, image_id: int) -> dict | None:
        row = self._conn.execute("SELECT * FROM frame_delivery WHERE image_id=?", (image_id,)).fetchone()
        if not row:
            return None
        return {**row, "simulated": None if row["simulated"] is None else bool(row["simulated"])}

    def begin_render(self, when: datetime, provider: str, model: str, trigger: str,
                     slot: str | None, prompt_hash: str, limit: int | None = None) -> int | None:
        """Reserve a schedule slot before provider I/O. Manual editions are independent."""
        with self._conn:
            if trigger in ("scheduled", "live"):
                # Take SQLite's writer lock before checking for a concurrent
                # reservation. Old images don't have a corresponding attempt.
                self._conn.execute("BEGIN IMMEDIATE")
                if slot and self._conn.execute(
                        "SELECT 1 FROM render_attempts WHERE slot=?", (slot,)).fetchone():
                    return None
                if limit is not None:
                    day = when.strftime("%Y-%m-%d")
                    used = self._conn.execute(
                        "SELECT COUNT(*) FROM render_attempts WHERE started>=? AND started<?"
                        " AND trigger IN ('live','scheduled') AND state IN ('pending','received','unknown')",
                        (day, (when + timedelta(days=1)).date().isoformat())).fetchone()[0]
                    legacy = self._conn.execute(
                        "SELECT COUNT(*) FROM images WHERE generated_at>=? AND generated_at<?"
                        " AND style NOT LIKE '%(fallback)%' AND (trigger IS NULL OR trigger IN ('live','scheduled'))"
                        " AND json_extract(art_profile,'$.render.attempt_id') IS NULL",
                        (day, (when + timedelta(days=1)).date().isoformat())).fetchone()[0]
                    if used + legacy >= limit:
                        return 0
                last = self._conn.execute(
                    "SELECT state FROM render_attempts WHERE provider=? AND started BETWEEN ? AND ?"
                    " ORDER BY started DESC, id DESC LIMIT 1",
                    (provider, (when - timedelta(hours=6)).strftime(_ISO), when.strftime(_ISO))).fetchone()
                if last and last["state"] == "quota":
                    return 0
            row = self._conn.execute(
                "INSERT INTO render_attempts (started,provider,model,trigger,slot,state,prompt_hash)"
                " VALUES (?,?,?,?,?,'pending',?) ON CONFLICT(slot) DO NOTHING",
                (when.strftime(_ISO), provider, model, trigger, slot, prompt_hash))
            return row.lastrowid if row.rowcount else None

    def finish_render(self, attempt_id: int, state: str, receipt: dict) -> None:
        with self._conn:
            self._conn.execute("UPDATE render_attempts SET state=?, receipt=? WHERE id=?",
                               (state, json.dumps(receipt), attempt_id))

    def last_render(self) -> dict | None:
        row = self._conn.execute(
            "SELECT started,provider,model,trigger,state,receipt FROM render_attempts"
            " ORDER BY id DESC LIMIT 1").fetchone()
        return {**row, "receipt": json.loads(row["receipt"] or "{}")} if row else None

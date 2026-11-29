"""BirdNET wrapper: Edinburgh geo whitelist + acoustic detection on audio chunks.

Isolates every BirdNET call so the rest of the app is testable without the model.
Uses predict_arrays so audio never touches disk.
"""
from __future__ import annotations

from datetime import datetime, timedelta

import numpy as np

from birdframe.store import Detection


def parse_species_name(name: str) -> tuple[str, str]:
    """BirdNET encodes species as 'Scientific name_Common Name'."""
    sci, _, common = name.partition("_")
    return sci, common


def week_of_year(when: datetime) -> int:
    """BirdNET geo model wants a 1..48 week index (4 weeks per month)."""
    return min(48, (when.month - 1) * 4 + min(3, (when.day - 1) // 7) + 1)


def filter_detections(raw, whitelist, threshold, when, blocklist=None,
                      chunk_duration_s: float | None = None) -> list[Detection]:
    blocklist = blocklist or set()
    out: list[Detection] = []
    for item in raw:
        name, confidence = item[:2]
        start_s = float(item[2]) if len(item) > 2 and item[2] is not None else None
        end_s = float(item[3]) if len(item) > 3 and item[3] is not None else None
        if confidence < threshold:
            continue
        if whitelist and name not in whitelist:
            continue
        sci, common = parse_species_name(name)
        if common in blocklist:      # species the user vetoed as "not here"
            continue
        timestamp = when
        if chunk_duration_s is not None and end_s is not None:
            timestamp -= timedelta(seconds=max(0.0, chunk_duration_s - end_s))
        out.append(Detection(timestamp, sci, common, float(confidence),
                             segment_start_s=start_s, segment_end_s=end_s))
    return out


def _row_field(row, key: str):
    """Read a field from a structured-array row or an object, defensively."""
    try:
        return row[key]
    except (KeyError, IndexError, TypeError, ValueError):
        return getattr(row, key)


def _rows_to_pairs(result) -> list[tuple[str, float]]:
    """Normalise a BirdNET prediction result to (species_name, confidence) pairs.

    The structured array's field names have varied across birdnet versions, so
    resolve the name/confidence columns from the dtype rather than hard-coding.
    """
    arr = result.to_structured_array()
    dtype = getattr(arr, "dtype", None)
    names = getattr(dtype, "names", None)
    if names:
        name_field = next((n for n in names if "species" in n.lower() or "name" in n.lower()), names[0])
        conf_field = next((n for n in names if "conf" in n.lower() or "score" in n.lower() or "prob" in n.lower()), names[-1])
    else:
        name_field, conf_field = "species_name", "confidence"
    pairs = []
    for row in arr:
        pairs.append((str(_row_field(row, name_field)), float(_row_field(row, conf_field))))
    return pairs


def _rows_to_records(result) -> list[tuple[str, float, float | None, float | None]]:
    """Preserve BirdNET's event offsets for segment-level acoustic metrics."""
    arr = result.to_structured_array()
    names = getattr(getattr(arr, "dtype", None), "names", None) or ()
    name_field = next((n for n in names if "species" in n.lower() or "name" in n.lower()),
                      names[0] if names else "species_name")
    conf_field = next((n for n in names if any(k in n.lower()
                                               for k in ("conf", "score", "prob"))),
                      names[-1] if names else "confidence")
    start_field = next((n for n in names if "start" in n.lower() and "time" in n.lower()), None)
    end_field = next((n for n in names if "end" in n.lower() and "time" in n.lower()), None)
    return [
        (str(_row_field(row, name_field)), float(_row_field(row, conf_field)),
         float(_row_field(row, start_field)) if start_field else None,
         float(_row_field(row, end_field)) if end_field else None)
        for row in arr
    ]


def model_options(find_spec=None) -> dict:
    """How to run BirdNET's .tflite models here. birdnet 1.1+ runs them on
    TensorFlow's interpreter by default, but a plain install (and every
    Raspberry Pi) has only the lightweight LiteRT runtime, which birdnet
    installs itself on Linux and Apple silicon. Prefer TensorFlow when present,
    so an existing setup keeps behaving exactly as before."""
    if find_spec is None:
        from importlib.util import find_spec
    if find_spec("tensorflow") is None and find_spec("ai_edge_litert") is not None:
        return {"library": "litert"}
    return {}


class Detector:
    def __init__(self, latitude: float, longitude: float, threshold: float,
                 geo_floor: float, when: datetime | None = None,
                 blocklist=None):
        import birdnet
        self.threshold = threshold
        self.blocklist = set(blocklist or ())
        options = model_options()
        self._acoustic = birdnet.load("acoustic", "2.4", "tf", **options)
        self._geo = birdnet.load("geo", "2.4", "tf", **options)
        self.sample_rate = self._acoustic.get_sample_rate()
        self._session = None
        self.whitelist = self._build_whitelist(latitude, longitude, geo_floor,
                                                when or datetime.now())
        self._open_session()

    def _build_whitelist(self, lat, lon, floor, when) -> set[str]:
        result = self._geo.predict(lat, lon, week=week_of_year(when))
        pairs = _rows_to_pairs(result)
        # Keep the full plausibility map (by scientific name) for reliability scoring.
        self.geo_by_scientific = {parse_species_name(n)[0]: conf for n, conf in pairs}
        return {name for name, conf in pairs if conf >= floor}

    def _open_session(self) -> None:
        """Hold ONE prediction session open and reuse it for every chunk.

        Creating a fresh session per chunk (predict_arrays) spins up — and leaks
        — multiprocessing semaphores/pipes each call; over hours that exhausts
        the file-descriptor table (errno 24). A persistent session leaks nothing.
        """
        # One microphone feeds one chunk at a time. BirdNET otherwise loads a
        # separate copy of the acoustic model for every physical CPU core.
        self._session = self._acoustic.predict_session(
            n_workers=1,
            custom_species_list=self.whitelist or None,
            default_confidence_threshold=self.threshold, top_k=5)
        self._session.__enter__()

    def _close_session(self) -> None:
        if self._session is not None:
            try:
                self._session.__exit__(None, None, None)
            except Exception:
                pass
            self._session = None

    def refresh_whitelist(self, lat, lon, floor, when) -> None:
        self.whitelist = self._build_whitelist(lat, lon, floor, when)
        # The species list is baked into the session, so rebuild it.
        self._close_session()
        self._open_session()

    def _extract(self, result) -> list[tuple[str, float, float | None, float | None]]:
        return _rows_to_records(result)

    def predict_chunk(self, audio: np.ndarray, sample_rate: int,
                      when: datetime) -> list[Detection]:
        result = self._session.run_arrays([(audio.astype(np.float32), sample_rate)])
        raw = self._extract(result)
        return filter_detections(raw, self.whitelist, self.threshold, when,
                                 blocklist=self.blocklist,
                                 chunk_duration_s=len(audio) / sample_rate)

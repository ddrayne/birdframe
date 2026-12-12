"""Local dashboard: JSON API + a single-page UI."""
from __future__ import annotations

import hashlib
import os
import threading
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from typing import Callable
from urllib.parse import quote

from fastapi import FastAPI, Query, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from birdframe.config import DEFAULT_NARRATION_MODEL
from birdframe.delivery import record_delivery
from birdframe.web.journal import atlas_day, daily_voices, journal_day

STATIC = Path(__file__).resolve().parent / "static"

# Gallery thumbnails are cut at a few fixed widths and cached beside the archive.
THUMB_WIDTHS = (240, 480, 960, 1200)
# An archived picture never changes under its id, so browsers may keep it a day.
IMAGE_CACHE = {"Cache-Control": "public, max-age=86400"}

# Settings exposed in the dashboard, grouped for display. Keys must exist in
# config.DEFAULTS. Changes to keys in RESTART_REQUIRED only take effect when the
# app restarts (they configure objects built once at startup); everything else
# is applied to the running app immediately.
EDITABLE_SETTINGS = [
    ("Location", ["place_name", "latitude", "longitude"]),
    ("Posting", ["post_mode", "post_times"]),
    ("Live mode", ["live_min_gap_minutes", "live_window_start", "live_window_end"]),
    ("Cost controls", ["min_species_for_image", "max_paid_images_per_day"]),
    ("Storage", ["backup_keep_days", "archive_keep_days"]),
    ("Live", ["capture_window_minutes"]),
    ("Frame", ["frame_url", "frame_hold_minutes", "frame_saturation"]),
    ("Style", ["style_mode", "pinned_style"]),
    ("Detection", ["confidence_threshold", "min_species_confidence", "input_device"]),
    ("Image", ["image_provider", "openai_model", "gemini_model", "image_quality"]),
]
RESTART_REQUIRED = {
    "confidence_threshold", "input_device",
    "latitude", "longitude", "geo_floor", "chunk_seconds",
    "chunk_overlap_seconds", "dashboard_port",
}
# Values the running app can't interpret are refused at the door: a typo'd
# live-window time used to raise inside every scheduler tick, silently
# stopping all posting until someone noticed.
SETTING_CHOICES = {
    "post_mode": ("daily", "live", "manual"),
    "style_mode": ("responsive", "rotate", "pinned"),
    "image_provider": ("openai", "gemini"),
    "image_quality": ("low", "medium", "high", "xhigh", "max"),
}
CLOCK_SETTINGS = {"live_window_start", "live_window_end"}
UNIT_INTERVAL_SETTINGS = {"confidence_threshold", "min_species_confidence", "frame_saturation"}
# The image settings (provider/model/quality) apply live: apply_settings
# rebuilds the artist's image client from the saved config.
# 'latitude'/'longitude' are floats but the settings-POST coercion handles them;
# they rebuild the species whitelist on restart.


@dataclass
class AppContext:
    store: object
    artist: object
    publisher: object
    now: Callable[[], datetime] = datetime.now
    config: object = None
    apply_settings: Callable[[], None] = None
    styles_dir: object = None
    preview_dir: object = None
    backup_dir: object = None
    geo_lookup: object = None       # dict {scientific_name: plausibility} for reliability
    runtime: object = None          # live daemon state (health, listening status)
    text_client: object = None      # OpenAI client for the day-narration (or None)
    narration_model: str = DEFAULT_NARRATION_MODEL
    public_site: object = None      # public_site.SitePublisher when a public site is configured
    photo_cache: Path | None = None  # existing credited Wikimedia pictures, if available


def _assess_species(ctx, s, day=None):
    """Attach a reliability assessment to a SpeciesDay for honest presentation."""
    from birdframe.reliability import GEO_DEFAULT, assess
    geo = GEO_DEFAULT
    if ctx.geo_lookup:
        geo = ctx.geo_lookup.get(s.scientific_name, GEO_DEFAULT)
    a = assess(s.best_confidence, geo, s.count)
    has_clip = bool(day and ctx.store.clip_path(day, s.common_name))
    return {
        "common_name": s.common_name, "scientific_name": s.scientific_name,
        "count": s.count, "best_confidence": round(s.best_confidence, 2),
        "first_heard": s.first_heard.strftime("%H:%M"),
        "last_heard": s.last_heard.strftime("%H:%M"), "peak_hour": s.peak_hour,
        "tier": a.tier, "reliability": a.score, "reasons": a.reasons,
        "geo": round(geo, 3), "has_clip": has_clip,
        "clip_url": f"/api/clip/{day}/{quote(s.common_name)}" if has_clip else None,
    }


def _metric(value):
    return None if value is None else round(float(value), 3)


def _detection_payload(d):
    return {
        "id": d.id,
        "timestamp": d.occurred_at or d.timestamp.astimezone().isoformat(timespec="seconds"),
        "common_name": d.common_name,
        "scientific_name": d.scientific_name,
        "confidence": round(d.confidence, 3),
        "rms_dbfs": _metric(d.rms_dbfs),
        "peak_dbfs": _metric(d.peak_dbfs),
        "noise_floor_dbfs": _metric(d.noise_floor_dbfs),
        "snr_db": _metric(d.snr_db),
    }


def create_app(ctx: AppContext) -> FastAPI:
    import threading as _threading
    from birdframe.seasons import SeasonArchive
    app = FastAPI(title="birdframe")
    # The shell maps relative ES imports into a single release namespace.
    # A fresh navigation also gets fresh nested and lazy-loaded modules.
    app.mount("/static/v{version:int}/js", StaticFiles(directory=STATIC / "js"), name="modules")
    app.mount("/static", StaticFiles(directory=STATIC), name="static")
    from birdframe.web.portraits import mount_portraits
    mount_portraits(app, ctx.photo_cache)
    # The archive folded day by day for the Seasons view, kept between visits.
    app.state.seasons = None

    @app.middleware("http")
    async def refuse_cross_site_writes(request: Request, call_next):
        """Any web page open on a phone or the Mac could otherwise POST here
        (a text/plain body skips the CORS preflight) and spend on paid renders,
        purge a species' history or re-point the frame. Browsers label such
        requests Sec-Fetch-Site: cross-site; the dashboard's own are
        same-origin, and curl or the MCP server send no label at all."""
        if (request.method not in ("GET", "HEAD", "OPTIONS")
                and request.headers.get("sec-fetch-site", "same-origin")
                not in ("same-origin", "none")):
            return JSONResponse({"error": "cross-site request refused"}, status_code=403)
        return await call_next(request)

    @app.middleware("http")
    async def revalidate_shell(request: Request, call_next):
        """Also revalidate shell assets on clients without import maps."""
        response = await call_next(request)
        path = request.url.path
        if path in ("/", "/sw.js") or path.startswith("/static/"):
            response.headers.setdefault("Cache-Control", "no-cache")
        return response

    _capture = {"state": "idle", "cancel": False, "result": None,
                "species": [], "lock": _threading.Lock()}
    # Decoupled Studio jobs: generate a picture (no post) and post an existing one.
    _generate = {"state": "idle", "result": None, "image_id": None,
                 "species": [], "day": None, "lock": _threading.Lock()}
    _postjob = {"state": "idle", "publish": None, "detail": "", "image_id": None,
                "lock": _threading.Lock()}

    @app.get("/")
    def index():
        return FileResponse(STATIC / "index.html")

    # ---- PWA: installable to the dock / home screen ----
    @app.get("/manifest.webmanifest")
    def manifest():
        return JSONResponse({
            "name": "birdframe", "short_name": "birdframe",
            "description": "A living field journal of the birds heard at an Edinburgh window",
            "start_url": "/", "display": "standalone",
            "background_color": "#10150F", "theme_color": "#173C31",
            "icons": [
                {"src": "/icon-192.png", "sizes": "192x192", "type": "image/png"},
                {"src": "/icon-512.png", "sizes": "512x512", "type": "image/png",
                 "purpose": "any maskable"},
            ],
        }, media_type="application/manifest+json")

    @app.get("/sw.js")
    def service_worker():
        return FileResponse(STATIC / "sw.js", media_type="text/javascript")

    @lru_cache(maxsize=8)
    def _icon(size: int, rounded: bool = True) -> bytes:
        # Supersampled drawing is ~20 ms; every page load asks for these.
        from birdframe.icon import render_icon
        return render_icon(size, rounded=rounded)

    @app.get("/icon-192.png")
    def icon192():
        from fastapi.responses import Response
        return Response(_icon(192), media_type="image/png")

    @app.get("/apple-touch-icon.png", include_in_schema=False)
    def apple_touch_icon():
        # iOS masks home-screen icons itself and paints transparent corners
        # black, so this one is full-bleed.
        from fastapi.responses import Response
        return Response(_icon(180, rounded=False), media_type="image/png")

    @app.get("/favicon.ico", include_in_schema=False)
    def favicon():
        # Browsers still probe this conventional path even when the PWA icon is
        # declared. A small PNG response is widely supported and keeps the
        # dashboard console free of a misleading 404.
        from fastapi.responses import Response
        return Response(_icon(32), media_type="image/png")

    @app.get("/icon-512.png")
    def icon512():
        from fastapi.responses import Response
        return Response(_icon(512), media_type="image/png")

    # ---- Wikipedia enrichment (proxied + cached to be kind to their API) ----
    _wiki_cache: dict[str, dict] = {}

    @app.get("/api/bird/{scientific_name}")
    def bird_info(scientific_name: str):
        import httpx
        key = scientific_name.strip()
        if key in _wiki_cache:
            return _wiki_cache[key]
        info = {"title": key, "extract": "", "thumbnail": None,
                "url": f"https://en.wikipedia.org/wiki/{key.replace(' ', '_')}"}
        try:
            r = httpx.get(
                "https://en.wikipedia.org/api/rest_v1/page/summary/"
                + key.replace(" ", "_"),
                headers={"User-Agent": "birdframe/1.0 (bird dashboard)"},
                timeout=6, follow_redirects=True)
            if r.status_code == 200:
                d = r.json()
                info["title"] = d.get("title", key)
                info["extract"] = d.get("extract", "")
                info["url"] = d.get("content_urls", {}).get("desktop", {}).get("page", info["url"])
                thumb = d.get("thumbnail", {})
                info["thumbnail"] = thumb.get("source")
        except Exception:
            pass
        _wiki_cache[key] = info
        return info

    _extra_cache: dict[str, dict] = {}

    @app.get("/api/species-extra/{scientific_name}")
    def species_extra(scientific_name: str):
        """A reference recording (Wikimedia Commons) and the global occurrence map
        (GBIF) for a species — external, so you can compare against the real bird
        and see where in the world it lives."""
        import httpx
        key = scientific_name.strip()
        if key in _extra_cache:
            return _extra_cache[key]
        ua = {"User-Agent": "birdframe/1.0 (bird dashboard)"}
        out = {"reference_audio": None, "reference_title": None,
               "range_map": None, "gbif_url": None}
        commons = "https://commons.wikimedia.org/wiki/Special:FilePath/"
        # 1. reference song + distribution map from Wikipedia's media list
        try:
            title = key.replace(" ", "_")
            s = httpx.get("https://en.wikipedia.org/api/rest_v1/page/summary/" + title,
                          headers=ua, timeout=6, follow_redirects=True)
            if s.status_code == 200:
                title = s.json().get("title", key).replace(" ", "_")
            ml = httpx.get("https://en.wikipedia.org/api/rest_v1/page/media-list/" + title,
                           headers=ua, timeout=6, follow_redirects=True)
            if ml.status_code == 200:
                items = ml.json().get("items", [])
                auds = [m for m in items if m.get("type") == "audio"]
                auds.sort(key=lambda m: 0 if any(w in (m.get("title") or "").lower()
                                                 for w in ("song", "call", "voice")) else 1)
                if auds:
                    fn = auds[0]["title"].split(":", 1)[-1]     # strip 'File:'
                    out["reference_audio"] = commons + quote(fn)
                    out["reference_title"] = fn.rsplit(".", 1)[0].replace("_", " ")
                # a proper distribution/range map (not the IUCN status badge)
                maps = [m for m in items if m.get("type") == "image"
                        and any(w in (m.get("title") or "").lower()
                                for w in ("distribution", "range", "_map."))
                        and not any(w in (m.get("title") or "").lower()
                                    for w in ("status", "iucn"))]
                if maps:
                    fn = maps[0]["title"].split(":", 1)[-1]
                    out["range_map"] = commons + quote(fn) + "?width=640"
        except Exception:
            pass
        # 2. link out to GBIF's global occurrence map
        try:
            m = httpx.get("https://api.gbif.org/v1/species/match",
                          params={"name": key}, timeout=6).json()
            if m.get("usageKey"):
                out["gbif_url"] = f"https://www.gbif.org/species/{m['usageKey']}"
        except Exception:
            pass
        _extra_cache[key] = out
        return out

    def _conf_floor() -> float:
        return float(getattr(ctx.config, "min_species_confidence", 0.0) or 0.0)

    _TIER_ORDER = {"confirmed": 0, "probable": 1, "tentative": 2}

    @app.get("/api/today")
    def today():
        now = ctx.now()
        day = now.strftime("%Y-%m-%d")
        species = ctx.store.species_in_window(now.replace(hour=0, minute=0, second=0, microsecond=0),
                                              now, min_confidence=_conf_floor())
        assessed = [_assess_species(ctx, s, day) for s in species]
        assessed.sort(key=lambda x: (_TIER_ORDER[x["tier"]], -x["count"]))
        return {"date": day, "species": assessed}

    _narration_cache = {}
    _narration_lock = threading.Lock()

    @app.get("/api/narration")
    def narration():
        from birdframe.narrator import narrate
        from birdframe.rollup import season_for
        now = ctx.now()
        day = now.strftime("%Y-%m-%d")
        journal = daily_voices(ctx, day, now, _conf_floor(), include_clips=False)
        names = [s["common_name"] for s in journal["species"] if s["tier"] != "tentative"]
        if not names:
            return {"narration": "No well-supported calls have been recorded today.", "date": day}
        dawn = (journal["first_voice"] or {}).get("common_name")
        h = now.hour
        tod = ("early morning" if h < 8 else "morning" if h < 12 else
               "afternoon" if h < 17 else "evening" if h < 21 else "night")
        key = (day, tod, tuple(names[:1]), frozenset(names), dawn, ctx.narration_model)
        with _narration_lock:
            if key not in _narration_cache:
                weather = "changeable"
                try:
                    weather = ctx.artist.weather_fn(ctx.artist.latitude, ctx.artist.longitude, now)
                except Exception:
                    pass
                text = narrate(names, weather, season_for(now), tod, dawn_bird=dawn,
                               client=ctx.text_client if names else None, model=ctx.narration_model)
                if len(_narration_cache) >= 64:
                    _narration_cache.pop(next(iter(_narration_cache)))
                _narration_cache[key] = text
            return {"narration": _narration_cache[key], "date": day}

    @app.get("/api/clip/{day}/{common_name}")
    def clip(day: str, common_name: str):
        path = ctx.store.clip_path(day, common_name)
        if not path or not Path(path).exists():
            return JSONResponse({"error": "no clip"}, status_code=404)
        return FileResponse(path, media_type="audio/ogg")

    @app.get("/api/now")
    def now_listening():
        """The live listening view: the most recent bird, a streaming feed of
        recent detections, and a rolling summary of the current soundscape."""
        now = ctx.now()
        floor = _conf_floor()
        window_min = getattr(ctx.config, "capture_window_minutes", 60)
        snapshot = ctx.store.display_snapshot(now, window_min, floor)
        recent, window, today = snapshot["recent"], snapshot["window"], snapshot["today"]
        latest = recent[0] if recent else None
        day = now.strftime("%Y-%m-%d")
        today_assessed = [_assess_species(ctx, s, day) for s in today]
        today_assessed.sort(key=lambda x: (_TIER_ORDER[x["tier"]], -x["count"]))
        first_ever = [s["common_name"] for s in today_assessed if s["tier"] != "tentative"
                      and snapshot["prior_heard"][s["common_name"]] is None]
        listener = getattr(ctx.runtime, "listener", None)
        audio = listener.health_snapshot() if listener else {}
        listening = audio.get("healthy")
        if listening is None and ctx.runtime is not None:
            listening = getattr(ctx.runtime, "status", None) == "listening"
        listener_state = "unknown" if listening is None else ("listening" if listening else "unavailable")
        window_assessed = [_assess_species(ctx, s, s.last_heard.date().isoformat()) for s in window]
        window_assessed.sort(key=lambda x: (_TIER_ORDER[x["tier"]], -x["count"]))
        # tier of the most-recent bird, from its window/day track record
        latest_tier = None
        if latest is not None:
            latest_day = latest.timestamp.date().isoformat()
            match = next((w for w in window_assessed if w["scientific_name"] == latest.scientific_name), None)
            if match is None:
                from birdframe.reliability import GEO_DEFAULT, assess
                geo = (ctx.geo_lookup or {}).get(latest.scientific_name, GEO_DEFAULT)
                match = {"tier": assess(latest.confidence, geo, 1).tier}
            latest_tier = match["tier"]
        return {
            "schema_version": 2, "day": day, "captured_at": now.astimezone().isoformat(timespec="seconds"),
            "source_epoch": snapshot["source_epoch"], "raw_cursor": snapshot["raw_cursor"],
            "min_confidence": floor, "prior_heard": snapshot["prior_heard"],
            "today_species": today_assessed, "listening": listening, "listener_state": listener_state,
            "coverage": ctx.store.listening_coverage(day, now),
            "now": now.strftime("%H:%M:%S"),
            "cursor": latest.id if latest else 0,
            "window_minutes": window_min,
            "latest": None if latest is None else {
                "id": latest.id,
                "common_name": latest.common_name,
                "scientific_name": latest.scientific_name,
                "confidence": round(latest.confidence, 2),
                "rms_dbfs": _metric(latest.rms_dbfs),
                "peak_dbfs": _metric(latest.peak_dbfs),
                "noise_floor_dbfs": _metric(latest.noise_floor_dbfs),
                "snr_db": _metric(latest.snr_db),
                "at": latest.timestamp.strftime("%H:%M:%S"),
                "timestamp": _detection_payload(latest)["timestamp"],
                "seconds_ago": max(0, int(now.timestamp() - (datetime.fromisoformat(latest.occurred_at)
                                        if latest.occurred_at else latest.timestamp).timestamp())),
                "tier": latest_tier,
                "clip_url": (f"/api/clip/{latest_day}/{quote(latest.common_name)}"
                             if ctx.store.clip_path(latest_day, latest.common_name) else None),
            },
            "feed": [
                {**_detection_payload(d), "at": d.timestamp.strftime("%H:%M:%S")}
                for d in recent
            ],
            "window_species": window_assessed,
            "activity": snapshot["activity"],
            "today_species_count": len(today),
            "new_today": sorted(first_ever),
        }

    def _validated_day(value: str | None, field: str):
        if value is None:
            return None
        try:
            return datetime.strptime(value, "%Y-%m-%d").strftime("%Y-%m-%d")
        except ValueError:
            raise ValueError(f"{field} must be YYYY-MM-DD") from None

    @app.get("/api/atlas")
    def atlas(days: int = Query(28, ge=1, le=56)):
        """Aggregate one local date per lock acquisition, including missing dates."""
        now, floor = ctx.now(), _conf_floor()
        dates = [atlas_day(ctx, (now.date() - timedelta(days=offset)).isoformat(), now, floor)
                 for offset in reversed(range(days))]
        return JSONResponse({"days": dates})

    @app.get("/api/almanac")
    def almanac():
        """Private calendar of aggregate detections, including dates with no evidence."""
        now, floor = ctx.now(), _conf_floor()
        today = now.date()
        first, _ = ctx.store.listening_span()
        first_day = date.fromisoformat(first) if first else today
        start = min(today, max(first_day, today - timedelta(days=365)))
        dates = [atlas_day(ctx, (start + timedelta(days=offset)).isoformat(), now, floor,
                           include_twilight=True)
                 for offset in range((today - start).days + 1)]
        latitude = getattr(ctx.config, "latitude", 55.95)
        longitude = getattr(ctx.config, "longitude", -3.19)
        near_edinburgh = abs(latitude - 55.95) <= .15 and abs(longitude + 3.19) <= .15
        return JSONResponse({"days": dates, "today": today.isoformat(),
                             "local_time": now.strftime("%H:%M"),
                             "place": "Edinburgh" if near_edinburgh else "Local station"},
                            headers={"Cache-Control": "no-store"})

    @app.get("/api/journal/{day}")
    def journal_edition(day: str):
        try:
            canonical = _validated_day(day, "day")
        except ValueError as exc:
            return JSONResponse({"error": str(exc)}, status_code=400)
        return journal_day(ctx, canonical, ctx.now(), _conf_floor())

    @app.get("/api/detections")
    def detections(after_id: int | None = Query(None, ge=0),
                   before_id: int | None = Query(None, ge=1),
                   start_day: str | None = None,
                   end_day: str | None = None,
                   species: str | None = None,
                   min_confidence: float = Query(0.0, ge=0.0, le=1.0),
                   display: bool = False,
                   limit: int = Query(100, ge=1, le=250),
                   wait: float = Query(0.0, ge=0.0, le=30.0)):
        """Raw, cursor-addressable detections. Supplying ``after_id`` and
        ``wait`` turns this into a bounded long poll for realtime agents.
        """
        if after_id is not None and before_id is not None:
            return JSONResponse({"error": "use after_id or before_id, not both"},
                                status_code=400)
        if wait and after_id is None:
            return JSONResponse({"error": "wait requires after_id"}, status_code=400)
        try:
            start_day = _validated_day(start_day, "start_day")
            end_day = _validated_day(end_day, "end_day")
        except ValueError as exc:
            return JSONResponse({"error": str(exc)}, status_code=400)
        if start_day and end_day and start_day > end_day:
            return JSONResponse({"error": "start_day must not be after end_day"},
                                status_code=400)
        rows = ctx.store.query_detections(
            after_id=after_id, before_id=before_id,
            start_day=start_day, end_day=end_day,
            common_name=species.strip() if species else None,
            min_confidence=min_confidence, limit=limit, wait_seconds=wait, display=display,
        )
        next_cursor = max((r["id"] for r in rows), default=after_id or 0)
        next_before = min((r["id"] for r in rows), default=before_id)
        metadata = {}
        if display:
            # Read the raw page first. Hidden rows must still advance the cursor.
            floor = _conf_floor()
            metadata = {"source_epoch": ctx.store.stream_position()[0], "min_confidence": floor,
                        "day": ctx.now().date().isoformat()}
            rows = [r for r in rows if r["confidence"] >= floor]
            for row in rows:
                stamp = row.pop("occurred_at") or datetime.fromisoformat(row["ts"]).astimezone().isoformat()
                row["ts"] = row["timestamp"] = stamp
        return {
            **metadata,
            "detections": rows,
            "next_cursor": next_cursor,
            "next_before": next_before,
            "count_semantics": "BirdNET detection events/calls, not individual birds",
        }

    @app.post("/api/capture")
    def capture():
        """Capture the birds heard in the recent live window into a picture, in
        the background (gpt-image takes ~2 min). Cancellable via /api/capture/cancel."""
        import threading
        with _capture["lock"]:
            if _capture["state"] == "running":
                return {"status": "running"}
            _capture.update(state="running", cancel=False, result=None, species=[])

        now = ctx.now()
        window_min = getattr(ctx.config, "capture_window_minutes", 60)
        species = ctx.store.species_in_window(now - timedelta(minutes=window_min), now,
                                              min_confidence=_conf_floor())

        def _run():
            try:
                rec = ctx.artist.generate(now, force_paid=True, species_days=species)
                if rec is None:
                    with _capture["lock"]:
                        _capture.update(state="empty", species=[])
                    return
                with _capture["lock"]:
                    if _capture["cancel"]:
                        _capture.update(state="cancelled", species=rec.species)
                        return
                result = _publish(ctx, rec, force=True)
                with _capture["lock"]:
                    _capture.update(state="done", result=result.status, species=rec.species)
            except Exception as exc:  # noqa: BLE001
                with _capture["lock"]:
                    _capture.update(state="error", result=str(exc))

        threading.Thread(target=_run, daemon=True).start()
        return {"status": "started", "window_minutes": window_min,
                "species": [s.common_name for s in species]}

    @app.post("/api/capture/cancel")
    def capture_cancel():
        """Stop the current capture — the image won't be sent to the frame."""
        with _capture["lock"]:
            if _capture["state"] == "running":
                _capture["cancel"] = True
                return {"status": "cancelling"}
            return {"status": _capture["state"]}

    @app.get("/api/capture/status")
    def capture_status():
        with _capture["lock"]:
            return {"state": _capture["state"], "result": _capture["result"],
                    "species": _capture["species"]}

    # ---- Studio: generate a picture WITHOUT posting to the frame ----
    @app.post("/api/generate")
    async def generate(request: Request):
        """Paint any recorded day, without posting it to the shared frame."""
        import threading
        try:
            payload = await request.json()
        except Exception:
            payload = {}
        payload = payload or {}
        style = payload.get("style") or None
        day = payload.get("day") or None
        created_at = ctx.now()
        if day:
            try:
                source_when = datetime.strptime(day, "%Y-%m-%d").replace(hour=21)
            except (TypeError, ValueError):
                return JSONResponse({"error": "day must be YYYY-MM-DD"}, status_code=400)
            if source_when.date() > created_at.date():
                return JSONResponse({"error": "future days cannot be pictured yet"},
                                    status_code=400)
            if not ctx.store.has_day(day):
                return JSONResponse({"error": "no listening record for that day"},
                                    status_code=404)
        else:
            source_when = created_at
            day = source_when.strftime("%Y-%m-%d")
        with _generate["lock"]:
            if _generate["state"] == "running":
                return {"status": "running"}
            _generate.update(state="running", result=None, image_id=None,
                             species=[], day=day)

        def _run():
            try:
                rec = ctx.artist.generate(source_when, force_paid=True, style_name=style,
                                          force_new=True, created_at=created_at)
                with _generate["lock"]:
                    if rec is None:
                        _generate.update(state="empty")
                    else:
                        _generate.update(state="done", image_id=rec.id, species=rec.species)
            except Exception as exc:  # noqa: BLE001
                with _generate["lock"]:
                    _generate.update(state="error", result=str(exc))

        threading.Thread(target=_run, daemon=True).start()
        return {"status": "started", "style": style, "day": day}

    @app.get("/api/generate/status")
    def generate_status():
        with _generate["lock"]:
            return {"state": _generate["state"], "image_id": _generate["image_id"],
                    "species": _generate["species"], "result": _generate["result"],
                    "day": _generate["day"]}

    # ---- Post an existing gallery picture to the frame (async, so mobile/slow
    # frames don't hang the request) ----
    @app.post("/api/post/{image_id}")
    def post_image(image_id: int):
        import threading
        rec = ctx.store.get_image(image_id)
        if rec is None:
            return JSONResponse({"error": "no such image"}, status_code=404)
        with _postjob["lock"]:
            if _postjob["state"] == "running":
                if _postjob["image_id"] != image_id:
                    return JSONResponse({"error": "A different picture is being sent."}, status_code=409)
                return {"status": "running", "image_id": image_id}
            _postjob.update(state="running", publish=None, detail="", image_id=image_id)

        def _run():
            try:
                result = _publish(ctx, rec, force=True)
                with _postjob["lock"]:
                    _postjob.update(state="done", publish=result.status, detail=result.detail)
            except Exception as exc:  # noqa: BLE001
                with _postjob["lock"]:
                    _postjob.update(state="error", publish="error", detail=str(exc))

        threading.Thread(target=_run, daemon=True).start()
        return {"status": "started", "image_id": image_id}

    @app.get("/api/post/status")
    def post_status():
        with _postjob["lock"]:
            return {"state": _postjob["state"], "publish": _postjob["publish"],
                    "detail": _postjob["detail"], "image_id": _postjob["image_id"]}

    @app.get("/api/frame/status")
    def frame_status():
        """Proxy the Inky Frame's own /status so the browser can show real e-ink
        refresh progress after a post (busy / displayed_at / source)."""
        import httpx
        base = getattr(ctx.config, "frame_url", "").rstrip("/")
        try:
            r = httpx.get(f"{base}/status", timeout=4)
            if r.status_code == 200:
                return {"reachable": True, **r.json()}
        except Exception:
            pass
        return {"reachable": False}

    @app.post("/api/block")
    async def block_species(request: Request):
        """Veto a species as 'not here': stop detecting it and purge its history."""
        body = await request.json()
        name = (body.get("name") or "").strip()
        if not name:
            return JSONResponse({"error": "name required"}, status_code=400)
        blocked = list(getattr(ctx.config, "blocked_species", []) or [])
        if name not in blocked:
            blocked.append(name)
        ctx.config.blocked_species = blocked
        ctx.config.save()
        if ctx.apply_settings:
            ctx.apply_settings()
        removed = ctx.store.delete_species(name)
        _season_archive().clear()          # its history just changed
        return {"blocked": name, "removed_detections": removed}

    @app.post("/api/unblock")
    async def unblock_species(request: Request):
        body = await request.json()
        name = (body.get("name") or "").strip()
        blocked = [b for b in (getattr(ctx.config, "blocked_species", []) or []) if b != name]
        ctx.config.blocked_species = blocked
        ctx.config.save()
        if ctx.apply_settings:
            ctx.apply_settings()
        return {"blocked_species": blocked}

    @app.get("/api/blocked")
    def blocked_species():
        return {"blocked_species": list(getattr(ctx.config, "blocked_species", []) or [])}

    @app.get("/api/health")
    def health():
        rt = ctx.runtime
        now = ctx.now()

        def _ago(dt):
            return None if dt is None else int((now - dt).total_seconds())

        def _dir_size(path):
            p = Path(path)
            if not p.exists():
                return 0
            return sum(f.stat().st_size for f in p.rglob("*") if f.is_file())

        listening = getattr(rt, "status", "unknown") if rt else "unknown"
        listener = getattr(rt, "listener", None) if rt else None
        audio_health = listener.health_snapshot() if listener else None
        if audio_health:
            listening_ok = audio_health["healthy"]
            listening = audio_health["state"]
            if audio_health.get("detail") and listening != "listening":
                listening = f"{listening}: {audio_health['detail']}"
        else:
            listening_ok = listening == "listening"
        archive = ctx.artist.archive_dir if hasattr(ctx.artist, "archive_dir") else None
        from birdframe.backups import backup_status
        backups = backup_status(Path(ctx.backup_dir)) if ctx.backup_dir else None
        return {
            "listening": listening_ok,
            "status": listening,
            "audio": audio_health,
            "last_detection_ago_s": _ago(ctx.store.last_detection_time()),
            "last_post_ago_s": _ago(getattr(rt, "last_post", None)),
            "species_today": len(ctx.store.species_for_day(now)),
            "whitelist_size": len(getattr(getattr(rt, "detector", None), "whitelist", []) or []),
            "openai_key_set": getattr(ctx.artist, "image_client", None) is not None,
            "image_model": getattr(getattr(ctx.artist, "image_client", None), "model", None),
            "last_render": ctx.store.last_render(),
            "archive_bytes": _dir_size(archive) if archive else 0,
            "backup_count": backups.count if backups else 0,
            "backup_latest": backups.latest if backups else None,
            "backup_bytes": backups.bytes if backups else 0,
            "post_mode": getattr(ctx.config, "post_mode", None),
            "frame_enabled": bool(getattr(ctx.config, "frame_url", "")),
            "public_site": _public_status(),
        }

    def _public_status():
        site = ctx.public_site
        if site is None:
            return {"enabled": False}
        config = ctx.config
        host = ("your deploy command" if getattr(config, "public_deploy_command", "")
                else "Cloudflare Pages" if getattr(config, "cloudflare_project", "") else None)
        return {**site.status, "enabled": True, "host": host,
                "refresh_minutes": getattr(config, "public_refresh_minutes", 60),
                "upload_minutes": getattr(config, "public_upload_minutes", 360),
                "audio_enabled": getattr(config, "public_audio", False) is True,
                "url": getattr(config, "public_site_url", "") or site.status.get("url")}

    @app.get("/api/public")
    def public_site_status():
        return _public_status()

    @app.post("/api/public/publish")
    def publish_public_site():
        """Rebuild the public site now, in the background. Where it's built and
        how it's deployed come only from config.toml, never from a request."""
        if ctx.public_site is None:
            return JSONResponse({"error": "set public_site_dir or cloudflare_project in "
                                          "config.toml to publish a public site"},
                                status_code=400)
        started = ctx.public_site.publish_now()
        return {"status": "started" if started else "running"}

    @app.post("/api/backup")
    def backup_now():
        if not ctx.backup_dir:
            return JSONResponse({"error": "backup directory is not configured"},
                                status_code=503)
        from birdframe.backups import create_manual_backup
        path = create_manual_backup(ctx.store, Path(ctx.backup_dir), ctx.now())
        return {"created": path.name, "bytes": path.stat().st_size}

    from birdframe.reliability import rarity_label as _rarity_label

    def _life_entries() -> list[dict]:
        """The shared, reliability-aware species directory payload."""
        from birdframe.reliability import GEO_DEFAULT, assess
        with_clips = ctx.store.species_with_any_clip()
        entries = []
        for r in ctx.store.life_list():
            geo = (ctx.geo_lookup or {}).get(r["scientific_name"], GEO_DEFAULT)
            a = assess(r["best"], geo, r["total"])
            has_clip = r["common_name"] in with_clips
            entries.append({
                "common_name": r["common_name"], "scientific_name": r["scientific_name"],
                "first_day": r["first_day"], "last_day": r["last_day"],
                "total": r["total"], "days": r["days"], "best_confidence": round(r["best"], 2),
                "earliest": r["earliest"], "latest": r["latest"], "peak_hour": r["peak_hour"],
                "tier": a.tier, "reliability": a.score, "reasons": a.reasons,
                "geo": round(geo, 3), "rarity": _rarity_label(geo),
                "has_clip": has_clip,
                "clip_url": f"/api/species-clip/{quote(r['common_name'])}" if has_clip else None,
            })
        return entries

    def _start_day(days: int | None) -> str | None:
        if days is None:
            return None
        days = max(1, min(int(days), 3660))
        return (ctx.now().date() - timedelta(days=days - 1)).isoformat()

    def _assess_rollup(r: dict) -> dict:
        from birdframe.reliability import GEO_DEFAULT, assess
        geo = (ctx.geo_lookup or {}).get(r["scientific_name"], GEO_DEFAULT)
        a = assess(r["best_confidence"], geo, r["count"])
        return {
            "common_name": r["common_name"], "scientific_name": r["scientific_name"],
            "count": r["count"], "best_confidence": round(r["best_confidence"], 2),
            "tier": a.tier, "reliability": a.score, "reasons": a.reasons,
            "geo": round(geo, 3), "rarity": _rarity_label(geo),
        }

    @app.get("/api/census")
    def census():
        entries = _life_entries()
        return {"totals": ctx.store.totals(), "life_list": entries,
                "hours": ctx.store.hour_histogram(), "daily": ctx.store.daily_counts(),
                "heatmap": ctx.store.activity_matrix(days=14)}

    @app.get("/api/journal")
    def journal(limit: int = Query(90, ge=1, le=366)):
        """Newest-first index of historical listening days."""
        days = []
        for row in ctx.store.journal_days(limit=limit):
            item = dict(row)
            item["top_species"] = [_assess_rollup(s) for s in row["top_species"]]
            item["reliable_species"] = sum(
                1 for s in item["top_species"] if s["tier"] != "tentative")
            days.append(item)
        return {"days": days, "totals": ctx.store.totals()}

    @app.get("/api/day/{day}")
    def day_detail(day: str):
        """A date-addressable field-journal entry built only from stored data."""
        try:
            parsed = datetime.strptime(day, "%Y-%m-%d")
        except ValueError:
            return JSONResponse({"error": "date must be YYYY-MM-DD"}, status_code=400)
        raw = ctx.store.day_detail(day)
        if raw is None:
            return JSONResponse({"error": "no detections on this day"}, status_code=404)
        older, newer = ctx.store.day_neighbours(day)
        species = [_assess_species(ctx, s, day) for s in raw.pop("species")]
        species.sort(key=lambda x: (_TIER_ORDER[x["tier"]], -x["count"]))
        clips = []
        for c in ctx.store.clips_for_day(day):
            if not Path(c["path"]).exists():
                continue
            clips.append({
                "common_name": c["common_name"], "scientific_name": c["scientific_name"],
                "confidence": round(c["confidence"], 2), "at": c["ts"][11:19],
                "url": f"/api/clip/{day}/{quote(c['common_name'])}",
            })
        return {
            **raw,
            "date": parsed.strftime("%Y-%m-%d"),
            "species": species,
            "new_species": sorted(ctx.store.first_ever_on_day(parsed)),
            "clips": clips,
            "images": ctx.store.images_for_day(day),
            # Paging links, so a day page needn't fetch the whole journal index.
            "older": older,
            "newer": newer,
        }

    @app.get("/api/patterns")
    def patterns(days: int | None = Query(None, ge=1, le=3660),
                 tiers: str = "confirmed,probable,tentative"):
        """Range- and reliability-filterable aggregate views of the same rows."""
        entries = _life_entries()
        wanted = {t.strip() for t in tiers.split(",") if t.strip()}
        valid = set(_TIER_ORDER)
        if not wanted or not wanted <= valid:
            return JSONResponse({"error": "tiers must be confirmed, probable, or tentative"},
                                status_code=400)
        included = [e for e in entries if e["tier"] in wanted]
        aggregate = ctx.store.pattern_summary(
            start_day=_start_day(days),
            # Every tier selected means every species: skip the name filter,
            # which doubles the cost of each aggregate scan.
            species_names=(None if len(included) == len(entries)
                           else [e["common_name"] for e in included]),
        )
        meta = {e["common_name"]: e for e in entries}
        for row in aggregate["by_species"]:
            detail = meta.get(row["common_name"], {})
            row.update({"tier": detail.get("tier"), "rarity": detail.get("rarity"),
                        "geo": detail.get("geo"), "clip_url": detail.get("clip_url")})
        tier_counts = {tier: sum(1 for e in entries if e["tier"] == tier)
                       for tier in _TIER_ORDER}
        return {
            **aggregate,
            "range_days": days,
            "tiers": sorted(wanted, key=_TIER_ORDER.get),
            "tier_counts": tier_counts,
            "life_list": included,
        }

    def _season_archive() -> SeasonArchive:
        """The folded archive for the configured place (the sun's hours
        depend on it), rebuilt if the place has changed."""
        place = (float(getattr(ctx.config, "latitude", 55.95)),
                 float(getattr(ctx.config, "longitude", -3.19)))
        archive = app.state.seasons
        if archive is None or (archive.latitude, archive.longitude) != place:
            archive = app.state.seasons = SeasonArchive(ctx.store, *place)
        return archive

    app.state.season_archive = _season_archive    # so startup can warm it

    @app.get("/api/seasons")
    def season_story():
        """The long view: comings and goings, the chorus against the sun,
        changing voices, notable visitors, records and a dated chronicle,
        all derived from stored detections (see birdframe.seasons)."""
        from birdframe.seasons import analyse
        today = ctx.now().date()
        story = analyse(_season_archive().profiles(today), today, ctx.geo_lookup)
        with_clips = ctx.store.species_with_any_clip()
        for group in (story["species"], story["visitors"]["notable"],
                      story["visitors"]["doubtful"]):
            for item in group:
                name = item["common_name"]
                item["clip_url"] = (f"/api/species-clip/{quote(name)}"
                                    if name in with_clips else None)
        story["place"] = getattr(ctx.config, "place_name", "") or "the window"
        story["count_semantics"] = "BirdNET detection events/calls, not individual birds"
        return story

    @app.get("/api/rankings")
    def rankings(metric: str = "detections",
                 days: int | None = Query(None, ge=1, le=3660),
                 start_day: str | None = None,
                 end_day: str | None = None,
                 tiers: str = "confirmed,probable,tentative",
                 min_confidence: float = Query(0.0, ge=0.0, le=1.0),
                 limit: int = Query(20, ge=1, le=100)):
        """Rank species by frequency, chronology, confidence, or acoustics."""
        allowed = {"detections", "days", "first_heard", "earliest_time",
                   "latest_time", "confidence", "rms_dbfs", "peak_dbfs", "snr_db"}
        if metric not in allowed:
            return JSONResponse({"error": "metric must be one of " + ", ".join(sorted(allowed))},
                                status_code=400)
        wanted = {t.strip() for t in tiers.split(",") if t.strip()}
        if not wanted or not wanted <= set(_TIER_ORDER):
            return JSONResponse({"error": "tiers must be confirmed, probable, or tentative"},
                                status_code=400)
        try:
            start_day = _validated_day(start_day, "start_day")
            end_day = _validated_day(end_day, "end_day")
        except ValueError as exc:
            return JSONResponse({"error": str(exc)}, status_code=400)
        if days is not None:
            if start_day is not None:
                return JSONResponse({"error": "use days or start_day, not both"}, status_code=400)
            start_day = (ctx.now().date() - timedelta(days=days - 1)).isoformat()
        if start_day and end_day and start_day > end_day:
            return JSONResponse({"error": "start_day must not be after end_day"},
                                status_code=400)

        from birdframe.reliability import GEO_DEFAULT, assess
        lifetime = {row["common_name"]: row for row in ctx.store.life_list()}
        rows = []
        for row in ctx.store.rank_species(
                metric, start_day=start_day, end_day=end_day,
                min_confidence=min_confidence, limit=500):
            geo = (ctx.geo_lookup or {}).get(row["scientific_name"], GEO_DEFAULT)
            history = lifetime.get(row["common_name"], {})
            assessment = assess(history.get("best", row["best_confidence"]), geo,
                                history.get("total", row["detections"]))
            if assessment.tier not in wanted:
                continue
            item = dict(row)
            for key in ("best_confidence", "avg_confidence", "loudest_rms_dbfs",
                        "loudest_peak_dbfs", "best_snr_db"):
                item[key] = _metric(item[key])
            item.update(tier=assessment.tier, reliability=assessment.score,
                        reasons=assessment.reasons, geo=round(geo, 3))
            rows.append(item)
            if len(rows) >= limit:
                break
        return {
            "metric": metric, "start_day": start_day, "end_day": end_day,
            "rankings": rows,
            "count_semantics": "BirdNET detection events/calls, not individual birds",
            "acoustic_semantics": {
                "rms_dbfs": "average digital level of the detected segment",
                "peak_dbfs": "peak digital level of the detected segment",
                "snr_db": "segment RMS above the estimated ambient noise floor",
            },
        }

    @app.get("/api/species/{common_name}")
    def species_detail(common_name: str,
                       days: int | None = Query(None, ge=1, le=3660)):
        """A full, linkable species dossier over all time or a recent range."""
        from birdframe.reliability import GEO_DEFAULT, assess
        d = ctx.store.species_dossier(common_name, start_day=_start_day(days))
        if d is None:
            return JSONResponse({"error": "not heard here"}, status_code=404)

        directory = sorted(_life_entries(), key=lambda x: (-x["total"], x["common_name"]))
        lifetime = next((e for e in directory if e["common_name"] == common_name), None)
        geo = (ctx.geo_lookup or {}).get(d["scientific_name"], GEO_DEFAULT)
        # Reliability remains a lifetime judgement so selecting a short range
        # never makes the same species appear to change identity.
        reliability_total = lifetime["total"] if lifetime else d["total"]
        reliability_best = lifetime["best_confidence"] if lifetime else d["best_confidence"]
        a = assess(reliability_best, geo, reliability_total)
        range_total = ctx.store.detection_count(start_day=_start_day(days))
        d["best_confidence"] = round(d["best_confidence"], 2)
        d["avg_confidence"] = round(d["avg_confidence"], 3)
        d["geo"] = round(geo, 3)
        d["rarity"] = _rarity_label(geo)
        d["tier"] = a.tier
        d["reliability"] = a.score
        d["reasons"] = a.reasons
        d["range_days"] = days
        d["share"] = round(d["total"] / range_total, 5) if range_total else 0
        d["rank"] = (next((i for i, e in enumerate(directory, 1)
                           if e["common_name"] == common_name), None))
        d["lifetime"] = lifetime

        clips = []
        start = _start_day(days)
        for c in ctx.store.clips_for_species(common_name):
            if start and c["day"] < start:
                continue
            if not Path(c["path"]).exists():
                continue
            clips.append({"day": c["day"], "confidence": round(c["confidence"], 2),
                          "at": c["ts"][11:19],
                          "url": f"/api/clip/{c['day']}/{quote(common_name)}"})
        d["clips"] = clips
        best_clip = max(clips, key=lambda c: c["confidence"]) if clips else None
        d["clip_url"] = best_clip["url"] if best_clip else None

        by_name = {e["common_name"]: e for e in directory}
        for companion in d["companions"]:
            meta = by_name.get(companion["common_name"])
            if meta:
                companion.update({"tier": meta["tier"], "rarity": meta["rarity"],
                                  "clip_url": meta["clip_url"]})
        d["observations"] = ctx.store.species_observations(
            common_name, limit=60, start_day=_start_day(days))
        d["images"] = ctx.store.species_image_appearances(common_name)
        return d

    @app.get("/api/species/{common_name}/detections")
    def species_detections(common_name: str,
                           limit: int = Query(100, ge=1, le=250),
                           before: str | None = None,
                           days: int | None = Query(None, ge=1, le=3660)):
        if ctx.store.first_ever(common_name):          # never heard: nothing to page
            return JSONResponse({"error": "not heard here"}, status_code=404)
        rows = ctx.store.species_observations(
            common_name, limit=limit, before=before, start_day=_start_day(days))
        return {"detections": rows,
                "next_before": rows[-1]["ts"] if len(rows) == limit else None}

    @app.get("/api/species-clip/{common_name}")
    def species_clip(common_name: str):
        clip = ctx.store.best_clip_for_species(common_name)
        if not clip or not Path(clip["path"]).exists():
            return JSONResponse({"error": "no recording"}, status_code=404)
        return FileResponse(clip["path"], media_type="audio/ogg")

    @app.get("/api/export.csv")
    def export_csv():
        from fastapi.responses import Response
        lines = ["id,timestamp,common_name,scientific_name,confidence,rms_dbfs,"
                 "peak_dbfs,noise_floor_dbfs,snr_db"]
        for r in ctx.store.all_detections():
            values = ["" if r[k] is None else str(r[k])
                      for k in ("rms_dbfs", "peak_dbfs", "noise_floor_dbfs", "snr_db")]
            lines.append(f'{r["id"]},{r["ts"]},"{r["common_name"]}",'
                         f'"{r["scientific_name"]}",{r["confidence"]:.4f},'
                         + ",".join(values))
        return Response("\n".join(lines), media_type="text/csv",
                        headers={"Content-Disposition": "attachment; filename=birdframe-detections.csv"})

    @app.get("/api/history")
    def history(before: int | None = Query(None, ge=0, le=2**63 - 1)):
        # Omit before for the original time-ordered recent history; pass zero
        # to start the ID-ordered archive, then follow next_before.
        if before is None:
            rows = ctx.store.recent_images(limit=100)
        else:
            rows, next_before = ctx.store.image_archive_page(before)
        # An acknowledgement doesn't establish what is physically visible.
        posted = [r for r in rows if r.posted_at is not None] if not before else []
        on_frame_id = max(posted, key=lambda r: r.posted_at).id if posted else None
        result = {"frame_enabled": bool(getattr(ctx.config, "frame_url", "")), "images": [
            {"id": r.id, "generated_at": r.generated_at.isoformat(),
             "source_day": r.source_day or r.generated_at.strftime("%Y-%m-%d"),
             "style": r.style, "style_reason": r.style_reason,
             "art_profile": r.art_profile, "prompt": r.prompt, "species": r.species,
             "posted_at": r.posted_at.isoformat() if r.posted_at else None,
             "last_sent": r.id == on_frame_id, "delivery": ctx.store.delivery(r.id),
             "on_frame": None}
            for r in rows
        ]}
        if before is not None:
            result["next_before"] = next_before
        return result

    @app.get("/api/image/{image_id}")
    def image(image_id: int, w: int | None = Query(None, ge=1, le=4000)):
        """The archived picture; `?w=` asks for a cached JPEG at least that wide."""
        rec = ctx.store.get_image(image_id)
        if rec is None or not Path(rec.path).exists():
            return JSONResponse({"error": "no such image"}, status_code=404)
        if w is None:
            return FileResponse(rec.path, media_type="image/png", headers=IMAGE_CACHE)
        from birdframe.compose import thumbnail_jpeg
        width = next((size for size in THUMB_WIDTHS if size >= w), THUMB_WIDTHS[-1])
        thumb = _derived_image(Path(rec.path), f"w{width}.jpg",
                               lambda data: thumbnail_jpeg(data, width))
        return FileResponse(thumb, media_type="image/jpeg", headers=IMAGE_CACHE)

    @app.get("/api/image/{image_id}/eink")
    def image_eink(image_id: int):
        """A simulation of the picture as the e-ink frame will print it."""
        rec = ctx.store.get_image(image_id)
        if rec is None or not Path(rec.path).exists():
            return JSONResponse({"error": "no such image"}, status_code=404)
        from birdframe.compose import eink_preview
        saturation = float(getattr(ctx.config, "frame_saturation", 0.6))
        printed = _derived_image(Path(rec.path), f"eink-{saturation:.2f}.png",
                                 lambda data: eink_preview(data, saturation))
        # Revalidate: the file behind this URL changes with the saturation setting.
        return FileResponse(printed, media_type="image/png",
                            headers={"Cache-Control": "no-cache"})

    @app.post("/api/post-now")
    def post_now():
        # Explicit user action → force a real (paid) image and override any hold.
        rec = ctx.artist.generate(ctx.now(), force_paid=True)
        if rec is None:
            return {"skipped": True, "reason": "no birds heard today yet — nothing to picture"}
        result = _publish(ctx, rec, force=True)
        return {"image_id": rec.id, "publish": result.status, "detail": result.detail}

    @app.post("/api/repost/{image_id}")
    def repost(image_id: int):
        rec = ctx.store.get_image(image_id)
        if rec is None:
            return JSONResponse({"error": "no such image"}, status_code=404)
        result = _publish(ctx, rec, force=True)
        return {"image_id": rec.id, "publish": result.status, "detail": result.detail}

    # ---- Styles editor ----
    from birdframe import styles as stylemod
    from birdframe.rollup import build_prompt

    _preview_jobs: dict[Path, str] = {}
    _preview_lock = threading.Lock()

    def _reload_styles():
        if ctx.styles_dir and hasattr(ctx.artist, "styles"):
            ctx.artist.styles = stylemod.load_styles(ctx.styles_dir)

    def _is_pinned(name: str) -> bool:
        cfg = ctx.config
        return bool(cfg and cfg.style_mode == "pinned" and cfg.pinned_style == name)

    def _preview_path(style, client=None):
        if not ctx.preview_dir or style is None:
            return None
        if client is None:
            client = getattr(ctx.artist, "image_client", None)
        identity = [build_prompt(style, stylemod.SAMPLE_SCENE)]
        for field in ("provider", "model", "quality", "size", "image_size"):
            identity.append(str(getattr(client, field, "")))
        digest = hashlib.sha256("\0".join(identity).encode()).hexdigest()[:24]
        return Path(ctx.preview_dir) / f"{stylemod.slugify(style.name)}-{digest}.png"

    @app.get("/api/styles")
    def list_styles():
        items = []
        for s in stylemod.load_styles(ctx.styles_dir):
            pp = _preview_path(s)
            items.append({
                "name": s.name, "prompt": s.prompt, "avoid": s.avoid,
                "collection": s.collection, "description": s.description,
                "lineage": s.lineage, "medium": s.medium, "palette": s.palette,
                "affinities": list(s.affinities), "source": s.source,
                "pinned": _is_pinned(s.name),
                "has_preview": bool(pp and pp.exists()),
                "sample_prompt": build_prompt(s, stylemod.SAMPLE_SCENE),
            })
        return {"styles": items, "sample_scene": stylemod.SAMPLE_SCENE,
                "mode": getattr(ctx.config, "style_mode", "responsive"),
                "key_set": getattr(ctx.artist, "image_client", None) is not None}

    @app.get("/api/art-direction/{day}")
    def art_direction(day: str):
        try:
            when = datetime.strptime(day, "%Y-%m-%d").replace(hour=21)
        except ValueError:
            return JSONResponse({"error": "day must be YYYY-MM-DD"}, status_code=400)
        if not ctx.store.has_day(day):
            return JSONResponse({"error": "no listening record for that day"},
                                status_code=404)
        direction = ctx.artist.art_direction(when)
        direction["editions"] = [{
            "id": image["id"], "style": image["style"],
            "generated_at": image["generated_at"],
        } for image in ctx.store.images_for_day(day)]
        return direction

    @app.put("/api/styles/{name}")
    async def save_style_ep(name: str, request: Request):
        body = await request.json()
        try:
            slug = stylemod.save_style(
                ctx.styles_dir, body.get("name", name), body.get("prompt", ""),
                body.get("avoid", ""), body.get("collection", "Uncategorised"),
                body.get("description", ""), body.get("lineage", ""),
                body.get("medium", ""), body.get("palette", ""),
                body.get("affinities", ()), body.get("source", ""),
            )
        except ValueError as exc:
            return JSONResponse({"error": str(exc)}, status_code=400)
        _reload_styles()
        return {"saved": slug}

    @app.delete("/api/styles/{name}")
    def delete_style_ep(name: str):
        if len(stylemod.load_styles(ctx.styles_dir)) <= 1:
            return JSONResponse({"error": "can't delete the last style"}, status_code=400)
        pp = _preview_path(stylemod.get_style(ctx.styles_dir, name))
        ok = stylemod.delete_style(ctx.styles_dir, name)
        if pp and pp.exists():
            pp.unlink()
        _reload_styles()
        return {"deleted": ok}

    @app.post("/api/styles/{name}/pin")
    def pin_style(name: str):
        style = stylemod.get_style(ctx.styles_dir, name)
        if style is None:
            return JSONResponse({"error": "no such style"}, status_code=404)
        ctx.config.style_mode = "pinned"
        ctx.config.pinned_style = style.name
        ctx.config.save()
        if ctx.apply_settings:
            ctx.apply_settings()
        return {"pinned": style.name}

    @app.post("/api/styles/unpin")
    def unpin_style():
        ctx.config.style_mode = "responsive"
        ctx.config.save()
        if ctx.apply_settings:
            ctx.apply_settings()
        return {"mode": "responsive"}

    @app.post("/api/styles/mode/{mode}")
    def set_style_mode(mode: str):
        if mode not in {"responsive", "rotate"}:
            return JSONResponse({"error": "mode must be responsive or rotate"},
                                status_code=400)
        ctx.config.style_mode = mode
        if mode != "pinned":
            ctx.config.pinned_style = ""
        ctx.config.save()
        if ctx.apply_settings:
            ctx.apply_settings()
        return {"mode": mode}

    @app.post("/api/styles/{name}/preview")
    def make_preview(name: str):
        style = stylemod.get_style(ctx.styles_dir, name)
        if style is None:
            return JSONResponse({"error": "no such style"}, status_code=404)
        client = getattr(ctx.artist, "image_client", None)
        if client is None:
            return JSONResponse(
                {"error": "set a key for the selected image provider "
                          "(birdframe set-key openai|gemini) to generate previews"},
                status_code=400)
        slug = style.name
        pp = _preview_path(style, client)
        if pp is None:
            return JSONResponse({"error": "no preview directory configured"}, status_code=503)
        with _preview_lock:
            if _preview_jobs.get(pp) == "generating":
                return {"status": "generating", "name": slug}
            if "generating" in _preview_jobs.values():
                return JSONResponse({"error": "another example is being painted"}, status_code=409)
            _preview_jobs[pp] = "generating"

        prompt = build_prompt(style, stylemod.SAMPLE_SCENE)

        def _run():
            from birdframe.rendering import paint
            partial = pp.with_suffix(f".{os.getpid()}-{threading.get_ident()}.partial")
            try:
                pp.parent.mkdir(parents=True, exist_ok=True)
                art, _ = paint(ctx.store, client, prompt, ctx.now(), "preview")
                partial.write_bytes(art)
                partial.replace(pp)
            except Exception as exc:  # noqa: BLE001
                with _preview_lock:
                    _preview_jobs[pp] = f"error: {type(exc).__name__}"
            else:
                with _preview_lock:
                    _preview_jobs.pop(pp, None)
            finally:
                partial.unlink(missing_ok=True)

        # gpt-image generation takes ~2 min — never block the request on it.
        threading.Thread(target=_run, daemon=True).start()
        return {"status": "started", "name": slug}

    @app.get("/api/styles/{name}/preview-status")
    def preview_status(name: str):
        pp = _preview_path(stylemod.get_style(ctx.styles_dir, name))
        with _preview_lock:
            state = _preview_jobs.get(pp)
        if state == "generating":
            return {"status": "generating"}
        if state and state.startswith("error"):
            return {"status": "error", "detail": state}
        if pp and pp.exists():
            return {"status": "ready"}
        return {"status": "none"}

    @app.get("/api/styles/{name}/preview.png")
    def get_preview(name: str):
        pp = _preview_path(stylemod.get_style(ctx.styles_dir, name))
        if not pp or not pp.exists():
            return JSONResponse({"error": "no preview yet"}, status_code=404)
        return FileResponse(pp, media_type="image/png", headers={"Cache-Control": "no-cache"})

    @app.get("/api/settings")
    def get_settings():
        cfg = ctx.config
        groups = [
            {"name": group,
             "fields": [{"key": k, "value": getattr(cfg, k),
                         "restart": k in RESTART_REQUIRED} for k in keys]}
            for group, keys in EDITABLE_SETTINGS
        ]
        return {"groups": groups}

    @app.post("/api/settings")
    async def post_settings(request: Request):
        cfg = ctx.config
        body = await request.json()
        editable = {k for _, keys in EDITABLE_SETTINGS for k in keys}
        updates, errors = {}, {}
        for key, raw in body.items():
            if key not in editable:
                errors[key] = "not an editable setting"
                continue
            try:
                current = getattr(cfg, key)
                coerced = type(current)(raw) if not isinstance(current, bool) else bool(raw)
            except (TypeError, ValueError):
                errors[key] = f"expected {type(getattr(cfg, key)).__name__}"
                continue
            if key in SETTING_CHOICES and coerced not in SETTING_CHOICES[key]:
                errors[key] = "use one of: " + ", ".join(SETTING_CHOICES[key])
                continue
            if key in CLOCK_SETTINGS:
                try:
                    coerced = datetime.strptime(coerced.strip(), "%H:%M").strftime("%H:%M")
                except ValueError:
                    errors[key] = 'use a 24-hour time like "08:00"'
                    continue
            if key in UNIT_INTERVAL_SETTINGS and not 0.0 <= coerced <= 1.0:
                errors[key] = "use a value between 0 and 1"
                continue
            if key == "post_times" and coerced.strip():
                from birdframe.scheduler import parse_slots
                slots = parse_slots(coerced, "")
                parts = [p for p in coerced.split(",") if p.strip()]
                if slots == [("", "")] or len(slots) < len(parts):
                    errors[key] = ('could not read every entry — use times like '
                                   '"06:30 dawn, 12:00, 21:00 evening"')
                    continue
            updates[key] = coerced
        if errors:
            # All or nothing: the running app shares this config object, so a
            # partial apply would change live behaviour without being saved.
            return JSONResponse({"error": "invalid settings", "fields": errors},
                                status_code=400)
        # The form posts every field; report (and flag for restart) only the
        # ones that actually changed.
        saved = [key for key, value in updates.items() if getattr(cfg, key) != value]
        for key, value in updates.items():
            setattr(cfg, key, value)
        restart = [key for key in saved if key in RESTART_REQUIRED]
        cfg.save()
        if ctx.apply_settings:
            ctx.apply_settings()   # push live-applicable changes onto running objects
        return {"saved": saved, "restart_required": restart}

    return app


def _derived_image(src: Path, key: str, make: Callable[[bytes], bytes]) -> Path:
    """A cached derivative of an archived picture (e.g. a thumbnail), rebuilt
    only when the original is newer and written atomically, so concurrent
    requests never serve a half-written file."""
    out = src.parent / "derived" / f"{src.stem}-{key}"
    try:
        if out.stat().st_mtime >= src.stat().st_mtime:
            return out
    except FileNotFoundError:
        pass
    out.parent.mkdir(parents=True, exist_ok=True)
    partial = out.with_name(f".{out.name}.{os.getpid()}-{threading.get_ident()}.partial")
    partial.write_bytes(make(src.read_bytes()))
    partial.replace(out)
    return out


def _publish(ctx: AppContext, rec, force: bool = False):
    with open(rec.path, "rb") as fh:
        result = ctx.publisher.publish(fh.read(), force=force)
    record_delivery(ctx.store, ctx.publisher, rec.id, ctx.now(), result)
    return result

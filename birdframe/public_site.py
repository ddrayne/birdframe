"""A public, read-only edition of the journal: a static site anyone can visit.

`build_site` renders the local archive into a folder of HTML, CSS, JS, JSON
and WebP images that any static host can serve (GitHub Pages, Cloudflare
Pages, Netlify, a Raspberry Pi). Nothing on it can write back to birdframe,
and it leaves out what shouldn't leave the house: coordinates and raw
detections, the frame's address, and doubtful identifications (only
confirmed and probable species appear).
"""
from __future__ import annotations

import csv
import hashlib
import html
import io
import json
import logging
import re
import shlex
import subprocess
import threading
import tempfile
import time
from collections import Counter
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Callable

from PIL import Image, features

from birdframe.public_data import day_version, observatory_data, season_data
from birdframe.reliability import GEO_DEFAULT, assess, is_reliable, rarity_label
from birdframe.rollup import CHARACTER_PHRASES
from birdframe.styles import slugify

log = logging.getLogger("birdframe")

TEMPLATE_DIR = Path(__file__).resolve().parent / "public_template"
VIEW_DIR = TEMPLATE_DIR.parent / "web" / "static"
IMAGE_WIDTHS = (480, 960, 1200)
# Honoured by Cloudflare Pages and Netlify: a painting's files never change
# once published (each has its own name), and the stylesheet and script are
# fetched with a content version. The page itself is always revalidated.
HEADERS_FILE = """\
/images/*
  Cache-Control: public, max-age=31536000, immutable
/audio/*
  Cache-Control: public, max-age=31536000, immutable
/birds/*
  Cache-Control: public, max-age=31536000, immutable
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/art/*
  Cache-Control: public, max-age=86400
/version.json
  Cache-Control: no-cache
/freshness.json
  Cache-Control: no-store
"""


def _write_atomic(path: Path, data: bytes) -> None:
    """Replace a file whole, and leave it alone when nothing changed (hourly
    rebuilds shouldn't rewrite hundreds of files on a Pi's SD card)."""
    try:
        if path.read_bytes() == data:
            return
    except OSError:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(f".{path.name}.partial")
    partial.write_bytes(data)
    partial.replace(path)


def _edition_id(image_path: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "-", Path(image_path).stem)


def _title_case(style: str) -> str:
    return re.sub(r"\b\w", lambda m: m.group(0).upper(), style.replace("-", " "))


def _encode_widths(src: Path, images_dir: Path, edition_id: str) -> dict[str, str]:
    """Each painting at a few widths, encoded once and reused on later builds."""
    webp = features.check("webp")
    ext, fmt = ("webp", "WEBP") if webp else ("jpg", "JPEG")
    urls: dict[str, str] = {}
    art = None
    for width in IMAGE_WIDTHS:
        name = f"{edition_id}-{width}.{ext}"
        target = images_dir / name
        if not target.exists() or target.stat().st_mtime < src.stat().st_mtime:
            if art is None:
                with Image.open(src) as opened:
                    art = opened.convert("RGB")
            copy = art.copy()
            copy.thumbnail((width, width * 2), Image.LANCZOS)
            out = io.BytesIO()
            copy.save(out, format=fmt, quality=76)
            _write_atomic(target, out.getvalue())
        urls[str(width)] = f"images/{name}"
    return urls


# Reasons the art director records for the owner, reworded for strangers.
_OWNER_REASONS = {
    "Chosen by you for this edition.": "Chosen by hand for this painting.",
    "Pinned as your house style.": "Painted in the house style.",
}


def _character(profile: dict | None) -> str:
    """The day's character in words, e.g. "A dawn chorus: many voices in balance"."""
    if not profile or not profile.get("archetype"):
        return ""
    notes = [CHARACTER_PHRASES[tag] for tag in profile.get("tags", ()) if tag in CHARACTER_PHRASES]
    line = profile["archetype"]
    return f"{line}: {', '.join(notes[:2])}" if notes else line


def _presence(days_heard: list[str], start: date, span: int) -> str:
    """A '0'/'1' string, one character per calendar day from `start`."""
    marks = ["0"] * span
    for day in days_heard:
        offset = (date.fromisoformat(day) - start).days
        if 0 <= offset < span:
            marks[offset] = "1"
    return "".join(marks)


def _on(day: str) -> str:
    when = date.fromisoformat(day)
    return f"{when.day} {when:%B}"


def _highlights(species: list[dict], paintings: list[dict], days: list[dict],
                openers: dict[str, int], have_geo: bool) -> list[dict]:
    """A few true things about the season, each about a different bird."""
    if not species:
        return []
    by_name = {s["name"]: s for s in species}
    featured: set[str] = set()
    found = []

    def note(label: str, bird: dict | None, text: str) -> None:
        if bird:
            featured.add(bird["name"])
            found.append({"label": label, "bird": bird["slug"], "text": text})

    def best(score: Callable[[dict], tuple]) -> dict | None:
        return max((s for s in species if s["name"] not in featured), key=score, default=None)

    companion = best(lambda s: (s["days"], s["name"]))
    note("The constant companion", companion, f"Heard on {companion['days']} of {len(days)} days")
    opener = best(lambda s: (openers.get(s["name"], 0), s["name"]))
    if opener and openers.get(opener["name"]):
        note("Opens the dawn chorus", opener,
             f"First to sing on {openers[opener['name']]} mornings")
    painted = Counter(name for p in paintings for name in p["birds"] if name in by_name)
    muse = best(lambda s: (painted.get(s["name"], 0), s["name"]))
    if muse and painted.get(muse["name"]):
        count = painted[muse["name"]]
        note("Often painted", muse, "In every painting so far" if count == len(paintings)
             else f"In {count} of {len(paintings)} paintings")
    newest = best(lambda s: (s["first"], s["name"]))
    note("Newest first record", newest, f"First heard on {_on(newest['first'])}" if newest else "")
    if have_geo:
        rarest = best(lambda s: (-s["geo"], s["name"]))
        if rarest and rarest["geo"] < 0.30:
            note("Least expected here", rarest,
                 f"{rarest['rarity'].capitalize()}, yet heard on {rarest['days']} days")
    if days:
        richest = max(days, key=lambda d: (d["species"], d["day"]))
        found.append({"label": "The richest day", "day": richest["day"],
                      "text": f"{richest['species']} species on {_on(richest['day'])}"})
    return found


def build_site(store, styles, out_dir: Path, *, place: str = "Edinburgh",
               title: str = "", base_url: str = "", geo_lookup: dict | None = None,
               now: datetime | None = None, refresh_minutes: float = 60,
               photo_cache: Path | None = None,
               latitude: float | None = None, longitude: float | None = None,
               public_audio: bool = False, insight_writer: Callable | None = None) -> dict:
    """Write (or refresh) the public site in `out_dir` and return a summary.

    Incremental: paintings already encoded are reused, and files for
    paintings no longer in the archive are removed.
    """
    now = now or datetime.now()
    out_dir = Path(out_dir).expanduser().resolve()
    # Never treat the archive, or an ancestor of it, as a disposable export.
    store_path = getattr(store, "path", None)
    if store_path and Path(store_path).resolve().is_relative_to(out_dir):
        raise ValueError("Public export must be separate from the data directory")
    if store_path:
        data_root = Path(store_path).resolve().parent
        if any(out_dir.is_relative_to(data_root / name) for name in ("images", "clips")):
            raise ValueError("Public export cannot be inside the private archive")
    config_root = (Path.home() / ".config" / "birdframe").resolve()
    if out_dir.is_relative_to(config_root) or config_root.is_relative_to(out_dir):
        raise ValueError("Public export must be separate from configuration")
    from birdframe.public_files import MANIFEST, owned_files
    manifest = out_dir / MANIFEST
    owned = owned_files(out_dir)
    generated = set()
    geo_lookup = geo_lookup or {}
    title = title or f"The {place} Window"
    style_by_name = {s.name: s for s in styles}

    # Birds: only the well-supported ones leave the house.
    hours = {row["common_name"]: row["hours"] for row in store.pattern_summary()["by_species"]}
    heard = store.species_days_heard()
    species = []
    for row in store.life_list():
        geo = geo_lookup.get(row["scientific_name"], GEO_DEFAULT)
        assessment = assess(row["best"], geo, row["total"])
        if not is_reliable(assessment):
            continue
        rhythm = hours.get(row["common_name"]) or [0] * 24
        top = max(rhythm) or 1
        species.append({
            "slug": slugify(row["common_name"]), "name": row["common_name"],
            "scientific": row["scientific_name"], "first": row["first_day"],
            "last": row["last_day"], "days": row["days"], "peak": row["peak_hour"],
            "rhythm": [round(value / top, 3) for value in rhythm],
            "rarity": rarity_label(geo), "geo": round(geo, 3),
            "count": row["total"], "confidence": round(row["best"], 3),
            "tier": assessment.tier, "reasons": assessment.reasons,
            "earliest": row["earliest"], "latest": row["latest"], "hours": rhythm,
        })
    names = {s["name"] for s in species}

    # Days, newest first, with their paintings.
    journal = store.journal_days(limit=366)
    listening = [row["day"] for row in journal]
    start = date.fromisoformat(min(listening)) if listening else now.date()
    span = (date.fromisoformat(max(listening)) - start).days + 1 if listening else 0
    for s in species:
        s["presence"] = _presence(heard.get(s["name"], []), start, span)
    profiles = []
    sun_lookup = None
    if latitude is not None and longitude is not None:
        from birdframe.seasons import sun_for
        sun_lookup = lambda day: sun_for(date.fromisoformat(day), latitude, longitude)
    daily_summaries, daily_payloads = observatory_data(
        store, species, listening, profiles=profiles, sun_lookup=sun_lookup)
    # Audio is an explicit owner choice; metadata and files are pruned when off.
    from birdframe.public_audio import export_recordings
    if not isinstance(public_audio, bool):
        log.warning("Ignoring invalid public_audio setting. Use true or false without quotes.")
        public_audio = False
    audio_count = export_recordings(store, species if public_audio else [],
                                   daily_payloads if public_audio else {}, out_dir,
                                   owned=owned, generated=generated)
    daily_by_date = {row["day"]: row for row in daily_summaries}
    day_versions = {}
    geo_by_slug = {s["slug"]: s["geo"] for s in species}
    daily_dir = out_dir / "daily"
    for day, payload in daily_payloads.items():
        for record in payload["birds"]:
            grade = assess(record["best"], geo_by_slug[record["slug"]], record["count"])
            if is_reliable(grade):
                record["dailyTier"] = grade.tier
        generated.add(f"daily/{day}.json")
        day_versions[day] = day_version(payload)
        _write_atomic(daily_dir / f"{day}.json", json.dumps(payload, separators=(",", ":")).encode())
    if daily_dir.exists():
        for stale in daily_dir.glob("*.json"):
            if stale.stem not in daily_payloads and f"daily/{stale.name}" in owned and not stale.is_symlink():
                stale.unlink()

    images_dir = out_dir / "images"
    art_dir = out_dir / "art"
    paintings, keep, hero_src = [], set(), None
    for rec in store.recent_images(limit=100_000):
        src = Path(rec.path)
        if "(fallback)" in rec.style or not src.exists():
            continue                      # text posters aren't paintings
        hero_src = hero_src or src        # newest first
        edition_id = _edition_id(rec.path)
        style = style_by_name.get(rec.style)
        urls = _encode_widths(src, images_dir, edition_id)
        keep.update(Path(url).name for url in urls.values())
        generated.update(urls.values())
        generated.add(f"art/{edition_id}.json")
        _write_atomic(art_dir / f"{edition_id}.json", json.dumps(
            {"prompt": rec.prompt}, ensure_ascii=False).encode())
        keep.add(f"{edition_id}.json")
        receipt = store.delivery(rec.id) if callable(getattr(store, "delivery", None)) else None
        displayed = bool(receipt and receipt.get("state") == "completed"
                         and receipt.get("simulated") is False)
        cast = (rec.art_profile or {}).get("cast")
        painted_birds = cast if isinstance(cast, list) and all(isinstance(n, str) for n in cast) else rec.species
        paintings.append({
            "id": edition_id, "day": rec.source_day,
            "made": rec.generated_at.isoformat(timespec="minutes"),
            "style": _title_case(rec.style), "collection": style.collection if style else "",
            "medium": style.medium if style else "", "lineage": style.lineage if style else "",
            "reason": _OWNER_REASONS.get(rec.style_reason, rec.style_reason),
            "character": _character(rec.art_profile),
            "birds": [name for name in painted_birds if name in names],
            "brief": isinstance(cast, list),
            "frame": rec.posted_at is not None, "displayed": displayed, "images": urls,
        })

    by_day: dict[str, list[str]] = {}
    for p in paintings:
        by_day.setdefault(p["day"], []).append(p["id"])
    days = []
    sun_by_day = {profile.day: profile.sun for profile in profiles}
    by_slug = {bird["slug"]: bird for bird in species}
    for row in journal:
        daily = daily_by_date[row["day"]]
        top_hour = max(daily["hours"]) or 1
        days.append({**daily,
            "sunrise": sun_by_day[row["day"]].sunrise if row["day"] in sun_by_day else None,
            "sunset": sun_by_day[row["day"]].sunset if row["day"] in sun_by_day else None,
            "top": [by_slug[slug]["name"] for slug in daily["top"]],
            "new": [name for name in row["new_species"] if name in names],
            "rhythm": [round(value / top_hour, 3) for value in daily["hours"]],
            "paintings": by_day.get(row["day"], []),
        })

    last_heard = next(({"name": d.common_name, "at": d.timestamp.isoformat(timespec="minutes")}
                       for d in store.recent_detections(limit=50) if d.common_name in names), None)
    site = {
        "title": title, "place": place, "url": base_url.rstrip("/"),
        "generated": now.isoformat(timespec="minutes"),
        "builtAt": now.astimezone(timezone.utc).isoformat(timespec="seconds"),
        "since": min(listening) if listening else None,
        "until": max(listening) if listening else None,
        "listeningDays": len(listening), "lastHeard": last_heard,
        "highlights": _highlights(species, paintings, days, store.dawn_openers(),
                                  have_geo=bool(geo_lookup)),
        "paintings": paintings, "species": species, "days": days,
        "dayVersions": day_versions, "today": now.date().isoformat(),
        "refreshMinutes": max(1, refresh_minutes),
        "totalDetections": sum(bird["count"] for bird in species),
        "recordingCount": audio_count,
        "hours": [sum(bird["hours"][h] for bird in species) for h in range(24)],
        "season": season_data(profiles, now.date(), geo_lookup) if profiles else None,
    }
    for s in species:
        s.pop("geo")                       # used for highlights only

    if photo_cache is not None:
        from birdframe.bird_photos import enrich_species
        # The photo helper prunes its target directory by extension. Give it a
        # staging directory so it cannot remove files belonging to the owner.
        with tempfile.TemporaryDirectory(prefix="birdframe-photos-") as stage:
            stage_path = Path(stage)
            enrich_species(species, photo_cache, stage_path)
            for source in (stage_path / "birds").glob("*.webp"):
                generated.add(f"birds/{source.name}")
                _write_atomic(out_dir / "birds" / source.name, source.read_bytes())
        for item in owned - generated:
            if re.fullmatch(r"birds/[a-f0-9]{20}\.webp", item):
                stale = out_dir / item
                if not stale.is_symlink():
                    stale.unlink(missing_ok=True)

    from birdframe.public_insights import field_notes
    site['fieldNotes'] = insight_writer(site) if insight_writer else field_notes(site)

    csv_out = io.StringIO()
    writer = csv.writer(csv_out)
    writer.writerow(['Species', 'Scientific name', 'Detections', 'Recorded days', 'First record',
                     'Last record', 'Tier', 'Best confidence', 'Mean confidence',
                     'Acoustic measurements', 'Mean SNR dB', 'Best SNR dB', 'Mean level dBFS',
                     'Peak level dBFS', 'Mean noise dBFS'])
    for bird in species:
        acoustic = bird['acoustics']
        writer.writerow([bird['name'], bird['scientific'], bird['count'], bird['days'],
                         bird['first'], bird['last'], bird['tier'], bird['confidence'],
                         bird['meanConfidence'], acoustic['measurements'], acoustic['meanSNR'],
                         acoustic['bestSNR'], acoustic['meanLevel'], acoustic['peakLevel'],
                         acoustic['meanNoise']])
    _write_atomic(out_dir / 'species.csv', csv_out.getvalue().encode())

    # The shell: template + data, with assets fingerprinted for caching.
    assets = {}
    def write_asset(name, content):
        _write_atomic(out_dir / "assets" / name, content)
        assets[name] = hashlib.sha256(content).hexdigest()[:10]

    # Share only the two read-only views. Bind their imports to the static
    # archive adapter, never to the local dashboard's network or control code.
    write_asset("chorus-core.js", (TEMPLATE_DIR / "chorus-core.js").read_bytes())
    site_script = (TEMPLATE_DIR / "site.js").read_text()
    site_script = site_script.replace("%%CHORUS_CORE%%", assets["chorus-core.js"])
    stylesheets = [(TEMPLATE_DIR / "site.css").read_bytes()]
    for view in ("atlas", "listening"):
        script = (VIEW_DIR / "js" / "views" / f"{view}.js").read_text()
        script = script.replace("'../core.js'", f"'./chorus-core.js?v={assets['chorus-core.js']}'")
        write_asset(f"{view}.js", script.encode())
        site_script = site_script.replace(f"%%{view.upper()}%%", assets[f"{view}.js"])
        stylesheets.append((VIEW_DIR / f"{view}.css").read_bytes())
    write_asset("site.css", b"\n".join(stylesheets))
    write_asset("freshness.js", (TEMPLATE_DIR / "freshness.js").read_bytes())
    write_asset("site.js", site_script.encode())
    # A small change marker lets an already-open page discover new editions
    # without downloading the whole journal every minute.
    unstamped = json.dumps([{k: v for k, v in site.items() if k not in ("generated", "builtAt")},
                            assets, sorted(keep)], sort_keys=True, default=str)
    fingerprint = hashlib.sha256(unstamped.encode()).hexdigest()[:16]
    site["version"] = fingerprint
    og_image = ""
    if hero_src:
        _write_atomic(out_dir / "og.jpg", _og_image(hero_src))
        og_image = f"{site['url']}/og.jpg" if site["url"] else "og.jpg"
    description = (f"Birds heard at a window in {place}, painted each day. "
                   f"{len(species)} species since {site['since'] or 'the first morning'}.")
    data = json.dumps(site, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    page = (TEMPLATE_DIR / "index.html").read_text()
    for token, value in {
        "%%TITLE%%": html.escape(title), "%%DESCRIPTION%%": html.escape(description),
        "%%OG_IMAGE%%": html.escape(og_image), "%%CSS_V%%": assets["site.css"],
        "%%JS_V%%": assets["site.js"], "%%FRESHNESS_V%%": assets["freshness.js"],
        "%%DATA%%": data,
    }.items():
        page = page.replace(token, value)
    _write_atomic(out_dir / "index.html", page.encode())
    _write_atomic(out_dir / "_headers", HEADERS_FILE.encode())
    _write_atomic(out_dir / "version.json", json.dumps({"version": fingerprint}).encode())

    for folder in (images_dir, art_dir):   # drop what the archive no longer has
        for stale in (p for p in folder.glob("*") if p.name not in keep) if folder.exists() else ():
            if f"{folder.name}/{stale.name}" in owned and not stale.is_symlink():
                stale.unlink()
    _write_atomic(manifest, json.dumps(sorted(generated)).encode())
    # What the site says, apart from when it was built: lets a deploy skip an
    # upload when nothing has changed since the last one.
    return {"paintings": len(paintings), "species": len(species), "days": len(days),
            "path": str(out_dir),
            "fingerprint": fingerprint}


def _og_image(src: Path) -> bytes:
    """A link-preview image: the latest painting as a JPEG."""
    with Image.open(src) as art:
        out = io.BytesIO()
        art.convert("RGB").save(out, format="JPEG", quality=85)
        return out.getvalue()


def deploy(out_dir: Path, command: str, timeout: float = 600) -> str:
    """Run the configured deploy command ({dir} is the built folder). Split
    like a shell would, but never run through one."""
    args = [part.replace("{dir}", str(out_dir)) for part in shlex.split(command)]
    done = subprocess.run(args, cwd=out_dir, capture_output=True, text=True,
                          timeout=timeout, check=True)
    return done.stdout.strip()


class SitePublisher:
    """Keeps the public site current, off the main loop.

    It rebuilds the local folder after each new painting and otherwise every
    `refresh_seconds`, so the season's figures stay fresh. When a `deploy` is
    configured (a callable that uploads the folder and may return the site's
    address) it uploads at once for a new painting, and otherwise at most
    every `deploy_seconds` for changed content or a recorder heartbeat. A failure waits
    `retry_seconds` before the next try, and the last upload is remembered in
    `state_path` across restarts, so neither an outage nor a crash loop can
    become a stream of uploads. With a recorder heartbeat, an unchanged site
    still uploads on the configured cadence so a quiet garden reports liveness.
    """

    def __init__(self, build: Callable[[], dict], latest: Callable[[], int | None],
                 deploy: Callable[[], str | None] | None = None, *,
                 refresh_seconds: float = 3600, deploy_seconds: float = 6 * 3600,
                 retry_seconds: float = 1800, state_path: Path | None = None,
                 heartbeat: Callable[[], dict] | None = None,
                 clock: Callable[[], float] = time.time):
        self.build = build
        self.latest = latest
        self.deploy = deploy
        self.refresh_seconds = refresh_seconds
        self.deploy_seconds = deploy_seconds
        self.retry_seconds = retry_seconds
        self.state_path = state_path
        self.heartbeat = heartbeat
        self.clock = clock
        self._lock = threading.Lock()
        self._running = False
        self._built_for: int | None = None
        self._last_build: float | None = None
        self._failed_at: float | None = None
        self._deployed = self._load_state()
        self.status: dict = {"built_at": None, "error": None, "running": False,
                             "deployed_at": self._deployed.get("deployed_at"),
                             "url": self._deployed.get("url")}

    def _load_state(self) -> dict:
        try:
            state = json.loads(self.state_path.read_text()) if self.state_path else {}
        except (OSError, ValueError):
            return {}
        return state if isinstance(state, dict) else {}

    def _save_state(self) -> None:
        if self.state_path:
            _write_atomic(self.state_path, json.dumps(self._deployed).encode())

    def _check_latest(self) -> tuple[bool, int | None]:
        """Distinguish an empty archive (success, None) from a failed lookup."""
        try:
            return True, self.latest()
        except Exception as exc:
            # An exception can contain private paths or connection details.
            message = f"Latest painting lookup failed ({type(exc).__name__})"
            log.warning("%s", message)
            self.status["error"] = message
            self._failed_at = self.clock()
            return False, None

    def due(self) -> bool:
        if self._running:
            return False
        now = self.clock()
        if self._failed_at is not None and now - self._failed_at < self.retry_seconds:
            return False
        ok, latest = self._check_latest()
        if not ok:
            return False
        if self._failed_at is not None or self._last_build is None or latest != self._built_for:
            return True
        if self.deploy and latest != self._deployed.get("painting"):
            return True                    # a painting still waiting for its upload
        return now - self._last_build >= self.refresh_seconds

    def maybe_publish(self) -> bool:
        return self.publish_now(force_deploy=False) if self.due() else False

    def publish_now(self, force_deploy: bool = True) -> bool:
        with self._lock:
            if self._running:
                return False
            self._running = True
            self.status["running"] = True
        threading.Thread(target=self.run_once, args=(force_deploy,),
                         name="birdframe-public-site", daemon=True).start()
        return True

    def _upload_due(self, latest: int | None, fingerprint: str | None) -> bool:
        last = self._deployed
        if not last or latest != last.get("painting"):
            return True
        if fingerprint and fingerprint == last.get("fingerprint") and self.heartbeat is None:
            return False
        return self.clock() - float(last.get("at", 0)) >= self.deploy_seconds

    def run_once(self, force_deploy: bool = False) -> dict:
        try:
            ok, latest = self._check_latest()
            if not ok:
                return {}
            summary = self.build()
            self._built_for = latest
            self.status.update(summary, built_at=datetime.now().isoformat(timespec="seconds"),
                               error=None)
            fingerprint = summary.get("fingerprint")
            if self.deploy and (force_deploy or self._upload_due(latest, fingerprint)):
                checked_at = datetime.fromtimestamp(self.clock(), timezone.utc).isoformat(timespec="seconds")
                unchanged = fingerprint and fingerprint == self._deployed.get("fingerprint")
                updated_at = (self._deployed.get("site_updated_at") if unchanged else None) or checked_at
                if self.heartbeat is not None:
                    # Export an allowlisted status, never the listener's detailed
                    # diagnostics, paths, device names, signal data or errors.
                    health = self.heartbeat() or {}
                    state = health.get("state", "unknown")
                    recorder = ("listening" if health.get("healthy") is True else
                                state if state in ("paused", "starting", "unknown") else "attention")
                    interval = max(self.refresh_seconds, self.deploy_seconds)
                    freshness = {"checkedAt": checked_at, "siteUpdatedAt": updated_at,
                                 "version": fingerprint, "recorder": recorder,
                                 "expectedSeconds": interval,
                                 "staleAfterSeconds": max(900, 3 * interval)}
                    _write_atomic(Path(summary["path"]) / "freshness.json",
                                  json.dumps(freshness, separators=(",", ":")).encode())
                if summary.get("path"):
                    from birdframe.public_files import MANIFEST, verify_upload
                    root = Path(summary["path"])
                    if (root / MANIFEST).is_file():
                        verify_upload(root)
                url = self.deploy() or self._deployed.get("url")
                self._deployed = {"painting": latest, "fingerprint": fingerprint,
                                  "at": self.clock(), "url": url, "site_updated_at": updated_at,
                                  "deployed_at": datetime.now().isoformat(timespec="seconds")}
                self._save_state()
                self.status.update(url=url, deployed_at=self._deployed["deployed_at"])
            self._failed_at = None
            return summary
        except Exception as exc:  # a failed build must never disturb listening
            log.warning("Public site publish failed: %s", exc)
            self.status["error"] = str(exc)
            self._failed_at = self.clock()
            return {}
        finally:
            self._last_build = self.clock()
            with self._lock:
                self._running = False
                self.status["running"] = False

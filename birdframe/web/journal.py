"""Private daily edition for both the browser and the wall display."""
from __future__ import annotations

from datetime import date
from pathlib import Path
from urllib.parse import quote

from birdframe.reliability import GEO_DEFAULT, assess
from birdframe.rollup import chorus_bounds
from birdframe.seasons import fold_day, sun_for


def clock(minutes):
    if minutes is None:
        return None
    h, m = divmod(round(minutes) % 1440, 60)
    return f"{h:02}:{m:02}"


def daily_voices(ctx, day, now, floor, *, include_clips=True):
    sun = sun_for(date.fromisoformat(day), getattr(ctx.config, "latitude", 55.95),
                  getattr(ctx.config, "longitude", -3.19))
    rows = ctx.store.day_profile(day, through=now, min_confidence=floor)
    profile = fold_day(day, rows, sun)
    clips = {c["common_name"]: c for c in ctx.store.clips_for_day(day)
             if c["confidence"] >= floor and Path(c["path"]).is_file()} if include_clips else {}
    quarters = {name: [0] * 96 for name in profile.species}
    for row in rows:
        quarters[row["common_name"]][row["quarter"]] = row["n"]
    species = []
    for name, voice in profile.species.items():
        geo = (ctx.geo_lookup or {}).get(voice.scientific_name, GEO_DEFAULT)
        tier = assess(voice.best, geo, voice.detections).tier
        clip = clips.get(name)
        species.append({
            "common_name": name, "scientific_name": voice.scientific_name,
            "tier": tier, "count": voice.detections, "first_heard": voice.first[:5],
            "last_heard": voice.last[:5], "quarters": quarters[name],
            "clip_url": f"/api/clip/{day}/{quote(name, safe='')}" if clip else None,
            "clip_at": clip["ts"][11:16] if clip else None,
        })
    species.sort(key=lambda s: (-s["count"], s["common_name"]))
    solid = {s["common_name"] for s in species if s["tier"] != "tentative"}
    morning, _ = chorus_bounds(profile, solid)
    return {
        "day": day, "captured_at": now.astimezone().isoformat(timespec="seconds"),
        "sunrise": clock(sun.sunrise), "sunset": clock(sun.sunset),
        "first_voice": {"common_name": morning[0], "at": clock(morning[1])} if morning else None,
        "coverage": ctx.store.listening_coverage(day, now), "species": species,
    }


def journal_day(ctx, day, now, floor):
    result = daily_voices(ctx, day, now, floor)
    visible = {s["common_name"] for s in result["species"]}
    images = []
    for item in ctx.store.images_for_day(day):
        rec = ctx.store.get_image(item["id"])
        if rec is None or not Path(rec.path).is_file():
            continue
        profile = rec.art_profile or {}
        images.append({
            "id": rec.id, "style": rec.style, "made": rec.generated_at.strftime("%H:%M"),
            "made_day": rec.generated_at.date().isoformat(), "fallback": "(fallback)" in rec.style,
            "url": f"/api/image/{rec.id}?w=960",
            "cast": [n for n in profile.get("cast", []) if n in visible] if "(fallback)" not in rec.style else [],
            "delivery": ctx.store.delivery(rec.id),
        })
    return {**result, "images": images}

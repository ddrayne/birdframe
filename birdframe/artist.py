"""Compose a day's picture: rollup -> prompt -> image gen -> caption -> archive."""
from __future__ import annotations

import logging
from collections import defaultdict
from datetime import datetime
from pathlib import Path

log = logging.getLogger("birdframe")

from birdframe.compose import compose_final, fallback_poster  # noqa: E402
from birdframe.reliability import GEO_DEFAULT, assess, for_artwork  # noqa: E402
from birdframe.rollup import (  # noqa: E402
    build_art_profile, build_prompt, build_scene, chorus_bounds, edition_for,
    profile_to_dict, select_cast,
)
from birdframe.seasons import fold_day, sun_for  # noqa: E402
from birdframe.store import ImageRecord, SpeciesDay, Store  # noqa: E402
from birdframe.styles import (  # noqa: E402
    STYLE_HISTORY_LENGTH, Style, choose_style, recommend_styles, style_choice_reason,
)


def _species_from_quarters(rows):
    by_name = defaultdict(list)
    for row in rows:
        by_name[row["common_name"]].append(row)
    species = []
    for name, quarters in by_name.items():
        hours = [0] * 24
        for row in quarters:
            hours[row["quarter"] // 4] += row["n"]
        species.append(SpeciesDay(
            name, quarters[0]["scientific_name"], sum(hours),
            datetime.fromisoformat(min(row["first"] for row in quarters)),
            datetime.fromisoformat(max(row["last"] for row in quarters)),
            hours.index(max(hours)), max(row["best"] for row in quarters),
        ))
    return sorted(species, key=lambda bird: (-bird.count, bird.common_name))


def _recent_styles(images, day: str, edition: str, slot_time: str) -> list[str]:
    styles = []
    for image in images:
        if image.trigger not in (None, "scheduled") or "(fallback)" in image.style:
            continue
        made = image.generated_at
        source_day = image.source_day or made.date().isoformat()
        if source_day >= day or source_day != made.date().isoformat():
            continue
        profile = image.art_profile or {}
        if slot_time:
            history_slot = profile.get("slot")
            if history_slot:
                if history_slot != slot_time:
                    continue
            elif made.strftime("%H") != slot_time.split(":")[0]:
                continue
        elif profile.get("edition", edition_for(made)) != edition:
            continue
        styles.append(image.style)
        if len(styles) >= STYLE_HISTORY_LENGTH:
            break
    return styles


class Artist:
    def __init__(self, store: Store, styles: list[Style], image_client,
                 archive_dir: Path, weather_fn, latitude: float, longitude: float,
                 style_mode: str = "rotate", pinned_style: str = "",
                 min_species_for_image: int = 1, max_paid_images_per_day: int = 1,
                 min_species_confidence: float = 0.0, geo_lookup=None,
                 place_name: str = "Edinburgh"):
        self.store = store
        self.place_name = place_name
        self.styles = styles
        self.image_client = image_client
        self.archive_dir = Path(archive_dir)
        self.archive_dir.mkdir(parents=True, exist_ok=True)
        self.weather_fn = weather_fn
        self.latitude = latitude
        self.longitude = longitude
        self.style_mode = style_mode
        self.pinned_style = pinned_style
        self.min_species_for_image = min_species_for_image
        self.max_paid_images_per_day = max_paid_images_per_day
        self.min_species_confidence = min_species_confidence
        self.geo_lookup = geo_lookup or {}
        # Synced from the posting schedule (app.apply_settings): the schedule
        # itself is the budget — N slots may spend up to N paid renders a day.
        self.scheduled_slot_count = 1

    def _reliable(self, species_days):
        """Keep only birds trustworthy AND plausible enough for the picture —
        tentative detections and confident-but-implausible ones (e.g. a cluster
        of hallucinated water birds) don't belong in the day's artwork."""
        out = []
        for s in species_days:
            geo = self.geo_lookup.get(s.scientific_name, GEO_DEFAULT)
            if for_artwork(assess(s.best_confidence, geo, s.count), geo):
                out.append(s)
        return out

    def _may_spend(self, species_count: int, when: datetime, force_paid: bool,
                   trigger: str = "manual") -> bool:
        """Whether a paid image-model call is allowed right now.

        A real render costs money, so an *automatic* post only spends when there
        is an image client, the day cleared the species threshold, and we are
        still under the daily paid-image cap. Scheduled posts get one render per
        slot — the schedule itself is the budget. An explicit user action
        (force_paid, e.g. clicking Post Now) bypasses the threshold and cap.
        """
        if self.image_client is None:
            return False
        if force_paid:
            return True
        if species_count < self.min_species_for_image:
            return False
        cap = self.max_paid_images_per_day
        if trigger == "scheduled":
            cap = max(cap, self.scheduled_slot_count)
        return self.store.count_paid_images_for_day(when) < cap

    def _pick_style(self, style_name, when, profile, recent_styles):
        """A specific style by name if asked for (for style testing), else the
        normal daily rotation / pinned choice."""
        if style_name:
            for s in self.styles:
                if s.name == style_name:
                    return s
        return choose_style(self.styles, self.style_mode, when.toordinal(),
                            self.pinned_style, profile, recent_styles=recent_styles)

    def _prepare_day(self, when: datetime, species_days=None, *, through=None,
                     slot_time: str = "", images=()) -> dict:
        day = when.date().isoformat()
        edition = edition_for(when, slot_time)
        capture = species_days is not None
        rows = []
        if not capture:
            rows = self.store.day_profile(day, through=through, min_confidence=self.min_species_confidence)
            species_days = _species_from_quarters(rows)
        species_days = self._reliable(species_days)
        names = {s.common_name for s in species_days}
        first_ever = set() if capture else self.store.first_ever_on_day(when) & names
        weather = self.weather_fn(self.latitude, self.longitude, when)
        activity = None
        hours = [0] * 24
        morning = evening = None
        if not capture:
            sun = sun_for(when.date(), self.latitude, self.longitude, when.tzinfo)
            activity = fold_day(day, [row for row in rows if row["common_name"] in names], sun)
            hours = [sum(activity.quarters[start:start + 4]) for start in range(0, 96, 4)]
            morning, evening = chorus_bounds(activity)
        cast = select_cast(species_days, first_ever, edition, morning, evening)
        profile = build_art_profile(species_days, hours, first_ever, weather, when, activity)
        recent_styles = _recent_styles(images, day, edition, slot_time)
        metadata = profile_to_dict(profile)
        metadata.update(
            edition=edition, slot=slot_time or None, scope="capture" if capture else "day",
            cutoff=through.isoformat(timespec="seconds") if through else None,
            cast=[member.species.common_name for member in cast],
            roles={member.species.common_name: member.role for member in cast},
            morning={"species": morning[0], "minute": morning[1]} if morning else None,
            evening={"species": evening[0], "minute": evening[1]} if evening else None,
        )
        return {
            "species": species_days,
            "first_ever": first_ever,
            "weather": weather,
            "profile": profile,
            "cast": cast,
            "recent_styles": recent_styles,
            "metadata": metadata,
        }

    def art_direction(self, when: datetime, species_days=None) -> dict:
        """A JSON-ready, read-only explanation of how this day could be painted."""
        prepared = self._prepare_day(when, species_days, through=when,
                                     images=self.store.recent_images(limit=50))
        recommendations = recommend_styles(
            self.styles, prepared["profile"], when.toordinal(),
            recent_styles=prepared["recent_styles"],
        )
        return {
            "day": when.strftime("%Y-%m-%d"),
            "profile": prepared["metadata"],
            "species": [{
                "common_name": s.common_name,
                "scientific_name": s.scientific_name,
                "count": s.count,
                "first_heard": s.first_heard.strftime("%H:%M"),
                "last_heard": s.last_heard.strftime("%H:%M"),
                "best_confidence": s.best_confidence,
            } for s in prepared["species"]],
            "recommendations": [{
                "name": rec.style.name,
                "score": rec.score,
                "matched": list(rec.matched),
                "reason": rec.reason,
            } for rec in recommendations],
        }

    def generate(self, when: datetime, force_paid: bool = False,
                 species_days=None, style_name: str | None = None,
                 force_new: bool = False,
                 created_at: datetime | None = None,
                 trigger: str = "manual",
                 slot_label: str = "", slot_time: str = "") -> ImageRecord | None:
        """Paint a picture of the given birds. Returns None when there are no
        reliable birds to show. Normally reuses an existing picture of the same
        birds today (no dupe, no respend); `force_new` (or asking for a specific
        `style_name`) always makes a fresh one — used by the Studio to compare
        styles."""
        created_at = created_at or when
        images = self.store.recent_images(limit=50)
        through = when if when.date() == created_at.date() else None
        prepared = self._prepare_day(when, species_days, through=through,
                                     slot_time=slot_time, images=images)
        # The artwork celebrates only trustworthy birds; tentative ones remain in
        # the dashboard and untouched database, but stay out of the picture.
        species_days = prepared["species"]
        species_names = [s.common_name for s in species_days]
        if not species_names:
            return None                       # nothing reliable to picture
        metadata = prepared["metadata"]
        cast_names = metadata["cast"]
        fresh = force_new or bool(style_name)
        source_day = when.strftime("%Y-%m-%d")
        todays = [im for im in images
                  if (im.source_day or im.generated_at.strftime("%Y-%m-%d")) == source_day
                  and set(im.species) == set(species_names)
                  and (im.art_profile or {}).get("cast", cast_names) == cast_names]
        if not fresh:
            # Reuse an existing *real* picture of the same birds (no dupe, no respend).
            # Never lock onto a fallback poster — those should keep retrying a real render.
            real = next((im for im in todays if "(fallback)" not in im.style), None)
            if real is not None:
                return real
        profile = prepared["profile"]
        scene = build_scene(species_days, prepared["first_ever"],
                            prepared["weather"], when, profile, place=self.place_name,
                            cast=prepared["cast"], edition=metadata["edition"])
        recent_styles = prepared["recent_styles"]
        style = self._pick_style(style_name, when, profile, recent_styles)
        explicit = bool(style_name and style.name == style_name)
        reason = style_choice_reason(
            style, self.styles, self.style_mode, when.toordinal(), self.pinned_style,
            profile, explicit=explicit, recent_styles=recent_styles,
        )
        prompt = build_prompt(style, scene)

        style_label = style.name
        final = None
        caption_label = slot_label or ("Recent listening" if metadata["scope"] == "capture" else "")
        spend = self._may_spend(len(species_days), created_at, force_paid, trigger)
        log.info("Artist: %d species, trigger=%s, force=%s, image_client=%s, spending=%s",
                 len(species_names), trigger, force_paid,
                 self.image_client is not None, spend)
        if spend:
            from birdframe.rendering import AlreadyReserved, paint
            limit = None
            if trigger == "scheduled":
                limit = max(self.max_paid_images_per_day, self.scheduled_slot_count)
            elif trigger == "live":
                limit = self.max_paid_images_per_day
            try:
                art_bytes, receipt = paint(
                    self.store, self.image_client, prompt, created_at, trigger,
                    slot_time=slot_time, limit=limit,
                )
                final = compose_final(art_bytes, when, cast_names, label=caption_label)
                metadata["render"] = receipt
            except AlreadyReserved:
                return None
            except Exception as exc:
                log.warning("Image generation failed (%s) — using fallback poster",
                            type(exc).__name__)
                final = None  # fall through to the free poster
        if final is None:
            final = fallback_poster(when, cast_names, label=caption_label, feature_lead=True)
            style_label = f"{style.name} (fallback)"
            # Don't pile up identical fallback posters; reuse an existing one
            # (unless the caller explicitly wants a fresh entry).
            if todays and not fresh:
                return todays[0]

        filename = (f"{source_day}-{created_at.strftime('%H%M%S-%f')}.png")
        path = self.archive_dir / filename
        path.write_bytes(final)
        image_id = self.store.add_image(
            created_at, str(path), style_label, prompt, species_names,
            source_day=source_day, style_reason=reason,
            art_profile=metadata, trigger=trigger,
        )
        return self.store.get_image(image_id)

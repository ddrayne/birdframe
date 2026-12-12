"""Turn a day's detections into a scene description for the image prompt."""
from __future__ import annotations

import math
from collections.abc import Collection
from dataclasses import asdict, dataclass
from datetime import datetime

from birdframe.seasons import DAWN_WINDOW, DUSK_WINDOW, NIGHT_RATIO, DayProfile, night_hours
from birdframe.store import SpeciesDay
from birdframe.styles import Style

_SEASONS = {12: "winter", 1: "winter", 2: "winter", 3: "spring", 4: "spring",
            5: "spring", 6: "summer", 7: "summer", 8: "summer", 9: "autumn",
            10: "autumn", 11: "autumn"}


def season_for(when: datetime) -> str:
    return _SEASONS[when.month]


def edition_for(when: datetime, slot_time: str = "") -> str:
    hour = int(slot_time.split(":")[0]) if slot_time else when.hour
    if hour < 12:
        return "morning"
    if hour < 17:
        return "afternoon"
    return "evening"


def chorus_bounds(profile: DayProfile, allowed: Collection[str] | None = None
                  ) -> tuple[tuple[str, float] | None, tuple[str, float] | None]:
    """First sustained morning activity and last sustained evening activity.

    Seasons supplies the solar windows and sustained quarters. Apply its
    night activity rule to this single day's evidence, without claiming that
    these recordings cover the whole chorus.
    """
    night_end, night_start = night_hours(profile.sun)
    night_minutes = (max(0, night_end or 0)
                     + (max(0, 1440 - night_start) if night_start is not None else 0))
    day_minutes = 1440 - night_minutes
    mornings, evenings = [], []
    for name, heard in profile.species.items():
        if allowed is not None and name not in allowed:
            continue
        if heard.night:
            night_rate = heard.night / night_minutes if night_minutes else 0
            day_rate = (heard.detections - heard.night) / day_minutes if day_minutes else 0
            if night_rate and night_rate >= NIGHT_RATIO * day_rate:
                continue
        if heard.morning is not None:
            mornings.append((heard.morning, name))
        if heard.evening is not None:
            evenings.append((heard.evening, name))
    first = min(mornings, default=None)
    last = max(evenings, default=None)
    return ((first[1], first[0]) if first else None, (last[1], last[0]) if last else None)


@dataclass(frozen=True)
class ArtProfile:
    """The day's acoustic character, expressed without changing its data."""

    species_count: int
    detection_count: int
    dominant_share: float
    evenness: float
    hours: tuple[int, ...]
    dawn_share: float
    dusk_share: float
    night_share: float
    active_span_hours: int
    debut_count: int
    season: str
    weather: str
    archetype: str
    tags: tuple[str, ...]
    summary: str


def _weather_tags(weather: str) -> list[str]:
    text = weather.lower()
    tags = []
    for needle, tag in (("rain", "rain"), ("drizzle", "rain"),
                        ("fog", "fog"), ("mist", "fog"),
                        ("snow", "snow"), ("sleet", "snow"),
                        ("wind", "wind"), ("gale", "wind"),
                        ("clear", "clear"), ("sun", "clear")):
        if needle in text and tag not in tags:
            tags.append(tag)
    return tags or ["changeable"]


def build_art_profile(species: list[SpeciesDay], hours: list[int] | tuple[int, ...],
                      first_ever: set[str], weather: str, when: datetime,
                      day_profile: DayProfile | None = None) -> ArtProfile:
    """Build a deterministic art-direction fingerprint from existing rollups."""
    clock = tuple((list(hours) + [0] * 24)[:24])
    counts = [max(0, species_day.count) for species_day in species]
    total = sum(counts)
    species_count = len(species)
    dominant_share = max(counts, default=0) / total if total else 0.0
    if species_count > 1 and total:
        proportions = [count / total for count in counts if count]
        evenness = -sum(p * math.log(p) for p in proportions) / math.log(species_count)
    else:
        evenness = 0.0
    dawn_share = dusk_share = night_share = 0.0
    morning = evening = None
    if day_profile is not None:
        sun = day_profile.sun
        night_end, night_start = night_hours(sun)
        dawn_count = dusk_count = night_count = 0
        for quarter, count in enumerate(day_profile.quarters):
            midpoint = quarter * 15 + 7.5
            if sun.sunrise is not None and DAWN_WINDOW[0] <= midpoint - sun.sunrise <= DAWN_WINDOW[1]:
                dawn_count += count
            if sun.sunset is not None and DUSK_WINDOW[0] <= midpoint - sun.sunset <= DUSK_WINDOW[1]:
                dusk_count += count
            if ((night_end is not None and midpoint < night_end)
                    or (night_start is not None and midpoint > night_start)):
                night_count += count
        basis = day_profile.detections or 1
        dawn_share, dusk_share, night_share = dawn_count / basis, dusk_count / basis, night_count / basis
        morning, evening = chorus_bounds(day_profile)
    active = [hour for hour, count in enumerate(clock) if count]
    span = active[-1] - active[0] + 1 if active else 0
    debuts = sum(s.common_name in first_ever for s in species)

    tags = [season_for(when)]
    tags.extend(_weather_tags(weather))
    if species_count <= 3 or total <= 8:
        tags.append("sparse")
    if species_count >= 7:
        tags.append("species-rich")
    if dominant_share >= .62:
        tags.append("dominant-species")
    elif species_count >= 3 and evenness >= .72:
        tags.append("even-chorus")
    if dawn_share >= .42:
        tags.append("dawn-heavy")
    if dusk_share >= .34:
        tags.append("dusk-heavy")
    if night_share >= .28:
        tags.append("night-active")
    if span >= 13:
        tags.append("all-day")
    if debuts:
        tags.append("first-arrival")

    if not species_count:
        archetype = "Quiet garden"
    elif species_count == 1 or dominant_share >= .72:
        archetype = "Singular voice"
    elif species_count >= 8 and evenness >= .65:
        archetype = "Many-voiced chorus"
    elif dawn_share >= .42:
        archetype = "Dawn chorus" if morning else "Morning activity"
    elif dusk_share >= .34:
        archetype = "Evening gathering" if evening else "Evening activity"
    elif night_share >= .28:
        archetype = "Night watch"
    elif span >= 13:
        archetype = "All-day soundscape"
    else:
        archetype = "Garden ensemble"

    if dawn_share >= max(dusk_share, night_share, .25):
        cadence = "with activity around sunrise"
    elif dusk_share >= max(dawn_share, night_share, .25):
        cadence = "gathering toward evening"
    elif night_share >= max(dawn_share, dusk_share, .2):
        cadence = "with an unusual nocturnal presence"
    elif span:
        cadence = f"moving across {span} active hours"
    elif not species_count:
        cadence = "held in generous quiet"
    else:
        cadence = ""
    summary = f"{archetype}: {species_count} species and {total} detections"
    summary += f", {cadence}." if cadence else "."
    return ArtProfile(
        species_count, total, round(dominant_share, 3), round(evenness, 3), clock,
        round(dawn_share, 3), round(dusk_share, 3), round(night_share, 3), span,
        debuts, season_for(when), weather, archetype, tuple(dict.fromkeys(tags)), summary,
    )


def profile_to_dict(profile: ArtProfile) -> dict:
    data = asdict(profile)
    data["hours"] = list(profile.hours)
    data["tags"] = list(profile.tags)
    return data


_PRECIPITATION = ("rain", "drizzle", "shower", "snow", "sleet")

# Number-free phrases for the day's rhythm. Counts in a prompt tend to come
# back as printed digits, or as that many birds.
CHARACTER_PHRASES = {
    "dawn-heavy": "activity was concentrated around sunrise",
    "dusk-heavy": "activity was concentrated around sunset",
    "night-active": "some birds were detected after dark",
    "all-day": "birds were recorded from early until late",
    "species-rich": "a varied chorus",
    "even-chorus": "many voices in balance",
    "dominant-species": "one voice held the day",
    "sparse": "a spare arrangement",
}


# A note that only restates the archetype is left out.
_ARCHETYPE_NOTES = {
    "Dawn chorus": "dawn-heavy", "Morning activity": "dawn-heavy",
    "Evening gathering": "dusk-heavy", "Evening activity": "dusk-heavy",
    "Night watch": "night-active", "All-day soundscape": "all-day",
    "Singular voice": "dominant-species", "Quiet garden": "sparse",
}


def _a(phrase: str) -> str:
    return f"{'an' if phrase[:1].lower() in 'aeiou' else 'a'} {phrase}"


def _setting(weather: str, season: str, tod: str, place: str) -> str:
    moment = _a(f"{season} {tod}")
    garden = _a(f"{place} garden")
    if any(word in weather for word in _PRECIPITATION):
        return f"{garden} on {moment} in {weather}"              # "... in light rain"
    return f"{garden} on {moment} under {weather} skies"


def _voice(s: SpeciesDay) -> str:
    # The scientific name pins down the exact species where English names
    # differ between checklists and field guides.
    return f"{s.common_name} ({s.scientific_name})" if s.scientific_name else s.common_name


def _character(profile: ArtProfile) -> str:
    skip = _ARCHETYPE_NOTES.get(profile.archetype)
    notes = [CHARACTER_PHRASES[tag] for tag in profile.tags
             if tag in CHARACTER_PHRASES and tag != skip]
    return f"the recorded character: {_a(profile.archetype.lower())}" + (
        f" — {', '.join(notes[:3])}" if notes else "")


@dataclass(frozen=True)
class CastMember:
    species: SpeciesDay
    role: str


def select_cast(species: list[SpeciesDay], first_ever: set[str], edition: str,
                morning: tuple[str, float] | None = None,
                evening: tuple[str, float] | None = None) -> list[CastMember]:
    """Choose visual roles from the eligible birds already heard in this scope."""
    ranked = sorted(species, key=lambda s: (-s.count, -s.best_confidence, s.common_name))
    by_name = {s.common_name: s for s in ranked}
    cast: list[CastMember] = []
    limit = 1 if edition == "morning" else 3

    def add(name: str, role: str) -> None:
        bird = by_name.get(name)
        if len(cast) < limit and bird is not None and all(m.species != bird for m in cast):
            cast.append(CastMember(bird, role))

    if edition != "morning":
        # Offer the foreground to a well-supported first record when there is
        # one, without letting a single unheard-of match displace regulars.
        debut = next((s for s in ranked if s.common_name in first_ever and s.count >= 4
                      and s.best_confidence >= .70), None)
        if debut is not None:
            add(debut.common_name, "first-record")
    if edition == "evening" and evening is not None:
        add(evening[0], "sustained-evening")
    if morning is not None:
        add(morning[0], "sustained-morning")
    for bird in ranked:
        add(bird.common_name, "most-detected" if not cast else "supporting")
    return cast


_ROLE_GUIDANCE = {
    "first-record": "a first in the listening record",
    "sustained-morning": "heard consistently around sunrise",
    "sustained-evening": "heard consistently around sunset",
}


def build_scene(species: list[SpeciesDay], first_ever: set[str],
                weather: str, when: datetime, profile: ArtProfile | None = None,
                place: str = "Edinburgh", *, cast: list[CastMember] | None = None,
                edition: str = "") -> str:
    season = season_for(when)
    tod = edition or edition_for(when)
    if not species:
        return (f"a quiet {place} garden on a {weather} {season} {tod}, "
                "with the garden itself as the subject")
    cast = cast if cast is not None else select_cast(species, first_ever, tod)
    parts = [_setting(weather, season, tod, place)]
    for index, member in enumerate(cast):
        subject = f"the {_voice(member.species)}"
        if member.role in _ROLE_GUIDANCE:
            subject += f", {_ROLE_GUIDANCE[member.role]},"
        placement = ("as the focal subject on a spare branch" if index == 0
                     else "as a supporting subject on a separate perch")
        parts.append(f"{subject} {placement}")
    parts.append("use the named birds only, with distinct silhouettes and space around their "
                 "heads and feet; let a restrained seasonal plant detail anchor the garden")
    if profile is not None:
        parts.append(_character(profile))
        parts.append("suggest the recorded activity through texture, visual rhythm and open space")
    return "; ".join(parts)


ACCURACY = ("Render every bird's plumage, size, beak shape and markings accurately "
            "and true to the real species, so each is recognisable to a birdwatcher, "
            "and keep their sizes true to one another.")

# The picture hangs on an e-ink frame across a room; clear value structure
# survives its limited palette far better than faint washes.
DISPLAY = ("It will hang on an e-ink picture frame, so let the composition read "
           "clearly from across a room, with broad areas of confident tonal contrast "
           "and legible pale cheeks, wing bars and other diagnostic markings. "
           "Leave the portrait free of lettering, numbers, labels and captions.")


def build_prompt(style: Style, scene: str) -> str:
    prompt = style.prompt.replace("{scene}", scene).strip()
    prompt += f"\n\n{ACCURACY} {DISPLAY}"
    if style.avoid:
        prompt += f"\n\nAvoid: {style.avoid}"
    # Older hand-edited styles may predate validation. Keep their other wording
    # and apply the same rule to every part of the assembled provider prompt.
    return "".join(char for char in prompt if not char.isdigit())

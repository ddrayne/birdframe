"""Sparse calendar for the public year wheel, derived only from the daybook."""
from __future__ import annotations

from datetime import date, timedelta

from birdframe.seasons import local_zone
from birdframe.web.journal import clock


def calendar_payload(daily_payloads: dict, today: date, sun_lookup=None) -> dict:
    """Encode up to 366 civil dates, keeping gaps in the recorder's calendar.

    Each voice is [index in slugs, daily tier, slot, count, slot, count, ...].
    The slots are the daybook's nonempty local quarter-hours. The calendar
    carries no fields from the recordings or the private listening history.
    """
    first = date.fromisoformat(min(daily_payloads)) if daily_payloads else today
    span = max(0, min(365, (today - first).days))
    slugs = {}
    days = []
    for offset in reversed(range(span + 1)):
        current = today - timedelta(days=offset)
        day = current.isoformat()
        detail = daily_payloads.get(day, {})
        # Archive membership alone is insufficient. A regular bird's match on
        # this particular date may still have been too weak to show here.
        tiers = {bird["slug"]: bird["dailyTier"] for bird in detail.get("birds", ())
                 if bird.get("dailyTier") in ("confirmed", "probable")}
        pairs = {}
        for quarter, slug, count in detail.get("voices", ()):
            if slug in tiers and 0 <= quarter < 96 and count > 0:
                pairs.setdefault(slug, []).extend((quarter, count))
        voices = [[slugs.setdefault(slug, len(slugs)), tiers[slug], *slots]
                  for slug, slots in pairs.items()]
        sun = sun_lookup(day) if sun_lookup else None
        minutes = int(local_zone(current).utcoffset(None).total_seconds() // 60)
        days.append({
            "day": day, "utc_offset_minutes": minutes, "voices": voices,
            "dawn": clock(sun.dawn) if sun else None,
            "sunrise": clock(sun.sunrise) if sun else None,
            "sunset": clock(sun.sunset) if sun else None,
            "dusk": clock(sun.dusk) if sun else None,
        })
    return {"slugs": list(slugs), "days": days}

from datetime import datetime

from birdframe.store import SpeciesDay
from birdframe.rollup import (
    build_art_profile, build_scene, season_for, build_prompt, chorus_bounds, profile_to_dict,
)
from birdframe.seasons import Sun, fold_day
from birdframe.styles import Style


def _sd(name, count, first_h, last_h, best=0.9):
    return SpeciesDay(name, name.lower(), count, datetime(2026, 7, 5, first_h),
                      datetime(2026, 7, 5, last_h), first_h, best)


def test_season_for_northern_hemisphere():
    assert season_for(datetime(2026, 1, 15)) == "winter"
    assert season_for(datetime(2026, 7, 5)) == "summer"
    assert season_for(datetime(2026, 10, 20)) == "autumn"


def test_build_scene_mentions_selected_species_and_weather_without_inferred_dawn():
    species = [_sd("European Robin", 47, 5, 20), _sd("Common Blackbird", 12, 4, 21)]
    scene = build_scene(species, first_ever={"European Robin"},
                        weather="light rain", when=datetime(2026, 7, 5, 21))
    assert "Edinburgh" in scene
    assert "European Robin" in scene
    assert "light rain" in scene
    assert "summer" in scene
    assert scene.index("European Robin") < scene.index("Common Blackbird")
    assert "dawn" not in scene
    assert "sang latest" not in scene


def test_build_scene_handles_no_birds():
    scene = build_scene([], first_ever=set(), weather="clear", when=datetime(2026, 7, 5, 21))
    assert "quiet" in scene.lower()


def test_build_prompt_fills_placeholder_and_appends_avoid():
    style = Style("ukiyo-e", "A woodblock print of {scene}.", "gradients")
    prompt = build_prompt(style, "an Edinburgh garden with a robin")
    assert prompt.startswith("A woodblock print of an Edinburgh garden with a robin.")
    assert "Avoid: gradients" in prompt


def test_build_prompt_without_avoid():
    style = Style("plain", "Paint {scene}.", "")
    prompt = build_prompt(style, "a wren")
    assert prompt.startswith("Paint a wren.")
    assert "accurately" in prompt          # plumage-accuracy guidance always appended
    assert "Avoid:" not in prompt


def test_art_profile_turns_rhythm_into_an_explainable_fingerprint():
    species = [_sd("Robin", 12, 5, 8), _sd("Blackbird", 10, 5, 9),
               _sd("Wren", 9, 6, 10), _sd("Blue Tit", 8, 7, 11)]
    hours = [0] * 24
    hours[5:9] = [8, 11, 10, 6]
    when = datetime(2026, 4, 12, 21)
    rows = [_quarter("Robin", 20, 4), _quarter("Robin", 21, 4),
            _quarter("Blackbird", 25, 11), _quarter("Wren", 28, 10),
            _quarter("Blue Tit", 32, 6)]
    light = fold_day("2026-04-12", rows, Sun(330, 360, 1170, 1200))
    profile = build_art_profile(species, hours, {"Wren"}, "light rain", when, light)
    assert profile.archetype == "Dawn chorus"
    assert {"spring", "rain", "dawn-heavy", "first-arrival", "even-chorus"} <= set(profile.tags)
    assert profile.detection_count == 39
    assert profile.active_span_hours == 4
    assert profile_to_dict(profile)["hours"][5] == 8
    scene = build_scene(species, {"Wren"}, "light rain",
                        datetime(2026, 4, 12, 21), profile)
    assert "visual rhythm" in scene
    assert "the named birds only" in scene


def _quarter(name, slot, count):
    ts = f"2026-04-12T{slot // 4:02d}:{(slot % 4) * 15:02d}:00"
    return {"common_name": name, "scientific_name": name.lower(), "quarter": slot,
            "n": count, "best": .93, "first": ts, "last": ts}


def test_chorus_bounds_use_sustained_solar_windows_and_ignore_night_activity():
    light = fold_day("2026-04-12", [
        _quarter("Early straggler", 12, 1),
        _quarter("Night voice", 6, 25), _quarter("Night voice", 18, 4),
        _quarter("Night voice", 19, 4),
        _quarter("Robin", 20, 4), _quarter("Robin", 21, 4),
        _quarter("Blackbird", 75, 4), _quarter("Blackbird", 76, 4),
        _quarter("Late straggler", 80, 1),
    ], Sun(330, 360, 1170, 1200))
    assert chorus_bounds(light) == (("Robin", 300), ("Blackbird", 1140))
    assert chorus_bounds(light, {"Blackbird"}) == (None, ("Blackbird", 1140))


def _named(name, sci, count, first_h, last_h):
    return SpeciesDay(name, sci, count, datetime(2026, 9, 24, first_h),
                      datetime(2026, 9, 24, last_h), first_h, 0.9)


def test_scene_carries_no_numbers_for_the_painter_to_letter_or_count():
    import re
    species = [_named("European Robin", "Erithacus rubecula", 312, 5, 21),
               _named("Eurasian Blackbird", "Turdus merula", 120, 4, 20),
               _named("Eurasian Wren", "Troglodytes troglodytes", 81, 6, 19)]
    hours = [0] * 24
    hours[4:10] = [20, 60, 90, 70, 40, 30]
    when = datetime(2026, 9, 24, 21)
    profile = build_art_profile(species, hours, set(), "light rain", when)
    scene = build_scene(species, set(), "light rain", when, profile)
    assert not re.search(r"\d", scene)
    assert "European Robin (Erithacus rubecula)" in scene       # species pinned down
    assert "an autumn evening in light rain" in scene
    assert "dawn" not in scene


def test_assembled_prompt_filters_digits_from_legacy_templates_and_dynamic_inputs():
    prompt = build_prompt(Style("plain", "A 24-hour picture of {scene}.", "3D texture"),
                          "a robin by plot ٥")
    assert all(not char.isdigit() for char in prompt)


def test_scene_weather_reads_naturally_for_sky_and_precipitation():
    robin = [_named("European Robin", "Erithacus rubecula", 3, 6, 7)]
    assert "under partly cloudy skies" in build_scene(
        robin, set(), "partly cloudy", datetime(2026, 7, 5, 10))
    assert "in heavy drizzle" in build_scene(
        robin, set(), "heavy drizzle", datetime(2026, 7, 5, 10))


def test_prompt_asks_for_true_relative_sizes_and_frame_legibility():
    prompt = build_prompt(Style("plain", "Paint {scene}.", ""), "a wren")
    assert "sizes true to one another" in prompt
    assert "e-ink" in prompt


def test_scene_names_the_configured_place():
    robin = [SpeciesDay("European Robin", "Erithacus rubecula", 3, datetime(2026, 7, 5, 6),
                        datetime(2026, 7, 5, 7), 6, 0.9)]
    assert "a Boston garden" in build_scene(robin, set(), "clear", datetime(2026, 7, 5, 9),
                                            place="Boston")
    assert "an Edinburgh garden" in build_scene(robin, set(), "clear", datetime(2026, 7, 5, 9))

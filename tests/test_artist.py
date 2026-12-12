import io
from datetime import datetime
from zoneinfo import ZoneInfo

from PIL import Image

import birdframe.artist as artist_module
from birdframe.artist import Artist
from birdframe.store import Store, Detection, SpeciesDay
from birdframe.styles import Style


def _png():
    buf = io.BytesIO()
    Image.new("RGB", (1024, 1536), (100, 120, 90)).save(buf, format="PNG")
    return buf.getvalue()


def _artist(tmp_path, image_client, styles=None, **kw):
    store = Store(tmp_path / "db.sqlite")
    artist = Artist(
        store=store, styles=styles or [Style("ukiyo-e", "print of {scene}", "gradients")],
        image_client=image_client, archive_dir=tmp_path / "images",
        weather_fn=lambda lat, lon, when: "light rain",
        latitude=55.95, longitude=-3.19, **kw,
    )
    return store, artist


def test_style_name_override_and_force_new(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    styles = [Style("ukiyo-e", "ukiyo of {scene}", ""), Style("linocut", "lino of {scene}", "")]
    store, artist = _artist(tmp_path, client, styles=styles)
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "Erithacus rubecula", "European Robin", 0.9))
    a = artist.generate(datetime(2026, 7, 5, 12), force_paid=True, style_name="linocut", force_new=True)
    assert a.style == "linocut"
    # a second forced generation with a different style makes a NEW gallery entry
    # (same birds) instead of reusing the first — enabling style comparison
    b = artist.generate(datetime(2026, 7, 5, 13), force_paid=True, style_name="ukiyo-e", force_new=True)
    assert b.style == "ukiyo-e"
    assert b.id != a.id
    assert len(store.recent_images()) == 2


def test_unknown_style_name_falls_back_to_rotation(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    store, artist = _artist(tmp_path, client)  # only "ukiyo-e" exists
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "Erithacus rubecula", "European Robin", 0.9))
    rec = artist.generate(datetime(2026, 7, 5, 12), force_paid=True, style_name="does-not-exist")
    assert rec.style == "ukiyo-e"       # gracefully used the available style


def test_generate_creates_image_record_and_file(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    store, artist = _artist(tmp_path, client)
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "Erithacus rubecula", "European Robin", 0.9))
    rec = artist.generate(when=datetime(2026, 7, 5, 21))
    assert rec.style == "ukiyo-e"
    assert "European Robin" in rec.species
    img = Image.open(rec.path)
    assert img.size == (1200, 1600)
    client.generate.assert_called_once()
    assert "European Robin" in client.generate.call_args.args[0]
    assert rec.source_day == "2026-07-05"
    assert rec.art_profile["archetype"] == "Singular voice"
    assert rec.style_reason


def test_generate_falls_back_to_poster_on_openai_error(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.side_effect = RuntimeError("api down")
    store, artist = _artist(tmp_path, client)
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "Turdus merula", "Common Blackbird", 0.9))
    rec = artist.generate(when=datetime(2026, 7, 5, 21))
    assert Image.open(rec.path).size == (1200, 1600)
    assert rec.style.endswith("(fallback)")


def test_no_birds_returns_none_no_empty_image(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    store, artist = _artist(tmp_path, client)  # no detections added
    rec = artist.generate(when=datetime(2026, 7, 5, 21))
    assert rec is None                            # empty → no image, nothing gallery'd
    client.generate.assert_not_called()           # and no paid OpenAI call
    assert store.recent_images() == []


def test_unchanged_species_reuses_without_gallery_dupe(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    store, artist = _artist(tmp_path, client)
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "Erithacus rubecula", "European Robin", 0.9))
    first = artist.generate(when=datetime(2026, 7, 5, 12))
    assert first is not None
    again = artist.generate(when=datetime(2026, 7, 5, 13))  # same species, same day
    assert again.id == first.id                   # reuses the existing real picture
    assert len(store.recent_images()) == 1        # no duplicate added to the gallery
    assert client.generate.call_count == 1        # and no second paid render


def test_fallback_is_not_reused_so_real_render_can_retry(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.side_effect = [RuntimeError("api down"), _png()]  # fail then succeed
    store, artist = _artist(tmp_path, client)
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "Erithacus rubecula", "European Robin", 0.9))
    first = artist.generate(when=datetime(2026, 7, 5, 12), force_paid=True)   # -> fallback
    assert first.style.endswith("(fallback)")
    second = artist.generate(when=datetime(2026, 7, 5, 13), force_paid=True)  # retries, succeeds
    assert not second.style.endswith("(fallback)")   # got the real image, didn't lock onto the poster
    assert client.generate.call_count == 2


def test_no_mic_no_detections_is_free(tmp_path, mocker):
    # No mic == no detections; a scheduled post must not spend.
    client = mocker.Mock()
    client.generate.return_value = _png()
    store, artist = _artist(tmp_path, client)
    artist.generate(when=datetime(2026, 7, 5, 21))
    client.generate.assert_not_called()


def test_daily_cap_limits_paid_calls(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    store, artist = _artist(tmp_path, client, max_paid_images_per_day=1)
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "Erithacus rubecula", "European Robin", 0.9))
    artist.generate(when=datetime(2026, 7, 5, 12))   # 1st paid render
    artist.generate(when=datetime(2026, 7, 5, 13))   # capped → free poster
    assert client.generate.call_count == 1


def test_force_paid_bypasses_threshold_and_cap(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    store, artist = _artist(tmp_path, client, max_paid_images_per_day=1,
                            min_species_for_image=5)
    # One bird (below the 5-species threshold) and the daily cap already spent —
    # a forced Post Now must still render a real image.
    store.add_image(datetime(2026, 7, 5, 9), "/tmp/x.png", "linocut", "p", ["Prior Bird"])
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "Erithacus rubecula", "European Robin", 0.9))
    rec = artist.generate(when=datetime(2026, 7, 5, 21), force_paid=True)
    client.generate.assert_called_once()          # spent despite threshold + cap
    assert rec.style == "ukiyo-e"


def test_min_species_threshold(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    store, artist = _artist(tmp_path, client, min_species_for_image=3)
    for i, (sci, com) in enumerate([("A a", "Alpha"), ("B b", "Beta")]):
        store.add_detection(Detection(datetime(2026, 7, 5, 6 + i), sci, com, 0.9))
    artist.generate(when=datetime(2026, 7, 5, 21))   # only 2 species < 3
    client.generate.assert_not_called()


def test_responsive_artist_chooses_for_the_day_and_explains_it(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    styles = [
        Style("night", "night {scene}", affinities=("night-active",)),
        Style("dawn", "dawn {scene}", medium="woodcut",
              affinities=("dawn-heavy", "summer")),
    ]
    store, artist = _artist(tmp_path, client, styles=styles, style_mode="responsive")
    for hour in (5, 5, 6, 7):
        store.add_detection(Detection(datetime(2026, 7, 5, hour), "A a", "Alpha", .9))
    rec = artist.generate(datetime(2026, 7, 5, 21), force_paid=True)
    assert rec.style == "dawn"
    assert "dawn-led" in rec.style_reason
    direction = artist.art_direction(datetime(2026, 7, 5, 21))
    assert direction["recommendations"][0]["name"] == "dawn"


def test_reimagined_day_keeps_source_date_but_records_creation_time(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    store, artist = _artist(tmp_path, client)
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "A a", "Alpha", .9))
    rec = artist.generate(
        datetime(2026, 7, 5, 21), force_paid=True,
        created_at=datetime(2026, 7, 13, 14), force_new=True)
    assert rec.source_day == "2026-07-05"
    assert rec.generated_at == datetime(2026, 7, 13, 14)


def test_trigger_recorded_on_image(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    store, artist = _artist(tmp_path, client)
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "Erithacus rubecula", "European Robin", 0.9))
    rec = artist.generate(datetime(2026, 7, 5, 21), trigger="scheduled")
    assert rec.trigger == "scheduled"


def test_scheduled_budget_scales_with_slot_count(tmp_path, mocker):
    """Three scheduled slots => three paid renders, even with the old cap of 1.

    Manual renders never eat the budget (they are recorded as trigger=manual)."""
    client = mocker.Mock()
    client.generate.return_value = _png()
    store, artist = _artist(tmp_path, client, max_paid_images_per_day=1)
    artist.scheduled_slot_count = 3
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "Erithacus rubecula", "European Robin", 0.9))
    # A manual paint first — must not consume the scheduled budget.
    manual = artist.generate(datetime(2026, 7, 5, 7), force_paid=True, force_new=True)
    assert manual.trigger == "manual" and "(fallback)" not in manual.style
    store.add_detection(Detection(datetime(2026, 7, 5, 8), "Turdus merula", "Common Blackbird", 0.9))
    a = artist.generate(datetime(2026, 7, 5, 12), trigger="scheduled", force_new=True)
    store.add_detection(Detection(datetime(2026, 7, 5, 13), "Prunella modularis", "Dunnock", 0.9))
    b = artist.generate(datetime(2026, 7, 5, 18), trigger="scheduled", force_new=True)
    store.add_detection(Detection(datetime(2026, 7, 5, 19), "Troglodytes troglodytes", "Eurasian Wren", 0.9))
    c = artist.generate(datetime(2026, 7, 5, 21), trigger="scheduled", force_new=True)
    for rec in (a, b, c):
        assert "(fallback)" not in rec.style    # all three slots got real paintings
    store.add_detection(Detection(datetime(2026, 7, 5, 22), "Parus major", "Great Tit", 0.9))
    d = artist.generate(datetime(2026, 7, 5, 22, 30), trigger="scheduled", force_new=True)
    assert "(fallback)" in d.style              # 4th scheduled render is over budget


def test_cutoff_and_sustained_solar_activity_direct_morning_and_evening(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    caption = mocker.spy(artist_module, "compose_final")
    store, artist = _artist(tmp_path, client, geo_lookup={"Rare species": .05})
    zone = ZoneInfo("Europe/London")

    def add(name, hour, minute, count, confidence=.92):
        for _ in range(count):
            store.add_detection(Detection(datetime(2026, 12, 11, hour, minute, tzinfo=zone),
                                          name, name, confidence))

    for name in ("Robin", "Blackbird", "Finch"):
        store.add_detection(Detection(datetime(2026, 12, 10, 10, tzinfo=zone), name, name, .93))
    add("Fieldfare", 3, 19, 1)
    add("Finch", 7, 4, 15)
    add("Robin", 7, 16, 4)
    add("Robin", 7, 32, 4)
    add("Unclear match", 7, 2, 30, .53)
    add("Rare species", 7, 4, 30)
    add("Blackbird", 15, 16, 4)
    add("Blackbird", 15, 32, 4)
    add("Late bird", 21, 1, 2)

    morning = artist.generate(datetime(2026, 12, 11, 8, tzinfo=zone), trigger="scheduled",
                              slot_time="08:00")
    assert morning.art_profile["cast"] == ["Robin"]
    assert morning.art_profile["morning"] == {"species": "Robin", "minute": 436.0}
    assert morning.art_profile["cutoff"] == "2026-12-11T08:00:00+00:00"
    assert morning.species == ["Finch", "Robin", "Fieldfare"]
    assert "Finch" not in morning.prompt and "Fieldfare" not in morning.prompt
    assert "Blackbird" not in morning.prompt
    assert "opened the dawn chorus" not in morning.prompt
    assert caption.call_args.args[2] == ["Robin"]

    artist.scheduled_slot_count = 2
    evening = artist.generate(datetime(2026, 12, 11, 20, tzinfo=zone), trigger="scheduled",
                              slot_time="20:00")
    assert evening.art_profile["cast"] == ["Blackbird", "Robin", "Finch"]
    assert evening.art_profile["evening"] == {"species": "Blackbird", "minute": 932.0}
    assert set(evening.species) == {"Finch", "Robin", "Blackbird", "Fieldfare"}
    assert "Fieldfare" not in evening.prompt and "Late bird" not in evening.prompt
    assert caption.call_args.args[2] == ["Blackbird", "Robin", "Finch"]
    assert client.generate.call_count == 2


def test_capture_keeps_supplied_window_without_borrowing_daylight_evidence(tmp_path):
    store, artist = _artist(tmp_path, None)
    source = datetime(2026, 12, 11, 20)
    for minute in (17, 18, 31, 32):
        store.add_detection(Detection(source.replace(hour=7, minute=minute),
                                      "Robin", "Robin", .95))
    capture = [SpeciesDay("Robin", "Robin", 1, source, source, 20, .91)]
    rec = artist.generate(source, species_days=capture)
    assert rec.style.endswith("(fallback)")
    assert rec.art_profile["cast"] == ["Robin"]
    assert rec.art_profile["detection_count"] == 1
    assert rec.art_profile["scope"] == "capture"
    assert rec.art_profile["morning"] is None
    assert rec.art_profile["hours"] == [0] * 24
    assert "around sunrise" not in rec.prompt
    assert "render" not in rec.art_profile


def test_responsive_style_repeat_history_uses_matching_scheduled_slot(tmp_path, mocker):
    client = mocker.Mock()
    client.generate.return_value = _png()
    styles = [
        Style("dawn", "dawn print of {scene}", affinities=("dawn-heavy", "summer")),
        Style("spare", "spare print of {scene}", affinities=("summer",)),
    ]
    store, artist = _artist(tmp_path, client, styles=styles, style_mode="responsive")
    for day in (3, 4):
        store.add_image(datetime(2026, 7, day, 10), "/tmp/x.png", "dawn", "p", ["Robin"],
                        art_profile={"slot": "08:00"}, trigger="scheduled")
        store.add_image(datetime(2026, 7, day, 20), "/tmp/x.png", "spare", "p", ["Robin"],
                        art_profile={"slot": "20:00"}, trigger="scheduled")
    store.add_detection(Detection(datetime(2026, 7, 5, 6), "Robin", "Robin", .92))
    rec = artist.generate(datetime(2026, 7, 5, 10), trigger="scheduled", slot_time="08:00")
    assert rec.style == "spare"
    assert rec.art_profile["edition"] == "morning"
    assert rec.art_profile["slot"] == "08:00"

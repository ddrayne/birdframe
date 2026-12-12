"""The public site: what it publishes, what it never does, and how it's rebuilt."""
import io
import json
import sys
from datetime import datetime
from pathlib import Path

from PIL import Image

from birdframe.config import Config
from birdframe.public_site import SitePublisher, build_site, deploy
from birdframe.store import Detection, Store
from birdframe.styles import Style


def _png(path: Path) -> str:
    buf = io.BytesIO()
    Image.new("RGB", (1200, 1600), (60, 110, 80)).save(buf, format="PNG")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(buf.getvalue())
    return str(path)


def _archive(tmp_path):
    store = Store(tmp_path / "db.sqlite")
    for minute in range(6):                  # a well-supported robin
        store.add_detection(Detection(datetime(2026, 7, 5, 6, minute), "Erithacus rubecula",
                                      "European Robin", 0.93))
    store.add_detection(Detection(datetime(2026, 7, 6, 7, 0), "Erithacus rubecula",
                                  "European Robin", 0.9))
    store.add_detection(Detection(datetime(2026, 7, 5, 7, 0), "Podiceps cristatus",
                                  "Great Crested Grebe", 0.88))       # implausible here
    store.upsert_clip("2026-07-05", "European Robin", "Erithacus rubecula", 0.93,
                      "/private/clip.ogg", datetime(2026, 7, 5, 6))
    painting = store.add_image(datetime(2026, 7, 5, 21), _png(tmp_path / "images" / "2026-07-05-210000-000000.png"),
                               "linocut", "A linocut of an Edinburgh garden", ["European Robin"],
                               style_reason="Chosen by you for this edition.",
                               art_profile={"archetype": "Singular voice", "tags": ["sparse"]},
                               trigger="scheduled")
    store.mark_posted(painting, datetime(2026, 7, 5, 21))
    store.add_image(datetime(2026, 7, 6, 21), _png(tmp_path / "images" / "2026-07-06-210000-000000.png"),
                    "linocut (fallback)", "poster", ["European Robin"], trigger="scheduled")
    return store


def _data(out: Path) -> dict:
    page = (out / "index.html").read_text()
    return json.loads(page.split('type="application/json">', 1)[1].split("</script>", 1)[0])


STYLES = [Style("linocut", "A linocut of {scene}.", collection="Print Traditions", medium="linocut")]
GEO = {"Erithacus rubecula": 0.9, "Podiceps cristatus": 0.04}


def test_site_publishes_paintings_and_trusted_birds_only(tmp_path):
    store, out = _archive(tmp_path), tmp_path / "site"
    summary = build_site(store, STYLES, out, place="Edinburgh", geo_lookup=GEO,
                         now=datetime(2026, 7, 6, 22))
    assert summary["paintings"] == 1 and summary["species"] == 1
    data = _data(out)
    assert [s["name"] for s in data["species"]] == ["European Robin"]   # no implausible grebe
    painting = data["paintings"][0]
    assert painting["frame"] is True and painting["style"] == "Linocut"
    assert painting["reason"] == "Chosen by hand for this painting."     # not "by you"
    assert painting["character"].startswith("Singular voice")
    assert sorted(p.name for p in (out / "images").iterdir()) == [
        f"2026-07-05-210000-000000-{w}.{ext}" for w in (1200, 480, 960)
        for ext in [Path(painting["images"]["480"]).suffix[1:]]]
    assert json.loads((out / "art" / f"{painting['id']}.json").read_text())["prompt"].startswith("A linocut")
    everything = "".join(p.read_text(errors="ignore") for p in out.rglob("*")
                         if p.suffix in (".html", ".json", ".js", ".css"))
    for private in ("Podiceps", "55.95", "clip.ogg", "fallback", "Great Crested Grebe"):
        assert private not in everything, private
    assert "The Edinburgh Window" in (out / "index.html").read_text()


def test_rebuild_reuses_images_and_drops_ones_no_longer_archived(tmp_path):
    store, out = _archive(tmp_path), tmp_path / "site"
    build_site(store, STYLES, out, geo_lookup=GEO)
    image = next((out / "images").iterdir())
    before = image.stat().st_mtime_ns
    build_site(store, STYLES, out, geo_lookup=GEO)
    assert image.stat().st_mtime_ns == before                  # not re-encoded
    (tmp_path / "images" / "2026-07-05-210000-000000.png").unlink()
    build_site(store, STYLES, out, geo_lookup=GEO)
    assert list((out / "images").iterdir()) == [] and list((out / "art").iterdir()) == []


def test_an_empty_journal_still_builds_a_page(tmp_path):
    out = tmp_path / "site"
    summary = build_site(Store(tmp_path / "db.sqlite"), STYLES, out, place="Boston")
    assert summary.pop("fingerprint")
    assert summary == {"paintings": 0, "species": 0, "days": 0, "path": str(out)}
    assert "The Boston Window" in (out / "index.html").read_text()
    assert "immutable" in (out / "_headers").read_text()     # cache rules for Pages/Netlify


def test_fingerprint_changes_with_the_birds_not_the_clock(tmp_path):
    store, out = _archive(tmp_path), tmp_path / "site"
    first = build_site(store, STYLES, out, geo_lookup=GEO, now=datetime(2026, 7, 6, 22))
    again = build_site(store, STYLES, out, geo_lookup=GEO, now=datetime(2026, 7, 6, 23))
    assert again["fingerprint"] == first["fingerprint"]
    marker = json.loads((out / "version.json").read_text())
    assert marker == {"version": first["fingerprint"]}
    assert _data(out)["version"] == marker["version"]
    marker_mtime = (out / "version.json").stat().st_mtime_ns
    store.add_detection(Detection(datetime(2026, 7, 6, 23, 30), "Erithacus rubecula",
                                  "European Robin", 0.92))
    later = build_site(store, STYLES, out, geo_lookup=GEO, now=datetime(2026, 7, 6, 23))
    assert later["fingerprint"] != first["fingerprint"]
    assert json.loads((out / "version.json").read_text())["version"] == later["fingerprint"]
    assert (out / "version.json").stat().st_mtime_ns != marker_mtime
    art = next((out / "art").iterdir())
    before = art.stat().st_mtime_ns
    build_site(store, STYLES, out, geo_lookup=GEO, now=datetime(2026, 7, 6, 23))
    assert art.stat().st_mtime_ns == before            # unchanged files aren't rewritten


def test_deploy_never_runs_through_a_shell(tmp_path):
    out = tmp_path / "site"
    out.mkdir()
    command = f'{sys.executable} -c "import sys; open(sys.argv[1] + \'/deployed\', \'w\')" {{dir}} ; touch pwned'
    deploy(out, command)                       # "; touch pwned" arrives as plain arguments
    assert (out / "deployed").exists()
    assert not (out / "pwned").exists() and not Path("pwned").exists()


class Clock:
    def __init__(self):
        self.now = 1_000_000.0

    def __call__(self):
        return self.now


def test_publisher_rebuilds_for_new_paintings_and_hourly():
    clock, latest, builds = Clock(), [1], []
    publisher = SitePublisher(lambda: builds.append(1) or {"paintings": 1},
                              latest=lambda: latest[0], clock=clock)
    assert publisher.due()
    publisher.run_once()
    assert builds == [1] and publisher.status["paintings"] == 1 and publisher.status["error"] is None
    assert not publisher.due()                         # nothing new, too soon
    latest[0] = 2
    assert publisher.due()                             # a new painting
    publisher.run_once()
    clock.now += 3601
    assert publisher.due()                             # hourly refresh


def _uploading(tmp_path, clock, latest, fingerprint, uploads, fail=None):
    def upload():
        if fail and fail[0]:
            raise RuntimeError(fail[0])
        uploads.append(latest[0])
        return "https://window.pages.dev"
    return SitePublisher(lambda: {"paintings": 1, "fingerprint": fingerprint[0]},
                         latest=lambda: latest[0], deploy=upload, clock=clock,
                         state_path=tmp_path / "public-site.json")


def test_publisher_uploads_new_paintings_at_once_and_changes_every_few_hours(tmp_path):
    clock, latest, fingerprint, uploads = Clock(), [1], ["a"], []
    publisher = _uploading(tmp_path, clock, latest, fingerprint, uploads)
    publisher.run_once()
    assert uploads == [1] and publisher.status["url"] == "https://window.pages.dev"
    clock.now += 3601                                  # hourly rebuild, nothing changed
    publisher.run_once()
    assert uploads == [1]
    fingerprint[0] = "b"                               # birds heard, but only an hour on
    clock.now += 3601
    publisher.run_once()
    assert uploads == [1]
    clock.now += 5 * 3600                              # six hours since the last upload
    publisher.run_once()
    assert uploads == [1, 1]
    latest[0] = 2                                      # a new painting goes up at once
    assert publisher.due()
    publisher.run_once()
    assert uploads == [1, 1, 2]


def test_publisher_backs_off_after_a_failed_upload(tmp_path):
    clock, latest, uploads, fail = Clock(), [1], [], ["network is down"]
    publisher = _uploading(tmp_path, clock, latest, ["a"], uploads, fail)
    publisher.run_once()
    assert publisher.status["error"] == "network is down"
    clock.now += 30                                    # the scheduler's next beat
    assert not publisher.due()                         # no rebuild-and-upload loop
    clock.now += 1800
    fail[0] = None
    assert publisher.due()                             # the painting still owes an upload
    publisher.run_once()
    assert uploads == [1] and publisher.status["error"] is None


def test_publisher_remembers_its_last_upload_across_restarts(tmp_path):
    clock, latest, uploads = Clock(), [7], []
    _uploading(tmp_path, clock, latest, ["a"], uploads).run_once()
    restarted = _uploading(tmp_path, clock, latest, ["a"], uploads)
    assert restarted.status["url"] == "https://window.pages.dev"
    restarted.run_once()                               # rebuilds locally…
    assert uploads == [7]                              # …but a restart alone uploads nothing
    restarted.run_once(force_deploy=True)              # "Publish now" always sends
    assert uploads == [7, 7]


def test_painting_lookup_failure_backs_off_and_releases_worker(caplog, mocker):
    clock = Clock()
    lookup = mocker.Mock(side_effect=[OSError("private path"), None,
                                     OSError("private path"), None, None])
    publisher = SitePublisher(lambda: {"paintings": 0}, latest=lookup, clock=clock)
    assert not publisher.maybe_publish()  # failed on the scheduler thread
    assert "OSError" in publisher.status["error"]
    assert not publisher.due() and lookup.call_count == 1
    clock.now += 1800
    # The second lookup, in the worker, can fail after a successful due check.
    thread = mocker.patch("birdframe.public_site.threading.Thread")
    assert publisher.maybe_publish()
    thread.call_args.kwargs["target"]()
    assert not publisher.status["running"] and not publisher.due()
    assert "private path" not in caplog.text + publisher.status["error"]
    clock.now += 1800
    assert publisher.due()
    assert publisher.run_once() == {"paintings": 0}
    assert publisher.status["error"] is None


def test_publisher_records_a_failed_build_without_raising():
    def boom():
        raise RuntimeError("disk full")
    publisher = SitePublisher(boom, latest=lambda: 1)
    assert publisher.run_once() == {}
    assert publisher.status["error"] == "disk full" and not publisher.status["running"]


def test_observatory_totals_and_lazy_day_files_exclude_doubtful_species(tmp_path):
    store, out = _archive(tmp_path), tmp_path / 'site'
    build_site(store, STYLES, out, geo_lookup=GEO, now=datetime(2026, 7, 6, 22))
    data = _data(out)
    assert data['totalDetections'] == 7
    robin = data['species'][0]
    assert robin['count'] == 7 and robin['tier'] == 'confirmed'
    assert robin['confidence'] == 0.93
    assert robin['history'] == [['2026-07-05', 6], ['2026-07-06', 1]]
    assert robin['hours'][6] == 6 and robin['hours'][7] == 1
    assert sum(day['count'] for day in data['days']) == data['totalDetections']
    day = json.loads((out / 'daily' / '2026-07-05.json').read_text())
    assert day['count'] == 6 and day['species'] == 1
    assert day['quarters'][24] == 6 and day['richness'][24] == 1
    assert day['voices'] == [[24, 'european-robin', 6]]
    assert day['birds'][0]['first'] == '06:00'
    assert day['birds'][0]['last'] == '06:05'
    assert len(day['quarters']) == len(day['richness']) == 96
    published = (out / 'index.html').read_text() + ''.join(p.read_text() for p in (out / 'daily').glob('*.json'))
    for private in ('Podiceps', 'great-crested-grebe', 'Great Crested Grebe', 'clip.ogg', '2026-07-05T06:00:00'):
        assert private not in published
    assert set(data['dayVersions']) == {'2026-07-05', '2026-07-06'}


def test_removed_days_are_removed_from_the_public_export(tmp_path):
    store, out = _archive(tmp_path), tmp_path / 'site'
    build_site(store, STYLES, out, geo_lookup=GEO)
    assert (out / 'daily' / '2026-07-06.json').exists()
    store.delete_species('European Robin')
    build_site(store, STYLES, out, geo_lookup=GEO)
    assert not (out / 'daily' / '2026-07-06.json').exists()
    assert _data(out)['totalDetections'] == 0


def test_public_recordings_are_opt_in_filtered_and_removed_when_disabled(tmp_path):
    import numpy as np
    import soundfile as sf
    store, out = _archive(tmp_path), tmp_path / 'site'
    path = tmp_path / 'private-recording.ogg'
    sf.write(path, np.zeros(16000), 16000, format='OGG', subtype='VORBIS')
    for name, scientific in [('European Robin', 'Erithacus rubecula'),
                             ('Great Crested Grebe', 'Podiceps cristatus')]:
        store.upsert_clip('2026-07-05', name, scientific, .93, str(path),
                          datetime(2026, 7, 5, 6, 1, 23))
    build_site(store, STYLES, out, geo_lookup=GEO)
    assert _data(out)['recordingCount'] == 0
    assert not list((out / 'audio').glob('*'))
    build_site(store, STYLES, out, geo_lookup=GEO, public_audio=True)
    data = _data(out)
    assert data['recordingCount'] == 1
    bird = data['species'][0]
    assert bird['clipCount'] == 1 and bird['clip']['duration'] == 1.0
    assert (out / bird['clip']['url']).read_bytes() == path.read_bytes()
    day = json.loads((out / 'daily/2026-07-05.json').read_text())
    assert day['birds'][0]['clip'] == bird['clip']
    clips = json.loads((out / bird['recordings'].split('?')[0]).read_text())
    assert clips == [bird['clip']]
    published = (out / 'index.html').read_text() + json.dumps(day) + json.dumps(clips)
    for private in (str(path), '06:01:23', 'Great Crested Grebe'):
        assert private not in published
    build_site(store, STYLES, out, geo_lookup=GEO, public_audio=False)
    assert not list((out / 'audio').glob('*'))
    assert not list((out / 'recordings').glob('*'))
    assert 'clip' not in _data(out)['species'][0]


def test_public_audio_requires_an_explicit_toml_boolean(tmp_path, mocker):
    store, out = _archive(tmp_path), tmp_path / "site"
    path = tmp_path / "config.toml"
    clips = mocker.spy(store, "clips_for_day")
    for value in ('"false"', '"true"', '"off"', '1'):
        path.write_text(f"public_audio = {value}\n")
        build_site(store, STYLES, out, geo_lookup=GEO,
                   public_audio=Config.load(path).public_audio)
        clips.assert_not_called()


def test_public_seasons_reuse_filtered_profiles_without_coordinates(tmp_path):
    store, out = _archive(tmp_path), tmp_path / 'site'
    build_site(store, STYLES, out, geo_lookup=GEO, latitude=55.95, longitude=-3.19,
               now=datetime(2026, 7, 6, 22))
    season = _data(out)['season']
    assert season['growth']['points'][-1]['total'] == 1
    assert season['records']['busiest_day']['detections'] == 6
    assert set(season['statuses']) == {'European Robin'}
    for private in ('55.95', '-3.19', 'Podiceps', 'Great Crested Grebe', 'geo'):
        assert private not in json.dumps(season)


def test_public_acoustic_aggregates_weight_each_measured_detection(tmp_path):
    store, out = _archive(tmp_path), tmp_path / 'site'
    for minute, snr, level, peak, noise in [(15, 2, -20, -10, -22),
                                           (30, 10, -30, -20, -40),
                                           (31, 20, -24, -15, -44)]:
        store.add_detection(Detection(datetime(2026, 7, 5, 6, minute), 'Erithacus rubecula',
                                      'European Robin', .8, snr_db=snr, rms_dbfs=level,
                                      peak_dbfs=peak, noise_floor_dbfs=noise))
    build_site(store, STYLES, out, geo_lookup=GEO)
    bird = _data(out)['species'][0]
    assert bird['meanConfidence'] == .888
    assert bird['confidenceDistribution'][8:] == [3, 7]
    assert bird['acoustics'] == {'measurements': 3, 'meanSNR': 10.67, 'bestSNR': 20,
                                  'meanLevel': -24.67, 'peakLevel': -10, 'meanNoise': -35.33}
    day = json.loads((out / 'daily/2026-07-05.json').read_text())
    assert day['birds'][0]['acoustics']['meanSNR'] == 10.67
    csv = (out / 'species.csv').read_text()
    assert 'Mean SNR dB' in csv and 'European Robin' in csv
    assert 'Great Crested Grebe' not in csv


def test_recorder_heartbeat_uploads_during_silence_without_changing_data_time(tmp_path):
    clock, uploads, fingerprint = Clock(), [], ['same']
    site = tmp_path / 'site'
    publisher = SitePublisher(lambda: {'path': str(site), 'fingerprint': fingerprint[0]},
        latest=lambda: 1, deploy=lambda: uploads.append(json.loads((site / 'freshness.json').read_text())),
        refresh_seconds=300, deploy_seconds=300, state_path=tmp_path / 'state.json',
        heartbeat=lambda: {'healthy': True, 'state': 'listening',
                           'detail': '/private/microphone', 'signal': {'rms_dbfs': -50}}, clock=clock)
    publisher.run_once()
    first = uploads[0]
    assert first['recorder'] == 'listening' and first['staleAfterSeconds'] == 900
    assert set(first) == {'checkedAt', 'siteUpdatedAt', 'version', 'recorder',
                         'expectedSeconds', 'staleAfterSeconds'}
    assert first['checkedAt'].endswith('+00:00')
    clock.now += 299
    publisher.run_once()
    assert len(uploads) == 1
    clock.now += 1
    publisher.run_once()
    assert len(uploads) == 2
    assert uploads[1]['checkedAt'] != first['checkedAt']
    assert uploads[1]['siteUpdatedAt'] == first['siteUpdatedAt']
    assert uploads[1]['version'] == first['version']
    assert '/private' not in json.dumps(uploads)
    fingerprint[0] = 'new-data'
    clock.now += 300
    publisher.run_once()
    assert uploads[-1]['version'] == 'new-data'
    assert uploads[-1]['siteUpdatedAt'] == uploads[-1]['checkedAt']
    assert uploads[-1]['siteUpdatedAt'] != first['siteUpdatedAt']


def test_heartbeat_status_failure_and_restart_preserve_last_success(tmp_path):
    clock, uploads, broken = Clock(), [], [False]
    site, state = tmp_path / 'site', tmp_path / 'state.json'
    health = {'healthy': False, 'state': 'paused'}

    def upload():
        if broken[0]:
            raise OSError('offline')
        uploads.append(json.loads((site / 'freshness.json').read_text()))

    def publisher():
        return SitePublisher(lambda: {'path': str(site), 'fingerprint': 'same'},
            latest=lambda: 1, deploy=upload, refresh_seconds=300, deploy_seconds=300,
            state_path=state, heartbeat=lambda: health, clock=clock)

    first = publisher()
    first.run_once()
    assert uploads[0]['recorder'] == 'paused'
    persisted = state.read_bytes()
    clock.now += 60
    restarted = publisher()
    restarted.run_once()
    assert len(uploads) == 1  # restart is not an extra heartbeat upload
    clock.now += 240
    health.update(state='audio error: /private/device', healthy=False)
    broken[0] = True
    restarted.run_once()
    assert state.read_bytes() == persisted and len(uploads) == 1
    assert not restarted.due()  # normal failure backoff still applies
    broken[0] = False
    clock.now += 1800
    restarted.run_once()
    assert uploads[-1]['recorder'] == 'attention'
    assert uploads[-1]['siteUpdatedAt'] == uploads[0]['siteUpdatedAt']
    assert '/private' not in json.dumps(uploads)


def test_export_preserves_foreign_files_and_rejects_private_destinations(tmp_path):
    import pytest
    store, out = _archive(tmp_path), tmp_path / "site"
    for folder, filename in (("images", "family.png"), ("art", "notes.json"),
                             ("audio", "other.ogg"), ("recordings", "other.json"),
                             ("daily", "other.json")):
        path = out / folder / filename
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("keep")
    build_site(store, STYLES, out, geo_lookup=GEO)
    build_site(store, STYLES, out, geo_lookup=GEO)
    for folder, filename in (("images", "family.png"), ("art", "notes.json"),
                             ("audio", "other.ogg"), ("recordings", "other.json"),
                             ("daily", "other.json")):
        assert (out / folder / filename).read_text() == "keep"
    for private in (tmp_path, tmp_path / "images", tmp_path / "clips" / "export"):
        with pytest.raises(ValueError):
            build_site(store, STYLES, private, geo_lookup=GEO)


def test_public_audio_requires_reliable_evidence_for_its_day(tmp_path):
    import numpy as np
    import soundfile as sf
    store, out = _archive(tmp_path), tmp_path / "site"
    path = tmp_path / "clip.ogg"
    sf.write(path, np.zeros(16000), 16000, format="OGG", subtype="VORBIS")
    store.add_detection(Detection(datetime(2026, 7, 7, 7), "Erithacus rubecula", "European Robin", .56))
    store.upsert_clip("2026-07-07", "European Robin", "Erithacus rubecula", .56,
                      str(path), datetime(2026, 7, 7, 7))
    build_site(store, STYLES, out, geo_lookup=GEO, public_audio=True)
    data = _data(out)
    day = json.loads((out / "daily/2026-07-07.json").read_text())
    assert data["recordingCount"] == 0
    assert "clip" not in day["birds"][0]
    assert data["totalDetections"] == sum(d["count"] for d in data["days"])


def test_public_receipt_requires_physical_completion_and_uses_cast(tmp_path):
    store, out = _archive(tmp_path), tmp_path / "site"
    image = store.recent_images(limit=10)[-1]
    with store._conn:
        store._conn.execute("UPDATE images SET art_profile=? WHERE id=?",
                            (json.dumps({"cast": []}), image.id))
    for state, simulated, expected in (("completed", True, False),
                                       ("accepted", False, False),
                                       ("completed", False, True)):
        store.update_delivery(image.id, datetime(2026, 7, 5, 22), "job", "item", state, simulated)
        build_site(store, STYLES, out, geo_lookup=GEO)
        painting = _data(out)["paintings"][0]
        assert painting["frame"] is True and painting["displayed"] is expected
        assert painting["birds"] == []
        assert "job" not in painting and "item" not in painting


def test_unrelated_files_never_go_to_directory_uploader(tmp_path):
    store, out = _archive(tmp_path), tmp_path / "site"
    out.mkdir()
    foreign = out / "personal-notes.txt"
    foreign.write_text("private")
    uploads = []
    publisher = SitePublisher(lambda: build_site(store, STYLES, out, geo_lookup=GEO),
                              latest=lambda: 1, deploy=lambda: uploads.append(True))
    assert not publisher.run_once(force_deploy=True)
    assert not uploads and "unexpected" in publisher.status["error"]
    assert foreign.read_text() == "private"


def test_export_refuses_unrelated_home_page_and_symlinked_files(tmp_path):
    import pytest
    store, out = _archive(tmp_path), tmp_path / "site"
    out.mkdir()
    index = out / "index.html"
    index.write_text("my old page")
    with pytest.raises(ValueError):
        build_site(store, STYLES, out, geo_lookup=GEO)
    assert index.read_text() == "my old page"
    index.unlink()
    (out / "art").mkdir()
    (out / "art" / "old.json").symlink_to(store.path)
    with pytest.raises(ValueError, match="nested|symlink"):
        build_site(store, STYLES, out, geo_lookup=GEO)


def test_legacy_archive_adopts_only_linked_inventory(tmp_path):
    from birdframe.public_files import MANIFEST, owned_files, verify_upload
    store, out = _archive(tmp_path), tmp_path / "site"
    build_site(store, STYLES, out, geo_lookup=GEO)
    initial = owned_files(out)
    verify_upload(out)
    assert any(name.startswith("art/") for name in initial)
    (out / MANIFEST).unlink()
    assert owned_files(out) == initial


def test_public_chorus_views_use_only_versioned_public_data(tmp_path):
    from birdframe.public_files import verify_upload
    store, out = _archive(tmp_path), tmp_path / "site"
    build_site(store, STYLES, out, geo_lookup=GEO, latitude=55.95, longitude=-3.19,
               now=datetime(2026, 7, 6, 22))
    verify_upload(out)
    data = _data(out)
    assert all(d["sunrise"] < d["sunset"] for d in data["days"])
    daily = json.loads((out / "daily/2026-07-05.json").read_text())
    assert daily["birds"][0]["dailyTier"] in ("confirmed", "probable")
    assert "clip" not in daily["birds"][0]
    assert 'href="#atlas"' in (out / "index.html").read_text()
    scripts = "\n".join((out / "assets" / name).read_text()
                        for name in ("site.js", "chorus-core.js", "atlas.js", "listening.js"))
    assert "/api/" not in scripts and "../core.js" not in scripts and "%%" not in scripts
    assert "chorus-core.js?v=" in scripts and "atlas.js?v=" in scripts


def test_public_year_uses_read_only_versioned_modules_and_a_sparse_calendar(tmp_path):
    import hashlib
    import re

    from birdframe.public_assets import PUBLIC_FILES
    from birdframe.public_files import verify_upload

    store, out = _archive(tmp_path), tmp_path / "site"
    build_site(store, STYLES, out, geo_lookup=GEO, latitude=55.95, longitude=-3.19,
               now=datetime(2026, 7, 7, 12))
    verify_upload(out)
    assets = out / "assets"
    assert {p.name for p in assets.iterdir()} == PUBLIC_FILES
    assert {"year-wheel.js", "observatory.js", "spectrum.js", "duet.js",
            "three.core.min.js", "THREE-LICENSE.txt"} <= PUBLIC_FILES

    def stamp(name):
        return hashlib.sha256((assets / name).read_bytes()).hexdigest()[:10]

    assert _data(out)["calendar"] == "assets/calendar.json?v=" + stamp("calendar.json")
    payload = json.loads((assets / "calendar.json").read_text())
    assert payload["slugs"] == ["european-robin"]
    assert [d["voices"] for d in payload["days"]] == [
        [[0, "confirmed", 24, 6]], [[0, "confirmed", 28, 1]], []]
    assert payload["days"][0]["dawn"] < payload["days"][0]["sunrise"]
    assert {p.name for p in assets.glob("*.js")}.isdisjoint(
        {"app.js", "core.js", "settings.js", "portraits.js", "chorus-source.js"})
    for source in assets.glob("*.js"):
        script = source.read_text()
        assert "/api/" not in script and "%%" not in script
        for name, version in re.findall(r'''["']\./([\w.-]+\.js)(?:\?v=(\w+))?["']''', script):
            assert version == stamp(name), (source.name, name)
    assert "./three.core.min.js?v=" + stamp("three.core.min.js") in (
        assets / "three.module.min.js").read_text()

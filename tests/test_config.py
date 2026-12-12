from birdframe.config import Config


def test_defaults_loaded_when_file_missing(tmp_path):
    cfg = Config.load(tmp_path / "config.toml")
    assert cfg.latitude == 55.95
    assert cfg.longitude == -3.19
    assert cfg.confidence_threshold == 0.55
    assert cfg.post_mode == "daily"
    assert cfg.post_time == "21:00"
    assert cfg.frame_url == "http://pi-inky-impression.local:5000"
    assert cfg.audio_callback_timeout_seconds == 10.0
    assert cfg.audio_detector_timeout_seconds == 120.0
    assert cfg.audio_process_restart_failures == 2
    assert cfg.audio_flat_chunks == 3


def test_roundtrip_save_and_load(tmp_path):
    path = tmp_path / "config.toml"
    cfg = Config.load(path)
    cfg.confidence_threshold = 0.7
    cfg.post_mode = "manual"
    cfg.save()
    reloaded = Config.load(path)
    assert reloaded.confidence_threshold == 0.7
    assert reloaded.post_mode == "manual"


def test_list_field_roundtrips(tmp_path):
    # blocked_species is a list; tomlkit-wrapped values must save cleanly
    path = tmp_path / "config.toml"
    cfg = Config.load(path)
    cfg.blocked_species = ["Great Crested Grebe", "Mallard"]
    cfg.save()
    reloaded = Config.load(path)
    assert reloaded.blocked_species == ["Great Crested Grebe", "Mallard"]
    reloaded.save()  # must not raise on a tomlkit-loaded list
    assert Config.load(path).blocked_species == ["Great Crested Grebe", "Mallard"]


def test_unknown_keys_ignored_and_partial_file_merges_defaults(tmp_path):
    path = tmp_path / "config.toml"
    path.write_text('confidence_threshold = 0.42\nbogus_key = 1\n')
    cfg = Config.load(path)
    assert cfg.confidence_threshold == 0.42
    assert cfg.post_time == "21:00"  # default filled in


def test_image_provider_defaults(tmp_path):
    cfg = Config.load(tmp_path / "config.toml")
    assert cfg.image_provider == "openai"
    assert cfg.openai_model == "gpt-image-2.5-sunburst"
    assert cfg.narration_model == "gpt-5.6-luna"
    assert cfg.gemini_model == "gemini-3-pro-image"


def test_explicit_painter_survives_default_change(tmp_path):
    p = tmp_path / "config.toml"
    for model in ("gpt-image-2", "gpt-image-2.5-sunburst", "my-custom-model"):
        p.write_text(f'openai_model = "{model}"\n')
        Config.load(p).save()
        assert Config.load(p).openai_model == model


def test_image_provider_from_toml(tmp_path):
    p = tmp_path / "config.toml"
    p.write_text('image_provider = "gemini"\n')
    assert Config.load(p).image_provider == "gemini"


def test_post_times_defaults_empty_and_roundtrips(tmp_path):
    from birdframe.config import Config
    p = tmp_path / "config.toml"
    cfg = Config.load(p)
    assert cfg.post_times == ""             # legacy configs keep single post_time
    cfg.post_times = "06:30 dawn, 21:00"
    cfg.save()
    assert Config.load(p).post_times == "06:30 dawn, 21:00"

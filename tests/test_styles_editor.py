import pytest

from birdframe.styles import (
    slugify, save_style, delete_style, get_style, load_styles, style_to_markdown, Style,
)


def test_slugify():
    assert slugify("Art Nouveau!") == "art-nouveau"
    assert slugify("  Ukiyo-e  ") == "ukiyo-e"
    assert slugify("") == ""


def test_save_and_reload_roundtrip(tmp_path):
    slug = save_style(tmp_path, "My Bold Style", "A bold print of {scene}.", "gradients, text")
    assert slug == "my-bold-style"
    reloaded = get_style(tmp_path, "my-bold-style")
    assert reloaded.prompt == "A bold print of {scene}."
    assert "gradients" in reloaded.avoid
    assert load_styles(tmp_path)[0].name == "my-bold-style"


def test_save_requires_scene_placeholder(tmp_path):
    with pytest.raises(ValueError):
        save_style(tmp_path, "bad", "no placeholder here")


@pytest.mark.parametrize(("prompt", "avoid"), [("24-hour print of {scene}", ""), ("of {scene}", "3D")])
def test_save_requires_digit_free_painter_text(tmp_path, prompt, avoid):
    with pytest.raises(ValueError, match="digits"):
        save_style(tmp_path, "bad", prompt, avoid)


def test_save_rejects_empty_name(tmp_path):
    with pytest.raises(ValueError):
        save_style(tmp_path, "!!!", "of {scene}")


def test_overwrite_existing(tmp_path):
    save_style(tmp_path, "s", "first {scene}")
    save_style(tmp_path, "s", "second {scene}")
    assert get_style(tmp_path, "s").prompt == "second {scene}"
    assert len(load_styles(tmp_path)) == 1


def test_delete_style(tmp_path):
    save_style(tmp_path, "temp", "of {scene}")
    assert delete_style(tmp_path, "temp") is True
    assert get_style(tmp_path, "temp") is None
    assert delete_style(tmp_path, "temp") is False


def test_markdown_omits_empty_avoid():
    md = style_to_markdown(Style("x", "of {scene}", ""))
    assert "## Avoid" not in md
    assert "## Prompt" in md


def test_style_metadata_roundtrip(tmp_path):
    save_style(
        tmp_path, "Garden Clock", "A clock of {scene}.", "labels",
        collection="Data Portraits", description="Time becomes composition.",
        lineage="phenology wheels", medium="screenprint", palette="indigo",
        affinities=["dawn heavy", "spring"],
        source="https://example.com/collection",
    )
    style = get_style(tmp_path, "garden-clock")
    assert style.collection == "Data Portraits"
    assert style.description == "Time becomes composition."
    assert style.affinities == ("dawn-heavy", "spring")
    assert style.source == "https://example.com/collection"


@pytest.fixture
def installed_styles(tmp_path, monkeypatch):
    import birdframe.styles as styles

    bundle = tmp_path / "site-packages" / "birdframe" / "builtin_styles"
    bundle.mkdir(parents=True)
    (bundle / "linocut.md").write_text("# Linocut\n\n## Prompt\nA linocut of {scene}.")
    (bundle / "field-guide.md").write_text("# Field guide\n\n## Prompt\nA field guide to {scene}.")
    user = tmp_path / "home" / ".config" / "birdframe" / "styles"
    monkeypatch.setattr(styles, "_BUILTIN_STYLES_DIR", bundle)
    monkeypatch.setattr(styles, "DEFAULT_STYLES_DIR", user)
    return bundle, user


def test_installed_styles_read_from_the_bundle_without_creating_user_files(installed_styles):
    bundle, user = installed_styles
    assert len(load_styles()) == 2
    assert get_style(user, "Linocut").prompt == "A linocut of {scene}."
    assert not user.exists()
    assert len(list(bundle.glob("*.md"))) == 2


def test_first_installed_edit_preserves_other_styles_and_the_bundled_copy(installed_styles):
    bundle, user = installed_styles
    save_style(user, "linocut", "My version of {scene}.")
    assert get_style(user, "linocut").prompt == "My version of {scene}."
    assert get_style(bundle, "linocut").prompt == "A linocut of {scene}."
    assert get_style(user, "field-guide") is not None


def test_first_installed_delete_stays_deleted(installed_styles):
    bundle, user = installed_styles
    assert not delete_style(user, "missing")
    assert not user.exists()
    assert delete_style(user, "field-guide")
    assert get_style(bundle, "field-guide") is not None
    assert [style.name for style in load_styles()] == ["linocut"]
    assert delete_style(user, "linocut")
    assert load_styles() == []

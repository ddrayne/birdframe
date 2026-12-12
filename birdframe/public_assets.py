"""An allowlisted module graph for the static site, with no dashboard runtime."""
from __future__ import annotations

import re
from pathlib import Path

TEMPLATE = Path(__file__).parent / "public_template"
VIEWS = Path(__file__).parent / "web" / "static"
JS = VIEWS / "js"

# The public renderer only needs chart math, presentation and its own adapter.
# All files stay directly under assets/ so the uploader can verify the tree.
MODULES = {
    **{name + ".js": TEMPLATE / (name + ".js") for name in
       ("site", "chorus-core", "calendar", "recording", "freshness")},
    **{name + ".js": JS / "views" / (name + ".js") for name in
       ("atlas", "listening", "almanac", "observatory")},
    **{name + ".js": JS / (name + ".js") for name in (
        "almanac-data", "almanac-plots", "calendar-map", "discoveries", "duet", "duet-data",
        "field-guide", "flock", "flock-data", "landscape", "relief-data", "spectrum",
        "spectrum-data", "spectrum-plot", "year-wheel", "year-wheel-data", "year-index")},
    **{name: JS / "vendor" / name for name in ("three.core.min.js", "three.module.min.js")},
}
PUBLIC_FILES = set(MODULES) | {"site.css", "calendar.json", "THREE-LICENSE.txt"}
STYLES = (TEMPLATE / "site.css", *(VIEWS / (name + ".css") for name in
          ("atlas", "listening", "observatory", "flock", "spectrum", "almanac", "duet", "instrument")),
          TEMPLATE / "window.css", TEMPLATE / "recording.css")
ADAPTERS = {"core.js", "portraits.js", "chorus-source.js"}
# Both static and dynamic ES imports are quoted. The bundled Three.js release
# also re-exports its core by name. Hash the resolved dependency before its parent.
REFERENCE = re.compile(r"""(["'])(?:\.\.?/)(?:vendor/)?([\w.-]+\.js)\1""")


def write_public_assets(write):
    written = {}

    def versioned(match):
        quote, name = match.groups()
        if name in ADAPTERS:
            name = "chorus-core.js"
        return f"{quote}./{name}?v={emit(name)}{quote}"

    def emit(name):
        if name not in written:
            script = REFERENCE.sub(versioned, MODULES[name].read_text())
            if "/api/" in script:
                raise ValueError(f"Dashboard endpoint in public module {name}")
            written[name] = write(name, script.encode())
        return written[name]

    for name in MODULES:
        emit(name)
    write("THREE-LICENSE.txt", (JS / "vendor" / "THREE-LICENSE.txt").read_bytes())
    write("site.css", b"\n".join(path.read_bytes() for path in STYLES))

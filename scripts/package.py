#!/usr/bin/env python3
"""Package the built interface (dist/) as a release the recorder can install.

    npm run build
    python scripts/package.py            # into release/
    python scripts/package.py v0.1.0     # and check the tag is v<version>

It makes what the recorder's installer and the interface registry look for
(docs/interfaces/publishing.md in trunk-recorder-pro):

    <id>-<version>.zip         one folder, <id>-<version>/, holding dist/'s files
    <id>-<version>-<name>      each screenshot again on its own, so the store can show it
    SHA256SUMS                 every file's checksum

The zip is the same every time for the same files: sorted, with fixed times and permissions.
Needs only python3.
"""
import hashlib
import json
import os
import re
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "dist"
OUT = ROOT / "release"
WHEN = (2020, 1, 1, 0, 0, 0)  # every file's time in the zip, fixed so the zip is reproducible


def fail(msg: str) -> None:
    # ::error:: shows on a workflow run's page; it's harmless in a terminal.
    sys.exit(f"::error::{msg}")


def main() -> None:
    tag = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        m = json.loads((SRC / "interface.json").read_text(encoding="utf-8"))
    except OSError:
        fail(f"{SRC}/interface.json is missing: run `npm run build` first")
    except ValueError as e:
        fail(f"{SRC}/interface.json isn't readable JSON ({e})")
    if not isinstance(m, dict):
        fail("interface.json should be a JSON object")
    if not (SRC / "index.html").is_file():
        fail(f"{SRC}/index.html is missing: run `npm run build` first")

    id_, version = m.get("id"), m.get("version")
    if not isinstance(id_, str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}", id_):
        fail(f"interface.json: id {id_!r}: lowercase letters, digits and -, up to 64")
    if not isinstance(version, str) or not re.fullmatch(r"\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?", version):
        fail(f"interface.json: version {version!r}: semver, like 1.0.0")
    if tag and tag != f"v{version}":
        fail(f"the tag is {tag}, but interface.json's version is {version}: tag v{version}, or change the version")
    if not isinstance(m.get("name"), str) or not m["name"].strip():
        fail("interface.json: name is empty")
    if m.get("api") != 1:
        fail(f"interface.json: api {m.get('api')!r}: the interface API is 1")
    if m.get("access", "listen") not in ("listen", "control"):
        fail("interface.json: access is listen or control")

    # Every file but hidden ones (which the recorder doesn't serve); no symbolic links.
    files = []
    for dir_, dirs, found in os.walk(SRC):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))
        for n in found:
            f = Path(dir_) / n
            if n.startswith("."):
                continue
            if f.is_symlink():
                fail(f"{f} is a symbolic link; the recorder refuses them")
            files.append(f.relative_to(SRC).as_posix())
    files.sort()
    for reserved in ("api", "calls"):
        if any(f.split("/")[0] == reserved for f in files):
            fail(f"dist/{reserved}/: /{reserved}/ is the recorder's, so nothing there would be served")

    # Screenshots (in public/screenshots/, so they are in the zip too): checked as the registry will.
    shots = m.get("screenshots", [])
    if not isinstance(shots, list) or len(shots) > 6:
        fail("interface.json: screenshots is a list of at most 6")
    shot_files = []
    for s in shots:
        p = s.get("path") if isinstance(s, dict) else None
        if not isinstance(p, str) or Path(p).suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
            fail(f"interface.json: screenshot {s!r}: a path to a .png, .jpg or .webp")
        f = SRC / p
        if not f.is_file():
            fail(f"interface.json: screenshot {p} isn't in dist/ (it goes in public/)")
        if f.stat().st_size > 2 * 1024 * 1024:
            fail(f"{p} is over 2 MB")
        if f.name in [g.name for g in shot_files]:
            fail(f"two screenshots are named {f.name}")
        shot_files.append(f)

    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    top = f"{id_}-{version}"
    zip_name = f"{top}.zip"
    with zipfile.ZipFile(OUT / zip_name, "w") as z:
        for f in files:
            info = zipfile.ZipInfo(f"{top}/{f}", WHEN)
            info.create_system = 3  # Unix, so the permissions below are read
            info.external_attr = 0o100644 << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, (SRC / f).read_bytes(), compresslevel=9)

    assets = [zip_name]
    for f in shot_files:
        name = f"{top}-{f.name}"
        shutil.copyfile(f, OUT / name)
        assets.append(name)

    sums = "".join(f"{hashlib.sha256((OUT / n).read_bytes()).hexdigest()}  {n}\n" for n in assets)
    (OUT / "SHA256SUMS").write_text(sums, encoding="utf-8")
    print(f"{OUT / zip_name}: {len(files)} files, {len(shot_files)} screenshots")
    print(sums, end="")


main()

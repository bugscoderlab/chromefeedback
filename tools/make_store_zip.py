#!/usr/bin/env python3
"""Build the Chrome Web Store upload ZIP (manifest at ZIP root)."""
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "extension"
OUT = ROOT / "chrome-feedback-store.zip"

EXCLUDE = {".DS_Store"}

with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
    for path in sorted(SRC.rglob("*")):
        if path.is_dir() or path.name in EXCLUDE:
            continue
        z.write(path, path.relative_to(SRC))

print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")

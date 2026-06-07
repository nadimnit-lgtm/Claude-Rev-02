#!/usr/bin/env python3
"""Basic Revision 02 regression checks for CI.

These checks are intentionally static and offline-friendly so GitHub Actions can
run them before the Gradle APK build.
"""
from __future__ import annotations

import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path.cwd()
CONTENT = ROOT / "app/src/main/assets/content/content.json"
SECTIONS = ROOT / "app/src/main/assets/content/sections.json"
APP_JS = ROOT / "app/src/main/assets/app.js"
APP_CSS = ROOT / "app/src/main/assets/app.css"
INDEX = ROOT / "app/src/main/assets/index.html"
MANIFEST = ROOT / "app/src/main/AndroidManifest.xml"

failures: list[str] = []

def fail(msg: str) -> None:
    failures.append(msg)
    print(f"::error::{msg}")

def load(path: Path):
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)

def main() -> int:
    content = load(CONTENT)
    sections = load(SECTIONS)
    items = content.get("items", [])
    app_js = APP_JS.read_text(encoding="utf-8")
    app_css = APP_CSS.read_text(encoding="utf-8")
    index = INDEX.read_text(encoding="utf-8")
    manifest = MANIFEST.read_text(encoding="utf-8")

    if content.get("total_items") != len(items):
        fail("content.json total_items must equal actual items count")

    if sections.get("mixed_flow_order") != ["Azkar", "Dua", "Kalima"]:
        fail("Mixed flow order must remain Azkar → Dua → Kalima")

    counts = Counter(item.get("main_category") for item in items)
    for cat in ["Azkar", "Dua", "Kalima"]:
        if counts[cat] <= 0:
            fail(f"Main category missing content: {cat}")

    kalimas = [item for item in items if item.get("main_category") == "Kalima"]
    if len(kalimas) != 6:
        fail(f"Exactly six Kalima items are required; found {len(kalimas)}")
    if any(item.get("section") != "kalima" for item in kalimas):
        fail("All Kalima records must remain in the separate kalima section")

    if any(item.get("repeat") == "None" for item in items):
        fail('No content item may contain repeat: "None"')
    if any(isinstance(item.get("repeat"), bool) for item in items):
        fail("Repeat values may not be boolean")

    salawat_hits = [item for item in items if "salawat" in (item.get("section", "") + " " + item.get("category", "") + " " + item.get("title", "")).lower() or "darood" in item.get("title", "").lower() or "durood" in item.get("title", "").lower()]
    if len(salawat_hits) < 5:
        fail("Salawat / Darood content should remain present after Stage 06")
    if not any("33:56" in item.get("source", "") for item in items):
        fail("Quran 33:56 Salawat verse must be present")
    if not any("6346" in item.get("source", "") and "2730" in item.get("source", "") for item in items):
        fail("Distress dua from Bukhari/Muslim must be present")
    if not any("1522" in item.get("source", "") and "after_salah_azkar" in item.get("section", "") for item in items):
        fail("After Salah dhikr-shukr-worship dua must be present")

    for required in ["flowMode: \"mixed\"", "FLOW_ORDER = [\"Azkar\", \"Dua\", \"Kalima\"]", "function normalizeRepeat", "function hasVerifiedTajweed", "showCopyActions", "window.onTvSelect"]:
        if required not in app_js:
            fail(f"app.js missing required logic marker: {required}")

    if "Save &amp; Apply" not in index or "copyActions" not in index:
        fail("index.html must include Save & Apply and optional copy action container")

    for required_css in ["device-tv", "copy-actions", "high-contrast", "btn-apply", "nav-btn"]:
        if required_css not in app_css:
            fail(f"app.css missing required UI marker: {required_css}")

    if "android.intent.category.LEANBACK_LAUNCHER" not in manifest or "android.software.leanback" not in manifest:
        fail("AndroidManifest.xml must include Leanback TV support")

    if failures:
        print(f"Revision 02 regression checks failed: {len(failures)} issue(s).")
        return 1
    print("Revision 02 regression checks passed.")
    return 0

if __name__ == "__main__":
    sys.exit(main())

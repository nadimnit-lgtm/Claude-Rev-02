#!/usr/bin/env python3
"""
Azkar TV Display content validator.

This script is intentionally strict for release testing. It validates the bundled
content files used by the WebView app and fails the build when release-risk data
issues are found.
"""

from __future__ import annotations

import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, Iterable, List, Tuple

ROOT = Path.cwd()
CONTENT_DIR = ROOT / "app" / "src" / "main" / "assets" / "content"
CONTENT_FILE = CONTENT_DIR / "content.json"
SECTIONS_FILE = CONTENT_DIR / "sections.json"

ALLOWED_VERIFICATION = {"authentic", "referenced", "needs_review"}
ALLOWED_SIZE_MODE = {"short", "normal", "long", "very_long"}
ALLOWED_MAIN_CATEGORY = {"Azkar", "Dua", "Kalima"}
REQUIRED_TEXT_FIELDS = ("arabic", "transliteration", "translation", "source")
REQUIRED_META_FIELDS = ("id", "title", "section", "category", "main_category", "verification", "size_mode")
REQUIRED_CONTEXTS = {
    "after_salah_azkar", "morning_azkar", "evening_azkar", "before_sleep_azkar",
    "travel_duas", "rain_duas", "illness_duas", "hardship_duas", "protection_ruqyah",
    "home_duas", "masjid_duas", "food_drink_duas", "waking_duas", "istighfar",
    "salawat", "quranic_duas", "daily_life_duas", "kalima",
}

errors: List[str] = []
warnings: List[str] = []


def emit(level: str, message: str) -> None:
    print(f"::{level}::{message}")


def add_error(message: str) -> None:
    errors.append(message)
    emit("error", message)


def add_warning(message: str) -> None:
    warnings.append(message)
    emit("warning", message)


def load_json(path: Path) -> Any:
    try:
        with path.open("r", encoding="utf-8") as fh:
            return json.load(fh)
    except FileNotFoundError:
        add_error(f"Missing JSON file: {path}")
    except json.JSONDecodeError as exc:
        add_error(f"Invalid JSON in {path}: line {exc.lineno}, column {exc.colno}: {exc.msg}")
    except Exception as exc:  # pragma: no cover - defensive for CI
        add_error(f"Unable to read {path}: {exc}")
    return None


def compact(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def normalize_title(value: Any) -> str:
    return compact(value).casefold()


def normalize_arabic(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    text = value
    # Remove harakat, Quranic annotation marks, tatweel, spacing, and punctuation.
    text = re.sub(r"[\u064B-\u065F\u0670\u06D6-\u06ED]", "", text)
    text = text.replace("ـ", "")
    text = re.sub(r"[\s،؛,.!?؟'’‘\"()\[\]{}:;\-–—ـ]+", "", text)
    # Normalize common Arabic letter variants for duplicate detection.
    replacements = {
        "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا",
        "ى": "ي", "ئ": "ي", "ؤ": "و", "ة": "ه",
    }
    for src, dst in replacements.items():
        text = text.replace(src, dst)
    return text.strip()


def is_blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def validate_repeat(value: Any, item_ref: str) -> None:
    if value is None:
        return
    if isinstance(value, bool):
        add_error(f"{item_ref}: repeat must be null or a positive integer, not boolean")
        return
    if isinstance(value, int):
        if value < 1:
            add_error(f"{item_ref}: repeat must be null or a positive integer; found {value!r}")
        return
    add_error(f"{item_ref}: repeat must be null or a positive integer; found {value!r}")


def get_items(data: Any, path: Path) -> List[Dict[str, Any]]:
    if isinstance(data, dict) and isinstance(data.get("items"), list):
        return data["items"]
    if path.name == "content.json":
        add_error("content.json must contain an 'items' array")
    return []


def validate_item_schema(items: List[Dict[str, Any]]) -> None:
    for index, item in enumerate(items, start=1):
        if not isinstance(item, dict):
            add_error(f"content.json item #{index}: item must be an object")
            continue

        item_id = compact(item.get("id")) or f"item #{index}"
        item_ref = f"content.json item #{index} ({item_id})"

        for field in REQUIRED_META_FIELDS:
            if is_blank(item.get(field)):
                add_error(f"{item_ref}: missing {field}")

        for field in REQUIRED_TEXT_FIELDS:
            if is_blank(item.get(field)):
                add_error(f"{item_ref}: missing {field}")

        verification = compact(item.get("verification")).casefold()
        if verification and verification not in ALLOWED_VERIFICATION:
            add_error(
                f"{item_ref}: invalid verification value {item.get('verification')!r}; "
                f"allowed values: {', '.join(sorted(ALLOWED_VERIFICATION))}"
            )

        size_mode = compact(item.get("size_mode"))
        if size_mode and size_mode not in ALLOWED_SIZE_MODE:
            add_error(
                f"{item_ref}: invalid size_mode {item.get('size_mode')!r}; "
                f"allowed values: {', '.join(sorted(ALLOWED_SIZE_MODE))}"
            )

        main_category = compact(item.get("main_category"))
        if main_category and main_category not in ALLOWED_MAIN_CATEGORY:
            add_error(
                f"{item_ref}: invalid main_category {item.get('main_category')!r}; "
                f"allowed values: {', '.join(sorted(ALLOWED_MAIN_CATEGORY))}"
            )

        item_type = compact(item.get("type"))
        if item_type and item_type not in ALLOWED_MAIN_CATEGORY:
            add_error(
                f"{item_ref}: invalid type {item.get('type')!r}; "
                f"Stage 02 allows only the three main types: {', '.join(sorted(ALLOWED_MAIN_CATEGORY))}"
            )

        if main_category and item_type and main_category != item_type:
            add_error(f"{item_ref}: type {item_type!r} does not match main_category {main_category!r}")

        if compact(item.get("section")) == "kalima" and main_category != "Kalima":
            add_error(f"{item_ref}: kalima section item must have main_category 'Kalima'")
        if main_category == "Kalima" and compact(item.get("section")) != "kalima":
            add_error(f"{item_ref}: Kalima item must remain in the separate 'kalima' section")

        if "repeat" in item:
            validate_repeat(item.get("repeat"), item_ref)
        # Missing repeat is allowed for backward compatibility; app.js treats it as no repeat.

        contexts = item.get("contexts", [])
        if contexts:
            if not isinstance(contexts, list):
                add_error(f"{item_ref}: contexts must be a list when present")
            else:
                for ctx in contexts:
                    if not isinstance(ctx, str) or not ctx.strip():
                        add_error(f"{item_ref}: contexts must contain non-empty strings; found {ctx!r}")


def validate_duplicates(items: List[Dict[str, Any]]) -> None:
    ids: Dict[str, List[str]] = defaultdict(list)
    titles_by_section: Dict[Tuple[str, str], List[str]] = defaultdict(list)
    arabic_texts: Dict[str, List[str]] = defaultdict(list)

    for index, item in enumerate(items, start=1):
        if not isinstance(item, dict):
            continue
        item_id = compact(item.get("id")) or f"item #{index}"
        section = compact(item.get("section"))
        title = compact(item.get("title"))
        ref = f"#{index} id={item_id} section={section or 'missing'} title={title or 'missing'}"

        if item_id:
            ids[item_id].append(ref)
        title_key = normalize_title(title)
        if section and title_key:
            titles_by_section[(section, title_key)].append(ref)
        arabic_key = normalize_arabic(item.get("arabic"))
        if arabic_key:
            arabic_texts[arabic_key].append(ref)

    for item_id, refs in sorted(ids.items()):
        if len(refs) > 1:
            add_error(f"Duplicate ID detected: {item_id}; entries: {' | '.join(refs)}")

    for (section, title), refs in sorted(titles_by_section.items()):
        if len(refs) > 1:
            add_error(f"Duplicate title detected in section '{section}': {title!r}; entries: {' | '.join(refs)}")

    for _, refs in sorted(arabic_texts.items()):
        if len(refs) > 1:
            add_error(f"Duplicate Arabic text detected; entries: {' | '.join(refs)}")


def validate_sections(content: Dict[str, Any], sections_data: Dict[str, Any]) -> None:
    items = content.get("items", []) if isinstance(content, dict) else []
    sections = sections_data.get("sections", []) if isinstance(sections_data, dict) else []

    if not isinstance(sections, list):
        add_error("sections.json must contain a 'sections' array")
        return

    actual_counts = Counter(compact(item.get("section")) for item in items if isinstance(item, dict))
    section_keys = set()

    for index, section in enumerate(sections, start=1):
        if not isinstance(section, dict):
            add_error(f"sections.json section #{index}: section must be an object")
            continue
        key = compact(section.get("key"))
        label = compact(section.get("label"))
        if not key:
            add_error(f"sections.json section #{index}: missing key")
            continue
        section_keys.add(key)
        if not label:
            add_error(f"sections.json section '{key}': missing label")
        declared = section.get("count")
        actual = actual_counts.get(key, 0)
        if not isinstance(declared, int):
            add_error(f"sections.json section '{key}': count must be an integer; found {declared!r}")
        elif declared != actual:
            add_error(f"Section count mismatch for '{key}': sections.json={declared}, content.json={actual}")

    missing_from_sections = sorted(k for k in actual_counts if k and k not in section_keys)
    for key in missing_from_sections:
        add_error(f"Section '{key}' is used by content.json but missing from sections.json")

    if isinstance(content, dict) and "total_items" in content:
        total_items = content.get("total_items")
        if total_items != len(items):
            add_error(f"content.json total_items mismatch: total_items={total_items}, actual={len(items)}")


def validate_required_contexts(content: Dict[str, Any], sections_data: Dict[str, Any]) -> None:
    items = content.get("items", []) if isinstance(content, dict) else []
    actual_contexts = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        actual_contexts.add(compact(item.get("section")))
        for ctx in item.get("contexts", []) or []:
            actual_contexts.add(compact(ctx))

    missing = sorted(ctx for ctx in REQUIRED_CONTEXTS if ctx not in actual_contexts)
    for ctx in missing:
        add_error(f"Required content context is not covered by any item: {ctx}")

    declared = sections_data.get("content_contexts", []) if isinstance(sections_data, dict) else []
    if declared:
        declared_keys = {compact(row.get("key")) for row in declared if isinstance(row, dict)}
        for ctx in sorted(REQUIRED_CONTEXTS - declared_keys):
            add_error(f"sections.json content_contexts missing required key: {ctx}")


def validate_main_categories(content: Dict[str, Any], sections_data: Dict[str, Any]) -> None:
    items = content.get("items", []) if isinstance(content, dict) else []
    actual = Counter(compact(item.get("main_category")) for item in items if isinstance(item, dict))

    for cat in sorted(ALLOWED_MAIN_CATEGORY):
        if actual.get(cat, 0) < 1:
            add_error(f"Main category '{cat}' has no content items")

    kalima_items = [item for item in items if isinstance(item, dict) and compact(item.get("main_category")) == "Kalima"]
    if len(kalima_items) != 6:
        add_error(f"Kalima category must contain exactly six Kalimas; found {len(kalima_items)}")

    main_categories = sections_data.get("main_categories", []) if isinstance(sections_data, dict) else []
    if main_categories:
        seen = set()
        for index, row in enumerate(main_categories, start=1):
            if not isinstance(row, dict):
                add_error(f"sections.json main_categories #{index}: entry must be an object")
                continue
            label = compact(row.get("label"))
            count = row.get("count")
            if label not in ALLOWED_MAIN_CATEGORY:
                add_error(f"sections.json main_categories #{index}: invalid label {label!r}")
                continue
            seen.add(label)
            if count != actual.get(label, 0):
                add_error(f"Main category count mismatch for '{label}': sections.json={count}, content.json={actual.get(label, 0)}")
        missing = ALLOWED_MAIN_CATEGORY - seen
        for label in sorted(missing):
            add_error(f"sections.json main_categories missing '{label}'")

    flow = sections_data.get("mixed_flow_order") if isinstance(sections_data, dict) else None
    if flow and flow != ["Azkar", "Dua", "Kalima"]:
        add_error(f"sections.json mixed_flow_order must be ['Azkar', 'Dua', 'Kalima']; found {flow!r}")


def main() -> int:
    if not CONTENT_DIR.exists():
        add_error(f"No content directory found: {CONTENT_DIR}")
        print_summary()
        return 1

    json_files = sorted(CONTENT_DIR.glob("*.json"))
    if not json_files:
        add_error("No JSON files found in app/src/main/assets/content/")
        print_summary()
        return 1

    parsed = {path: load_json(path) for path in json_files}
    if errors:
        print_summary()
        return 1

    content = parsed.get(CONTENT_FILE)
    sections_data = parsed.get(SECTIONS_FILE)
    if not isinstance(content, dict):
        add_error("content.json must be a JSON object")
        print_summary()
        return 1
    if not isinstance(sections_data, dict):
        add_error("sections.json must be a JSON object")
        print_summary()
        return 1

    items = get_items(content, CONTENT_FILE)
    validate_item_schema(items)
    validate_duplicates(items)
    validate_sections(content, sections_data)
    validate_required_contexts(content, sections_data)
    validate_main_categories(content, sections_data)

    for path in json_files:
        print(f"Checked JSON: {path.relative_to(ROOT)}")

    print_summary()
    return 1 if errors else 0


def print_summary() -> None:
    print(f"Validation summary: {len(errors)} error(s), {len(warnings)} warning(s).")
    if errors:
        print("Validation failed.")
    else:
        print("Validation completed successfully.")


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""
build.py — turn photos/<trip>/ into web-ready images and photos.json.

Usage:
    python3 build.py

Requires Pillow:  pip install pillow
"""

from __future__ import annotations

import json
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path

try:
    from PIL import Image, ImageOps
except ImportError:
    sys.exit("Pillow is required.  Install it with:  pip install pillow")


# ---------------------------------------------------------------------------
# Settings — this is where you change things
# ---------------------------------------------------------------------------

SITE_NAME = "Sehy"
MIN_PHOTOS_FOR_FILTER = 10      # a trip gets its own filter button at this size
THUMB_WIDTH = 900               # px — grid thumbnails
WEB_LONG_SIDE = 2000            # px — long side of the large view
THUMB_QUALITY = 80
WEB_QUALITY = 85

ROOT = Path(__file__).resolve().parent
PHOTOS_DIR = ROOT / "photos"
OUT_DIR = ROOT / "images"
JSON_PATH = ROOT / "photos.json"

HOME_DIR_NAME = "home"
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff"}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or "trip"


def natural_key(path: Path):
    """Sort '2' before '10' even if the files are not zero-padded."""
    parts = re.split(r"(\d+)", path.name.lower())
    return [(1, int(part)) if part.isdigit() else (0, part) for part in parts]


def image_files(folder: Path):
    return sorted(
        (
            p for p in folder.iterdir()
            if p.is_file()
            and p.suffix.lower() in IMAGE_EXTS
            and not p.name.startswith(".")
        ),
        key=natural_key,
    )


def parse_date(raw):
    if raw is None:
        return None
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", "ignore")
    raw = str(raw).strip().strip("\x00").strip()
    if not raw:
        return None

    for candidate in (raw, raw[:19]):
        for fmt in (
            "%Y:%m:%d %H:%M:%S",
            "%Y-%m-%d %H:%M:%S",
            "%Y:%m:%d",
            "%Y-%m-%d",
        ):
            try:
                return datetime.strptime(candidate, fmt).date().isoformat()
            except ValueError:
                continue
    return None


def read_exif_date(img: Image.Image):
    try:
        exif = img.getexif()
    except Exception:
        return None
    if not exif:
        return None

    raw = None
    try:
        sub = exif.get_ifd(0x8769) or {}          # Exif sub-IFD
        raw = sub.get(36867) or sub.get(36868)    # DateTimeOriginal / Digitized
    except Exception:
        pass

    if not raw:
        raw = exif.get(306)                       # DateTime

    return parse_date(raw)


def file_date(path: Path) -> str:
    return datetime.fromtimestamp(path.stat().st_mtime).date().isoformat()


# ---------------------------------------------------------------------------
# Image processing
# ---------------------------------------------------------------------------

def make_versions(src: Path, slug: str, out_stem: str) -> dict:
    """Write a thumbnail and a web copy. Returns the photo record."""
    with Image.open(src) as opened:
        taken = read_exif_date(opened) or file_date(src)
        opened.load()
        im = ImageOps.exif_transpose(opened)
        im = im.convert("RGB")

        width, height = im.size

        thumb_w = min(width, THUMB_WIDTH)
        thumb_h = max(1, round(height * thumb_w / width))
        thumb = im.resize((thumb_w, thumb_h), Image.LANCZOS)

        long_side = max(width, height)
        if long_side > WEB_LONG_SIDE:
            scale = WEB_LONG_SIDE / long_side
            web = im.resize(
                (max(1, round(width * scale)), max(1, round(height * scale))),
                Image.LANCZOS,
            )
        else:
            web = im

        thumb_path = OUT_DIR / "thumbs" / slug / f"{out_stem}.jpg"
        web_path = OUT_DIR / "web" / slug / f"{out_stem}.jpg"
        thumb_path.parent.mkdir(parents=True, exist_ok=True)
        web_path.parent.mkdir(parents=True, exist_ok=True)

        # Not passing exif= means no metadata is written — GPS included.
        thumb.save(thumb_path, "JPEG", quality=THUMB_QUALITY,
                   optimize=True, progressive=True)
        web.save(web_path, "JPEG", quality=WEB_QUALITY,
                 optimize=True, progressive=True)

        return {
            "thumb": thumb_path.relative_to(ROOT).as_posix(),
            "full": web_path.relative_to(ROOT).as_posix(),
            "date": taken,
            "w": web.width,
            "h": web.height,
            "thumb_w": thumb.width,
            "thumb_h": thumb.height,
        }


def build_trip(folder: Path, slug: str):
    files = image_files(folder)
    if not files:
        return None

    photos = []
    used = set()

    for src in files:
        stem = src.stem
        out_stem = stem
        counter = 2
        while out_stem.lower() in used:
            out_stem = f"{stem}-{counter}"
            counter += 1
        used.add(out_stem.lower())

        try:
            photos.append(make_versions(src, slug, out_stem))
        except Exception as exc:
            print(f"  ! skipped {src.name}: {exc}")

    if not photos:
        return None

    return {
        "slug": slug,
        "name": folder.name,
        "newest": max(photo["date"] for photo in photos),
        "filterable": len(photos) >= MIN_PHOTOS_FOR_FILTER,
        "photos": photos,
    }


def build_home(folder: Path):
    files = image_files(folder)
    if not files:
        return None

    src = files[0]
    try:
        record = make_versions(src, HOME_DIR_NAME, src.stem)
    except Exception as exc:
        print(f"  ! home image skipped: {exc}")
        return None

    return {
        "src": record["full"],
        "date": record["date"],
        "w": record["w"],
        "h": record["h"],
    }


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    if not PHOTOS_DIR.is_dir():
        sys.exit(
            "No photos/ folder found.\n"
            "Create photos/<Location Year>/ folders, for example:\n"
            "    photos/Stockholm 2025/01.jpg\n"
            "then run this script again."
        )

    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)

    trips = []
    home = None
    used_slugs = set()

    for folder in sorted(PHOTOS_DIR.iterdir(), key=lambda p: p.name.lower()):
        if not folder.is_dir() or folder.name.startswith("."):
            continue

        if folder.name.lower() == HOME_DIR_NAME:
            print("· home strip")
            home = build_home(folder)
            print("  ok" if home else "  no usable image — skipped")
            continue

        slug = slugify(folder.name)
        base = slug
        counter = 2
        while slug in used_slugs:
            slug = f"{base}-{counter}"
            counter += 1
        used_slugs.add(slug)

        print(f"· {folder.name}")
        trip = build_trip(folder, slug)
        if trip:
            trips.append(trip)
            print(f"  {len(trip['photos'])} photo(s), newest {trip['newest']}")
        else:
            print("  no images — skipped")

    # Newest trip first, by the date of each folder's newest photo.
    # "Other" always goes last.
    trips.sort(key=lambda t: t["name"].lower())
    trips.sort(key=lambda t: (
        1 if t["name"].strip().lower() == "other" else 0,
        -datetime.fromisoformat(t["newest"]).toordinal(),
    ))

    data = {
        "siteName": SITE_NAME,
        "generated": datetime.now().isoformat(timespec="seconds"),
        "home": home,
        "trips": trips,
    }

    JSON_PATH.write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    total = sum(len(trip["photos"]) for trip in trips)
    print(f"\nWrote {JSON_PATH.name}: {total} photo(s) in {len(trips)} trip(s).")
    print("Preview with:  python3 -m http.server   →  http://localhost:8000")


if __name__ == "__main__":
    main()

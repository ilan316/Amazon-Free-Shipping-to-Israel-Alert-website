"""Measure the white margin around each review's Amazon product image.

Amazon product shots often sit in a large white canvas (a shoe can fill only
~25% of the frame). In the 280x147 "similar products" cards that makes some
products look tiny next to others. This script finds the bounding box of the
non-white pixels of every og:image under blog/ and caches it in
tools/thumb-crops.json as "x,y,w,h" (or "" when no crop is worthwhile).
build-internal-links.js turns that into Amazon's native `_CR x,y,w,h_` URL
modifier, so the card shows the product edge-to-edge.

Incremental: only images missing from the cache are downloaded. Network or
decode failures are skipped (retried on the next run) and never fail the build.
"""
import io
import json
import re
import sys
import urllib.request
from pathlib import Path

try:
    from PIL import Image, ImageChops
except ImportError:
    print("thumb_crops: Pillow not installed - skipping")
    sys.exit(0)

ROOT = Path(__file__).resolve().parent.parent
BLOG = ROOT / "blog"
CACHE = Path(__file__).resolve().parent / "thumb-crops.json"
OG_RE = re.compile(r'<meta property="og:image" content="([^"]+)"')
WHITE = 240        # a pixel counts as background when every channel is >= this
MARGIN = 0.03      # breathing room around the product, fraction of the bbox
MIN_GAIN = 0.85    # skip the crop when the product already fills >= 85% of the area


def measure(url: str) -> str | None:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as r:
        im = Image.open(io.BytesIO(r.read())).convert("RGB")
    W, H = im.size
    # "Non-white" = darkest channel below the threshold.
    r_, g_, b_ = im.split()
    darkest = ImageChops.darker(ImageChops.darker(r_, g_), b_)
    box = darkest.point(lambda p: 255 if p < WHITE else 0).getbbox()
    if not box:
        return ""
    x0, y0, x1, y1 = box
    mx, my = round((x1 - x0) * MARGIN), round((y1 - y0) * MARGIN)
    x0, y0 = max(0, x0 - mx), max(0, y0 - my)
    x1, y1 = min(W, x1 + mx), min(H, y1 + my)
    if (x1 - x0) * (y1 - y0) >= MIN_GAIN * W * H:
        return ""
    return f"{x0},{y0},{x1 - x0},{y1 - y0}"


def main() -> None:
    cache = json.loads(CACHE.read_text("utf-8")) if CACHE.exists() else {}
    urls = set()
    for f in BLOG.glob("*.html"):
        m = OG_RE.search(f.read_text("utf-8", errors="ignore"))
        if m and "m.media-amazon.com/images/I/" in m.group(1):
            urls.add(m.group(1))
    added = failed = 0
    for url in sorted(urls - cache.keys()):
        try:
            cache[url] = measure(url)
            added += 1
        except Exception as e:  # network / decode — retry next run
            failed += 1
            print(f"thumb_crops: skip {url}: {e}")
    # Drop entries for images no longer used by any post.
    cache = {u: cache[u] for u in sorted(cache) if u in urls}
    CACHE.write_text(json.dumps(cache, indent=1, ensure_ascii=False) + "\n", "utf-8")
    print(f"thumb_crops: {len(cache)} cached, {added} new, {failed} failed")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"thumb_crops: aborted ({e}) - cards keep uncropped images")

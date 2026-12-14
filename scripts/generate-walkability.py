"""Generate a conservative obstacle mask from the bundled Flow map; requires Pillow, NumPy and SciPy."""
import base64
import hashlib
import json
import zlib
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[1]
ASSET = ROOT / "web/assets/joulutori-2026.webp"
WIDTH, HEIGHT = 1050, 668
art = Image.open(ASSET).convert("RGBA").resize((WIDTH, HEIGHT)).convert("RGB")
rgb = np.asarray(art, dtype=np.int16)
r, g, b = [rgb[:, :, i] for i in range(3)]
y, x = np.indices((HEIGHT, WIDTH))
# Trace the filled stall and venue footprints, not grid lines or printed text.
orange = (r > 192) & (g < 187) & (b < 120) & (r - g > 42)
water = (r < 130) & (g > 120) & (b > 152) & (b - r > 68)
blocked = (orange | water) & (x >= 130) & (x < 980) & (y >= 145) & (y < 620)
blocked = ndi.binary_fill_holes(ndi.binary_closing(blocked, iterations=2))
labels, _ = ndi.label(blocked)
blocked = (labels > 0) & (np.bincount(labels.ravel())[labels] > 100)
# Pale water and fixed dark/white structures are not in the colour segmentation.
fixed = Image.new("1", (WIDTH, HEIGHT))
draw = ImageDraw.Draw(fixed)
for poly in (
    [(466, 544), (524, 544), (524, 566), (466, 566)],
    [(467, 571), (560, 571), (560, 597), (467, 597)],
    [(846, 425), (854, 413), (870, 413), (875, 425), (870, 439), (852, 439)],
    [(883, 426), (892, 413), (906, 413), (912, 425), (907, 439), (891, 439)],
):
    draw.polygon(poly, fill=1)
draw.ellipse((185, 349, 270, 434), fill=1)
draw.ellipse((858, 491, 916, 550), fill=1)
blocked |= np.asarray(fixed, dtype=bool)

mask = {
    "width": WIDTH, "height": HEIGHT, "sha256": hashlib.sha256(ASSET.read_bytes()).hexdigest(),
    "encoding": "deflate-packed-bits-msb",
    "obstacles": base64.b64encode(zlib.compress(np.packbits(blocked.ravel()).tobytes(), level=9)).decode(),
}
(ROOT / "data/walkability-mask.json").write_text(json.dumps(mask, indent=2) + "\n")

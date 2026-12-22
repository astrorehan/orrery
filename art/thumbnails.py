"""Smaller WebP candidates for Orrery's existing 3D renders."""
from pathlib import Path

from PIL import Image

renders = Path(__file__).resolve().parent.parent / "web/src/assets/3d"
small = renders / "small"
small.mkdir(exist_ok=True)

for path in sorted(renders.glob("*.webp")):
    with Image.open(path) as original:
        for width in ([128, 256] if path.stem == "hub" else [128]):
            icon = original.resize((width, width), Image.Resampling.LANCZOS)
            icon.save(small / f"{path.stem}-{width}.webp", quality=90, method=6)

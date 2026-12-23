"""Shrinks the textures build_sparky.py wrote: color maps slightly lossy, data maps exact. Run: python3 tools/pack_textures.py"""
from pathlib import Path

from PIL import Image

for png in sorted((Path(__file__).parent.parent / "public/textures").glob("*.png")):
    exact = "coat" not in png.name or "aux" in png.name
    out = png.with_suffix(".webp")
    Image.open(png).save(out, lossless=exact, quality=100 if exact else 94, method=6, exact=True)
    print(f"{out.name}: {png.stat().st_size / 1e6:.1f} to {out.stat().st_size / 1e6:.1f} MB")
    png.unlink()

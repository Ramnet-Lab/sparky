"""Cuervo's pictures, small enough to send. Run after build_cuervo.py: python3 tools/pack_cuervo_textures.py"""
from pathlib import Path

from PIL import Image

root = Path(__file__).parent.parent
for name, q in (("cuervo", 92), ("cuervo_aux", 88)):
    out = root / f"public/textures/{name}.webp"
    # the maker writes pictures bottom row first, and the game reads them top row first
    Image.open(root / f"tmp/dog/{name}.png").convert("RGB").save(out, quality=q, method=6)
    print(out.name, round(out.stat().st_size / 1e6, 2), "MB")

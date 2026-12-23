"""Half-size copies of the biggest pictures, for phones. Run after the pack scripts: python3 tools/half_textures.py"""
from pathlib import Path

from PIL import Image

folder = Path(__file__).parent.parent / "public/textures"
for name, how in (("coat_summer_aux", {"lossless": True, "quality": 100}), ("cuervo", {"quality": 92}), ("cuervo_aux", {"quality": 90})):
    out = folder / f"{name}_half.webp"
    picture = Image.open(folder / f"{name}.webp")
    picture.resize((picture.width // 2, picture.height // 2), Image.Resampling.BOX).save(out, method=6, exact=True, **how)
    print(out.name, round(out.stat().st_size / 1e6, 2), "MB")

"""One animal's pictures, small enough to send, with half-size copies for phones. Run after tools/pet.py: python3 tools/pack_pet_textures.py <name>"""
import sys
from pathlib import Path

from PIL import Image

root = Path(__file__).resolve().parent.parent
name = sys.argv[1]
for made, out_name, q, half_q in (("color", name, 92, 92), ("aux", f"{name}_aux", 88, 90)):
    out = root / f"public/textures/{out_name}.webp"
    # the maker writes pictures bottom row first, and the game reads them top row first
    Image.open(root / f"tmp/pets/{name}/{made}.png").convert("RGB").save(out, quality=q, method=6)
    half = root / f"public/textures/{out_name}_half.webp"
    picture = Image.open(out)
    picture.resize((picture.width // 2, picture.height // 2), Image.Resampling.BOX).save(half, method=6, exact=True, quality=half_q)
    for f in (out, half):
        print(f.name, round(f.stat().st_size / 1e6, 2), "MB")

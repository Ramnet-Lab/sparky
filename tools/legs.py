"""Shapes the lower legs to real equine cross-sections: broad flat knee, slim cannon, round fetlock, sloping pastern.
Tables hold (height, half width, front, back) in meters for his left legs in the standing pose. -y is forward."""
import numpy as np

FORE = np.array([
    (0.095, 0.047, -0.706, -0.590), (0.112, 0.042, -0.700, -0.578), (0.135, 0.040, -0.687, -0.562), (0.155, 0.041, -0.673, -0.554),
    (0.175, 0.041, -0.660, -0.552), (0.200, 0.036, -0.648, -0.560), (0.235, 0.030, -0.644, -0.571), (0.300, 0.028, -0.644, -0.573),
    (0.355, 0.031, -0.648, -0.571), (0.395, 0.043, -0.657, -0.562), (0.430, 0.050, -0.664, -0.556), (0.470, 0.051, -0.667, -0.554),
    (0.510, 0.047, -0.667, -0.552), (0.555, 0.046, -0.671, -0.548), (0.620, 0.055, -0.695, -0.541)])
HIND = np.array([
    (0.095, 0.051, 0.610, 0.736), (0.112, 0.045, 0.617, 0.750), (0.135, 0.042, 0.632, 0.768), (0.155, 0.043, 0.650, 0.781),
    (0.175, 0.043, 0.667, 0.784), (0.200, 0.038, 0.683, 0.777), (0.240, 0.031, 0.689, 0.771), (0.300, 0.029, 0.689, 0.769),
    (0.350, 0.033, 0.683, 0.771), (0.400, 0.045, 0.663, 0.778), (0.440, 0.050, 0.641, 0.785), (0.480, 0.049, 0.610, 0.791),
    (0.520, 0.047, 0.583, 0.786), (0.560, 0.052, 0.545, 0.752), (0.620, 0.068, 0.455, 0.690)])


def shape(co, legs, relax):
    """legs: (vertex mask, table, side) per leg. Returns new positions; everything outside z 0.09 to 0.64 stays put."""
    hs = np.arange(0.08, 0.66, 0.01)
    for m, tab, side in legs:
        for it in range(4):
            soft = np.where(m & (co[:, 2] > 0.10) & (co[:, 2] < 0.58), 0.5, 0.0)[:, None]
            if it < 3:
                co = relax(co, 3, 0.5, soft)
            ext = []
            for h in hs:
                s = co[m & (np.abs(co[:, 2] - h) < 0.022)]
                ext.append((s[:, 0].min(), s[:, 0].max(), s[:, 1].min(), s[:, 1].max()) if len(s) > 5 else (np.nan,) * 4)
            ext = np.array(ext)
            for c in range(4):
                ok = ~np.isnan(ext[:, c])
                ext[:, c] = np.convolve(np.pad(np.interp(hs, hs[ok], ext[ok, c]), 1, mode="edge"), [0.25, 0.5, 0.25], "valid")
            z = co[m, 2]
            x0, x1, y0, y1 = (np.interp(z, hs, ext[:, c]) for c in range(4))
            hw, fr, bk = (np.interp(z, tab[:, 0], tab[:, c]) for c in (1, 2, 3))
            k = np.clip((z - 0.088) / 0.02, 0, 1) * np.clip((0.64 - z) / 0.09, 0, 1)
            k = k * k * (3 - 2 * k)
            cx = (x0 + x1) / 2
            p = co[m].copy()
            p[:, 0] += k * (cx + (p[:, 0] - cx) * hw / ((x1 - x0) / 2) - p[:, 0])
            p[:, 1] += k * (fr + (p[:, 1] - y0) / (y1 - y0) * (bk - fr) - p[:, 1])
            co = co.copy()
            co[m] = p
    return co

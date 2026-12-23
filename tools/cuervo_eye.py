"""An eyeball for looking at the likeness in Blender. The game draws its own."""
import numpy as np


def ball(v, r, m=40):
    th, ph = np.meshgrid(np.linspace(0, np.pi, m), np.linspace(0, 2 * np.pi, m), indexing="ij")
    a, b, f = np.sin(th) * np.cos(ph), np.sin(th) * np.sin(ph), np.cos(th)
    # he looks up at you: the ball is turned so white shows underneath
    co = v["c"] + r * (a[..., None] * v["out"] + b[..., None] * v["up"] + f[..., None] * v["g"])
    look = v["g"] + 0.17 * v["up"] - 0.14 * v["out"]
    look /= np.linalg.norm(look)
    ang = np.arccos(np.clip(((co - v["c"]) / r) @ look, -1, 1))
    col = np.where((ang < 0.42)[..., None], [0.004, 0.004, 0.005], np.where((ang < 0.92)[..., None], [0.030, 0.011, 0.005], [0.62, 0.57, 0.53]))
    i = np.arange((m - 1) * m).reshape(m - 1, m)[:, :-1].ravel()
    tri = np.concatenate([np.stack([i, i + m, i + 1], 1), np.stack([i + 1, i + m, i + m + 1], 1)])
    return co.reshape(-1, 3), tri, col.reshape(-1, 3)

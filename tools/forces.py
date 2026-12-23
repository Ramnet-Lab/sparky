"""How the body moves when nothing but gravity and the hooves push on it.

Each planted leg pushes along a line from its hoof toward its shoulder or hip. The sizes of the pushes are solved so that
over one stride they carry his weight and do not tip him over. Newton's second law then gives the rise, fall, surge, sway
and rocking of the trunk. In the moments with no hoof down he is falling freely.
Forward is -y, up is z. Forces are in body weights."""
import numpy as np

G = 9.81
MASS = 450.0                                  # kg, a 14.2 hand stock horse in good flesh
COM = np.array([0.0, -0.105, 1.02])           # just behind the elbow, two thirds of the way up
GYRATION = 0.60                               # m, how spread out his weight is for rocking nose up and down
ALONG = 0.36                                  # how far the push leans with the leg
TENDON = {"F": (20.0, 0.29), "H": (17.0, 0.21)}   # degrees the fetlock gives per body weight, load on it standing still
HIP = 0.4                                     # the muscles beside hip and shoulder hold back the rest of the sideways fall
M = 480


def push(s, duty):
    """Shape of the push during one stance: two humps when a leg vaults slowly (walk), one spring-like hump when it bounces."""
    return np.where(s < 1, np.sin(np.pi * s) + (0.35 if duty > 0.5 else 0.0) * np.sin(3 * np.pi * s), 0.0)


def twice(acc, T):
    """Integrates a periodic acceleration twice, keeping the zero-average part."""
    f = np.fft.rfft(acc)
    w = 2 * np.pi * np.arange(len(f)) / T
    f[1:] = -f[1:] / w[1:] ** 2
    f[0] = 0
    return np.fft.irfft(f, len(acc))


def solve(body, g):
    """Trunk motion and leg loads over one stride at M even moments."""
    ph = np.arange(M) / M
    legs = {}
    for leg, strike in g["strike"].items():
        fore = leg[1] == "F"
        duty = g["duty"][0 if fore else 1]
        u = (ph - strike) % 1.0
        s = u / duty
        sweep = g["speed"] * g["T"] * duty
        fr = g.get("front", 0.50) if fore else g.get("back", 0.54)
        y = body.tip[leg][1] + (-0.010 if fore else -0.085) + sweep * (np.clip(s, 0, 1) - fr)
        top = body.j[body.ix[body.names(leg)[1]]]
        legs[leg] = dict(w=push(s, duty), y=y, lean=ALONG * (top[1] - y) / top[2], x=body.tip[leg][0])
    # two unknowns (fore and hind push) from two facts: he carries his weight, and he does not tip over
    A, off = np.zeros((2, 2)), 0.0
    for _ in range(8):
        A[:] = 0
        for leg, d in legs.items():
            c = 0 if leg[1] == "F" else 1
            A[0, c] += d["w"].mean()
            A[1, c] += (d["w"] * ((d["y"] - COM[1]) + COM[2] * (d["lean"] + off))).mean()
        size = np.linalg.solve(A, [1.0, 0.0])
        drift = sum((size[0 if k[1] == "F" else 1] * d["w"] * (d["lean"] + off)).mean() for k, d in legs.items())
        off -= drift
    fz, fy, fx, tip = (np.zeros(M) for _ in range(4))
    load = {}
    for leg, d in legs.items():
        f = size[0 if leg[1] == "F" else 1] * d["w"]
        lean = d["lean"] + off
        load[leg] = f
        fz += f
        fy += f * lean
        fx += f * -d["x"] / COM[2] * HIP
        tip += -((d["y"] - COM[1]) * f + COM[2] * f * lean)      # nose up is positive
    T = g["T"]
    return dict(rise=twice(G * (fz - 1), T), surge=twice(G * fy, T), sway=twice(G * (fx - fx.mean()), T),
                rock=np.degrees(twice(G * tip / GYRATION ** 2, T)), load=load, size=size, fz=fz)


def fetlock(leg, load):
    """The tendons behind the cannon are springs: the fetlock sinks in step with the weight on the leg."""
    k, still = TENDON[leg[1]]
    return k * (load - still)

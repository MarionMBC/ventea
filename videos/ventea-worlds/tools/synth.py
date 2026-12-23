"""Original score and sound effects for "One core, four worlds". No samples, no external services.

Electro house at 120 BPM; every cue is a beat number shared with src/scene.js. One hook (the "core")
runs over Am F C G in all worlds and only its instrument changes: each world is a drop, each drag a break.

Usage: python -I tools/synth.py assets/audio/mix.wav
"""
import sys

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt

SR, BEAT, DUR = 48000, 0.5, 36.0
N = int(SR * DUR)
rng = np.random.default_rng(12)


def tt(d):
    return np.arange(int(SR * d)) / SR


def filt(x, f, kind, order=2):
    return sosfilt(butter(order, f, btype=kind, fs=SR, output="sos"), x)


def hz(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def fade(x, a=0.003, r=0.01):
    n, m = max(1, int(SR * a)), max(1, int(SR * r))
    x = x.copy()
    x[:n] *= np.linspace(0, 1, n)
    x[-m:] *= np.linspace(1, 0, m)
    return x


buses = {k: np.zeros((N, 2)) for k in ("drums", "music", "fx", "verb")}


def put(bus, x, beat, gain=1.0, pan=0.0, verb=0.0):
    i = int(round(beat * BEAT * SR))
    if i >= N or i < 0:
        return
    x = x[: N - i]
    a = (pan + 1) * np.pi / 4
    st = np.stack([x * np.cos(a), x * np.sin(a)], 1) * gain * 1.414
    buses[bus][i : i + len(x)] += st
    if verb:
        buses["verb"][i : i + len(x)] += st * verb


# ---------------------------------------------------------------- instruments
def kick():
    t = tt(0.36)
    ph = 2 * np.pi * np.cumsum(47 + 150 * np.exp(-t * 42)) / SR
    body = np.tanh(np.sin(ph) * np.exp(-t * 8) * 3.2)
    return fade(body + filt(rng.standard_normal(len(t)), 2800, "high") * np.exp(-t * 240) * 0.3)


def clap():
    t = tt(0.32)
    e = np.exp(-t * 15) * 0.8
    for d in (0, 0.011, 0.022):
        e = e + (t >= d) * np.exp(-np.maximum(t - d, 0) * 170) * 0.7
    snap = np.sin(2 * np.pi * 196 * t) * np.exp(-t * 32) * 0.5
    return fade(filt(rng.standard_normal(len(t)), [1000, 6500], "band") * e * 0.5 + snap)


def snare():
    t = tt(0.14)
    return fade(filt(rng.standard_normal(len(t)), [700, 7000], "band") * np.exp(-t * 30) * 0.5 + np.sin(2 * np.pi * 210 * t) * np.exp(-t * 40) * 0.4)


def hat(open_=False):
    t = tt(0.22 if open_ else 0.06)
    return fade(filt(rng.standard_normal(len(t)), 7800, "high") * np.exp(-t * (15 if open_ else 75)) * 0.28)


def saws(f, d, n=5, det=0.007, cut=1800):
    t = tt(d)
    x = np.zeros(len(t))
    for k in range(n):
        g = f * (1 + det * (k - (n - 1) / 2) / n * 2)
        ph = rng.random()
        for h in range(1, int(min(28, 9000 / g)) + 1):
            x += np.sin(2 * np.pi * h * (g * t + ph)) / h
    return filt(x / n, cut, "low")


def marimba(n):
    t, f = tt(0.7), hz(n)
    return fade((np.sin(2 * np.pi * f * t) * np.exp(-t * 8) + 0.35 * np.sin(2 * np.pi * 3.93 * f * t) * np.exp(-t * 26)) * 0.6, 0.001)


def bell(n):
    t, f = tt(1.0), hz(n)
    return fade(np.sin(2 * np.pi * f * t + 2.2 * np.exp(-t * 6) * np.sin(2 * np.pi * 2.0 * f * t)) * np.exp(-t * 5) * 0.5, 0.002)


def chip_tone(n):
    t, f = tt(0.22), hz(n)
    return fade(filt(np.sign(np.sin(2 * np.pi * f * t)) * np.exp(-t * 13), 4200, "low") * 0.36)


def pad(notes, beats, gain=0.2, cut=1500):
    d = beats * BEAT
    return fade(sum(saws(hz(n), d, 5, 0.009, cut) for n in notes) * gain, 0.08, 0.25)


def stab(notes, cut=3200):
    d = 0.42
    return fade(sum(saws(hz(n), d, 5, 0.01, cut) for n in notes) * np.exp(-tt(d) * 6) * 0.24, 0.002, 0.05)


def harm(f, d, bright, close, det=(0.0,)):
    """Saw whose upper partials die first: a filter envelope without a filter."""
    t = tt(d)
    x = np.zeros(len(t))
    for c in det:
        g, ph = f * (1 + c), rng.random()
        for h in range(1, int(min(40, bright / g)) + 1):
            x += np.sin(2 * np.pi * h * (g * t + ph)) / h * np.exp(-t * close * h)
    return x / len(det)


def bass(n, d=0.13, bright=2600, drive=2.4):
    t = tt(d)
    return fade(np.tanh((harm(hz(n), d, bright, 1.6) + 0.8 * np.sin(2 * np.pi * hz(n) * t)) * drive) * 0.6, 0.002, 0.02)


def saw_pluck(n):
    return fade(harm(hz(n), 0.42, 9000, 1.1, (-0.004, 0.004)) * np.exp(-tt(0.42) * 6) * 0.55, 0.001)


def square(n):
    t = tt(0.3)
    x = sum(np.sin(2 * np.pi * h * hz(n) * t) / h * np.exp(-t * h * 0.9) for h in range(1, 16, 2))
    return fade(x * np.exp(-t * 7) * 0.6, 0.001)


def supersaw(n):
    d = 0.4
    x = harm(hz(n), d, 11000, 0.25, (-0.011, -0.006, -0.002, 0.003, 0.007, 0.012))
    return fade(x * np.exp(-tt(d) * 4) * 1.15, 0.002, 0.04)


def growl(n):
    x = harm(hz(n), 0.36, 9000, 0.5, (-0.003, 0.004)) + 0.6 * harm(hz(n - 12), 0.36, 6000, 0.8)
    return fade(np.tanh(x * 2.6) * np.exp(-tt(0.36) * 5) * 0.42, 0.001)


def muted(n):
    return fade(harm(hz(n), 0.4, 1500, 1.5, (-0.004, 0.004)) * np.exp(-tt(0.4) * 5) * 0.8, 0.002)


def whoosh(beats, up=True, lo=300, hi=5200):
    n = int(beats * BEAT * SR)
    x, out = rng.standard_normal(n), np.zeros(n)
    u = np.linspace(0, 1, n)
    for k in range(9):
        c = k / 8
        band = filt(x, [lo * (hi / lo) ** (c * 0.92), lo * (hi / lo) ** (c * 0.92 + 0.08) * 1.25], "band")
        out += band * np.exp(-(((u if up else 1 - u) - c) ** 2) / 0.02)
    return fade(out * (u**1.6 if up else (1 - u) ** 1.3) * 0.9, 0.01, 0.03)


def boom():
    t = tt(2.4)
    ph = 2 * np.pi * np.cumsum(32 + 58 * np.exp(-t * 6)) / SR
    return fade(np.tanh(np.sin(ph) * 1.7) * np.exp(-t * 1.9) + filt(rng.standard_normal(len(t)), 900, "low") * np.exp(-t * 5) * 0.4)


def click(f=2100):
    t = tt(0.05)
    return fade((np.sin(2 * np.pi * f * t) * np.exp(-t * 160) + filt(rng.standard_normal(len(t)), 3000, "high") * np.exp(-t * 300) * 0.6) * 0.5, 0.0005)


def key():
    t = tt(0.07)
    return fade(filt(rng.standard_normal(len(t)), [1200, 5200], "band") * np.exp(-t * 95) * 0.7 + np.sin(2 * np.pi * 190 * t) * np.exp(-t * 70) * 0.4, 0.0005)


def tiles(beats, n=26):
    """Small wooden ticks: tiles locking into place."""
    out = np.zeros(int((beats * BEAT + 0.2) * SR))
    for _ in range(n):
        i = int(rng.random() ** 0.8 * beats * BEAT * SR)
        t = tt(0.05)
        s = np.sin(2 * np.pi * rng.uniform(900, 2300) * t) * np.exp(-t * 120) * rng.uniform(0.1, 0.4)
        out[i : i + len(s)] += s
    return out


# ---------------------------------------------------------------- score
CH = {"Am": (33, [57, 60, 64, 69]), "F": (29, [57, 60, 65, 69]), "C": (36, [55, 60, 64, 67]), "G": (31, [55, 59, 62, 67])}
LOOP = ("Am", "F", "C", "G")  # two beats each: every eight-beat drop holds the whole progression
# the hook: sixteenth step, note. A 3-3-2 push that never lands where the kick does.
HOOK = [(0, 76), (3, 76), (6, 74), (8, 72), (11, 72), (14, 74), (16, 76), (19, 79), (22, 76), (24, 74), (27, 71), (30, 74)]


def hook(b0, voice, gain, octave=0, beats=8, verb=0.25, start=0):
    for step, n in HOOK:
        if start * 4 <= step < beats * 4:
            put("music", voice(n + octave), b0 + step / 4, gain, 0.12 if step % 8 else -0.12, verb)
            put("music", voice(n + octave), b0 + step / 4 + 0.75, gain * 0.24, 0.6 if step % 8 else -0.6, verb)  # echo


def drop(b0, beats, level=1.0, ride=False, bright=2600):
    """Four on the floor, clap on two and four, bass on every sixteenth the kick leaves free."""
    for q in range(int(beats * 4)):
        b, root = b0 + q / 4, CH[LOOP[int(q // 8) % 4]][0]
        if q % 4 == 0:
            put("drums", kick(), b, 0.95 * level)
        else:
            put("music", bass(root + (12 if q % 8 in (3, 6) else 0), 0.125, bright), b, 0.6 * level)
        if q % 8 == 4:
            put("drums", clap(), b, 0.72 * level, 0, 0.18)
        if q % 4 == 2:
            put("drums", hat(True), b, 0.62 * level, 0.15)
        else:
            put("drums", hat(), b, (0.3 if q % 2 else 0.42) * level, -0.25)
        if ride and q % 2 == 0:
            put("drums", hat(True), b, 0.22 * level, -0.4)
        if q % 16 == 15:
            put("drums", kick(), b, 0.5 * level)  # ghost kick turns the bar over
    for k in range(int(np.ceil(beats / 2))):
        for o in (0.5, 1.25):  # pumping offbeat chords
            put("music", stab(CH[LOOP[k % 4]][1], 5200), b0 + 2 * k + o, 0.44 * level, 0, 0.25)


def roll(b0, b1, lo=0.12, hi=0.5):
    """Snare roll that doubles its speed halfway."""
    b = b0
    while b < b1 - 1e-6:
        p = (b - b0) / (b1 - b0)
        put("drums", snare(), b, lo + (hi - lo) * p, 0, 0.12)
        b += 0.25 if p < 0.5 else 0.125


# opening: the hook heard through a wall, then the wall opens
put("music", pad(CH["Am"][1], 4, cut=700), 0, 0.3, 0, 0.5)
hook(0, muted, 0.5, 0, 4, 0.4)
put("fx", whoosh(1.4), 2.4, 0.3, -0.5)
hook(4, muted, 0.5, 0, 4)
hook(4, saw_pluck, 0.42, 0, 8, start=4)
for q in range(30):
    b = 4 + q / 4
    if q % 4 == 0 and b < 11:
        put("drums", kick(), b, 0.8)
    elif b < 11.5:
        put("music", bass(CH[LOOP[(q // 8) % 4]][0], 0.125, 300 + 70 * q), b, 0.5)
    if q % 4 == 2:
        put("drums", hat(True), b, 0.3 + 0.01 * q, 0.15)
for b in (5, 7, 9):
    put("drums", clap(), b, 0.5, 0, 0.2)
for b, p in ((5.0, 0.4), (6.2, -0.5), (6.5, 0.6), (7.1, 0), (8.05, -0.3), (9.05, 0.3), (10.05, 0), (11.05, 0)):
    put("fx", whoosh(0.7), b, 0.22, p)
    put("fx", tiles(0.7, 12), b, 0.4, p)
roll(8, 11.5)
put("fx", whoosh(3.5, True, 250, 7500), 8, 0.6)  # then half a beat of nothing before the drop

# four worlds, four drops; the two beats of each drag are a break
WORLDS = ((12, saw_pluck, 0, 2400), (22, square, 0, 3000), (32, supersaw, 0, 2800), (42, growl, 0, 4200))
for n, (b0, voice, octave, bright) in enumerate(WORLDS):
    put("drums", boom(), b0, 0.4, 0, 0.15)
    put("drums", hat(True), b0, 0.9, 0, 0.6)
    drop(b0, 8, 0.94 + 0.02 * n, ride=n >= 2, bright=bright)
    hook(b0, voice, 0.62, octave)
    for q in range(32):  # arpeggio: machines and code get it up front, the others as a shimmer
        put("music", chip_tone(CH[LOOP[q // 8]][1][(q * 3) % 4] + 24), b0 + q / 4, 0.2 if n % 2 else 0.1, 0.55 if q % 2 else -0.55, 0.2)
    w = b0 + 8
    if b0 < 42:
        put("music", supersaw(76), w, 0.5, 0, 0.8)
        put("music", pad(CH["Am"][1], 1.7, cut=1900), w, 0.27, 0, 0.4)
        put("drums", clap(), w, 0.7, 0, 0.6)
        put("fx", click(), w, 0.6)
        put("fx", whoosh(0.9), w, 0.4, 0.4)
        put("fx", tiles(0.9), w, 0.7, 0.3)
        put("fx", whoosh(1.0, True), w + 0.95, 0.45, -0.2)
        put("fx", tiles(1.4, 34), w + 1.45, 0.7, -0.3)
        roll(w + 0.75, w + 1.75, 0.16, 0.5)

# set pieces
for f in range(7):  # storeys going up, then down
    put("fx", marimba(57 + [0, 3, 7, 10, 12, 15, 19][f]), 14.2 + f * 0.2, 0.34, -0.4 + f * 0.13, 0.4)
    put("fx", marimba(57 + [19, 15, 12, 10, 7, 3, 0][f]), 17.9 + f * 0.15, 0.24, 0.4 - f * 0.13, 0.4)
for k in range(3):  # board layers separating
    put("fx", key(), 24.95 + k * 0.28, 0.8, -0.3 + 0.3 * k, 0.4)
    put("fx", whoosh(0.6), 24.48 + k * 0.28, 0.2, -0.3 + 0.3 * k)
for k in range(12):  # cards landing on the phone
    put("fx", click(1200 + 130 * (k % 5)), 34.5 + k * 0.085, 0.42, -0.5 + k / 12, 0.2)
put("fx", whoosh(1.2), 33.6, 0.3)
put("fx", whoosh(1.0, False), 38, 0.3)
put("fx", whoosh(1.8, False, 200, 3200), 43.2, 0.5)
put("fx", whoosh(1.6, True, 200, 3200), 46.2, 0.42)
for i in range(4):
    put("fx", bell(81 + [0, 3, 7, 12][i]), 47.9 + i * 0.12, 0.2, 0.2, 0.4)
for i in range(12):  # typing "ventea --all"
    put("fx", key(), 48.4 + 2.2 * (i + 1) / 12, 0.62 + 0.15 * rng.random(), 0.15)
put("music", pad(CH["F"][1], 2, cut=1600), 50, 0.27, 0, 0.5)
put("fx", click(1500), 51.2, 1.0, 0.3, 0.3)
put("fx", whoosh(0.8), 51.2, 0.5)

# grid: the peak, every voice on the hook and a hit on every shuffle
put("drums", boom(), 52, 0.45, 0, 0.2)
put("drums", hat(True), 52, 0.9, 0, 0.6)
drop(52, 5.25, 1.0, ride=True, bright=4800)
for voice, gain in ((supersaw, 0.42), (growl, 0.3), (square, 0.24)):
    hook(52, voice, gain, 0, 5.25)
hook(52, saw_pluck, 0.24, 12, 5.25)
for b in range(52, 57):
    put("music", stab(CH[LOOP[(b - 52) // 2]][1], 6500), b, 0.5, 0, 0.3)
    put("fx", click(), b, 0.5)
# only the core is left: the hook alone, wide open space, then the last climb
put("fx", whoosh(1.2, False, 150, 2500), 57.3, 0.55)
put("music", pad(CH["Am"][1], 2, cut=700), 58, 0.3, 0, 0.7)
put("music", pad(CH["G"][1], 1.75, cut=2200), 60, 0.32, 0, 0.7)
hook(58, muted, 0.6, 0, 3.75, 0.7)
for k in range(4):
    put("drums", kick(), 58 + k, 0.7)
roll(60, 61.75, 0.1, 0.55)
put("fx", whoosh(1.75, True, 200, 7500), 60, 0.7)
# resolve
put("drums", boom(), 62, 0.95, 0, 0.4)
put("drums", kick(), 62, 0.9)
put("drums", clap(), 62, 0.7, 0, 0.8)
put("music", pad([45, 52, 57, 60, 64, 67], 9, 0.2, 2600), 62, 0.34, 0, 0.7)
put("music", stab([57, 64, 69, 72, 76], 7000), 62, 0.6, 0, 0.8)
hook(62, muted, 0.42, 0, 8, 0.7)
put("fx", whoosh(0.9), 64.3, 0.24)
for i in range(6):  # letters of the wordmark
    put("music", saw_pluck([57, 60, 64, 67, 69, 72][i] + 12), 64.8 + i * 0.14, 0.34, -0.5 + i * 0.2, 0.5)
put("music", bell(81), 66, 0.28, 0, 0.7)
put("music", bell(88), 67, 0.24, 0, 0.7)

# ---------------------------------------------------------------- mix
t = np.arange(N) / SR
duck = np.ones(N)
for b in list(range(4, 11)) + [b for s in (12, 22, 32, 42) for b in range(s, s + 8)] + list(range(52, 58)) + list(range(58, 62)):
    i = int(b * BEAT * SR)
    e = np.exp(-tt(0.45) * 10)
    duck[i : i + len(e)] = np.minimum(duck[i : i + len(e)], 1 - 0.78 * e[: N - i])
ir_t = tt(1.9)
ir = np.stack([filt(rng.standard_normal(len(ir_t)), [250, 7000], "band") * np.exp(-ir_t * 3.4) for _ in range(2)], 1)
ir /= np.sqrt((ir**2).sum(0))
wet = np.stack([fftconvolve(buses["verb"][:, c], ir[:, c])[:N] for c in range(2)], 1)
mix = buses["drums"] + buses["music"] * duck[:, None] + buses["fx"] + wet * 0.55 * duck[:, None]
mix = np.stack([filt(mix[:, c], 28, "high") for c in range(2)], 1)
mix = np.tanh(mix / np.percentile(np.abs(mix), 99.7) * 0.85)
mix *= (np.clip(t / 0.02, 0, 1) * np.clip((DUR - t) / 1.6, 0, 1))[:, None]
wavfile.write(sys.argv[1], SR, (mix / np.abs(mix).max() * 0.8 * 32767).astype(np.int16))

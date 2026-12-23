"""Original score and sound effects for "One core, four worlds". No samples, no external services.

120 BPM; every cue is a beat number shared with src/scene.js. One four-note motif (the "core")
plays in all worlds and only its instrument changes.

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
    t = tt(0.42)
    ph = 2 * np.pi * np.cumsum(46 + 120 * np.exp(-t * 34)) / SR
    return fade(np.tanh(np.sin(ph) * np.exp(-t * 7.5) * 1.8) + filt(rng.standard_normal(len(t)), 2500, "high") * np.exp(-t * 260) * 0.2)


def clap():
    t = tt(0.3)
    e = np.exp(-t * 17) * 0.7
    for d in (0, 0.011, 0.022):
        e = e + (t >= d) * np.exp(-np.maximum(t - d, 0) * 170) * 0.7
    return fade(filt(rng.standard_normal(len(t)), [900, 4200], "band") * e * 0.5)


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


def bass(n, d, cut=700):
    t = tt(d)
    f = hz(n)
    x = np.sin(2 * np.pi * f * t) + 0.5 * saws(f, d, 2, 0.004, cut)[: len(t)]
    return fade(np.tanh(x * 1.3) * np.exp(-t * 2.2), 0.004, 0.03)


def marimba(n):
    t, f = tt(0.7), hz(n)
    return fade((np.sin(2 * np.pi * f * t) * np.exp(-t * 8) + 0.35 * np.sin(2 * np.pi * 3.93 * f * t) * np.exp(-t * 26)) * 0.6, 0.001)


def pluck(n):
    f = hz(n)
    m = int(SR / f)
    d = filt(rng.uniform(-1, 1, m * 2), 5200, "low")[:m]
    out = np.empty(int(SR * 0.6))
    for i in range(0, len(out), m):
        seg = d[: len(out) - i]
        out[i : i + len(seg)] = seg
        d = 0.496 * (d + np.roll(d, 1))
    return fade(out * 0.9)


def bell(n):
    t, f = tt(1.0), hz(n)
    return fade(np.sin(2 * np.pi * f * t + 2.2 * np.exp(-t * 6) * np.sin(2 * np.pi * 2.0 * f * t)) * np.exp(-t * 5) * 0.5, 0.002)


def chip_tone(n):
    t, f = tt(0.22), hz(n)
    return fade(filt(np.sign(np.sin(2 * np.pi * f * t)) * np.exp(-t * 13), 4200, "low") * 0.36)


VOICE = {"marimba": marimba, "pluck": pluck, "bell": bell, "chip": chip_tone}


def pad(notes, beats, gain=0.2, cut=1500):
    d = beats * BEAT
    return fade(sum(saws(hz(n), d, 5, 0.009, cut) for n in notes) * gain, 0.08, 0.25)


def stab(notes, cut=3200):
    d = 0.42
    return fade(sum(saws(hz(n), d, 5, 0.01, cut) for n in notes) * np.exp(-tt(d) * 6) * 0.24, 0.002, 0.05)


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
CH = {"Am": (45, [57, 60, 64, 67]), "F": (41, [57, 60, 64, 65]), "C": (48, [55, 60, 64, 67]), "G": (43, [55, 59, 62, 67]), "Em": (40, [55, 59, 64, 66])}
MOTIF = [(0, 0), (0.75, 1), (1.5, 2), (2.5, 3)]  # beat offset, chord tone


def motif(beat, chord, voice, octave=12, gain=0.5, pan=0.0):
    for k, (o, i) in enumerate(MOTIF):
        put("music", VOICE[voice](CH[chord][1][i] + octave), beat + o, gain, pan + (-0.25 if k % 2 else 0.25), 0.35)


def groove(b0, b1, level=1.0, hats=True):
    for b in range(b0, b1):
        put("drums", kick(), b, 0.82 * level)
        if (b - b0) % 2 == 1:
            put("drums", clap(), b, 0.62 * level, 0, 0.2)
        if hats:
            put("drums", hat(True), b + 0.5, 0.5 * level, 0.2)
            for q in (0.25, 0.75):
                put("drums", hat(), b + q, 0.42 * level, -0.25)


def chords(b0, seq, bass_pattern=(0, 0.75, 1.5, 2.5, 3.25), cut=700):
    for k, c in enumerate(seq):
        b = b0 + 4 * k
        put("music", pad(CH[c][1], 4), b, 0.26, 0, 0.3)
        for o in bass_pattern:
            put("music", bass(CH[c][0] - 12 if CH[c][0] > 46 else CH[c][0], 0.36, cut), b + o, 0.42)


# opening: the core motif alone, then every world answers with its own voice
put("music", pad(CH["Am"][1], 4, cut=700), 0, 0.3, 0, 0.6)
motif(0, "Am", "bell", 12, 0.42)
put("fx", whoosh(1.4), 2.4, 0.3, -0.5)
for k, (c, v) in enumerate([("Am", "marimba"), ("F", "bell")]):
    put("music", pad(CH[c][1], 4, cut=1000 + 500 * k), 4 + 4 * k, 0.27, 0, 0.4)
    motif(4 + 4 * k, c, v, 12, 0.4)
motif(8, "F", "pluck", 24, 0.32)
for b in range(4, 11):
    put("drums", kick(), b, 0.62)
    put("drums", hat(True), b + 0.5, 0.36, 0.2)
for b in (5, 7, 9):
    put("drums", clap(), b, 0.4, 0, 0.2)
for b, p in ((5.0, 0.4), (6.2, -0.5), (6.5, 0.6), (7.1, 0), (8.05, -0.3), (9.05, 0.3), (10.05, 0), (11.05, 0)):
    put("fx", whoosh(0.7), b, 0.24, p)
    put("fx", tiles(0.7, 12), b, 0.45, p)
for b in np.arange(10, 12, 0.25):
    put("drums", clap(), b, 0.12 + 0.2 * (b - 10) / 2)
put("fx", whoosh(2), 10, 0.5)

# worlds: 8 beats of groove, then a 2-beat break while the hand drags the next one in
for b0, seq, voice, octave in ((12, ("Am", "F"), "marimba", 12), (22, ("F", "C"), "pluck", 24), (32, ("C", "G"), "bell", 12), (42, ("Am", "Em"), "chip", 12)):
    put("drums", boom(), b0, 0.42, 0, 0.2)
    groove(b0, b0 + 8)
    chords(b0, seq, cut=1500 if voice == "chip" else 700)
    for k, c in enumerate(seq):
        motif(b0 + 4 * k, c, voice, octave, 0.52)
        if voice in ("pluck", "chip"):  # running sixteenths for the machine worlds
            for q in range(16):
                put("music", VOICE[voice](CH[c][1][(q * 3) % 4] + octave), b0 + 4 * k + q / 4, 0.2, 0.5 if q % 2 else -0.5, 0.2)
        if voice == "bell":  # bright offbeat chords for the interface
            for q in range(4):
                put("music", stab(CH[c][1]), b0 + 4 * k + q + 0.5, 0.36, 0, 0.3)
    if b0 < 42:
        w = b0 + 8
        fill = {12: "G", 22: "G", 32: "F"}[b0]
        put("music", pad(CH[fill][1], 2, cut=2200), w, 0.27, 0, 0.5)
        put("drums", clap(), w, 0.5, 0, 0.5)
        put("fx", click(), w, 0.6)
        put("fx", whoosh(0.9), w, 0.42, 0.4)
        put("fx", tiles(0.9), w, 0.7, 0.3)
        put("fx", whoosh(1.2, True), w + 1.0, 0.36, -0.2)
        put("fx", tiles(1.4, 34), w + 1.45, 0.7, -0.3)
        for q in range(4):
            put("drums", clap(), w + 1 + q / 4, 0.16 + 0.08 * q)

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

# grid: all voices together
put("drums", boom(), 52, 0.42, 0, 0.2)
groove(52, 57)
chords(52, ("F",))
put("music", pad(CH["G"][1], 1.4, cut=2200), 56, 0.27, 0, 0.4)
for k, v in enumerate(VOICE):
    motif(52, "F", v, 12 if v != "pluck" else 24, 0.34, (-0.5, 0.5, -0.2, 0.2)[k])
for b in range(52, 57):
    put("music", stab(CH["F" if b < 56 else "G"][1]), b, 0.5, 0, 0.3)
    put("fx", click(), b, 0.5)
# only the core is left
put("fx", whoosh(1.2, False, 150, 2500), 57.3, 0.5)
put("music", pad(CH["Am"][1], 2, cut=600), 58, 0.3, 0, 0.7)
put("music", pad(CH["G"][1], 2, cut=1500), 60, 0.3, 0, 0.7)
for k in range(4):
    put("drums", kick(), 58 + k, 0.5)
    put("music", bell(CH["Am" if k < 2 else "G"][1][k] + 12), 58 + k * 0.75, 0.42, 0, 0.8)
put("fx", whoosh(2, True, 200, 6500), 60, 0.62)
for b in np.arange(61, 62, 0.125):
    put("drums", clap(), b, 0.08 + 0.2 * (b - 61))
# resolve
put("drums", boom(), 62, 0.95, 0, 0.4)
put("music", pad([48, 55, 60, 64, 67, 71], 9, 0.2, 2400), 62, 0.32, 0, 0.7)
put("music", bass(36, 2.5), 62, 0.5)
motif(62, "C", "bell", 12, 0.5)
put("fx", whoosh(0.9), 64.3, 0.24)
for i in range(6):  # letters of the wordmark
    put("music", marimba([60, 64, 67, 71, 72, 76][i] + 12), 64.8 + i * 0.14, 0.3, -0.5 + i * 0.2, 0.5)
put("music", bell(79), 66, 0.3, 0, 0.7)
put("music", bell(84), 67, 0.3, 0, 0.7)

# ---------------------------------------------------------------- mix
t = np.arange(N) / SR
duck = np.ones(N)
for b in list(range(4, 11)) + [b for s in (12, 22, 32, 42) for b in range(s, s + 8)] + list(range(52, 57)) + list(range(58, 62)):
    i = int(b * BEAT * SR)
    e = np.exp(-tt(0.45) * 9)
    duck[i : i + len(e)] = np.minimum(duck[i : i + len(e)], 1 - 0.55 * e[: N - i])
ir_t = tt(1.9)
ir = np.stack([filt(rng.standard_normal(len(ir_t)), [250, 7000], "band") * np.exp(-ir_t * 3.4) for _ in range(2)], 1)
ir /= np.sqrt((ir**2).sum(0))
wet = np.stack([fftconvolve(buses["verb"][:, c], ir[:, c])[:N] for c in range(2)], 1)
mix = buses["drums"] + buses["music"] * duck[:, None] + buses["fx"] + wet * 0.55 * duck[:, None]
mix = np.stack([filt(mix[:, c], 28, "high") for c in range(2)], 1)
mix = np.tanh(mix / np.percentile(np.abs(mix), 99.7) * 0.85)
mix *= (np.clip(t / 0.02, 0, 1) * np.clip((DUR - t) / 1.6, 0, 1))[:, None]
wavfile.write(sys.argv[1], SR, (mix / np.abs(mix).max() * 0.8 * 32767).astype(np.int16))

"""Soundtrack for "One core, four worlds": one continuous electro track plus synthesized effects.

Two versions share the picture and the effects: "electro" and "tech" (music/*-120bpm.mp3, Eleven Music). The track is laid on the film's 120 BPM grid; every cue is a
beat number shared with src/scene.js. The kick never stops between the first frame and the logo hit.

Usage: python -I tools/synth.py electro|tech out.wav
"""
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt, sosfiltfilt

SR, BEAT, DUR = 48000, 0.5, 36.0
N = int(SR * DUR)
VERSION = sys.argv[1]
KEY = {"electro": 0, "tech": -4}[VERSION]  # tuned effects are written in A minor; the tech track is in F minor
rng = np.random.default_rng(12)


def tt(d):
    return np.arange(int(SR * d)) / SR


def filt(x, f, kind, order=2):
    return sosfilt(butter(order, f, btype=kind, fs=SR, output="sos"), x)


def hz(n):
    return 440.0 * 2 ** ((n + KEY - 69) / 12)


def fade(x, a=0.003, r=0.01):
    n, m = max(1, int(SR * a)), max(1, int(SR * r))
    x = x.copy()
    x[:n] *= np.linspace(0, 1, n)
    x[-m:] *= np.linspace(1, 0, m)
    return x


buses = {k: np.zeros((N, 2)) for k in ("music", "fx", "verb")}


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


# ---------------------------------------------------------------- effects
def marimba(n):
    t, f = tt(0.7), hz(n)
    return fade((np.sin(2 * np.pi * f * t) * np.exp(-t * 8) + 0.35 * np.sin(2 * np.pi * 3.93 * f * t) * np.exp(-t * 26)) * 0.6, 0.001)


def bell(n):
    t, f = tt(1.0), hz(n)
    return fade(np.sin(2 * np.pi * f * t + 2.2 * np.exp(-t * 6) * np.sin(2 * np.pi * 2.0 * f * t)) * np.exp(-t * 5) * 0.5, 0.002)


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


# ---------------------------------------------------------------- music
TRACK = Path(__file__).parent.parent / "music" / f"{VERSION}-120bpm.mp3"
LEAD = 0.022  # seconds before the first kick of either file
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(TRACK), "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"], capture_output=True, check=True)
track = np.frombuffer(raw.stdout, np.float32).reshape(-1, 2).astype(float)


def lay(b0, b1, src, gain=1.0, sub=False):
    """Film beats b0..b1 play the track from beat src, with a 12 ms crossfade that ends right on the beat.

    gain may be a (start, end) ramp; sub keeps only the kick and bass, to run under a riser.
    """
    x = int(SR * 0.012)
    i, j = int(b0 * BEAT * SR), int(b1 * BEAT * SR)
    k = int((src * BEAT + LEAD) * SR)
    pre = min(x, i)
    seg = track[k - pre : k + j - i].copy()
    if sub:
        seg = sosfiltfilt(butter(2, 160, fs=SR, output="sos"), seg, axis=0)
    seg *= np.linspace(*np.broadcast_to(gain, 2), len(seg))[:, None]
    if pre:
        seg[:pre] *= np.sin(np.linspace(0, np.pi / 2, pre))[:, None]
    if j < N:
        seg[-x:] *= np.cos(np.linspace(0, np.pi / 2, x))[:, None]
    buses["music"][i - pre : i - pre + len(seg)] += seg


if VERSION == "electro":
    lay(0, 10, 0)  # drums and hats from the first frame
    lay(10, 12, 30)  # riser into the drop
    lay(10, 12, 26, 0.8)  # ... with the kick still running under it
    lay(12, 32, 32)  # full groove, worlds one and two
    lay(32, 52, 36)  # same phrase 16 beats back, joined on the cut to world three
    lay(52, 60, 54)  # two beats back, joined on the cut to the grid
    lay(60, 62, 62)  # last riser
    lay(60, 62, 58, 0.8)
    lay(62, 72, 64)  # it rings out under the logo
else:  # Fm Db Eb Cm, eight beats each
    lay(0, 8, 20, (0.65, 0.95))  # chords and arpeggio from the first frame, rising
    lay(8, 12, 28)  # riser into the drop
    lay(8, 12, 24, 0.8, sub=True)  # ... with the kick still running under it
    lay(12, 32, 32)  # drop, worlds one and two
    lay(32, 72, 34)  # Eb falls back to Fm on the cut to world three; untouched from here to the end
tail = np.arange(N - 31 * SR) / SR
buses["music"][31 * SR :] *= 10 ** (np.clip(tail * 7, 0, 24) / 20)[:, None]  # hold the reverb under the still logo

# ---------------------------------------------------------------- effects on the picture
put("fx", whoosh(1.4), 2.4, 0.3, -0.5)
for b, p in ((5.0, 0.4), (6.2, -0.5), (6.5, 0.6), (7.1, 0), (8.05, -0.3), (9.05, 0.3), (10.05, 0), (11.05, 0)):
    put("fx", whoosh(0.7), b, 0.22, p)
    put("fx", tiles(0.7, 12), b, 0.4, p)
for b in (12, 22, 32, 42, 52):  # each new world
    put("fx", boom(), b, 0.35, 0, 0.15)
for w in (20, 30, 40):  # the hand drags the next world in
    put("fx", click(), w, 0.6)
    put("fx", whoosh(0.9), w, 0.4, 0.4)
    put("fx", tiles(0.9), w, 0.7, 0.3)
    put("fx", whoosh(1.0, True), w + 0.95, 0.45, -0.2)
    put("fx", tiles(1.4, 34), w + 1.45, 0.7, -0.3)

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
put("fx", click(1500), 51.2, 1.0, 0.3, 0.3)
put("fx", whoosh(0.8), 51.2, 0.5)
for b in range(52, 57):  # grid shuffles
    put("fx", click(), b, 0.5)
put("fx", whoosh(1.75, True, 200, 7500), 60, 0.5)
put("fx", boom(), 62, 0.95, 0, 0.4)  # logo hit
put("fx", whoosh(0.9), 64.3, 0.24)
for i in range(6):  # letters of the wordmark
    put("fx", bell([57, 60, 64, 67, 69, 72][i] + 12), 64.8 + i * 0.14, 0.2, -0.5 + i * 0.2, 0.5)
put("fx", bell(81), 66, 0.28, 0, 0.7)
put("fx", bell(88), 67, 0.24, 0, 0.7)

# ---------------------------------------------------------------- mix
t = np.arange(N) / SR
ir_t = tt(1.9)
ir = np.stack([filt(rng.standard_normal(len(ir_t)), [250, 7000], "band") * np.exp(-ir_t * 3.4) for _ in range(2)], 1)
ir /= np.sqrt((ir**2).sum(0))
wet = np.stack([fftconvolve(buses["verb"][:, c], ir[:, c])[:N] for c in range(2)], 1)
music = buses["music"] / np.sqrt((buses["music"] ** 2).mean()) * 0.42


def follow(x, attack=0.004, release=0.12):
    """Loudness envelope at 1 ms steps, fast up and slow down."""
    k = SR // 1000
    e, out, y = np.abs(x).max(1).reshape(-1, k).max(1), np.zeros(N // k), 0.0
    for i, v in enumerate(e):
        y += (v - y) * (1 - np.exp(-0.001 / (attack if v > y else release)))
        out[i] = y
    return np.interp(np.arange(N), np.arange(len(out)) * k, out)


# Level the effects (quiet ones come up most), then let the track step aside for them above 300 Hz
# only: kick and bass hold their level, so the music never seems to stop.
effects = buses["fx"] + wet * 0.55
effects *= ((np.maximum(follow(effects), 0.03) / 0.5) ** -0.55)[:, None] * 1.15
low = np.stack([sosfiltfilt(butter(2, 300, fs=SR, output="sos"), music[:, c]) for c in range(2)], 1)
room = 1 - 0.55 * np.clip(follow(effects) / 0.35, 0, 1)
bed = low + (music - low) * room[:, None]
mix = bed + effects
mix = np.stack([filt(mix[:, c], 28, "high") for c in range(2)], 1)
mix = np.tanh(mix / np.percentile(np.abs(mix), 99.7) * 0.85)
mix *= (np.clip(t / 0.02, 0, 1) * np.clip((DUR - t) / 1.6, 0, 1))[:, None]
wavfile.write(sys.argv[2], SR, (mix / np.abs(mix).max() * 0.8 * 32767).astype(np.int16))

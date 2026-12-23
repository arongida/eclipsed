"""
Composes and renders the game's background music into apps/client/public/music/.

Everything is original and made from code: the chords and tunes are written out below,
and the instruments are synthesised here, so there are no samples to license.

    python3 tools/music/generate.py            # all tracks
    python3 tools/music/generate.py long-watch # one of them

Needs numpy, scipy and ffmpeg.
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt

SR = 44100
LOUDNESS = -20  # LUFS
OUT = Path(__file__).resolve().parents[2] / "apps" / "client" / "public" / "music"
rnd = np.random.default_rng(7)


def hz(note: float) -> float:
    return 440.0 * 2 ** ((note - 69) / 12)


def lowpass(x: np.ndarray, f: float, order: int = 2) -> np.ndarray:
    return sosfilt(butter(order, f, "low", fs=SR, output="sos"), x)


def highpass(x: np.ndarray, f: float, order: int = 2) -> np.ndarray:
    return sosfilt(butter(order, f, "high", fs=SR, output="sos"), x)


def bandpass(x: np.ndarray, lo: float, hi: float) -> np.ndarray:
    return sosfilt(butter(2, (lo, hi), "band", fs=SR, output="sos"), x)


def swell(n: int, attack: float, release: float) -> np.ndarray:
    """Rise, hold, fall, with soft shoulders."""
    a, r = min(int(attack * SR), n // 2), min(int(release * SR), n // 2)
    env = np.ones(n)
    env[:a] = 0.5 - 0.5 * np.cos(np.pi * np.arange(a) / a)
    env[n - r:] = 0.5 + 0.5 * np.cos(np.pi * np.arange(r) / r)
    return env


def saw(freq: np.ndarray) -> np.ndarray:
    """A sawtooth following `freq`, with its corners rounded off so it doesn't alias."""
    dt = freq / SR
    ph = (rnd.random() + np.cumsum(dt)) % 1.0
    y = 2 * ph - 1
    lo, hi = ph < dt, ph > 1 - dt
    t = ph[lo] / dt[lo]
    y[lo] -= t + t - t * t - 1
    t = (ph[hi] - 1) / dt[hi]
    y[hi] -= t * t + t + t + 1
    return y


# How loud each instrument sits in the mix, in dB on top of the gains in the pieces.
# Set by measuring each layer between 250 Hz and 6 kHz, where laptop and phone speakers live.
TRIM = {"pad": -2, "choir": 1.5, "strings": 2.5, "bell": 8, "pluck": 11.5, "bass": -4.5, "drum": 1, "wind": 5, "rise": 6}


class Mix:
    """A stereo mix with a shared reverb and echo."""

    def __init__(self, seconds: float, beat: float):
        self.n = int(seconds * SR)
        self.beat = beat
        self.dry, self.hall, self.echo = (np.zeros((2, self.n)) for _ in range(3))

    def add(self, who: str, x: np.ndarray, at: float, pan: float = 0.0, gain: float = 1.0, hall: float = 0.3, echo: float = 0.0) -> None:
        """`x` is mono or stereo; `at` in beats; `pan` from -1 to 1."""
        if x.ndim == 1:
            a = (pan + 1) * np.pi / 4
            x = np.stack([x * np.cos(a), x * np.sin(a)])
        i = int(at * self.beat * SR)
        k = min(x.shape[1], self.n - i)
        if k <= 0:
            return
        x = x[:, :k] * gain * 10 ** (TRIM[who] / 20)
        self.dry[:, i:i + k] += x
        self.hall[:, i:i + k] += x * hall
        self.echo[:, i:i + k] += x * echo

    def render(self, fade_in: float, fade_out: float) -> np.ndarray:
        # Echoes a dotted eighth apart, bouncing from side to side, each one darker.
        step = int(self.beat * 0.75 * SR)
        tap = self.echo
        for i in range(1, 7):
            tap = np.stack([lowpass(tap[1], 3200, 1), lowpass(tap[0], 3200, 1)]) * 0.55
            k = step * i
            if k >= self.n:
                break
            self.dry[:, k:] += tap[:, : self.n - k]
            self.hall[:, k:] += tap[:, : self.n - k] * 0.5
        wet = np.stack([fftconvolve(highpass(self.hall[c], 140), hall_response(c))[: self.n] for c in range(2)])
        y = self.dry + wet
        y = np.stack([highpass(c, 28) for c in y])
        y /= np.percentile(np.abs(y), 99.9) * 1.25
        y = np.tanh(y)
        a, r = int(fade_in * SR), int(fade_out * SR)
        y[:, :a] *= np.sin(np.linspace(0, np.pi / 2, a)) ** 2
        y[:, self.n - r:] *= np.cos(np.linspace(0, np.pi / 2, r)) ** 2
        return y


def hall_response(channel: int) -> np.ndarray:
    """A very large room: noise that dies away, the high end first."""
    r = np.random.default_rng(100 + channel)
    n = int(6.5 * SR)
    t = np.arange(n) / SR
    noise = r.standard_normal(n)
    out = np.zeros(n)
    for lo, hi, t60 in ((90, 400, 6.0), (400, 1600, 5.2), (1600, 5000, 3.2), (5000, 12000, 1.4)):
        out += bandpass(noise, lo, hi) * 10 ** (-3 * t / t60)
    out *= 1 - np.exp(-t / 0.035)
    return np.concatenate([np.zeros(int(0.03 * SR)), out]) / np.sqrt(np.sum(out ** 2)) * 0.9


# ---- Instruments ------------------------------------------------------------------------

def pad(mix: Mix, at: float, beats: float, notes: list[int], gain: float = 0.1, bright: float = 0.4) -> None:
    """A wide, slow bank of detuned saws whose filter opens and closes with each chord."""
    n = int((beats * mix.beat + 2.6) * SR)
    t = np.arange(n) / SR
    st = np.zeros((2, n))
    for note in notes:
        for i, cents in enumerate((-9, -4, 3, 10)):
            drift = 2 * np.sin(2 * np.pi * (0.07 + 0.03 * i) * t + rnd.random() * 6)
            w = saw(hz(note) * 2 ** ((cents + drift) / 1200))
            p = (-0.8, 0.45, -0.45, 0.8)[i]
            st[0] += w * np.sqrt((1 - p) / 2)
            st[1] += w * np.sqrt((1 + p) / 2)
    shape = np.sin(np.pi * np.linspace(0, 1, n)) ** 1.5 * bright
    st = np.stack([lowpass(c, 700, 4) * (1 - 0.5 * shape) + lowpass(c, 2800, 2) * shape * 0.8 for c in st])
    mix.add("pad", st * swell(n, 2.2, 2.6), at, gain=gain / np.sqrt(len(notes)), hall=0.5)


def choir(mix: Mix, at: float, beats: float, notes: list[int], gain: float = 0.1) -> None:
    """Voices on an 'ah': saws through the resonances of a mouth."""
    n = int((beats * mix.beat + 2.0) * SR)
    t = np.arange(n) / SR
    for k, note in enumerate(notes):
        w = sum(saw(hz(note) * 2 ** ((c + 14 * np.sin(2 * np.pi * (4.6 + 0.3 * i) * t + i * 2) * np.minimum(1, t / 2)) / 1200)) for i, c in enumerate((-7, 0, 8)))
        v = bandpass(w, 560, 860) + 0.5 * bandpass(w, 1000, 1350) + 0.14 * bandpass(w, 2500, 3200) + 0.25 * lowpass(w, 350)
        mix.add("choir", v * swell(n, 1.8, 2.0), at, pan=(-0.5, 0.5, -0.15, 0.2)[k % 4], gain=gain, hall=0.8)


def strings(mix: Mix, at: float, beats: float, note: int, gain: float = 0.12, tone: float = 2200) -> None:
    """A section playing the tune: vibrato that arrives late, bowed attack."""
    n = int((beats * mix.beat + 0.7) * SR)
    t = np.arange(n) / SR
    for c, p in ((-6, -0.35), (0, 0.05), (7, 0.35)):
        vib = 11 * np.sin(2 * np.pi * (5.1 + c * 0.02) * t + c) * np.clip((t - 0.35) / 0.8, 0, 1)
        w = lowpass(saw(hz(note) * 2 ** ((c + vib) / 1200)), tone)
        mix.add("strings", highpass(w, 160) * swell(n, 0.35, 0.8), at, pan=p, gain=gain, hall=0.55, echo=0.12)


def bell(mix: Mix, at: float, note: int, gain: float = 0.1, pan: float = 0.0, length: float = 3.5) -> None:
    """A glassy bell: one sine bending another, softening as it rings."""
    t = np.arange(int(length * SR)) / SR
    f = hz(note)
    w = np.sin(2 * np.pi * f * t + 1.6 * np.exp(-t * 3.5) * np.sin(2 * np.pi * f * 3.0 * t)) + 0.3 * np.sin(2 * np.pi * f * 2.001 * t) * np.exp(-t * 2)
    mix.add("bell", w * np.exp(-t * 1.5) * np.minimum(1, t / 0.004) * np.minimum(1, (length - t) / 0.2), at, pan=pan, gain=gain, hall=0.7, echo=0.45)


def pluck(mix: Mix, at: float, note: int, gain: float = 0.06, pan: float = 0.0, bright: float = 0.5) -> None:
    """A short synth note for arpeggios."""
    t = np.arange(int(0.55 * SR)) / SR
    w = saw(np.full(len(t), hz(note))) + 0.6 * saw(np.full(len(t), hz(note) * 1.004))
    w = lowpass(w, 700) * np.exp(-t * 6) + bright * lowpass(w, 2600) * np.exp(-t * 14)
    mix.add("pluck", w * np.minimum(1, t / 0.004) * np.minimum(1, (0.55 - t) / 0.05), at, pan=pan, gain=gain, hall=0.35, echo=0.4)


def bass(mix: Mix, at: float, beats: float, note: int, gain: float = 0.25) -> None:
    n = int((beats * mix.beat + 0.8) * SR)
    t = np.arange(n) / SR
    f = hz(note)
    w = np.sin(2 * np.pi * f * t) + 0.5 * np.sin(4 * np.pi * f * t) + 0.5 * lowpass(saw(np.full(n, f)), 420)
    mix.add("bass", w * swell(n, 0.5, 1.0), at, gain=gain, hall=0.06)


def drum(mix: Mix, at: float, gain: float = 0.4, pan: float = 0.0, pitch: float = 52) -> None:
    """A big, distant drum."""
    t = np.arange(int(1.6 * SR)) / SR
    f = pitch * (1 + 1.3 * np.exp(-t * 28))
    w = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 4.2) + 0.7 * lowpass(rnd.standard_normal(len(t)), 1100) * np.exp(-t * 26)
    mix.add("drum", w * np.minimum(1, t / 0.003), at, pan=pan, gain=gain, hall=0.4)


def wind(mix: Mix, at: float, beats: float, gain: float = 0.05) -> None:
    """Solar wind: filtered noise that wanders from side to side."""
    n = int(beats * mix.beat * SR)
    t = np.arange(n) / SR
    env = swell(n, beats * mix.beat * 0.45, beats * mix.beat * 0.45)
    noise = rnd.standard_normal(n)
    w = bandpass(noise, 300, 700) + 0.35 * bandpass(noise, 900, 2400) * (0.5 + 0.5 * np.sin(2 * np.pi * 0.09 * t))
    a = np.pi / 4 + 0.6 * np.sin(2 * np.pi * 0.05 * t)
    mix.add("wind", np.stack([w * env * np.cos(a), w * env * np.sin(a)]), at, gain=gain, hall=0.4)


def rise(mix: Mix, at: float, beats: float, gain: float = 0.05) -> None:
    """Noise that swells into a downbeat."""
    n = int(beats * mix.beat * SR)
    x = np.linspace(0, 1, n)
    noise = rnd.standard_normal(n)
    env = x ** 3 * np.minimum(1, (1 - x) * 60)
    mix.add("rise", (bandpass(noise, 600, 1800) * (1 - x) + bandpass(noise, 1800, 6000) * x) * env, at, gain=gain, hall=0.8)


def tune(play, mix: Mix, at: float, notes: list[tuple[int | None, float]], **kw) -> None:
    for note, beats in notes:
        if note is not None:
            play(mix, at, beats, note, **kw)
        at += beats


# ---- The pieces -------------------------------------------------------------------------

def quiet_reaches() -> np.ndarray:
    """Calm and far from home. D minor, very slow; two four-chord halves of 32 beats."""
    m = Mix(178, beat=60 / 62)
    a = [(38, [57, 60, 64, 65]), (34, [57, 60, 62, 65]), (43, [58, 62, 65, 69]), (45, [57, 62, 64, 67])]
    b = [(41, [57, 60, 65, 67]), (40, [55, 60, 64, 67]), (38, [57, 60, 62, 65]), (34, [58, 62, 65, 69])]
    form = [(a, 0.15), (a, 0.3), (b, 0.5), (a, 0.7), (b, 0.45)]
    at = 0.0
    wind(m, 0, 40, 0.09)
    for part, (chords, bright) in enumerate(form):
        for i, (low, notes) in enumerate(chords):
            t = at + i * 8
            pad(m, t, 8, notes, gain=0.12, bright=bright)
            if part > 0:
                bass(m, t, 7.5, low, gain=0.16 if part in (1, 4) else 0.2)
            if part in (1, 3):
                # Bells picking notes out of the chord, never quite on the beat you expect.
                for beat, k, oct_ in ((0, 3, 12), (1.5, 1, 24), (4, 2, 24), (5.5, 3, 12), (6.5, 0, 24)):
                    bell(m, t + beat, notes[k] + oct_, gain=0.05, pan=(-0.6, 0.5, 0.2, -0.3, 0.7)[k])
            if part == 3:
                choir(m, t, 8, notes[1:], gain=0.075)
        at += 32
    tune(strings, m, 64, [(72, 3), (69, 1), (67, 4), (67, 2), (69, 2), (64, 4), (65, 3), (69, 1), (72, 4), (74, 3), (72, 1), (69, 4)], gain=0.055, tone=1700)
    tune(strings, m, 96, [(69, 6), (72, 2), (74, 4), (69, 4), (70, 3), (69, 1), (67, 4), (64, 4), (69, 4)], gain=0.065, tone=2000)
    tune(strings, m, 96, [(57, 6), (60, 2), (62, 4), (57, 4), (58, 3), (57, 1), (55, 4), (52, 4), (57, 4)], gain=0.05, tone=1200)
    rise(m, 88, 8, 0.05)
    for i, n in enumerate((69, 72, 77, 76)):
        bell(m, 132 + i * 7, n + 12, gain=0.045, pan=(-0.4, 0.4, -0.2, 0.3)[i])
    pad(m, 160, 14, [50, 57, 62, 65, 69], gain=0.12, bright=0.2)
    bass(m, 160, 12, 38, gain=0.16)
    wind(m, 140, 42, 0.07)
    return m.render(4, 9)


def first_light() -> np.ndarray:
    """A new world opening up. A major, with a rolling arpeggio under a broad tune."""
    m = Mix(196, beat=60 / 84)
    verse = [(45, [57, 61, 64, 71]), (42, [57, 61, 64, 66]), (38, [57, 61, 64, 66]), (40, [57, 59, 64, 66])]
    lift = [(38, [57, 61, 62, 66]), (40, [56, 59, 64, 66]), (42, [57, 61, 64, 66]), (45, [57, 61, 64, 69])]
    # Which chord note the arpeggio plays on each sixteenth of two beats.
    figure = [0, 2, 1, 3, 2, 4, 3, 5]
    form = [verse, verse, verse, lift, verse, verse, lift, verse]
    level = [0.35, 0.6, 0.75, 0.8, 0.45, 1.0, 1.0, 0.4]
    first = [(76, 3), (73, 1), (71, 4), (73, 3), (69, 1), (68, 2), (69, 2), (66, 3), (69, 1), (73, 4), (71, 6), (69, 2)]
    high = [(81, 3), (80, 1), (76, 4), (78, 3), (76, 1), (73, 4), (74, 2), (76, 2), (78, 4), (76, 4), (71, 4)]
    lifted = [(78, 3), (76, 1), (73, 4), (76, 3), (73, 1), (71, 4), (73, 2), (76, 2), (78, 2), (80, 2), (81, 8)]
    for part, chords in enumerate(form):
        at = part * 32.0
        for i, (low, notes) in enumerate(chords):
            t = at + i * 8
            pad(m, t, 8, notes, gain=0.1, bright=0.25 + 0.5 * level[part])
            if part > 0:
                bass(m, t, 7.6, low, gain=0.17 * (0.6 + 0.4 * level[part]))
            scale = notes + [notes[0] + 12, notes[1] + 12]
            for s in range(32):
                k = figure[s % 8]
                # Accents every three sixteenths against the beat keep it rolling.
                accent = 1.0 if s % 3 == 0 else 0.62
                pluck(m, t + s * 0.25, scale[k] + 12, gain=0.034 * level[part] * accent, pan=0.65 * np.sin((s + i * 32) * 0.39), bright=0.25 + 0.55 * level[part])
            if part in (3, 5, 6):
                choir(m, t, 8, notes[1:], gain=0.06)
                drum(m, t, gain=0.22, pitch=50)
                drum(m, t + 5, gain=0.1, pan=0.3, pitch=60)
        if part in (3, 5, 6):
            rise(m, at - 6, 6, 0.045)
    tune(strings, m, 64, first, gain=0.05, tone=1800)
    tune(strings, m, 96, lifted, gain=0.058, tone=2100)
    tune(strings, m, 160, high, gain=0.06, tone=2300)
    tune(strings, m, 160, [(n - 12, b) for n, b in high], gain=0.05, tone=1500)
    tune(strings, m, 192, lifted, gain=0.064, tone=2400)
    tune(strings, m, 192, [(n - 12, b) for n, b in lifted], gain=0.055, tone=1600)
    for i, n in enumerate((76, 73, 71, 69)):
        bell(m, 128 + i * 8, n + 12, gain=0.05, pan=(-0.4, 0.4)[i % 2])
        bell(m, 224 + i * 6, n + 12, gain=0.045, pan=(0.4, -0.4)[i % 2])
    # Come to rest on the home chord.
    pad(m, 256, 12, [57, 61, 64, 69, 71], gain=0.1, bright=0.3)
    bass(m, 256, 11, 33, gain=0.17)
    bell(m, 256, 81, gain=0.045)
    return m.render(3, 10)


def long_watch() -> np.ndarray:
    """Fleets massing at the border. C minor, a slow march of low drums under dark voices."""
    m = Mix(182, beat=60 / 68)
    a = [(36, [55, 58, 60, 63]), (32, [55, 56, 60, 63]), (29, [53, 56, 60, 67]), (31, [55, 59, 62, 65])]
    b = [(39, [55, 58, 63, 67]), (38, [53, 58, 62, 65]), (36, [55, 58, 60, 63]), (32, [56, 60, 63, 67])]
    form = [a, a, b, a, b, a]
    drums = [0.0, 0.6, 0.75, 1.0, 1.0, 0.5]
    low_tune = [(48, 4), (51, 2), (50, 2), (48, 6), (46, 2), (44, 3), (46, 1), (48, 4), (47, 4), (50, 4)]
    high_tune = [(67, 4), (70, 2), (68, 2), (65, 6), (62, 2), (63, 3), (65, 1), (67, 4), (72, 4), (70, 2), (67, 2)]
    wind(m, 0, 60, 0.1)
    for part, chords in enumerate(form):
        at = part * 32.0
        for i, (low, notes) in enumerate(chords):
            t = at + i * 8
            pad(m, t, 8, notes, gain=0.11, bright=(0.1, 0.2, 0.45, 0.4, 0.65, 0.2)[part])
            bass(m, t, 7.6, low, gain=0.17)
            if part in (1, 3, 5):
                # A pulse on the root, breathing in and out over the chord.
                for s in range(16):
                    pluck(m, t + s * 0.5, low + 12 + (7 if s % 8 == 5 else 0), gain=0.06 * (0.55 + 0.45 * np.sin(np.pi * s / 15)), pan=(-0.25, 0.25)[s % 2], bright=0.2)
            if drums[part]:
                for beat, g, p, pan in ((0, 0.34, 48, 0), (3, 0.13, 58, -0.4), (4, 0.26, 48, 0), (6.5, 0.12, 62, 0.4), (7, 0.16, 58, -0.3)):
                    drum(m, t + beat, gain=g * drums[part], pan=pan, pitch=p)
            if part in (2, 3, 4):
                choir(m, t, 8, notes[:3], gain=0.075)
        if part in (2, 4):
            rise(m, at - 8, 8, 0.05)
    tune(strings, m, 32, low_tune, gain=0.075, tone=900)
    tune(strings, m, 64, high_tune, gain=0.052, tone=1700)
    tune(strings, m, 96, low_tune, gain=0.08, tone=1100)
    tune(strings, m, 96, [(n + 12, b) for n, b in low_tune], gain=0.05, tone=1500)
    tune(strings, m, 128, high_tune, gain=0.06, tone=2200)
    tune(strings, m, 128, [(n - 12, b) for n, b in high_tune], gain=0.055, tone=1400)
    for i, n in enumerate((72, 75, 74, 71)):
        bell(m, 160 + i * 8, n, gain=0.05, pan=(-0.4, 0.4)[i % 2])
    pad(m, 192, 9, [48, 55, 60, 63], gain=0.12, bright=0.1)
    bass(m, 192, 8, 36, gain=0.15)
    return m.render(4, 8)


TRACKS = {"quiet-reaches": quiet_reaches, "first-light": first_light, "long-watch": long_watch}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name in sys.argv[1:] or TRACKS:
        y = TRACKS[name]()
        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "out.wav"
            wavfile.write(wav, SR, (y.T * 32000).astype(np.int16))
            # Every track equally loud overall, with one gain for the whole piece so it keeps its build-ups.
            report = subprocess.run(["ffmpeg", "-i", str(wav), "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True, check=True).stderr
            loudness = float(report.rsplit("I:", 1)[1].split()[0])
            subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-af", f"volume={LOUDNESS - loudness:.2f}dB", "-ar", str(SR), "-c:a", "libmp3lame", "-q:a", "4", str(OUT / f"{name}.mp3")],
                check=True,
            )
        print(f"{name}: {y.shape[1] / SR:.0f}s, {(OUT / f'{name}.mp3').stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()

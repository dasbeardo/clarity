//! The reverb: input diffusion, then eight delay lines mixed through a
//! Hadamard matrix, each damped and decaying so the whole tail falls 60 dB
//! in `decay` seconds, with the high end dying sooner, as in a real room.

use crate::filter::sane;
use std::f64::consts::PI;

/// A delay line with fractional reads
struct DelayLine {
    buffer: Vec<f32>,
    write: usize,
}

impl DelayLine {
    fn new(max_samples: usize) -> DelayLine {
        DelayLine { buffer: vec![0.0; max_samples + 2], write: 0 }
    }

    #[inline]
    fn push(&mut self, x: f64) {
        self.buffer[self.write] = x as f32;
        self.write += 1;
        if self.write == self.buffer.len() {
            self.write = 0;
        }
    }

    /// The sample written `delay` samples ago (fractional)
    #[inline]
    fn read(&self, delay: f64) -> f64 {
        let size = self.buffer.len();
        let mut pos = self.write as f64 - 1.0 - delay;
        while pos < 0.0 {
            pos += size as f64;
        }
        let i = pos as usize;
        let frac = pos - i as f64;
        let a = self.buffer[i] as f64;
        let b = self.buffer[if i + 1 == size { 0 } else { i + 1 }] as f64;
        a + (b - a) * frac
    }
}

/// A Schroeder allpass: spreads a transient into a dense cloud
struct Allpass {
    line: DelayLine,
    delay: f64,
    gain: f64,
}

impl Allpass {
    fn new(samples: usize, gain: f64) -> Allpass {
        Allpass { line: DelayLine::new(samples), delay: samples as f64, gain }
    }

    #[inline]
    fn tick(&mut self, x: f64) -> f64 {
        let delayed = self.line.read(self.delay - 1.0);
        let v = x + self.gain * delayed;
        self.line.push(v);
        delayed - self.gain * v
    }
}

/// In-place fast Walsh-Hadamard transform of 8 values, energy-preserving
#[inline]
fn hadamard8(v: &mut [f64; 8]) {
    let mut h = 1;
    while h < 8 {
        let mut i = 0;
        while i < 8 {
            for j in i..i + h {
                let a = v[j];
                let b = v[j + h];
                v[j] = a + b;
                v[j + h] = a - b;
            }
            i += h << 1;
        }
        h <<= 1;
    }
    let s = 1.0 / 8f64.sqrt();
    for x in v.iter_mut() {
        *x *= s;
    }
}

// Mutually prime-ish line lengths (ms): no two share an echo
const LINES_MS: [f64; 8] = [31.7, 37.3, 41.9, 47.3, 53.3, 59.9, 67.1, 73.7];
// Six short allpasses a side turn a transient into a dense cloud within a
// few milliseconds; the two sides differ so the room is wide from the start
const DIFFUSER_MS: [[f64; 6]; 2] = [
    [1.13, 1.77, 2.91, 4.53, 7.13, 11.3],
    [1.27, 1.93, 3.17, 4.87, 6.71, 10.9],
];
const DIFFUSION: f64 = 0.6;
const PREDELAY_MS: f64 = 3.0;
// The diffused input is heard directly as the early reflections, so the
// room answers at once instead of after the first trip round the lines
const EARLY_LEVEL: f64 = 0.45;
const LINE_INPUT: f64 = 0.35;

pub struct FdnReverb {
    sample_rate: f64,
    lengths: [f64; 8],
    lines: Vec<DelayLine>,
    damp: [f64; 8],
    gains: [f64; 8],
    damp_coef: f64,
    diffusers: [Vec<Allpass>; 2],
    predelay: [DelayLine; 2],
    predelay_samples: f64,
    phase: f64,
    mod_rate: f64,
    mod_depth: f64,
    decay: f64,
}

impl FdnReverb {
    pub fn new(sample_rate: f64) -> FdnReverb {
        let ms = |m: f64| (m * sample_rate / 1000.0).round() as usize;
        let mut lengths = [0.0; 8];
        for (i, m) in LINES_MS.iter().enumerate() {
            lengths[i] = ms(*m) as f64;
        }
        let side = |s: usize| DIFFUSER_MS[s].iter().map(|m| Allpass::new(ms(*m), DIFFUSION)).collect::<Vec<_>>();
        let pre = ms(PREDELAY_MS);
        let mod_depth = sample_rate * 0.0006; // +-0.6 ms
        // Keep the usual line sizes, but allow the full swing at high rates.
        let margin = (mod_depth.ceil() as usize).max(64);
        let mut r = FdnReverb {
            sample_rate,
            lengths,
            lines: lengths.iter().map(|n| DelayLine::new(*n as usize + margin)).collect(),
            damp: [0.0; 8],
            gains: [0.0; 8],
            damp_coef: 0.3,
            diffusers: [side(0), side(1)],
            predelay: [DelayLine::new(pre + 2), DelayLine::new(pre + 2)],
            predelay_samples: pre as f64,
            phase: 0.0,
            mod_rate: (2.0 * PI * 0.31) / sample_rate,
            mod_depth,
            decay: -1.0,
        };
        r.set_decay(1.5);
        r
    }

    /// Decay time (seconds to fall 60 dB)
    pub fn set_decay(&mut self, seconds: f64) {
        if !seconds.is_finite() {
            return;
        }
        let t = seconds.max(0.05);
        if t == self.decay {
            return;
        }
        self.decay = t;
        for i in 0..8 {
            self.gains[i] = 10f64.powf((-3.0 * self.lengths[i]) / (t * self.sample_rate));
        }
        // Longer rooms are brighter; short ones swallow the top sooner
        let brightness = (0.35 + t / 6.0).min(1.0);
        self.damp_coef = 0.55 - 0.4 * brightness; // one-pole: 0 = open, 1 = shut
    }

    /// One stereo sample in, one stereo sample out
    #[inline]
    pub fn tick(&mut self, in_l: f64, in_r: f64) -> (f64, f64) {
        // Pre-delay, then each side through its own diffusion chain. A bad
        // sample would circle the lines for ever, and the room has no pause
        // in which to clear it: it never gets in
        self.predelay[0].push(sane(in_l));
        self.predelay[1].push(sane(in_r));
        let mut dl = self.predelay[0].read(self.predelay_samples);
        let mut dr = self.predelay[1].read(self.predelay_samples);
        for ap in self.diffusers[0].iter_mut() {
            dl = ap.tick(dl);
        }
        for ap in self.diffusers[1].iter_mut() {
            dr = ap.tick(dr);
        }

        // Read the lines; two of them sway slightly, which keeps the tail
        // from settling into a metallic ring
        self.phase += self.mod_rate;
        if self.phase > 2.0 * PI {
            self.phase -= 2.0 * PI;
        }
        let sway = self.phase.sin() * self.mod_depth;
        let mut v = [0.0f64; 8];
        for i in 0..8 {
            let extra = match i {
                1 => sway,
                6 => -sway,
                _ => 0.0,
            };
            v[i] = self.lines[i].read(self.lengths[i] + extra - 1.0);
        }

        // The two outputs read alternate lines, with alternating signs, so
        // left and right are uncorrelated
        let out_l = (v[0] - v[2] + v[4] - v[6]) * 0.5 + dl * EARLY_LEVEL;
        let out_r = (v[1] - v[3] + v[5] - v[7]) * 0.5 + dr * EARLY_LEVEL;

        hadamard8(&mut v);
        let c = self.damp_coef;
        for i in 0..8 {
            // Damp (one-pole lowpass), decay, and feed the input back in
            self.damp[i] = v[i] * (1.0 - c) + self.damp[i] * c;
            let input = if i & 1 == 1 { dr } else { dl };
            let x = self.damp[i] * self.gains[i] + input * LINE_INPUT;
            self.lines[i].push(x);
        }
        (out_l, out_r)
    }

    /// A block; a missing input is silence, a missing right side copies
    /// the left. Returns the block's peak (|l| + |r|), so the caller can
    /// tell when the room has rung out.
    pub fn process(
        &mut self,
        in_l: Option<&[f32]>,
        in_r: Option<&[f32]>,
        out_l: &mut [f32],
        mut out_r: Option<&mut [f32]>,
        decay: f64,
    ) -> f32 {
        self.set_decay(decay);
        let in_r = in_r.or(in_l);
        let mut peak = 0.0f64;
        for i in 0..out_l.len() {
            let l = in_l.map_or(0.0, |b| b[i] as f64);
            let r = in_r.map_or(0.0, |b| b[i] as f64);
            let (ol, or) = self.tick(l, r);
            out_l[i] = ol as f32;
            if let Some(out) = out_r.as_deref_mut() {
                out[i] = or as f32;
            }
            let a = ol.abs() + or.abs();
            if a > peak {
                peak = a;
            }
        }
        peak as f32
    }
}

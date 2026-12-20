//! The filter: one channel of a state-variable filter in the trapezoidal
//! (zero-delay feedback) form. Its response matches the analog prototype up
//! to the cutoff, and it stays stable however fast the cutoff moves.

use std::f64::consts::PI;

/// tanh, Padé-approximated and clamped: cheap, smooth, odd-symmetric
#[inline]
pub fn soft_clip(x: f64) -> f64 {
    if x > 3.0 {
        return 1.0;
    }
    if x < -3.0 {
        return -1.0;
    }
    let x2 = x * x;
    x * (27.0 + x2) / (27.0 + 9.0 * x2)
}

// Far above any real signal (+120 dB), far below what a 32-bit sample holds
const INPUT_LIMIT: f64 = 1.0e6;

/// What a processor lets in: a sample that is not a number (NaN, infinity)
/// is silence, and one too large to carry is held to a size that is. Sound
/// as it normally is passes untouched.
#[inline]
pub fn sane(x: f64) -> f64 {
    if x.is_finite() {
        x.clamp(-INPUT_LIMIT, INPUT_LIMIT)
    } else {
        0.0
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum Mode {
    Lowpass = 0,
    Highpass = 1,
    Bandpass = 2,
    Notch = 3,
}

impl Mode {
    pub fn from_u32(m: u32) -> Mode {
        match m {
            1 => Mode::Highpass,
            2 => Mode::Bandpass,
            3 => Mode::Notch,
            _ => Mode::Lowpass,
        }
    }
}

/// A filter type's resonance, as the language writes it, to Q. As Web Audio
/// reads it: lowpass and highpass resonance is a peak in dB; bandpass and
/// notch take Q directly.
pub fn resonance_to_q(mode: Mode, resonance: f64) -> f64 {
    let r = resonance.max(0.0001);
    match mode {
        Mode::Lowpass | Mode::Highpass => 10f64.powf(r / 20.0).max(0.5),
        _ => r.max(0.05),
    }
}

// Where the band state starts to round off. Its swing grows with Q, so the
// threshold does too, up to a Q of 5: up to there a full-scale signal passes
// cleanly; beyond it, a screaming resonance rounds off instead of whistling,
// and a hot input bends rather than clips.
const SATURATE: f64 = 8.0;
const SATURATE_MAX_Q: f64 = 5.0;

pub struct SvFilter {
    sample_rate: f64,
    mode: Mode,
    ic1: f64, // band state
    ic2: f64, // low state
    last_f: f64,
    last_r: f64,
    g: f64,
    k: f64,
    a1: f64,
    a2: f64,
    a3: f64,
    limit: f64,
    inv_limit: f64,
}

impl SvFilter {
    pub fn new(sample_rate: f64, mode: Mode) -> SvFilter {
        let mut f = SvFilter {
            sample_rate,
            mode,
            ic1: 0.0,
            ic2: 0.0,
            last_f: -1.0,
            last_r: -1.0,
            g: 0.0,
            k: 1.0,
            a1: 0.0,
            a2: 0.0,
            a3: 0.0,
            limit: SATURATE,
            inv_limit: 1.0 / SATURATE,
        };
        f.tune(20000.0, 0.0);
        f
    }

    pub fn set_mode(&mut self, mode: Mode) {
        if mode != self.mode {
            self.mode = mode;
            // Resonance reads differently per mode: retune on the next sample
            self.last_f = -1.0;
        }
    }

    /// Coefficients for a cutoff (Hz) and the language's resonance
    #[inline]
    pub fn tune(&mut self, frequency: f64, resonance: f64) {
        if frequency == self.last_f && resonance == self.last_r {
            return;
        }
        // A broken control (NaN) keeps the last good tuning
        if !frequency.is_finite() || !resonance.is_finite() {
            return;
        }
        self.last_f = frequency;
        self.last_r = resonance;
        let f = frequency.max(10.0).min(self.sample_rate * 0.47);
        let q = resonance_to_q(self.mode, resonance);
        self.g = (PI * f / self.sample_rate).tan();
        self.k = 1.0 / q;
        self.a1 = 1.0 / (1.0 + self.g * (self.g + self.k));
        self.a2 = self.g * self.a1;
        self.a3 = self.g * self.a2;
        self.limit = SATURATE * q.min(SATURATE_MAX_Q);
        self.inv_limit = 1.0 / self.limit;
    }

    /// One sample through the filter
    #[inline]
    pub fn tick(&mut self, x: f64) -> f64 {
        // One bad sample would otherwise stay in the state for good: every
        // later note would come out as nothing
        let x = sane(x);
        let v3 = x - self.ic2;
        let v1 = self.a1 * self.ic1 + self.a2 * v3;
        let v2 = self.ic2 + self.a2 * self.ic1 + self.a3 * v3;
        // The band state saturates gently: linear at normal levels, it
        // rounds off a ringing resonance or a hot input as analog circuits do
        // (below a tenth of the limit the curve is within 0.3% of a straight
        // line, so the division is skipped: the common case, and the
        // feedback path's slowest step)
        let u = (2.0 * v1 - self.ic1) * self.inv_limit;
        self.ic1 = self.limit * if u.abs() < 0.1 { u } else { soft_clip(u) };
        self.ic2 = 2.0 * v2 - self.ic2;
        match self.mode {
            Mode::Lowpass => v2,
            Mode::Highpass => x - self.k * v1 - v2,
            Mode::Bandpass => self.k * v1, // unity gain at the centre
            Mode::Notch => x - self.k * v1,
        }
    }

    /// A block. `frequency` and `resonance` hold one value for the whole
    /// block, or one per sample.
    pub fn process(&mut self, input: &[f32], output: &mut [f32], frequency: &[f32], resonance: &[f32]) {
        let n = input.len().min(output.len());
        if frequency.len() <= 1 && resonance.len() <= 1 {
            let f = frequency.first().copied().unwrap_or(20000.0) as f64;
            let r = resonance.first().copied().unwrap_or(0.0) as f64;
            self.tune(f, r);
            for i in 0..n {
                output[i] = self.tick(input[i] as f64) as f32;
            }
        } else {
            let at = |v: &[f32], i: usize, default: f32| match v.len() {
                0 => default,
                1 => v[0],
                len => v[i.min(len - 1)],
            } as f64;
            for i in 0..n {
                self.tune(at(frequency, i, 20000.0), at(resonance, i, 0.0));
                output[i] = self.tick(input[i] as f64) as f32;
            }
        }
    }

    pub fn reset(&mut self) {
        self.ic1 = 0.0;
        self.ic2 = 0.0;
    }
}

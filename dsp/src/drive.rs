//! Distortion at four times the sample rate, so heavy settings stay free of
//! aliasing: filter up, shape, filter down.

use crate::filter::sane;
use std::f64::consts::PI;

/// The language's distortion curve (amount 0..100)
#[inline]
pub fn drive_curve(x: f64, amount: f64) -> f64 {
    let k = amount * 4.0;
    ((3.0 + k) * x * 20.0 * (PI / 180.0)) / (PI + k * x.abs())
}

const OVERSAMPLE: usize = 4;
const TAPS: usize = 48;
const PHASE_TAPS: usize = TAPS / OVERSAMPLE;

/// A Blackman-windowed sinc lowpass for 4x resampling, cut just under the
/// original Nyquist, normalised to unity gain
fn lowpass_taps() -> [f64; TAPS] {
    let mut taps = [0.0; TAPS];
    let fc = 0.9 / (2.0 * OVERSAMPLE as f64);
    let mid = (TAPS as f64 - 1.0) / 2.0;
    let last = TAPS as f64 - 1.0;
    let mut sum = 0.0;
    for (i, tap) in taps.iter_mut().enumerate() {
        let t = i as f64 - mid;
        let sinc = if t == 0.0 { 2.0 * fc } else { (2.0 * PI * fc * t).sin() / (PI * t) };
        let fi = i as f64;
        let w = 0.42 - 0.5 * (2.0 * PI * fi / last).cos() + 0.08 * (4.0 * PI * fi / last).cos();
        *tap = sinc * w;
        sum += *tap;
    }
    for tap in taps.iter_mut() {
        *tap /= sum;
    }
    taps
}

/// One channel of the distortion. Upsampling is polyphase: of the
/// zero-stuffed signal, only every fourth sample is not zero, so each
/// high-rate sample needs a quarter of the taps.
pub struct Drive {
    taps: [f64; TAPS],
    low: [f64; PHASE_TAPS], // recent input, newest first
    high: [f64; TAPS],      // recent shaped high-rate samples, ring
    high_pos: usize,
}

impl Default for Drive {
    fn default() -> Self {
        Drive::new()
    }
}

impl Drive {
    pub fn new() -> Drive {
        Drive { taps: lowpass_taps(), low: [0.0; PHASE_TAPS], high: [0.0; TAPS], high_pos: 0 }
    }

    #[inline]
    pub fn tick(&mut self, x: f64, amount: f64) -> f64 {
        // A bad sample or control is silence, not twelve frames of nothing
        let x = sane(x);
        let amount = if amount.is_finite() { amount } else { 0.0 };
        self.low.copy_within(0..PHASE_TAPS - 1, 1);
        self.low[0] = x * OVERSAMPLE as f64;
        for s in 0..OVERSAMPLE {
            // Up: the zero-stuffed signal through the lowpass, phase s
            let mut hi = 0.0;
            for m in 0..PHASE_TAPS {
                hi += self.taps[s + OVERSAMPLE * m] * self.low[m];
            }
            // Shape at the high rate
            self.high_pos = if self.high_pos + 1 == TAPS { 0 } else { self.high_pos + 1 };
            self.high[self.high_pos] = drive_curve(hi, amount);
        }
        // Down: lowpass, keeping one sample in four
        let mut acc = 0.0;
        let mut j = self.high_pos;
        for i in 0..TAPS {
            acc += self.taps[i] * self.high[j];
            j = if j == 0 { TAPS - 1 } else { j - 1 };
        }
        acc
    }

    pub fn process(&mut self, input: &[f32], output: &mut [f32], amount: f64) {
        for (y, x) in output.iter_mut().zip(input) {
            *y = self.tick(*x as f64, amount) as f32;
        }
    }
}

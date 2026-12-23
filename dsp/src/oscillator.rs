//! Band-limited oscillators. The naive waveforms alias badly at high
//! pitches; each jump (saw, square) is smoothed with a polynomial step
//! (PolyBLEP) and each corner (triangle) with its integral (PolyBLAMP), so
//! the aliasing falls far below the wanted harmonics.
//!
//! Phases follow Web Audio's own oscillators, so a layered sound keeps its
//! shape: every wave starts at zero and rises, like a sine.

use std::f64::consts::PI;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum Wave {
    Sine = 0,
    Square = 1,
    Sawtooth = 2,
    Triangle = 3,
    /// High for `duty` of each cycle, low for the rest (0.5: a square)
    Pulse = 4,
}

impl Wave {
    pub fn from_u32(w: u32) -> Wave {
        match w {
            1 => Wave::Square,
            2 => Wave::Sawtooth,
            3 => Wave::Triangle,
            4 => Wave::Pulse,
            _ => Wave::Sine,
        }
    }
}

/// The phase is already in [0, 1). Fold by symmetry into a quarter
/// cycle before converting to radians. The odd Taylor series through
/// x^19 has truncation error at most (pi/2)^21 / 21! < 3e-16.
#[inline]
fn sine(p: f64) -> f64 {
    let quarter = if p <= 0.25 { p } else if p < 0.75 { 0.5 - p } else { p - 1.0 };
    let x = 2.0 * PI * quarter;
    let z = -x * x;
    let q = 1.0 / 121_645_100_408_832_000.0; // 1 / 19!
    let q = 1.0 / 355_687_428_096_000.0 + z * q;
    let q = 1.0 / 1_307_674_368_000.0 + z * q;
    let q = 1.0 / 6_227_020_800.0 + z * q;
    let q = 1.0 / 39_916_800.0 + z * q;
    let q = 1.0 / 362_880.0 + z * q;
    let q = 1.0 / 5_040.0 + z * q;
    let q = 1.0 / 120.0 + z * q;
    let q = 1.0 / 6.0 + z * q;
    x * (1.0 + z * q)
}

/// The correction for a unit jump at phase 0, for `t` in [0, 1)
#[inline]
fn blep(t: f64, dt: f64) -> f64 {
    if t < dt {
        let x = t / dt;
        x + x - x * x - 1.0
    } else if t > 1.0 - dt {
        let x = (t - 1.0) / dt;
        x * x + x + x + 1.0
    } else {
        0.0
    }
}

/// The correction for a unit change of slope at phase 0 (the integral of
/// `blep`, in samples)
#[inline]
fn blamp(t: f64, dt: f64) -> f64 {
    if t < dt {
        let x = t / dt - 1.0;
        -x * x * x / 3.0
    } else if t > 1.0 - dt {
        let x = (t - 1.0) / dt + 1.0;
        x * x * x / 3.0
    } else {
        0.0
    }
}

// The browser scales its square and sawtooth so their Gibbs overshoot peaks
// at 1, which leaves them 1/1.179 as loud as the plain waves; these match
// it, so a sound is as loud on either engine. (1.179 is the Wilbraham-Gibbs
// overshoot: (2/pi) Si(pi).)
const GIBBS: f64 = 1.178_979_744;

#[inline]
fn wrap(p: f64) -> f64 {
    p - p.floor()
}

/// Use the existing two-sample step up to START cycles per sample.
/// Crossfade to a four-sample step by FULL. Cache only pitch-dependent
/// coefficients. Pulse width can still change between any two samples.
#[derive(Clone, Copy, Default)]
struct UpperEdge {
    step: f64, // signed cycles per sample, also retained for ordinary waves
    reciprocal: f64,
    curvature: f32,
    blend: f32,
}

impl UpperEdge {
    const START: f64 = 1.0 / 22.0;
    const FULL: f64 = 1.0 / 16.0;

    fn tune(&mut self, step: f64) {
        if self.step == step {
            return;
        }
        self.step = step;
        let dt = step.abs();
        if dt > Self::START && dt < 0.5 {
            self.reciprocal = 1.0 / dt;
            // Match the original fundamental. Approximate
            // ((pi*dt / sin(pi*dt))^2 - 1) / z for z = (pi*dt)^2.
            let z = PI * PI * dt * dt;
            self.curvature = (1.0 / 3.0 + z * (1.0 / 15.0 + z * (0.0108195 + z * (0.00106791 + z * 0.00040296)))) as f32;
            let t = ((dt - Self::START) / (Self::FULL - Self::START)).min(1.0);
            self.blend = (t * t * (3.0 - 2.0 * t)) as f32;
        }
    }

    // Integral of a cubic B-spline with a second-derivative correction,
    // blended with the original quadratic. x is distance in samples.
    #[inline(always)]
    fn side(&self, x: f64) -> f64 {
        let k = self.curvature as f64;
        let w = self.blend as f64;
        if x < 1.0 {
            let a = 2.0 + w * (k - 2.0 / 3.0);
            let b = -1.0 + w * (1.0 - 0.75 * k);
            -1.0 + x * (a + x * (b + x * w * (-2.0 / 3.0 + x * 0.25)))
        } else {
            let u = (2.0 - x) * (2.0 - x);
            w * u * (0.25 * k - u / 12.0)
        }
    }

    #[inline(always)]
    fn at(&self, t: f64) -> f64 {
        let offset = t - (t + 0.5).floor();
        let distance = offset.abs();
        let radius = 2.0 * self.step.abs();
        if distance >= radius {
            return 0.0;
        }
        let mut y = self.side(distance * self.reciprocal);
        // Above a quarter cycle per sample, adjacent periods can overlap.
        if 1.0 - distance < radius {
            y -= self.side((1.0 - distance) * self.reciprocal);
        }
        y * 1.0f64.copysign(offset)
    }
}

/// Temporary state for one unison copy during a control span.
/// The standalone single-sample oscillator keeps this between calls.
#[derive(Default)]
struct OscillatorState {
    position: f64,
    edge: UpperEdge,
}

impl OscillatorState {
    #[inline]
    fn set_step(&mut self, step: f64) {
        self.edge.tune(step);
    }

    #[inline(always)]
    fn tick(&mut self, wave: Wave, duty: f64) -> f64 {
        let step = self.edge.step;
        let p = self.position;
        // Above Nyquist nothing can be heard but aliases: stay silent there
        let dt = step.abs();
        let y = if dt >= 0.5 {
            0.0
        } else if dt > UpperEdge::START && matches!(wave, Wave::Square | Wave::Pulse | Wave::Sawtooth) {
            if wave == Wave::Sawtooth {
                let t = wrap(p + 0.5);
                (2.0 * t - 1.0 - self.edge.at(t)) / GIBBS
            } else {
                let d = if wave == Wave::Pulse { duty } else { 0.5 };
                let naive = if p < d { 1.0 } else { -1.0 };
                (naive - (2.0 * d - 1.0) + self.edge.at(p) - self.edge.at(p - d)) / GIBBS
            }
        } else {
            match wave {
                Wave::Sine => sine(p),
                Wave::Sawtooth => {
                    // Rises from 0, falls from +1 to -1 half way through
                    let t = wrap(p + 0.5);
                    (2.0 * t - 1.0 - blep(t, dt)) / GIBBS
                }
                Wave::Square => {
                    let naive = if p < 0.5 { 1.0 } else { -1.0 };
                    (naive + blep(p, dt) - blep(wrap(p + 0.5), dt)) / GIBBS
                }
                Wave::Pulse => {
                    // Up at 0, down at duty; without its DC, as a browser
                    // PeriodicWave plays it, and scaled as the square is
                    let d = duty;
                    let naive = if p < d { 1.0 } else { -1.0 };
                    (naive - (2.0 * d - 1.0) + blep(p, dt) - blep(wrap(p - d), dt)) / GIBBS
                }
                Wave::Triangle => {
                    // Peak at a quarter, trough at three quarters; the slope
                    // turns by 8 per cycle at each corner; blamp is scaled for a turn of 2 per sample
                    let naive = 1.0 - 4.0 * (wrap(p + 0.25) - 0.5).abs();
                    naive - 4.0 * dt * blamp(wrap(p - 0.25), dt) + 4.0 * dt * blamp(wrap(p - 0.75), dt)
                }
            }
        };
        self.position = wrap(p + step);
        y
    }
}

/// Pitch, wave and duty are constant through the next control or event
/// boundary. Only the phase needs to survive to the next span.
pub(crate) fn add_wave(
    position: &mut f64,
    wave: Wave,
    duty: f64,
    step: f64,
    pan: (f64, f64),
    out: &mut [(f64, f64)],
) {
    let mut state = OscillatorState { position: *position, edge: UpperEdge::default() };
    state.set_step(step);
    for (l, r) in out {
        let x = state.tick(wave, duty);
        *l += x * pan.0;
        *r += x * pan.1;
    }
    *position = state.position;
}

pub struct Oscillator {
    state: OscillatorState,
    sample_rate: f64,
    wave: Wave,
    duty: f64,
}

impl Oscillator {
    pub fn new(sample_rate: f64, wave: Wave) -> Oscillator {
        Oscillator { state: OscillatorState::default(), sample_rate, wave, duty: 0.5 }
    }

    pub fn reset(&mut self) {
        self.state.position = 0.0;
    }

    pub fn set_wave(&mut self, wave: Wave) {
        self.wave = wave;
    }

    /// A pulse's width, as a fraction of the cycle
    pub fn set_duty(&mut self, duty: f64) {
        self.duty = duty.clamp(0.01, 0.99);
    }

    /// One sample at `frequency` Hz
    #[inline]
    pub fn tick(&mut self, frequency: f64) -> f64 {
        self.state.set_step(frequency / self.sample_rate);
        self.state.tick(self.wave, self.duty)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f64 = 48000.0;

    /// Web Audio's band-limited wave at phase p: its Fourier series, every
    /// harmonic below Nyquist
    fn ideal(wave: Wave, p: f64, f: f64) -> f64 {
        let mut y = 0.0;
        let mut k = 1.0;
        while k * f < SR / 2.0 {
            let s = (2.0 * PI * k * p).sin();
            y += match wave {
                Wave::Sine => if k == 1.0 { s } else { 0.0 },
                Wave::Sawtooth => 2.0 * (if (k as i64) % 2 == 1 { 1.0 } else { -1.0 }) / (k * PI) * s / GIBBS,
                Wave::Square | Wave::Pulse => if (k as i64) % 2 == 1 { 4.0 / (k * PI) * s / GIBBS } else { 0.0 },
                Wave::Triangle => 8.0 * (k * PI / 2.0).sin() / (PI * k).powi(2) * s,
            };
            k += 1.0;
        }
        y
    }

    /// RMS difference from the ideal over a second, and the ideal's RMS
    fn error(wave: Wave, f: f64) -> (f64, f64) {
        let mut osc = Oscillator::new(SR, wave);
        let (mut err, mut sig) = (0.0, 0.0);
        let n = 4800;
        for i in 0..n {
            let y = osc.tick(f);
            let want = ideal(wave, wrap(i as f64 * f / SR), f);
            err += (y - want).powi(2);
            sig += want.powi(2);
        }
        ((err / n as f64).sqrt(), (sig / n as f64).sqrt())
    }

    #[test]
    fn sine_tracks_the_reference_across_quadrants_and_wraps() {
        for i in 0..=65536 {
            let phase = i as f64 / 65536.0;
            let error = sine(phase) - (2.0 * PI * phase).sin();
            assert!(error.abs() < 2e-15, "phase {phase}: {error}");
        }
        let mut osc = Oscillator::new(SR, Wave::Sine);
        let mut phase = 0.0;
        for hz in [440.0, -10123.4, 0.0, 23999.0, -5.0] {
            for _ in 0..4096 {
                let reference = (2.0 * PI * phase).sin();
                assert!((osc.tick(hz) - reference).abs() < 2e-15);
                phase = wrap(phase + hz / SR);
            }
        }
    }

    #[test]
    fn matches_web_audio_shape_and_phase_at_a_low_note() {
        for wave in [Wave::Sine, Wave::Sawtooth, Wave::Square, Wave::Triangle] {
            let (err, sig) = error(wave, 110.0);
            // Gibbs ripple in the ideal saw and square is the main difference
            assert!(err / sig < 0.12, "{:?}: {}", wave, err / sig);
        }
    }

    /// Power at one frequency (a DFT bin)
    fn power(signal: &[f64], f: f64) -> f64 {
        let (mut re, mut im) = (0.0, 0.0);
        for (i, y) in signal.iter().enumerate() {
            let w = 2.0 * PI * f * i as f64 / SR;
            re += y * w.cos();
            im -= y * w.sin();
        }
        (re * re + im * im) / (signal.len() as f64).powi(2)
    }

    /// Total power at the frequencies harmonics above Nyquist fold back to
    fn alias_power(signal: &[f64], f: f64) -> f64 {
        let mut total = 0.0;
        for k in 1..80 {
            let h = k as f64 * f;
            if h < SR / 2.0 {
                continue;
            }
            let mut a = h % SR;
            if a > SR / 2.0 {
                a = SR - a;
            }
            total += power(signal, a);
        }
        total
    }

    #[test]
    fn aliases_far_less_than_the_plain_wave_at_a_high_note() {
        let f = 3520.0;
        // A whole number of cycles, so every bin is clean: 0.25 s
        let n = 12000;
        for wave in [Wave::Sawtooth, Wave::Square, Wave::Triangle] {
            let mut osc = Oscillator::new(SR, wave);
            let band: Vec<f64> = (0..n).map(|_| osc.tick(f)).collect();
            let naive: Vec<f64> = (0..n)
                .map(|i| {
                    let p = wrap(i as f64 * f / SR);
                    match wave {
                        Wave::Sawtooth => (2.0 * wrap(p + 0.5) - 1.0) / GIBBS,
                        Wave::Square => (if p < 0.5 { 1.0 } else { -1.0 }) / GIBBS,
                        _ => 1.0 - 4.0 * (wrap(p + 0.25) - 0.5).abs(),
                    }
                })
                .collect();
            let (ab, an) = (alias_power(&band, f), alias_power(&naive, f));
            // ...while the fundamental is kept
            assert!((power(&band, f) / power(&naive, f) - 1.0).abs() < 0.05, "{:?} fundamental", wave);
            assert!(ab < an / 4.0, "{:?}: aliasing {} vs plain {}", wave, ab, an);
        }
    }

    #[test]
    fn a_half_width_pulse_is_the_square() {
        let mut pulse = Oscillator::new(SR, Wave::Pulse);
        let mut square = Oscillator::new(SR, Wave::Square);
        for _ in 0..4800 {
            assert!((pulse.tick(220.0) - square.tick(220.0)).abs() < 1e-9);
        }
    }

    #[test]
    fn a_narrow_pulse_has_no_dc_and_its_width() {
        let mut osc = Oscillator::new(SR, Wave::Pulse);
        osc.set_duty(0.2);
        // 0.2 s of 100 Hz: twenty whole cycles
        let n = 9600;
        let samples: Vec<f64> = (0..n).map(|_| osc.tick(100.0)).collect();
        let mean: f64 = samples.iter().sum::<f64>() / n as f64;
        assert!(mean.abs() < 1e-3, "dc {}", mean);
        let high = samples.iter().filter(|&&y| y > 0.0).count() as f64 / n as f64;
        assert!((high - 0.2).abs() < 0.01, "high {}", high);
    }

    #[test]
    fn upper_edges_keep_the_fundamental_and_reduce_the_9269_hz_fold() {
        let hz = 3521.0;
        for wave in [Wave::Sawtooth, Wave::Square, Wave::Pulse] {
            let mut osc = Oscillator::new(SR, wave);
            let duty = if wave == Wave::Pulse { 0.23 } else { 0.5 };
            osc.set_duty(duty);
            let mut old = Vec::new();
            let mut new = Vec::new();
            for _ in 0..48000 {
                let p = osc.state.position;
                let dt = hz / SR;
                let reference = if wave == Wave::Sawtooth {
                    let t = wrap(p + 0.5);
                    2.0 * t - 1.0 - blep(t, dt)
                } else {
                    let level = if p < duty { 1.0 } else { -1.0 };
                    level - (2.0 * duty - 1.0) + blep(p, dt) - blep(wrap(p - duty), dt)
                };
                old.push(reference / GIBBS);
                new.push(osc.tick(hz));
            }
            let change = 10.0 * (power(&new, hz) / power(&old, hz)).log10();
            assert!(change.abs() < 0.001);
            let fold = SR - 11.0 * hz;
            assert!(power(&new, fold) < 0.04 * power(&old, fold));
        }
    }

    #[test]
    fn overlapping_edges_and_crossover_are_continuous() {
        // Approach from either side at the same phase, including negative
        // frequency, a very narrow pulse and the two-period overlap.
        for wave in [Wave::Sawtooth, Wave::Square, Wave::Pulse] {
            for dt in [UpperEdge::START, UpperEdge::FULL, 0.25, 0.49] {
                let mut osc = Oscillator::new(SR, wave);
                osc.set_duty(0.01);
                for i in 0..1024 {
                    let p = i as f64 / 1024.0;
                    osc.state.position = p;
                    let lo = osc.tick((dt - 1e-9) * SR);
                    osc.state.position = p;
                    let hi = osc.tick(-(dt + 1e-9) * SR);
                    assert!((hi - lo).abs() < 1e-6);
                }
            }
        }
        let mut pulse = Oscillator::new(SR, Wave::Pulse);
        let mut square = Oscillator::new(SR, Wave::Square);
        for i in 0..12000 {
            let hz = 2.0 * i as f64;
            assert!((pulse.tick(hz) - square.tick(hz)).abs() < 1e-9);
        }
    }

    #[test]
    fn silent_above_nyquist() {
        let mut osc = Oscillator::new(SR, Wave::Sawtooth);
        assert_eq!(osc.tick(30000.0), 0.0);
    }
}

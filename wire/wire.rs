//! Wire, a plucked-string voice for Clarity. Each strike excites a pair of
//! strings and a short body response. The player can change damping, bring
//! in the second string or bend both strings without restarting the note.
//!
//! One Wasm instance per audio thread. The host owns the 32 slot numbers.
//! Each call reads and writes only that slot. Nothing allocates on a strike
//! or during rendering. All time constants are in seconds.
use std::{
    cell::RefCell,
    f64::consts::{PI, TAU},
};

const SLOTS: usize = 32;
const BLOCK: usize = 128;
const MODES: usize = 32;
const LEVEL: f64 = 0.26;

// A decaying complex oscillator. Replacing its rotation preserves phase
// and stored energy. Skip inaudible oscillators before reaching denormals.
#[derive(Clone, Copy, Default)]
struct Mode {
    x: f64,
    y: f64,
    cos: f64,
    sin: f64,
    omega: f64,
    loss: f64,
    audible: f64,
    target: f64,
}

impl Mode {
    fn new(omega: f64, amplitude: f64, phase: f64, loss: f64) -> Self {
        let (sin, cos) = phase.sin_cos();
        Self {
            x: amplitude * cos,
            y: amplitude * sin,
            omega,
            loss,
            ..Self::default()
        }
    }

    fn set(&mut self, ratio: f64, decay: f64, initial: bool) {
        let angle = self.omega * ratio;
        // Ease bent harmonics out before Nyquist. Keep advancing their
        // phase so bending back down need not excite them again.
        self.target = ((0.48 - angle / TAU) / 0.04).clamp(0., 1.);
        if initial {
            self.audible = self.target;
        }
        let pole = (-decay).exp();
        let (sin, cos) = angle.min(0.48 * TAU).sin_cos();
        self.cos = cos * pole;
        self.sin = sin * pole;
    }

    fn add(&mut self, out: &mut [f64]) {
        if self.x * self.x + self.y * self.y < 1e-20 {
            return;
        }
        let mut gain = self.audible;
        let delta = (self.target - gain) / out.len() as f64;
        for sample in out {
            let x = self.x * self.cos - self.y * self.sin;
            self.y = self.y * self.cos + self.x * self.sin;
            self.x = x;
            *sample += self.y * gain;
            gain += delta;
        }
        self.audible = self.target;
    }
}

#[derive(Clone, Copy, Default)]
struct StringBank {
    modes: [Mode; MODES],
    count: usize,
    decay_scale: f64,
    loss: f64,
}

impl StringBank {
    fn pluck(rate: f64, hz: f64, at: f64, edge: f64, seed: f64) -> Self {
        // The fundamental stays in tune as the string grows stiffer.
        let stiffness = (0.000012 + 0.00052 * edge.powi(4)) * (hz / 330.).sqrt();
        let slope = 1.92 - 0.94 * edge;
        let mut bank = Self {
            decay_scale: (hz / 330.).powf(0.18) / rate,
            loss: 0.43 - 0.28 * edge,
            ..Self::default()
        };
        let mut energy = 0.;
        for (i, mode) in bank.modes.iter_mut().enumerate() {
            let n = (i + 1) as f64;
            let freq = hz * n * ((1. + stiffness * n * n) / (1. + stiffness)).sqrt();
            if freq >= rate * 0.44 {
                break;
            }
            // Plucking at a node misses that mode. The pickup samples
            // another position along the string.
            let pluck = (PI * n * at).sin() / (PI * at).sin();
            let pickup = 0.58 + 0.42 * (PI * n * 0.21).sin().abs();
            let amp = pluck * pickup / n.powf(slope) * (-(freq - hz) / (900. + 8700. * edge)).exp();
            let phase = 0.08 * (seed * n * 2.3).sin() + n * 0.022;
            *mode = Mode::new(TAU * freq / rate, amp, phase, (n - 1.).powf(1.32));
            bank.count += 1;
            energy += amp * amp;
        }
        let norm = 0.62 / energy.max(0.01).sqrt();
        for mode in &mut bank.modes[..bank.count] {
            mode.x *= norm;
            mode.y *= norm;
        }
        bank
    }

    fn tune(&mut self, ratio: f64, damp: f64, initial: bool) {
        let decay = self.decay_scale / (0.047 + 1.85 * (1. - damp).powf(2.3));
        let loss = self.loss + 0.5 * damp;
        for mode in &mut self.modes[..self.count] {
            mode.set(ratio, decay * (1. + loss * mode.loss), initial);
        }
    }

    fn add(&mut self, out: &mut [f64]) {
        for mode in &mut self.modes[..self.count] {
            mode.add(out);
        }
    }
}

#[derive(Clone, Copy, Default)]
struct Voice {
    main: StringBank,
    twin: StringBank,
    body: [Mode; 3],
    delay: usize,
    rate: f64,
    damp: f64,
    pair: f64,
    spread: f64,
    center: f64,
    bend: f64,
    follow: f64,
    gain: f64,
    attack: f64,
    rise: f64,
    release: f64,
    noise: u32,
    noise_gain: f64,
    noise_loss: f64,
    noise_state: f64,
}

fn control(v: f64) -> f64 {
    (v / 100.).clamp(0., 1.)
}

fn spread(pair: f64, variation: f64) -> f64 {
    2.0f64.powf(pair * (3. + 7. * pair) * variation / 2400.)
}

impl Voice {
    fn new(
        rate: f64,
        midi: f64,
        velocity: f64,
        point: f64,
        hardness: f64,
        damp: f64,
        pair: f64,
        seed: u32,
    ) -> Self {
        let rate = rate.clamp(8000., 192000.);
        let hz = 440. * 2.0f64.powf((midi.clamp(0., 127.) - 69.) / 12.);
        let v = velocity.clamp(0., 1.);
        let strike = (seed as f64 * 0.1234517).sin();
        let edge = (control(hardness) * 0.78 + 0.42 * v - 0.16 + 0.024 * strike).clamp(0., 1.);
        let at = 0.046 + 0.422 * control(point) + 0.005 * strike;
        let pair = control(pair);
        let variation = 1. + 0.08 * strike;
        let center = spread(pair, variation);
        let a = 0.048 + 0.029 * edge;
        let body = |hz, amp, decay, phase| {
            let mut mode = Mode::new(TAU * hz / rate, amp, phase, 0.);
            mode.set(1., 1. / (rate * decay), true);
            mode
        };
        Self {
            main: StringBank::pluck(rate, hz / center, at, edge, strike),
            twin: StringBank::pluck(rate, hz * center, at * 0.912, edge, strike + 1.),
            body: [
                body(112., a * 0.46, 0.030, 0.),
                body(218., a, 0.020, 0.),
                body(503., a * 0.52, 0.014, 0.4),
            ],
            delay: (rate * (0.0014 + 0.004 * pair)) as usize,
            rate,
            damp: control(damp),
            pair,
            spread: variation,
            center,
            bend: 0.,
            follow: 1. - (-1. / (rate * 0.012)).exp(),
            gain: LEVEL * v.powf(1.32),
            attack: 1.,
            rise: (-1. / (rate * (0.00045 + 0.0026 * (1. - edge)))).exp(),
            release: 0.,
            noise: seed | 1,
            noise_gain: 0.058 + 0.135 * edge,
            noise_loss: (-1. / (rate * (0.0036 + 0.002 * edge))).exp(),
            noise_state: 0.,
        }
    }

    fn render(
        &mut self,
        out: &mut [f32; BLOCK * 2],
        frames: usize,
        held: bool,
        cents: f64,
        damp: f64,
        pair: f64,
    ) {
        if self.gain < 1e-9 {
            out.fill(0.);
            return;
        }
        let initial = self.release == 0.;
        let pair = control(pair);
        let damp = control(damp);
        let cents = cents.clamp(-4800., 4800.);
        // Clarity already smooths pitch bend. Follow the two continuous
        // controls over 12 ms, updating poles only while controls move.
        if initial || self.bend != cents || self.damp != damp || self.pair != pair {
            if (pair - self.pair).abs() < 1e-6 {
                self.pair = pair;
            }
            if (damp - self.damp).abs() < 1e-6 {
                self.damp = damp;
            } else {
                self.damp += (damp - self.damp) * (1. - (1. - self.follow).powi(frames as i32));
            }
            self.bend = cents;
            let bend = 2.0f64.powf(cents / 1200.);
            let width = spread(self.pair, self.spread) / self.center;
            self.main.tune(bend / width, self.damp, initial);
            self.twin.tune(bend * width, self.damp, initial);
            self.release = (-1. / (self.rate * (0.022 + 0.215 * (1. - self.damp).powi(2)))).exp();
        }

        let mut main = [0.; BLOCK];
        let mut twin = [0.; BLOCK];
        let mut body = [0.; BLOCK];
        self.main.add(&mut main[..frames]);
        // Keep the second string in motion at zero width. Opening Pair
        // brings in the same aging note, without a fresh attack.
        if self.delay < frames {
            self.twin.add(&mut twin[self.delay..frames]);
        }
        self.delay = self.delay.saturating_sub(frames);
        for mode in &mut self.body {
            mode.add(&mut body[..frames]);
        }
        for i in 0..frames {
            if self.noise_gain > 1e-10 {
                self.noise ^= self.noise << 13;
                self.noise ^= self.noise >> 17;
                self.noise ^= self.noise << 5;
                let white = self.noise as f64 / 2147483648. - 1.;
                self.noise_state += 0.36 * (white - self.noise_state);
                body[i] += self.noise_state * self.noise_gain;
                self.noise_gain *= self.noise_loss;
            }
            self.pair += (pair - self.pair) * self.follow;
            if self.attack > 1e-10 {
                self.attack *= self.rise;
            }
            if !held {
                self.gain *= self.release;
            }
            let gain = self.gain * (1. - self.attack) / (1. + 0.62 * self.pair);
            let x = main[i];
            let y = self.pair * twin[i];
            out[i] = (gain * (body[i] + x * (1. + 0.31 * self.pair) + y * 0.69)) as f32;
            out[BLOCK + i] = (gain * (body[i] + x * (1. - 0.31 * self.pair) + y * 1.31)) as f32;
        }
    }
}

thread_local! {
    static POOL: RefCell<[Option<Voice>; SLOTS]> = const { RefCell::new([None; SLOTS]) };
    static OUTPUT: RefCell<[f32; BLOCK * 2]> = const { RefCell::new([0.; BLOCK * 2]) };
}

/// Start or replace one slot. Velocity is 0–1. All four controls are 0–100.
#[no_mangle]
pub extern "C" fn strike(
    slot: usize,
    rate: f64,
    midi: f64,
    velocity: f64,
    point: f64,
    hardness: f64,
    damp: f64,
    pair: f64,
    seed: u32,
) {
    POOL.with_borrow_mut(|pool| {
        if let Some(v) = pool.get_mut(slot) {
            *v = Some(Voice::new(
                rate, midi, velocity, point, hardness, damp, pair, seed,
            ));
        }
    });
}

/// Split at gate boundaries in the host. Copy the output before the next
/// call. Right channel starts 128 floats after left even for short blocks.
#[no_mangle]
pub extern "C" fn render(
    slot: usize,
    frames: usize,
    held: u32,
    cents: f64,
    damp: f64,
    pair: f64,
) -> *const f32 {
    if slot >= SLOTS || frames == 0 || frames > BLOCK {
        return std::ptr::null();
    }
    POOL.with_borrow_mut(|pool| {
        OUTPUT.with_borrow_mut(|out| {
            if let Some(voice) = &mut pool[slot] {
                voice.render(out, frames, held != 0, cents, damp, pair);
            } else {
                out.fill(0.);
            }
            out.as_ptr()
        })
    })
}

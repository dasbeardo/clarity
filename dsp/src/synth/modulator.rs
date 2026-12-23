//! The moving parts every voice owns: envelopes, lfo shapes, smooth noise

/// An lfo's shape at `phase` (cycles), as modulation.js lfoShape draws it
#[inline]
pub fn lfo_shape(wave: u32, phase: f64) -> f64 {
    let p = phase - phase.floor();
    match wave {
        1 => {
            if p < 0.5 {
                1.0
            } else {
                -1.0
            }
        }
        2 => {
            let q = p + 0.5;
            2.0 * (q - q.floor()) - 1.0
        }
        3 => {
            let q = p + 0.25;
            1.0 - 4.0 * ((q - q.floor()) - 0.5).abs()
        }
        _ => (2.0 * std::f64::consts::PI * p).sin(),
    }
}

/// xorshift64*: cheap, repeatable randomness that never allocates
#[derive(Clone, Copy, Debug)]
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Rng {
        Rng(seed.max(1))
    }
    /// 0..1
    #[inline]
    pub fn next(&mut self) -> f64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        (x.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Stage {
    Idle,
    Attack,
    Decay,
    Sustain,
    Release,
    Done,
}

/// Linear attack, decay and release, as envelopes.js schedules them: each
/// stage at least 3 ms, release from wherever the envelope is
#[derive(Clone, Copy, Debug)]
pub struct Envelope {
    pub stage: Stage,
    value: f64,
    pos: f64,
    attack: f64, // samples
    decay: f64,
    sustain: f64,
    release: f64,
    from: f64,
}

const MIN_STAGE: f64 = 0.003;

impl Envelope {
    pub fn idle() -> Envelope {
        Envelope { stage: Stage::Idle, value: 0.0, pos: 0.0, attack: 1.0, decay: 1.0, sustain: 0.0, release: 1.0, from: 0.0 }
    }

    pub fn start(&mut self, sample_rate: f64, attack: f64, decay: f64, sustain: f64, release: f64) {
        self.attack = attack.max(MIN_STAGE) * sample_rate;
        self.decay = decay.max(MIN_STAGE) * sample_rate;
        self.sustain = sustain;
        self.release = release.max(MIN_STAGE) * sample_rate;
        self.stage = Stage::Attack;
        self.pos = 0.0;
        self.value = 0.0;
    }

    /// Let go: ramp from the value now to zero over the release time
    pub fn release(&mut self) {
        if matches!(self.stage, Stage::Idle | Stage::Done | Stage::Release) {
            return;
        }
        self.from = self.value;
        self.stage = Stage::Release;
        self.pos = 0.0;
    }

    /// Let go, taking no longer than `max_samples` (arpeggio tails when
    /// voices run short; voice.js release's maxRelease)
    pub fn release_within(&mut self, max_samples: f64) {
        if max_samples.is_finite() {
            self.release = self.release.min(max_samples.max(1.0));
        }
        self.release();
    }

    pub fn finished(&self) -> bool {
        matches!(self.stage, Stage::Done | Stage::Idle)
    }

    /// An oscillator's ADSR cannot be edited during a note. Test both the
    /// stage and the last value: tick can enter Sustain or Done while still
    /// returning a nonzero sample, and release starts at that last value.
    #[inline]
    pub fn silent_until_restart(&self) -> bool {
        self.value == 0.0 && match self.stage {
            Stage::Sustain => self.sustain == 0.0,
            Stage::Release => self.from == 0.0,
            Stage::Done | Stage::Idle => true,
            Stage::Attack | Stage::Decay => false,
        }
    }

    pub fn value(&self) -> f64 {
        self.value
    }

    /// The value at this sample, then one sample on
    #[inline]
    pub fn tick(&mut self) -> f64 {
        self.value = match self.stage {
            Stage::Idle | Stage::Done => 0.0,
            Stage::Attack => self.pos / self.attack,
            Stage::Decay => 1.0 + (self.sustain - 1.0) * (self.pos / self.decay),
            Stage::Sustain => self.sustain,
            Stage::Release => self.from * (1.0 - self.pos / self.release),
        };
        self.pos += 1.0;
        match self.stage {
            Stage::Attack if self.pos >= self.attack => {
                self.stage = Stage::Decay;
                self.pos -= self.attack;
            }
            Stage::Decay if self.pos >= self.decay => {
                self.stage = Stage::Sustain;
            }
            Stage::Release if self.pos >= self.release => {
                self.stage = Stage::Done;
            }
            _ => {}
        }
        self.value
    }

    /// `n` samples on; the value at the last
    pub fn advance(&mut self, n: usize) -> f64 {
        for _ in 0..n {
            self.tick();
        }
        self.value
    }
}

/// Smooth random -1..1: a random point four times a cycle of `rate`,
/// glided between with a smoothstep, as noise.js draws its buffer
#[derive(Clone, Copy, Debug)]
pub struct SmoothNoise {
    pos: f64,
    a: f64,
    b: f64,
}

impl SmoothNoise {
    pub fn new(rng: &mut Rng) -> SmoothNoise {
        SmoothNoise { pos: rng.next(), a: rng.next() * 2.0 - 1.0, b: rng.next() * 2.0 - 1.0 }
    }

    /// Move on `seconds` at `rate` Hz; the value there
    pub fn advance(&mut self, rate: f64, seconds: f64, rng: &mut Rng) -> f64 {
        self.pos += rate.max(0.01) * 4.0 * seconds;
        while self.pos >= 1.0 {
            self.pos -= 1.0;
            self.a = self.b;
            self.b = rng.next() * 2.0 - 1.0;
        }
        let t = self.pos;
        let s = t * t * (3.0 - 2.0 * t);
        self.a + (self.b - self.a) * s
    }
}

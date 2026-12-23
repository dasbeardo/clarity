//! A patch: one sound, every variable and inheritance already settled by
//! the host. It arrives as a flat list of numbers (see dsp/PATCH.md); the
//! host's own wrapper (src/engine/dsp/kernel.js) builds that list from a
//! plain object.

use crate::filter::Mode;
use crate::oscillator::Wave;

pub const MAX_OSCS: usize = 8;
pub const MAX_UNISON: usize = 8;
pub const MAX_MODS: usize = 16;
pub const MAX_ROUTES: usize = 32;
/// Recordings one synth holds at once
pub const MAX_SAMPLES: usize = 64;
/// A sample plays at its recorded speed when its oscillator sounds this (c4)
pub const SAMPLE_ROOT_HZ: f64 = 261.625_565_300_598_6;

pub const VERSION: f32 = 1.0;
pub const HEADER: usize = 8;
pub const OSC_FIELDS: usize = 16;
pub const MOD_FIELDS: usize = 8;
pub const ROUTE_FIELDS: usize = 8;

/// How a source value moves a control (modulation.js `deltaFor`)
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Unit {
    Absolute,
    Cents,
    Percentage,
    Frequency,
    Steps,
}

impl Unit {
    fn from_f32(v: f32) -> Unit {
        match v as i32 {
            1 => Unit::Cents,
            2 => Unit::Percentage,
            3 => Unit::Frequency,
            4 => Unit::Steps,
            _ => Unit::Absolute,
        }
    }
}

/// How much a source value `v` moves a control whose value is `base`
#[inline]
pub fn delta_for(unit: Unit, v: f64, base: f64) -> f64 {
    match unit {
        Unit::Percentage => (v / 100.0) * base.abs(),
        Unit::Frequency => (v / 100.0) * if base == 0.0 { 440.0 } else { base.abs() },
        Unit::Steps => v / 100.0,
        Unit::Absolute | Unit::Cents => v,
    }
}

/// Attack, decay and release in seconds; sustain 0..1
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Adsr {
    pub attack: f64,
    pub decay: f64,
    pub sustain: f64,
    pub release: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct OscPatch {
    pub wave: Wave,
    pub octave: i32,
    pub detune: f64, // cents (detune + pitch, as the voice adds them)
    pub volume: f64, // percent
    pub unison: usize,
    pub spread: f64, // cents, lowest copy to highest
    pub width: f64,  // percent
    pub filter: Option<Mode>,
    pub cutoff: f64,
    pub resonance: f64,
    pub envelope: Adsr,
    pub duty: f64, // a pulse's width, percent
    /// A sample oscillator plays a recording (one of the synth's sample
    /// slots) instead of a wave; None is a sample not loaded (silence)
    pub sample: Option<SampleSource>,
}

/// A recording an oscillator plays, sped up or slowed down for pitch
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SampleSource {
    /// Which of the synth's sample slots; None while it isn't loaded
    pub slot: Option<usize>,
    /// Go round from the end to the start while the note is held
    pub looped: bool,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ModKind {
    Lfo,
    Noise,
    Envelope,
    Velocity,
    Key,
    Bend,
    Pressure,
}

#[derive(Clone, Copy, Debug)]
pub struct ModPatch {
    pub kind: ModKind,
    pub wave: u32, // lfo: 0 sine, 1 square, 2 sawtooth, 3 triangle
    pub rate: f64, // Hz (lfo, noise)
    pub depth: f64,
    pub envelope: Adsr, // envelope
}

/// What a route moves
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Target {
    /// An oscillator's detune (cents), volume (its tremolo, base 1),
    /// filter cutoff, filter resonance or pulse width (percent)
    Osc(usize, OscParam),
    /// A modulator's rate or depth
    Mod(usize, ModParam),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum OscParam {
    Detune,
    Volume,
    Cutoff,
    Resonance,
    Duty,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ModParam {
    Rate,
    Depth,
}

#[derive(Clone, Copy, Debug)]
pub struct Route {
    pub source: usize,
    pub target: Target,
    pub unit: Unit,
    pub amount: f64,
}

#[derive(Clone, Debug, Default)]
pub struct Patch {
    pub oscs: Vec<OscPatch>,
    pub mods: Vec<ModPatch>,
    pub routes: Vec<Route>,
    /// Each oscillator of each note is tuned up to this many cents apart
    pub drift: f64,
    /// Cents the bend wheel moves every oscillator at full throw
    pub bend_range: f64,
}

fn adsr(f: &[f32]) -> Adsr {
    Adsr {
        attack: f[0].max(0.0) as f64,
        decay: f[1].max(0.0) as f64,
        sustain: (f[2] as f64).clamp(0.0, 1.0),
        release: f[3].max(0.0) as f64,
    }
}

impl Patch {
    /// The patch from its flat form; None if it is malformed
    pub fn decode(data: &[f32]) -> Option<Patch> {
        if data.len() < HEADER || data[0] != VERSION {
            return None;
        }
        let (n_osc, n_mod, n_route) = (data[1] as usize, data[2] as usize, data[3] as usize);
        if n_osc > MAX_OSCS || n_mod > MAX_MODS || n_route > MAX_ROUTES {
            return None;
        }
        if data.len() < HEADER + n_osc * OSC_FIELDS + n_mod * MOD_FIELDS + n_route * ROUTE_FIELDS {
            return None;
        }
        let mut at = HEADER;
        let mut oscs = Vec::with_capacity(n_osc);
        for _ in 0..n_osc {
            let f = &data[at..at + OSC_FIELDS];
            at += OSC_FIELDS;
            let mode = f[7] as i32;
            oscs.push(OscPatch {
                wave: Wave::from_u32(f[0] as u32),
                octave: f[1] as i32,
                detune: f[2] as f64,
                volume: f[3] as f64,
                unison: (f[4] as usize).clamp(1, MAX_UNISON),
                spread: f[5] as f64,
                width: f[6] as f64,
                filter: if (0..=3).contains(&mode) { Some(Mode::from_u32(mode as u32)) } else { None },
                cutoff: f[8] as f64,
                resonance: f[9] as f64,
                envelope: adsr(&f[10..14]),
                // f[15]: 1 a sample, +2 looped. f[14] is then the sample
                // slot + 1 (0 none); otherwise a pulse's duty (0 reads as 50)
                duty: if (f[15] as i32) & 1 == 0 && f[14] > 0.0 { f[14] as f64 } else { 50.0 },
                sample: if (f[15] as i32) & 1 == 1 {
                    let slot = f[14] as i32;
                    Some(SampleSource {
                        slot: if slot >= 1 && (slot as usize) <= MAX_SAMPLES { Some(slot as usize - 1) } else { None },
                        looped: (f[15] as i32) & 2 == 2,
                    })
                } else {
                    None
                },
            });
        }
        let mut mods = Vec::with_capacity(n_mod);
        for _ in 0..n_mod {
            let f = &data[at..at + MOD_FIELDS];
            at += MOD_FIELDS;
            let kind = match f[0] as i32 {
                0 => ModKind::Lfo,
                1 => ModKind::Noise,
                2 => ModKind::Envelope,
                3 => ModKind::Velocity,
                4 => ModKind::Key,
                5 => ModKind::Bend,
                6 => ModKind::Pressure,
                _ => return None,
            };
            mods.push(ModPatch { kind, wave: f[1] as u32, rate: f[2] as f64, depth: f[3] as f64, envelope: adsr(&f[4..8]) });
        }
        let mut routes = Vec::with_capacity(n_route);
        for _ in 0..n_route {
            let f = &data[at..at + ROUTE_FIELDS];
            at += ROUTE_FIELDS;
            let source = f[0] as usize;
            let index = f[2] as usize;
            let target = match (f[1] as i32, f[3] as i32) {
                (0, p) if index < n_osc => Target::Osc(
                    index,
                    match p {
                        0 => OscParam::Detune,
                        1 => OscParam::Volume,
                        2 => OscParam::Cutoff,
                        6 => OscParam::Duty,
                        _ => OscParam::Resonance,
                    },
                ),
                (1, p) if index < n_mod => Target::Mod(index, if p == 0 { ModParam::Rate } else { ModParam::Depth }),
                _ => return None,
            };
            if source >= n_mod {
                return None;
            }
            routes.push(Route { source, target, unit: Unit::from_f32(f[4]), amount: f[5] as f64 });
        }
        Some(Patch { oscs, mods, routes, drift: data[4] as f64, bend_range: data[5] as f64 })
    }

    /// Whether `other` has the same parts, so a change between them can
    /// glide (a typed number) rather than start over
    pub fn same_shape(&self, other: &Patch) -> bool {
        self.oscs.len() == other.oscs.len()
            && self.mods.len() == other.mods.len()
            && self.routes.len() == other.routes.len()
    }
}

//! One oscillator of a note, whole: the oscillator, its filter if it has
//! one, and its envelope, tremolo and level, in one pass. Every control
//! arrives as a block of values (or a single value for the block) from the
//! host, which keeps scheduling and modulating them as before.

use crate::filter::{Mode, SvFilter};
use crate::oscillator::{Oscillator, Wave};

/// The controls, in the order the host lays them out
pub const FREQUENCY: usize = 0; // Hz
pub const DETUNE: usize = 1; // cents
pub const ENVELOPE: usize = 2; // gain
pub const TREMOLO: usize = 3; // gain
pub const LEVEL: usize = 4; // gain
pub const CUTOFF: usize = 5; // Hz (with a filter)
pub const RESONANCE: usize = 6; // the language's resonance (with a filter)
pub const CONTROLS: usize = 7;

pub struct Tone {
    osc: Oscillator,
    filter: Option<SvFilter>,
    last_detune: f64,
    ratio: f64,
}

impl Tone {
    pub fn new(sample_rate: f64, wave: Wave, filter: Option<Mode>) -> Tone {
        Tone {
            osc: Oscillator::new(sample_rate, wave),
            filter: filter.map(|mode| SvFilter::new(sample_rate, mode)),
            last_detune: 0.0,
            ratio: 1.0,
        }
    }

    /// A block. Silent before `start` and from `stop` (sample offsets in
    /// the block); the oscillator starts at phase zero on `start`. Each
    /// control holds one value for the block, or one per sample.
    pub fn process(&mut self, controls: [&[f32]; CONTROLS], out: &mut [f32], start: usize, stop: usize) {
        // A control read at sample i is values[i * step]: step 0 holds the
        // block's one value, step 1 walks the samples (no branch per read)
        let n = out.len();
        let mut step = [0usize; CONTROLS];
        let mut values: [&[f32]; CONTROLS] = [&[0.0]; CONTROLS];
        for c in 0..CONTROLS {
            let v = controls[c];
            if v.len() >= n && n > 0 {
                step[c] = 1;
                values[c] = v;
            } else if !v.is_empty() {
                values[c] = &v[..1];
            }
        }
        let get = |c: usize, i: usize| values[c][i * step[c]] as f64;
        let end = stop.min(n);
        for y in out[..start.min(n)].iter_mut() {
            *y = 0.0;
        }
        for i in start.min(end)..end {
            let detune = get(DETUNE, i);
            if detune != self.last_detune {
                self.last_detune = detune;
                self.ratio = (detune / 1200.0).exp2();
            }
            let mut x = self.osc.tick(get(FREQUENCY, i) * self.ratio);
            if let Some(filter) = self.filter.as_mut() {
                filter.tune(get(CUTOFF, i), get(RESONANCE, i));
                x = filter.tick(x);
            }
            let gain = get(ENVELOPE, i) * get(TREMOLO, i) * get(LEVEL, i);
            out[i] = (x * gain) as f32;
        }
        for y in out[end.max(start.min(n))..].iter_mut() {
            *y = 0.0;
        }
    }
}

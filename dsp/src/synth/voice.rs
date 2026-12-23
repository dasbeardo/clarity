//! One note: its oscillators (with unison copies), their filters and
//! envelopes, and its own modulators, rendered a control step at a time.

use super::modulator::{lfo_shape, Envelope, Rng, SmoothNoise};
use super::patch::{delta_for, ModKind, ModParam, OscParam, Patch, SampleSource, Target, MAX_MODS, MAX_OSCS, MAX_UNISON, SAMPLE_ROOT_HZ};
use super::{Live, Overrides, SampleBuf};
use crate::filter::{Mode, SvFilter};
use crate::oscillator::{render_wave, Wave};
use std::f64::consts::FRAC_PI_2;

/// Samples between control updates (modulators, cutoff, pitch)
pub const CONTROL: usize = 8;
/// A stolen or stopped note fades out over this long (voice.js STEAL_FADE)
pub const STOP_FADE: f64 = 0.008;

/// Index this render slice once. A route's bit is its original slot, so
/// amount edits and floating-point additions keep their document order.
#[derive(Default)]
struct RouteIndex {
    mods: [u32; MAX_MODS],
    oscs: [u32; MAX_OSCS],
}

impl RouteIndex {
    fn new(patch: &Patch) -> Self {
        const { assert!(super::patch::MAX_ROUTES <= u32::BITS as usize) }
        let mut index = Self::default();
        for (r, route) in patch.routes.iter().enumerate() {
            let slot = match route.target {
                Target::Mod(i, _) => index.mods.get_mut(i),
                Target::Osc(i, _) => index.oscs.get_mut(i),
            };
            if let Some(mask) = slot {
                *mask |= 1 << r;
            }
        }
        index
    }

    #[inline]
    fn slots(mut mask: u32) -> impl Iterator<Item = usize> {
        std::iter::from_fn(move || {
            if mask == 0 {
                return None;
            }
            let r = mask.trailing_zeros() as usize;
            mask &= mask - 1;
            Some(r)
        })
    }
}

pub struct VoiceOsc {
    pub wave: Wave,
    pub octave_ratio: f64,
    pub unison: usize,
    pub filter: Option<Mode>,
    pub drift: f64,
    // One cursor per copy, in cycles for waves or source frames for recordings.
    // A new strike resets every cursor, even when the source changes.
    positions: [f64; MAX_UNISON],
    duty: f64,
    pub sample: Option<SampleSource>,
    filters: [SvFilter; 2],
    pub envelope: Envelope,
    // Octave and copy count stay fixed between strikes.
    tuning: Option<Tuning>,
    // per control step
    ratios: [f64; MAX_UNISON],
    pans: [(f64, f64); MAX_UNISON],
    tremolo_from: f64,
    tremolo_to: f64,
}

#[derive(Clone, Copy)]
struct Tuning {
    detune: f64,
    spread: f64,
    width: f64,
}

impl VoiceOsc {
    #[inline]
    fn gain(&self, remaining: usize, level: f64, envelope: f64) -> f64 {
        let t = 1.0 - remaining as f64 / CONTROL as f64;
        let tremolo = self.tremolo_from + (self.tremolo_to - self.tremolo_from) * t;
        envelope * tremolo * level
    }

    // Layer, copies and mixing all see the same slice of the control clock.
    fn render_span(
        &mut self,
        mix: &mut [(f64, f64)],
        control_left: usize,
        frequency: f64,
        sample_rate: f64,
        level: f64,
        samples: &[Option<SampleBuf>],
    ) {
        let length = mix.len();
        if self.envelope.silent_until_restart() {
            self.envelope.advance(length);
            return;
        }
        let mut env = [0.0; CONTROL];
        self.envelope.fill(&mut env[..length]);
        // A single unfiltered wave has identical left and right samples.
        // Compute its gain once and mix it directly into both channels.
        if self.unison == 1 && self.sample.is_none() && self.filter.is_none() {
            let mut mono = [0.0; CONTROL];
            render_wave(&mut self.positions[0], self.wave, self.duty,
                frequency * self.ratios[0] / sample_rate, &mut mono[..length], |out, x| *out = x);
            for j in 0..length {
                let g = self.gain(control_left - j, level, env[j]);
                let y = mono[j] * g;
                mix[j].0 += y;
                mix[j].1 += y;
            }
            return;
        }
        let count = self.unison;
        let mut layer = [(0.0, 0.0); CONTROL];
        let stereo = count > 1;
        let norm = if stereo { 1.0 / (count as f64).sqrt() } else { 1.0 };
        // Accumulate in copy order for every frame. The filters still see
        // the complete layer, in time order, before its gain is applied.
        for c in 0..count {
            let pan = if stereo { self.pans[c] } else { (1.0, 1.0) };
            if let Some(src) = self.sample {
                let Some(buf) = src.slot.and_then(|s| samples.get(s)?.as_ref()) else { continue };
                let step = frequency * self.ratios[c] / SAMPLE_ROOT_HZ * buf.rate / sample_rate;
                let pos = &mut self.positions[c];
                for (l, r) in &mut layer[..length] {
                    let x = read_sample(&buf.data, *pos, src.looped);
                    *pos += step;
                    if src.looped && !buf.data.is_empty() && *pos >= buf.data.len() as f64 {
                        *pos %= buf.data.len() as f64;
                    }
                    *l += x * pan.0;
                    *r += x * pan.1;
                }
            } else {
                render_wave(&mut self.positions[c], self.wave, self.duty,
                    frequency * self.ratios[c] / sample_rate, &mut layer[..length], |out, x| {
                        out.0 += x * pan.0;
                        out.1 += x * pan.1;
                    });
            }
        }
        for j in 0..length {
            let g = self.gain(control_left - j, level, env[j]);
            let mut l = layer[j].0 * norm;
            let mut r = layer[j].1 * norm;
            if self.filter.is_some() {
                l = self.filters[0].tick(l);
                r = if stereo { self.filters[1].tick(r) } else { l };
            }
            mix[j].0 += l * g;
            mix[j].1 += r * g;
        }
    }

    pub(super) fn invalidate_tuning(&mut self) {
        self.tuning = None;
    }

    /// Cache only the derived ratios and stereo gains. Re-evaluate all
    /// routes each step, and keep the current glide frequency out of here.
    fn tune(&mut self, detune: f64, spread: f64, width: f64) {
        let count = self.unison;
        let pitch = self.tuning.is_none_or(|t| t.detune != detune || (count > 1 && t.spread != spread));
        let pan = count > 1 && self.tuning.is_none_or(|t| t.width != width);
        if !pitch && !pan {
            return;
        }
        self.tuning = Some(Tuning { detune, spread, width });
        if count == 1 {
            self.ratios[0] = self.octave_ratio * (detune / 1200.0).exp2();
            return;
        }
        for c in 0..count {
            // Evenly placed: -1 for the lowest (and leftmost), 1 for the highest
            let place = (c as f64 / (count - 1) as f64) * 2.0 - 1.0;
            if pitch {
                let cents = detune + place * spread / 2.0;
                self.ratios[c] = self.octave_ratio * (cents / 1200.0).exp2();
            }
            if pan {
                // An equal-power pan, as StereoPannerNode places a mono input
                let x = ((place * width).clamp(-1.0, 1.0) + 1.0) / 2.0;
                self.pans[c] = ((x * FRAC_PI_2).cos(), (x * FRAC_PI_2).sin());
            }
        }
    }
}

#[derive(Clone, Copy)]
pub struct ModState {
    phase: f64,
    noise: SmoothNoise,
    pub envelope: Envelope,
    /// Its value now: shape x depth (the source value modulation.js calls v)
    pub value: f64,
}

pub struct Voice {
    pub id: u32,
    pub slot: usize, // which of the synth's patches it plays
    pub active: bool,
    pub released: bool,
    pub started_at: u64,
    pub(super) start_order: u64,
    pub freq: f64,
    glide: Option<(f64, f64, f64, f64)>, // from, to, samples done, samples
    pub gain: f64,
    pub velocity: f64, // 0..127
    pub midi: f64,
    pub pressure: f64,
    fade: f64, // 1 while playing; falls to 0 when stopped
    fade_step: f64,
    pub osc_count: usize,
    pub oscs: Vec<VoiceOsc>,
    pub mod_count: usize,
    pub mods: [ModState; MAX_MODS],
    control_left: usize,
    rng: Rng,
}

impl Voice {
    pub fn new(sample_rate: f64, seed: u64) -> Voice {
        let mut rng = Rng::new(seed);
        let oscs = (0..MAX_OSCS)
            .map(|_| VoiceOsc {
                wave: Wave::Sine,
                octave_ratio: 1.0,
                unison: 1,
                filter: None,
                drift: 0.0,
                positions: [0.0; MAX_UNISON],
                duty: 0.5,
                sample: None,
                filters: [SvFilter::new(sample_rate, Mode::Lowpass), SvFilter::new(sample_rate, Mode::Lowpass)],
                envelope: Envelope::idle(),
                tuning: None,
                ratios: [1.0; MAX_UNISON],
                pans: [(1.0, 1.0); MAX_UNISON],
                tremolo_from: 1.0,
                tremolo_to: 1.0,
            })
            .collect();
        let noise = SmoothNoise::new(&mut rng);
        Voice {
            id: 0,
            slot: 0,
            active: false,
            released: false,
            started_at: 0,
            start_order: 0,
            freq: 440.0,
            glide: None,
            gain: 1.0,
            velocity: 0.0,
            midi: 60.0,
            pressure: 0.0,
            fade: 1.0,
            fade_step: 0.0,
            osc_count: 0,
            oscs,
            mod_count: 0,
            mods: [ModState { phase: 0.0, noise, envelope: Envelope::idle(), value: 0.0 }; MAX_MODS],
            control_left: 0,
            rng,
        }
    }

    /// Start a note on this voice, reading the patch's note-time values
    #[allow(clippy::too_many_arguments)]
    pub fn start(
        &mut self,
        patch: &Patch,
        slot: usize,
        sample_rate: f64,
        id: u32,
        freq: f64,
        gain: f64,
        velocity: f64,
        midi: f64,
        frame: u64,
        overrides: &Overrides,
    ) {
        self.id = id;
        self.slot = slot;
        self.active = true;
        self.released = false;
        self.started_at = frame;
        self.freq = freq;
        self.glide = None;
        self.gain = gain;
        self.velocity = velocity;
        self.midi = midi;
        self.pressure = 0.0;
        self.fade = 1.0;
        self.fade_step = 0.0;
        self.control_left = 0;
        self.osc_count = patch.oscs.len();
        for ((o, p), own) in self.oscs.iter_mut().zip(patch.oscs.iter()).zip(overrides.0.iter()) {
            let or = |field: usize, patch_value: f64| {
                let v = own[field];
                if v.is_nan() { patch_value } else { v as f64 }
            };
            o.wave = p.wave;
            o.octave_ratio = 2f64.powi(or(0, p.octave as f64).round() as i32);
            o.unison = (or(5, p.unison as f64).round() as usize).clamp(1, MAX_UNISON);
            o.invalidate_tuning();
            o.filter = p.filter;
            o.sample = p.sample;
            o.drift = (self.rng.next() * 2.0 - 1.0) * patch.drift;
            o.positions.fill(0.0);
            for f in o.filters.iter_mut() {
                f.set_mode(p.filter.unwrap_or(Mode::Lowpass));
                f.reset();
            }
            let e = p.envelope;
            o.envelope.start(sample_rate, or(1, e.attack), or(2, e.decay), or(3, e.sustain), or(4, e.release));
            o.tremolo_from = 1.0;
            o.tremolo_to = 1.0;
        }
        self.mod_count = patch.mods.len();
        for (m, p) in self.mods.iter_mut().zip(patch.mods.iter()) {
            m.phase = 0.0;
            m.noise = SmoothNoise::new(&mut self.rng);
            m.value = 0.0;
            if p.kind == ModKind::Envelope {
                let e = p.envelope;
                m.envelope.start(sample_rate, e.attack, e.decay, e.sustain, e.release);
            } else {
                m.envelope = Envelope::idle();
            }
        }
    }

    /// Let go; the oscillators' releases take at most `max_samples`
    /// (infinite: their own)
    pub fn release(&mut self, max_samples: f64) {
        if self.released {
            return;
        }
        self.released = true;
        for o in self.oscs.iter_mut().take(self.osc_count) {
            o.envelope.release_within(max_samples);
        }
        for m in self.mods.iter_mut().take(self.mod_count) {
            m.envelope.release();
        }
    }

    /// Fade out quickly and end (stolen, or stopped)
    pub fn stop(&mut self, sample_rate: f64) {
        self.released = true;
        if self.fade_step == 0.0 {
            self.fade_step = 1.0 / (STOP_FADE * sample_rate).max(1.0);
        }
    }

    pub fn glide_to(&mut self, freq: f64, samples: f64) {
        if !(freq > 0.0) {
            return;
        }
        if samples <= 0.0 {
            self.freq = freq;
            self.glide = None;
        } else {
            self.glide = Some((self.freq, freq, 0.0, samples));
        }
    }

    /// Whether the note has finished sounding
    fn done(&self) -> bool {
        if self.fade_step > 0.0 && self.fade <= 0.0 {
            return true;
        }
        self.released && self.oscs.iter().take(self.osc_count).all(|o| o.envelope.finished())
    }

    /// Modulators and the controls they move, for the next CONTROL samples
    fn control(&mut self, routes: &RouteIndex, patch: &Patch, live: &Live, globals: &Globals) {
        let sr = globals.sample_rate;
        let step = CONTROL as f64 / sr;
        // Glide moves the pitch (exponentially, as exponentialRamp does)
        if let Some((from, to, done, len)) = self.glide {
            let done = done + CONTROL as f64;
            if done >= len {
                self.freq = to;
                self.glide = None;
            } else {
                self.freq = from * (to / from).powf(done / len);
                self.glide = Some((from, to, done, len));
            }
        }
        // Each modulator's value; routes into a modulator's own rate or
        // depth read the values of the step before
        // A new route may refer to a source this note never started,
        // or one retired by an earlier edit. Its old value is stale.
        let n_mods = self.mod_count.min(patch.mods.len());
        for m in 0..n_mods {
            let p = &patch.mods[m];
            let mut rate = live.mod_rate(m);
            let mut depth = live.mod_depth(m);
            for r in RouteIndex::slots(routes.mods[m]) {
                let route = &patch.routes[r];
                if let Target::Mod(i, param) = route.target {
                    if i != m || route.source >= n_mods {
                        continue;
                    }
                    let v = self.mods[route.source].value * live.amount(r);
                    match param {
                        ModParam::Rate => rate += delta_for(route.unit, v, live.mod_rate(m)),
                        ModParam::Depth => depth += delta_for(route.unit, v, live.mod_depth(m)),
                    }
                }
            }
            let state = &mut self.mods[m];
            state.value = match p.kind {
                ModKind::Lfo => {
                    let v = lfo_shape(p.wave, state.phase) * depth;
                    state.phase += rate.max(0.01) * step;
                    if state.phase > 1e6 {
                        state.phase -= state.phase.floor();
                    }
                    v
                }
                ModKind::Noise => state.noise.advance(rate, step, &mut self.rng) * depth,
                ModKind::Envelope => {
                    let v = state.envelope.value() * depth;
                    state.envelope.advance(CONTROL);
                    v
                }
                ModKind::Velocity => self.velocity / 127.0 * 100.0,
                ModKind::Key => (self.midi - 60.0) / 12.0 * 100.0,
                ModKind::Bend => globals.bend * 100.0,
                ModKind::Pressure => (globals.pressure + self.pressure).clamp(0.0, 1.0) * 100.0,
            };
        }

        let n_oscs = self.osc_count.min(patch.oscs.len());
        for i in 0..n_oscs {
            if self.oscs[i].envelope.silent_until_restart() {
                continue;
            }
            let mut detune = live.osc_detune(i) + self.oscs[i].drift + globals.bend * patch.bend_range;
            let mut tremolo = 1.0;
            let mut cutoff = live.osc_cutoff(i);
            let mut resonance = live.osc_resonance(i);
            let mut duty = live.osc_duty(i);
            for r in RouteIndex::slots(routes.oscs[i]) {
                let route = &patch.routes[r];
                if let Target::Osc(o, param) = route.target {
                    if o != i || route.source >= n_mods {
                        continue;
                    }
                    let v = self.mods[route.source].value * live.amount(r);
                    match param {
                        OscParam::Detune => detune += delta_for(route.unit, v, live.osc_detune(i)),
                        OscParam::Volume => tremolo += delta_for(route.unit, v, 1.0),
                        OscParam::Cutoff => cutoff += delta_for(route.unit, v, live.osc_cutoff(i)),
                        OscParam::Resonance => resonance += delta_for(route.unit, v, live.osc_resonance(i)),
                        OscParam::Duty => duty += delta_for(route.unit, v, live.osc_duty(i)),
                    }
                }
            }
            let o = &mut self.oscs[i];
            if o.wave == Wave::Pulse {
                o.duty = (duty / 100.0).clamp(0.01, 0.99);
            }
            o.tune(detune, live.osc_spread(i), live.osc_width(i) / 100.0);
            o.tremolo_from = o.tremolo_to;
            o.tremolo_to = tremolo;
            if o.filter.is_some() {
                o.filters[0].tune(cutoff, resonance);
                o.filters[1].tune(cutoff, resonance);
            }
        }
    }

    /// Add `out_l.len()` samples of this voice into the outputs
    #[allow(clippy::too_many_arguments)]
    pub fn render(
        &mut self,
        patch: &Patch,
        live: &Live,
        globals: &Globals,
        samples: &[Option<SampleBuf>],
        out_l: &mut [f32],
        out_r: &mut [f32],
        ended: &mut bool,
    ) {
        let n = out_l.len();
        let n_oscs = self.osc_count.min(patch.oscs.len());
        let routes = RouteIndex::new(patch);
        let mut start = 0;
        while start < n {
            if self.control_left == 0 {
                self.control(&routes, patch, live, globals);
                self.control_left = CONTROL;
            }
            // The caller already split at scheduled events. Never run a copy
            // beyond the next modulation update or the end of this slice.
            let length = self.control_left.min(n - start);
            let mut mix = [(0.0, 0.0); CONTROL];
            for (i, o) in self.oscs[..n_oscs].iter_mut().enumerate() {
                o.render_span(&mut mix[..length], self.control_left, self.freq,
                    globals.sample_rate, live.osc_volume(i) / 100.0, samples);
            }
            for j in 0..length {
                let g = self.gain * self.fade;
                if self.fade_step > 0.0 {
                    self.fade = (self.fade - self.fade_step).max(0.0);
                }
                out_l[start + j] += (mix[j].0 * g) as f32;
                out_r[start + j] += (mix[j].1 * g) as f32;
            }
            self.control_left -= length;
            start += length;
        }
        if self.done() {
            self.active = false;
            *ended = true;
        }
    }
}

/// The recording at a fractional position, read between its two nearest
/// samples; silence past the end (or, looped, the start again)
#[inline]
fn read_sample(data: &[f32], pos: f64, looped: bool) -> f64 {
    let len = data.len();
    if len == 0 || pos < 0.0 {
        return 0.0;
    }
    let i = pos as usize;
    if i >= len {
        return 0.0;
    }
    let frac = pos - i as f64;
    let a = data[i] as f64;
    let b = if i + 1 < len {
        data[i + 1] as f64
    } else if looped {
        data[0] as f64
    } else {
        0.0
    };
    a + (b - a) * frac
}

/// What every voice reads from the synth each step
pub struct Globals {
    pub sample_rate: f64,
    pub bend: f64,     // -1..1
    pub pressure: f64, // 0..1, the channel's
}

#[cfg(test)]
mod route_tests {
    use super::*;
    use crate::synth::patch::{Route, Unit, MAX_ROUTES};

    #[test]
    fn indexed_routes_match_full_scans_including_live_retargeting_and_slot_31() {
        let mut patch = Patch::default();
        for r in 0..MAX_ROUTES {
            let target = if r % 3 == 0 {
                Target::Mod(r % 4, ModParam::Depth)
            } else {
                Target::Osc(r % 5, OscParam::Volume)
            };
            patch.routes.push(Route { source: 0, target, unit: Unit::Percentage, amount: r as f64 });
        }
        for target in [Target::Osc(7, OscParam::Duty), Target::Mod(0, ModParam::Rate)] {
            patch.routes[31].target = target;
            let index = RouteIndex::new(&patch);
            for (i, mask) in index.oscs.iter().enumerate() {
                let expected = patch.routes.iter().enumerate()
                    .filter_map(|(r, a)| matches!(a.target, Target::Osc(o, _) if o == i).then_some(r));
                assert!(RouteIndex::slots(*mask).eq(expected));
            }
            for (i, mask) in index.mods.iter().enumerate() {
                let expected = patch.routes.iter().enumerate()
                    .filter_map(|(r, a)| matches!(a.target, Target::Mod(m, _) if m == i).then_some(r));
                assert!(RouteIndex::slots(*mask).eq(expected));
            }
        }
    }
}

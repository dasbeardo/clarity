//! The synth: every note of one sound, in one place. The web app runs it
//! in a single AudioWorkletNode; native apps call it from their audio
//! callback. Notes are scheduled to the sample; render() allocates nothing.

pub mod modulator;
pub mod patch;
pub mod voice;

use patch::{Patch, MAX_MODS, MAX_OSCS, MAX_ROUTES, MAX_SAMPLES};
use voice::{Globals, Voice};

/// Notes at once: the engine's 64, plus room for the ones it steals to
/// finish their 8 ms fade
pub const MAX_VOICES: usize = 80;
/// Sounds one synth holds at once (plays, the bass part, instruments, key sections)
pub const MAX_PATCHES: usize = 32;
/// Per-note values, per oscillator: octave, attack, decay, sustain, release, unison (NaN: the patch's)
pub const OVERRIDE_FIELDS: usize = 6;
const MAX_EVENTS: usize = 1024;
/// One complete event queue of starts plus every slot already playing.
const MAX_ENDS: usize = MAX_EVENTS + MAX_VOICES;
/// Typed edits glide over about this long (param.js smoothSet)
const SMOOTH_SECONDS: f64 = 0.02;

/// A value that glides to where it is set
#[derive(Clone, Copy, Debug, Default)]
pub struct Smooth {
    pub now: f64,
    pub target: f64,
}

impl Smooth {
    fn jump(&mut self, v: f64) {
        self.now = v;
        self.target = v;
    }
    fn step(&mut self, k: f64) {
        self.now += (self.target - self.now) * k;
        if (self.target - self.now).abs() < 1e-9 {
            self.now = self.target;
        }
    }
}

pub const OSC_DETUNE: usize = 0;
pub const OSC_VOLUME: usize = 1;
pub const OSC_CUTOFF: usize = 2;
pub const OSC_RESONANCE: usize = 3;
pub const OSC_SPREAD: usize = 4;
pub const OSC_WIDTH: usize = 5;
pub const OSC_DUTY: usize = 6;
/// Live values per oscillator
pub const OSC_LIVE: usize = 7;
pub const MOD_RATE: usize = 0;
pub const MOD_DEPTH: usize = 1;

/// The values that follow the document while notes sound
pub struct Live {
    pub osc: [[Smooth; OSC_LIVE]; MAX_OSCS],
    pub mods: [[Smooth; 2]; MAX_MODS],
    pub amounts: [Smooth; MAX_ROUTES],
}

impl Live {
    #[inline]
    pub fn osc_detune(&self, i: usize) -> f64 {
        self.osc[i][OSC_DETUNE].now
    }
    #[inline]
    pub fn osc_volume(&self, i: usize) -> f64 {
        self.osc[i][OSC_VOLUME].now
    }
    #[inline]
    pub fn osc_cutoff(&self, i: usize) -> f64 {
        self.osc[i][OSC_CUTOFF].now
    }
    #[inline]
    pub fn osc_resonance(&self, i: usize) -> f64 {
        self.osc[i][OSC_RESONANCE].now
    }
    #[inline]
    pub fn osc_spread(&self, i: usize) -> f64 {
        self.osc[i][OSC_SPREAD].now
    }
    #[inline]
    pub fn osc_width(&self, i: usize) -> f64 {
        self.osc[i][OSC_WIDTH].now
    }
    #[inline]
    pub fn osc_duty(&self, i: usize) -> f64 {
        self.osc[i][OSC_DUTY].now
    }
    #[inline]
    pub fn mod_rate(&self, i: usize) -> f64 {
        self.mods[i][MOD_RATE].now
    }
    #[inline]
    pub fn mod_depth(&self, i: usize) -> f64 {
        self.mods[i][MOD_DEPTH].now
    }
    #[inline]
    pub fn amount(&self, r: usize) -> f64 {
        self.amounts[r].now
    }

    fn set(&mut self, patch: &Patch, glide: bool) {
        let put = |s: &mut Smooth, v: f64| if glide { s.target = v } else { s.jump(v) };
        for (i, o) in patch.oscs.iter().enumerate() {
            let values = [o.detune, o.volume, o.cutoff, o.resonance, o.spread, o.width, o.duty];
            for (k, v) in values.iter().enumerate() {
                put(&mut self.osc[i][k], *v);
            }
        }
        for (i, m) in patch.mods.iter().enumerate() {
            put(&mut self.mods[i][MOD_RATE], m.rate);
            put(&mut self.mods[i][MOD_DEPTH], m.depth);
        }
        for (r, route) in patch.routes.iter().enumerate() {
            put(&mut self.amounts[r], route.amount);
        }
    }

    // Edits glide before the first note too. Only unused lanes can be
    // skipped: adding a lane changes the shape, so set() initializes it.
    fn step(&mut self, k: f64, patch: &Patch) {
        for o in self.osc.iter_mut().take(patch.oscs.len()) {
            for s in o.iter_mut() {
                s.step(k);
            }
        }
        for m in self.mods.iter_mut().take(patch.mods.len()) {
            for s in m.iter_mut() {
                s.step(k);
            }
        }
        for s in self.amounts.iter_mut().take(patch.routes.len()) {
            s.step(k);
        }
    }
}

/// A note's own note-time values, read as it starts (octave, envelope
/// times and unison moved by velocity or key): per oscillator, NaN keeps
/// the patch's
#[derive(Clone, Copy, Debug)]
pub struct Overrides(pub [[f32; OVERRIDE_FIELDS]; MAX_OSCS]);

impl Overrides {
    pub fn none() -> Overrides {
        Overrides([[f32::NAN; OVERRIDE_FIELDS]; MAX_OSCS])
    }
}

#[derive(Clone, Copy, Debug)]
enum Action {
    On { slot: usize, freq: f64, gain: f64, velocity: f64, midi: f64, pressure: f64, overrides: Overrides },
    Off { max_release: f64 },
    Stop,
    Glide { freq: f64, seconds: f64 },
}

#[derive(Clone, Copy, Debug)]
struct Event {
    frame: u64,
    id: u32,
    action: Action,
}

/// A recording, mono, at its own sample rate
pub struct SampleBuf {
    pub data: Vec<f32>,
    pub rate: f64,
}

pub struct Synth {
    sample_rate: f64,
    samples: Vec<Option<SampleBuf>>,
    frame: u64,
    patches: Vec<Patch>,
    lives: Vec<Live>,
    voices: Vec<Voice>,
    starts: u64,
    events: Vec<Event>,
    ended: Vec<u32>,
    // One reserved ID per accepted start, including queued and unread ones.
    reserved_ends: usize,
    bend: f64,
    pressure: f64,
}

impl Synth {
    /// `seed` starts each voice's random draws (drift, noise): the host passes
    /// a fresh one per page, so the same notes don't drift the same way each time
    pub fn new(sample_rate: f64, seed: u64) -> Synth {
        Synth {
            sample_rate,
            samples: (0..MAX_SAMPLES).map(|_| None).collect(),
            frame: 0,
            patches: (0..MAX_PATCHES).map(|_| Patch::default()).collect(),
            lives: (0..MAX_PATCHES)
                .map(|_| Live {
                    osc: [[Smooth::default(); OSC_LIVE]; MAX_OSCS],
                    mods: [[Smooth::default(); 2]; MAX_MODS],
                    amounts: [Smooth::default(); MAX_ROUTES],
                })
                .collect(),
            voices: (0..MAX_VOICES).map(|i| Voice::new(sample_rate, (seed ^ 0x9E37_79B9_7F4A_7C15).wrapping_mul(i as u64 + 1) | 1)).collect(),
            starts: 0,
            events: Vec::with_capacity(MAX_EVENTS),
            ended: Vec::with_capacity(MAX_ENDS),
            reserved_ends: 0,
            bend: 0.0,
            pressure: 0.0,
        }
    }

    /// The sample the next render() starts on
    pub fn frame(&self) -> u64 {
        self.frame
    }

    /// Set the clock (an AudioWorklet's currentFrame), so events can be
    /// scheduled in the host's frames
    pub fn set_frame(&mut self, frame: u64) {
        self.frame = frame;
    }

    /// A new patch. Notes already sounding keep their note-time values
    /// (waves, octaves, envelope times, unison); the live values (detune,
    /// volume, cutoff, resonance, spread, width, rates, depths, amounts)
    /// glide to the new ones when the patch has the same parts, else jump.
    pub fn set_patch(&mut self, slot: usize, patch: Patch) {
        if slot >= MAX_PATCHES {
            return;
        }
        let old = &self.patches[slot];
        let glide = old.same_shape(&patch) && self.voices.iter().any(|v| v.active && v.slot == slot);
        if patch.oscs.len() < old.oscs.len() || patch.mods.len() < old.mods.len() {
            // A removed oscillator no longer advances its envelope. Stop
            // waiting for it, even if the patch grows again before render.
            for voice in self.voices.iter_mut().filter(|v| v.active && v.slot == slot) {
                voice.osc_count = voice.osc_count.min(patch.oscs.len());
                voice.mod_count = voice.mod_count.min(patch.mods.len());
            }
        }
        self.lives[slot].set(&patch, glide);
        self.patches[slot] = patch;
    }

    /// A recording into sample slot `slot` (mono, at `rate` Hz), for sample
    /// oscillators to play. Allocates: send it before the notes that use it.
    pub fn set_sample(&mut self, slot: usize, data: &[f32], rate: f64) -> bool {
        if slot >= MAX_SAMPLES || !(rate > 0.0) {
            return false;
        }
        self.samples[slot] = Some(SampleBuf { data: data.to_vec(), rate });
        true
    }

    /// Empty sample slot `slot`; notes playing it fall silent
    pub fn clear_sample(&mut self, slot: usize) {
        if slot < MAX_SAMPLES {
            self.samples[slot] = None;
        }
    }

    /// One live value, gliding: kind 0 oscillator (OSC_*), 1 modulator
    /// (MOD_*), 2 a route's amount
    pub fn set_param(&mut self, patch: usize, kind: u32, index: usize, param: usize, value: f64) {
        let Some(live) = self.lives.get_mut(patch) else { return };
        let slot = match kind {
            0 if index < MAX_OSCS && param < OSC_LIVE => &mut live.osc[index][param],
            1 if index < MAX_MODS && param < 2 => &mut live.mods[index][param],
            2 if index < MAX_ROUTES => &mut live.amounts[index],
            _ => return,
        };
        slot.target = value;
    }

    // The host sends a start at the previous pitch and a same-frame glide
    // to the played note. Under overload keep the target, skipping the slide.
    fn fold_glide(earlier: &mut Event, glide: &Event) -> bool {
        let Action::Glide { freq, .. } = glide.action else { return false };
        if earlier.id != glide.id || earlier.frame != glide.frame || !(freq > 0.0) {
            return false;
        }
        match &mut earlier.action {
            Action::On { freq: start, .. } => *start = freq,
            Action::Glide { .. } => earlier.action = glide.action,
            _ => return false,
        }
        true
    }

    // Only discard a glide if we can preserve its final destination.
    fn make_room_for_release(&mut self) -> bool {
        for i in (1..self.events.len()).rev() {
            let (left, right) = self.events.split_at_mut(i);
            let (a, b) = (&mut left[i - 1], &right[0]);
            if a.id != b.id || !matches!(b.action, Action::Glide { .. }) {
                continue;
            }
            if matches!(a.action, Action::Glide { .. }) {
                self.events.remove(i - 1); // keep the later pitch in a legato line
            } else if Self::fold_glide(a, b) {
                self.events.remove(i);
            } else {
                continue;
            }
            return true;
        }
        false
    }

    fn schedule(&mut self, frame: u64, id: u32, action: Action) {
        let event = Event { frame: frame.max(self.frame), id, action };
        if self.events.len() == MAX_EVENTS {
            if matches!(action, Action::Glide { .. })
                && self.events.iter_mut().rev().any(|e| Self::fold_glide(e, &event))
            {
                return;
            }
            if !matches!(action, Action::Off { .. } | Action::Stop) {
                self.apply(event);
                return;
            }
            if !self.make_room_for_release() {
                // An early off cannot silence a start that is still queued.
                // Cancel that start and return its ID to the host instead.
                let pending = self.events.iter().position(|e| e.id == id && matches!(e.action, Action::On { .. }));
                if let Some(i) = pending {
                    self.events.remove(i);
                    self.ended.push(id);
                } else {
                    self.apply(event);
                }
                return;
            }
        }
        let at = self.events.iter().position(|e| e.frame > event.frame).unwrap_or(self.events.len());
        self.events.insert(at, event);
    }

    /// Start note `id` at `frame`. `gain` is the note's level (velocity x
    /// balance, as the host reckons it); velocity (0..127) and midi feed
    /// the velocity and key sources. Drain take_ended after rendering.
    /// Returns false if the event queue or completion storage is full.
    /// A refused note never starts and has no completion to wait for.
    #[allow(clippy::too_many_arguments)]
    pub fn note_on(&mut self, id: u32, slot: usize, freq: f64, gain: f64, velocity: f64, midi: f64, frame: u64, overrides: Overrides) -> bool {
        if self.events.len() == MAX_EVENTS || self.reserved_ends == MAX_ENDS {
            return false;
        }
        self.reserved_ends += 1;
        let slot = slot.min(MAX_PATCHES - 1);
        self.schedule(frame, id, Action::On { slot, freq, gain, velocity, midi, pressure: 0.0, overrides });
        true
    }

    /// Release note `id` at `frame`, its release taking at most
    /// `max_release` seconds (infinite: the envelopes' own)
    pub fn note_off(&mut self, id: u32, frame: u64, max_release: f64) {
        self.schedule(frame, id, Action::Off { max_release });
    }

    /// Take back events still queued for note `id`: mask 1 its start, 2 its
    /// release, 4 a stop, 8 a glide (a cancelled arpeggio step; a release
    /// booked early and then withdrawn). Return true if a queued start was
    /// removed. A voice already sounding must still finish its fade.
    pub fn unschedule(&mut self, id: u32, mask: u32) -> bool {
        let mut pending = false;
        self.events.retain(|e| {
            let bit = match e.action {
                Action::On { .. } => {
                    pending |= e.id == id;
                    1
                }
                Action::Off { .. } => 2,
                Action::Stop => 4,
                Action::Glide { .. } => 8,
            };
            let remove = e.id == id && mask & bit != 0;
            // The caller owns an explicitly cancelled start. It will never
            // produce a completion on the audio thread.
            if remove && bit == 1 {
                self.reserved_ends -= 1;
            }
            !remove
        });
        pending && mask & 1 != 0
    }

    /// Fade note `id` out in 8 ms and end it
    pub fn stop(&mut self, id: u32, frame: u64) {
        self.schedule(frame, id, Action::Stop);
    }

    /// Move note `id` to `freq` over `seconds` (0: at once)
    pub fn glide(&mut self, id: u32, freq: f64, frame: u64, seconds: f64) {
        self.schedule(frame, id, Action::Glide { freq, seconds });
    }

    /// The bend wheel, -1..1 (applies at once)
    pub fn set_bend(&mut self, value: f64) {
        self.bend = value.clamp(-1.0, 1.0);
    }

    /// Channel aftertouch, 0..1
    pub fn set_pressure(&mut self, value: f64) {
        self.pressure = value.clamp(0.0, 1.0);
    }

    /// One note's own aftertouch, 0..1
    pub fn set_note_pressure(&mut self, id: u32, value: f64) {
        let value = value.clamp(0.0, 1.0);
        for v in self.voices.iter_mut().filter(|v| v.active && v.id == id) {
            v.pressure = value;
        }
        // Messages can arrive together before the first render. Keep the
        // latest value on the start itself so cancellation removes both.
        for e in self.events.iter_mut().filter(|e| e.id == id) {
            if let Action::On { pressure, .. } = &mut e.action {
                *pressure = value;
            }
        }
    }

    pub fn active_voices(&self) -> usize {
        self.voices.iter().filter(|v| v.active).count()
    }

    /// Notes that have finished since the last call, oldest first
    pub fn take_ended(&mut self, out: &mut [u32]) -> usize {
        let n = out.len().min(self.ended.len());
        out[..n].copy_from_slice(&self.ended[..n]);
        self.ended.drain(..n);
        self.reserved_ends -= n;
        n
    }

    fn apply(&mut self, e: Event) {
        let sr = self.sample_rate;
        match e.action {
            Action::On { slot: patch, freq, gain, velocity, midi, pressure, overrides } => {
                // Reclaim a release tail before a held note. Several notes can
                // start in one frame, so break ties by start order, never by
                // slot index (which would keep stealing the replacement).
                let slot = self.voices.iter().position(|v| !v.active).unwrap_or_else(|| {
                    let (i, _) = self.voices.iter().enumerate()
                        .min_by_key(|(_, v)| (!v.released, v.started_at, v.start_order)).unwrap();
                    self.ended.push(self.voices[i].id);
                    i
                });
                self.voices[slot].start_order = self.starts;
                self.starts = self.starts.wrapping_add(1);
                self.voices[slot].start(&self.patches[patch], patch, sr, e.id, freq, gain, velocity, midi, e.frame, &overrides);
                self.voices[slot].pressure = pressure;
            }
            Action::Off { max_release } => {
                for v in self.voices.iter_mut().filter(|v| v.active && v.id == e.id) {
                    v.release(max_release * sr);
                }
            }
            Action::Stop => {
                for v in self.voices.iter_mut().filter(|v| v.active && v.id == e.id) {
                    v.stop(sr);
                }
            }
            Action::Glide { freq, seconds } => {
                for v in self.voices.iter_mut().filter(|v| v.active && v.id == e.id) {
                    v.glide_to(freq, seconds * sr);
                }
            }
        }
    }

    /// Render `out_l.len()` stereo samples (written, not added)
    pub fn render(&mut self, out_l: &mut [f32], out_r: &mut [f32]) {
        let n = out_l.len().min(out_r.len());
        out_l[..n].fill(0.0);
        out_r[..n].fill(0.0);
        let k = 1.0 - (-(n as f64) / (SMOOTH_SECONDS * self.sample_rate)).exp();
        for (live, patch) in self.lives.iter_mut().zip(&self.patches) {
            live.step(k, patch);
        }
        let globals = Globals { sample_rate: self.sample_rate, bend: self.bend, pressure: self.pressure };
        let mut pos = 0;
        while pos < n {
            // Events due now
            while let Some(e) = self.events.first().copied() {
                if e.frame > self.frame + pos as u64 {
                    break;
                }
                self.events.remove(0);
                self.apply(e);
            }
            // Up to the next event, or the end of the block
            let next = self.events.first().map_or(n, |e| ((e.frame - self.frame) as usize).min(n));
            let end = next.max(pos + 1).min(n);
            for v in self.voices.iter_mut().filter(|v| v.active) {
                let mut ended = false;
                v.render(&self.patches[v.slot], &self.lives[v.slot], &globals, &self.samples, &mut out_l[pos..end], &mut out_r[pos..end], &mut ended);
                if ended {
                    self.ended.push(v.id);
                }
            }
            pos = end;
        }
        self.frame += n as u64;
    }
}

#[cfg(test)]
mod tests;

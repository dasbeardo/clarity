//! The synth: every note of one sound, in one place. The web app runs it
//! in a single AudioWorkletNode; native apps call it from their audio
//! callback. Notes are scheduled to the sample; render() allocates nothing.

pub mod modulator;
pub mod patch;
pub mod voice;

use patch::{Patch, MAX_MODS, MAX_OSCS, MAX_ROUTES};
use voice::{Globals, Voice};

pub const MAX_VOICES: usize = 64;
const MAX_EVENTS: usize = 1024;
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
pub const MOD_RATE: usize = 0;
pub const MOD_DEPTH: usize = 1;

/// The values that follow the document while notes sound
pub struct Live {
    pub osc: [[Smooth; 6]; MAX_OSCS],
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
            let values = [o.detune, o.volume, o.cutoff, o.resonance, o.spread, o.width];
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

    fn step(&mut self, k: f64) {
        for o in self.osc.iter_mut() {
            for s in o.iter_mut() {
                s.step(k);
            }
        }
        for m in self.mods.iter_mut() {
            for s in m.iter_mut() {
                s.step(k);
            }
        }
        for s in self.amounts.iter_mut() {
            s.step(k);
        }
    }
}

#[derive(Clone, Copy, Debug)]
enum Action {
    On { freq: f64, gain: f64, velocity: f64, midi: f64 },
    Off,
    Stop,
    Glide { freq: f64, seconds: f64 },
}

#[derive(Clone, Copy, Debug)]
struct Event {
    frame: u64,
    id: u32,
    action: Action,
}

pub struct Synth {
    sample_rate: f64,
    frame: u64,
    patch: Patch,
    live: Live,
    voices: Vec<Voice>,
    events: Vec<Event>,
    ended: Vec<u32>,
    bend: f64,
    pressure: f64,
}

impl Synth {
    pub fn new(sample_rate: f64) -> Synth {
        Synth {
            sample_rate,
            frame: 0,
            patch: Patch::default(),
            live: Live {
                osc: [[Smooth::default(); 6]; MAX_OSCS],
                mods: [[Smooth::default(); 2]; MAX_MODS],
                amounts: [Smooth::default(); MAX_ROUTES],
            },
            voices: (0..MAX_VOICES).map(|i| Voice::new(sample_rate, 0x9E37_79B9_7F4A_7C15 ^ (i as u64 + 1))).collect(),
            events: Vec::with_capacity(MAX_EVENTS),
            ended: Vec::with_capacity(MAX_VOICES * 4),
            bend: 0.0,
            pressure: 0.0,
        }
    }

    /// The sample the next render() starts on
    pub fn frame(&self) -> u64 {
        self.frame
    }

    /// A new patch. Notes already sounding keep their note-time values
    /// (waves, octaves, envelope times, unison); the live values (detune,
    /// volume, cutoff, resonance, spread, width, rates, depths, amounts)
    /// glide to the new ones when the patch has the same parts, else jump.
    pub fn set_patch(&mut self, patch: Patch) {
        let glide = self.patch.same_shape(&patch) && self.voices.iter().any(|v| v.active);
        self.live.set(&patch, glide);
        // A note started under a patch with fewer parts reads only those
        self.patch = patch;
    }

    /// One live value, gliding: kind 0 oscillator (OSC_*), 1 modulator
    /// (MOD_*), 2 a route's amount
    pub fn set_param(&mut self, kind: u32, index: usize, param: usize, value: f64) {
        let slot = match kind {
            0 if index < MAX_OSCS && param < 6 => &mut self.live.osc[index][param],
            1 if index < MAX_MODS && param < 2 => &mut self.live.mods[index][param],
            2 if index < MAX_ROUTES => &mut self.live.amounts[index],
            _ => return,
        };
        slot.target = value;
    }

    fn schedule(&mut self, frame: u64, id: u32, action: Action) {
        let event = Event { frame: frame.max(self.frame), id, action };
        if self.events.len() == self.events.capacity() {
            // Full: act now rather than grow on the audio thread
            self.apply(event);
            return;
        }
        let at = self.events.iter().position(|e| e.frame > event.frame).unwrap_or(self.events.len());
        self.events.insert(at, event);
    }

    /// Start note `id` at `frame`. `gain` is the note's level (velocity x
    /// balance, as the host reckons it); velocity (0..127) and midi feed
    /// the velocity and key sources.
    pub fn note_on(&mut self, id: u32, freq: f64, gain: f64, velocity: f64, midi: f64, frame: u64) {
        self.schedule(frame, id, Action::On { freq, gain, velocity, midi });
    }

    pub fn note_off(&mut self, id: u32, frame: u64) {
        self.schedule(frame, id, Action::Off);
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
        for v in self.voices.iter_mut().filter(|v| v.active && v.id == id) {
            v.pressure = value.clamp(0.0, 1.0);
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
        n
    }

    fn apply(&mut self, e: Event) {
        let sr = self.sample_rate;
        match e.action {
            Action::On { freq, gain, velocity, midi } => {
                // A free voice, else the oldest (cut at once: the host keeps
                // its own count and steals with a fade before this happens)
                let slot = self.voices.iter().position(|v| !v.active).unwrap_or_else(|| {
                    let (i, _) = self.voices.iter().enumerate().min_by_key(|(_, v)| v.started_at).unwrap();
                    self.ended.push(self.voices[i].id);
                    i
                });
                self.voices[slot].start(&self.patch, sr, e.id, freq, gain, velocity, midi, e.frame);
            }
            Action::Off => {
                for v in self.voices.iter_mut().filter(|v| v.active && v.id == e.id) {
                    v.release();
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
        self.live.step(1.0 - (-(n as f64) / (SMOOTH_SECONDS * self.sample_rate)).exp());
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
                v.render(&self.patch, &self.live, &globals, &mut out_l[pos..end], &mut out_r[pos..end], &mut ended);
                if ended && self.ended.len() < self.ended.capacity() {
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

//! The C interface: what the web app's worklet calls as WebAssembly, and
//! what a native app calls when it links the library.
//!
//! Each processor is made with `*_new`, which returns a pointer the caller
//! keeps, and must be given back to `*_free` exactly once. Audio buffers
//! are plain `f32` arrays: in WebAssembly, the caller allocates them inside
//! the module's memory with `hotmix_alloc`. A null input is silence.

use crate::drive::{drive_curve, Drive};
use crate::limiter::Limiter;
use crate::filter::{resonance_to_q, soft_clip, Mode, SvFilter};
use crate::oscillator::{Oscillator, Wave};
use crate::reverb::FdnReverb;
use crate::synth::patch::Patch;
use crate::synth::patch::MAX_OSCS;
use crate::synth::{Overrides, Synth, MAX_PATCHES, OVERRIDE_FIELDS};
use crate::tone::{Tone, CONTROLS};
use std::slice;

unsafe fn input<'a>(ptr: *const f32, n: u32) -> Option<&'a [f32]> {
    if ptr.is_null() {
        None
    } else {
        Some(slice::from_raw_parts(ptr, n as usize))
    }
}

unsafe fn output<'a>(ptr: *mut f32, n: u32) -> Option<&'a mut [f32]> {
    if ptr.is_null() {
        None
    } else {
        Some(slice::from_raw_parts_mut(ptr, n as usize))
    }
}

// --- Memory -----------------------------------------------------------------

/// Room for `n` samples, zeroed
#[no_mangle]
pub extern "C" fn hotmix_alloc(n: u32) -> *mut f32 {
    let mut buffer = vec![0.0f32; n as usize].into_boxed_slice();
    let ptr = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    ptr
}

/// Give back what `hotmix_alloc(n)` returned
#[no_mangle]
pub unsafe extern "C" fn hotmix_free(ptr: *mut f32, n: u32) {
    if !ptr.is_null() {
        drop(Box::from_raw(slice::from_raw_parts_mut(ptr, n as usize)));
    }
}

// --- Shapes -----------------------------------------------------------------

#[no_mangle]
pub extern "C" fn hotmix_soft_clip(x: f64) -> f64 {
    soft_clip(x)
}

#[no_mangle]
pub extern "C" fn hotmix_resonance_to_q(mode: u32, resonance: f64) -> f64 {
    resonance_to_q(Mode::from_u32(mode), resonance)
}

#[no_mangle]
pub extern "C" fn hotmix_drive_curve(x: f64, amount: f64) -> f64 {
    drive_curve(x, amount)
}

// --- Filter -----------------------------------------------------------------

#[no_mangle]
pub extern "C" fn filter_new(sample_rate: f32, mode: u32) -> *mut SvFilter {
    Box::into_raw(Box::new(SvFilter::new(sample_rate as f64, Mode::from_u32(mode))))
}

#[no_mangle]
pub unsafe extern "C" fn filter_free(f: *mut SvFilter) {
    if !f.is_null() {
        drop(Box::from_raw(f));
    }
}

#[no_mangle]
pub unsafe extern "C" fn filter_set_mode(f: *mut SvFilter, mode: u32) {
    (*f).set_mode(Mode::from_u32(mode));
}

#[no_mangle]
pub unsafe extern "C" fn filter_tune(f: *mut SvFilter, frequency: f64, resonance: f64) {
    (*f).tune(frequency, resonance);
}

#[no_mangle]
pub unsafe extern "C" fn filter_tick(f: *mut SvFilter, x: f64) -> f64 {
    (*f).tick(x)
}

#[no_mangle]
pub unsafe extern "C" fn filter_reset(f: *mut SvFilter) {
    (*f).reset();
}

/// `n` samples; `frequency` and `resonance` hold 1 value or `n`
#[no_mangle]
pub unsafe extern "C" fn filter_process(
    f: *mut SvFilter,
    inp: *const f32,
    out: *mut f32,
    n: u32,
    frequency: *const f32,
    frequency_len: u32,
    resonance: *const f32,
    resonance_len: u32,
) {
    let (Some(out), Some(freq), Some(res)) =
        (output(out, n), input(frequency, frequency_len), input(resonance, resonance_len))
    else {
        return;
    };
    match input(inp, n) {
        Some(x) => (*f).process(x, out, freq, res),
        None => out.fill(0.0),
    }
}

// --- Reverb -----------------------------------------------------------------

#[no_mangle]
pub extern "C" fn reverb_new(sample_rate: f32) -> *mut FdnReverb {
    Box::into_raw(Box::new(FdnReverb::new(sample_rate as f64)))
}

#[no_mangle]
pub unsafe extern "C" fn reverb_free(r: *mut FdnReverb) {
    if !r.is_null() {
        drop(Box::from_raw(r));
    }
}

#[no_mangle]
pub unsafe extern "C" fn reverb_set_decay(r: *mut FdnReverb, seconds: f64) {
    (*r).set_decay(seconds);
}

static mut REVERB_TICK_R: f64 = 0.0;

/// One stereo sample; returns the left output, `reverb_tick_right` the right
#[no_mangle]
pub unsafe extern "C" fn reverb_tick(r: *mut FdnReverb, l: f64, rr: f64) -> f64 {
    let (ol, or) = (*r).tick(l, rr);
    REVERB_TICK_R = or;
    ol
}

#[no_mangle]
pub unsafe extern "C" fn reverb_tick_right() -> f64 {
    REVERB_TICK_R
}

/// `n` stereo samples; a null right input copies the left, a null right
/// output is skipped. Returns the block's peak.
#[no_mangle]
pub unsafe extern "C" fn reverb_process(
    r: *mut FdnReverb,
    in_l: *const f32,
    in_r: *const f32,
    out_l: *mut f32,
    out_r: *mut f32,
    n: u32,
    decay: f64,
) -> f32 {
    let Some(out_l) = output(out_l, n) else { return 0.0 };
    (*r).process(input(in_l, n), input(in_r, n), out_l, output(out_r, n), decay)
}

// --- Drive ------------------------------------------------------------------

#[no_mangle]
pub extern "C" fn drive_new() -> *mut Drive {
    Box::into_raw(Box::new(Drive::new()))
}

#[no_mangle]
pub unsafe extern "C" fn drive_free(d: *mut Drive) {
    if !d.is_null() {
        drop(Box::from_raw(d));
    }
}

#[no_mangle]
pub unsafe extern "C" fn drive_tick(d: *mut Drive, x: f64, amount: f64) -> f64 {
    (*d).tick(x, amount)
}

#[no_mangle]
pub unsafe extern "C" fn drive_process(d: *mut Drive, inp: *const f32, out: *mut f32, n: u32, amount: f64) {
    let Some(out) = output(out, n) else { return };
    match input(inp, n) {
        Some(x) => (*d).process(x, out, amount),
        None => out.fill(0.0),
    }
}

// --- Oscillator (for tests and offline use) ---------------------------------

#[no_mangle]
pub extern "C" fn oscillator_new(sample_rate: f32, wave: u32) -> *mut Oscillator {
    Box::into_raw(Box::new(Oscillator::new(sample_rate as f64, Wave::from_u32(wave))))
}

#[no_mangle]
pub unsafe extern "C" fn oscillator_free(o: *mut Oscillator) {
    if !o.is_null() {
        drop(Box::from_raw(o));
    }
}

#[no_mangle]
pub unsafe extern "C" fn oscillator_tick(o: *mut Oscillator, frequency: f64) -> f64 {
    (*o).tick(frequency)
}

// --- Tone: one oscillator of a note, whole ----------------------------------

/// `filter` is a filter mode (0-3), or anything else for none
#[no_mangle]
pub extern "C" fn tone_new(sample_rate: f32, wave: u32, filter: u32) -> *mut Tone {
    let mode = if filter <= 3 { Some(Mode::from_u32(filter)) } else { None };
    Box::into_raw(Box::new(Tone::new(sample_rate as f64, Wave::from_u32(wave), mode)))
}

#[no_mangle]
pub unsafe extern "C" fn tone_free(t: *mut Tone) {
    if !t.is_null() {
        drop(Box::from_raw(t));
    }
}

/// `n` samples. `controls` holds the controls one after another, each
/// `stride` floats apart; `lengths` how many values each has (1 or `n`).
/// Silent before sample `start` and from sample `stop`.
#[no_mangle]
pub unsafe extern "C" fn tone_process(
    t: *mut Tone,
    controls: *const f32,
    lengths: *const u32,
    stride: u32,
    out: *mut f32,
    n: u32,
    start: u32,
    stop: u32,
) {
    let Some(out) = output(out, n) else { return };
    let lengths = slice::from_raw_parts(lengths, CONTROLS);
    let mut views: [&[f32]; CONTROLS] = [&[]; CONTROLS];
    for (c, view) in views.iter_mut().enumerate() {
        *view = slice::from_raw_parts(controls.add(c * stride as usize), lengths[c] as usize);
    }
    (*t).process(views, out, start as usize, stop as usize);
}

// --- Synth: every note of a sound in one place -----------------------------
//
// Frames are sample counts since the synth was made, as f64 (exact to 2^53,
// and plain numbers in JavaScript). A frame already past acts at once.

#[no_mangle]
pub extern "C" fn synth_new(sample_rate: f32, seed: f64) -> *mut Synth {
    Box::into_raw(Box::new(Synth::new(sample_rate as f64, seed as u64)))
}

#[no_mangle]
pub unsafe extern "C" fn synth_free(s: *mut Synth) {
    if !s.is_null() {
        drop(Box::from_raw(s));
    }
}

/// A patch in its flat form (dsp/PATCH.md) for slot `slot` (0..32).
/// Returns 1 if taken, 0 if malformed.
#[no_mangle]
pub unsafe extern "C" fn synth_set_patch(s: *mut Synth, slot: u32, data: *const f32, len: u32) -> u32 {
    let Some(data) = input(data, len) else { return 0 };
    match Patch::decode(data) {
        Some(patch) if (slot as usize) < MAX_PATCHES => {
            (*s).set_patch(slot as usize, patch);
            1
        }
        _ => 0,
    }
}

/// A recording (mono, `rate` Hz, `len` samples, copied) into sample slot
/// `slot` (0..64), for sample oscillators. Returns 1 if taken.
#[no_mangle]
pub unsafe extern "C" fn synth_set_sample(s: *mut Synth, slot: u32, data: *const f32, len: u32, rate: f64) -> u32 {
    let data = input(data, len).unwrap_or(&[]);
    (*s).set_sample(slot as usize, data, rate) as u32
}

/// Empty sample slot `slot`
#[no_mangle]
pub unsafe extern "C" fn synth_clear_sample(s: *mut Synth, slot: u32) {
    (*s).clear_sample(slot as usize);
}

/// kind 0 oscillator (0 detune, 1 volume, 2 cutoff, 3 resonance, 4 spread,
/// 5 width), 1 modulator (0 rate, 1 depth), 2 route amount (param ignored)
#[no_mangle]
pub unsafe extern "C" fn synth_set_param(s: *mut Synth, slot: u32, kind: u32, index: u32, param: u32, value: f64) {
    (*s).set_param(slot as usize, kind, index as usize, param as usize, value);
}

/// Start note `id` on patch `slot`. `overrides` is null, or 6 values per
/// oscillator (octave, attack, decay, sustain, release, unison; NaN keeps
/// the patch's), `len` values in all.
#[no_mangle]
pub unsafe extern "C" fn synth_note_on(
    s: *mut Synth,
    id: u32,
    slot: u32,
    freq: f64,
    gain: f64,
    velocity: f64,
    midi: f64,
    frame: f64,
    overrides: *const f32,
    len: u32,
) {
    synth_try_note_on(s, id, slot, freq, gain, velocity, midi, frame, overrides, len);
}

/// As synth_note_on, returning 1 if accepted or 0 if capacity was exhausted.
/// The host should retire refused IDs itself and drain synth_take_ended
/// after each render.
#[no_mangle]
pub unsafe extern "C" fn synth_try_note_on(
    s: *mut Synth,
    id: u32,
    slot: u32,
    freq: f64,
    gain: f64,
    velocity: f64,
    midi: f64,
    frame: f64,
    overrides: *const f32,
    len: u32,
) -> u32 {
    let mut own = Overrides::none();
    if let Some(values) = input(overrides, len) {
        for (i, v) in values.iter().enumerate().take(MAX_OSCS * OVERRIDE_FIELDS) {
            own.0[i / OVERRIDE_FIELDS][i % OVERRIDE_FIELDS] = *v;
        }
    }
    (*s).note_on(id, slot as usize, freq, gain, velocity, midi, frame.max(0.0) as u64, own) as u32
}

/// Set the synth's clock to the host's frame (an AudioWorklet's currentFrame)
#[no_mangle]
pub unsafe extern "C" fn synth_set_frame(s: *mut Synth, frame: f64) {
    (*s).set_frame(frame.max(0.0) as u64);
}

/// Release note `id` at `frame`; its release takes at most `max_release`
/// seconds (Infinity: its envelopes' own)
#[no_mangle]
pub unsafe extern "C" fn synth_note_off(s: *mut Synth, id: u32, frame: f64, max_release: f64) {
    (*s).note_off(id, frame.max(0.0) as u64, max_release);
}

/// Take back events queued for note `id`: mask 1 start, 2 release, 4 stop, 8 glide
#[no_mangle]
pub unsafe extern "C" fn synth_unschedule(s: *mut Synth, id: u32, mask: u32) {
    (*s).unschedule(id, mask);
}

/// As synth_unschedule, returning 1 only if a pending start was removed.
#[no_mangle]
pub unsafe extern "C" fn synth_unschedule_checked(s: *mut Synth, id: u32, mask: u32) -> u32 {
    (*s).unschedule(id, mask) as u32
}

#[no_mangle]
pub unsafe extern "C" fn synth_stop(s: *mut Synth, id: u32, frame: f64) {
    (*s).stop(id, frame.max(0.0) as u64);
}

#[no_mangle]
pub unsafe extern "C" fn synth_glide(s: *mut Synth, id: u32, freq: f64, frame: f64, seconds: f64) {
    (*s).glide(id, freq, frame.max(0.0) as u64, seconds);
}

#[no_mangle]
pub unsafe extern "C" fn synth_set_bend(s: *mut Synth, value: f64) {
    (*s).set_bend(value);
}

#[no_mangle]
pub unsafe extern "C" fn synth_set_pressure(s: *mut Synth, value: f64) {
    (*s).set_pressure(value);
}

#[no_mangle]
pub unsafe extern "C" fn synth_set_note_pressure(s: *mut Synth, id: u32, value: f64) {
    (*s).set_note_pressure(id, value);
}

#[no_mangle]
pub unsafe extern "C" fn synth_frame(s: *mut Synth) -> f64 {
    (*s).frame() as f64
}

#[no_mangle]
pub unsafe extern "C" fn synth_active(s: *mut Synth) -> u32 {
    (*s).active_voices() as u32
}

/// Up to `max` ids of notes that have finished, into `out`; returns how many
#[no_mangle]
pub unsafe extern "C" fn synth_take_ended(s: *mut Synth, out: *mut u32, max: u32) -> u32 {
    if out.is_null() {
        return 0;
    }
    (*s).take_ended(slice::from_raw_parts_mut(out, max as usize)) as u32
}

/// `n` stereo samples into two buffers (written, not added)
#[no_mangle]
pub unsafe extern "C" fn synth_render(s: *mut Synth, out_l: *mut f32, out_r: *mut f32, n: u32) {
    let (Some(l), Some(r)) = (output(out_l, n), output(out_r, n)) else { return };
    (*s).render(l, r);
}

// --- Limiter ----------------------------------------------------------------

#[no_mangle]
pub extern "C" fn limiter_new(sample_rate: f32) -> *mut Limiter {
    Box::into_raw(Box::new(Limiter::new(sample_rate as f64)))
}

#[no_mangle]
pub unsafe extern "C" fn limiter_free(l: *mut Limiter) {
    if !l.is_null() {
        drop(Box::from_raw(l));
    }
}

/// How late the limiter's output is, in samples
#[no_mangle]
pub unsafe extern "C" fn limiter_latency(l: *mut Limiter) -> u32 {
    (*l).latency() as u32
}

/// `n` stereo samples; a null right input copies the left, a null right
/// output is skipped. `ceiling` is linear. Returns how much is still going
/// on: 0 once it is silent and at rest.
#[no_mangle]
pub unsafe extern "C" fn limiter_process(
    l: *mut Limiter,
    in_l: *const f32,
    in_r: *const f32,
    out_l: *mut f32,
    out_r: *mut f32,
    n: u32,
    ceiling: f64,
) -> f32 {
    let Some(out_l) = output(out_l, n) else { return 0.0 };
    (*l).process(input(in_l, n), input(in_r, n), out_l, output(out_r, n), ceiling)
}

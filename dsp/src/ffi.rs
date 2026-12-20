//! The C interface: what the web app's worklet calls as WebAssembly, and
//! what a native app calls when it links the library.
//!
//! Each processor is made with `*_new`, which returns a pointer the caller
//! keeps, and must be given back to `*_free` exactly once. Audio buffers
//! are plain `f32` arrays: in WebAssembly, the caller allocates them inside
//! the module's memory with `clarity_alloc`. A null input is silence.

use crate::drive::{drive_curve, Drive};
use crate::filter::{resonance_to_q, soft_clip, Mode, SvFilter};
use crate::oscillator::{Oscillator, Wave};
use crate::reverb::FdnReverb;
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
pub extern "C" fn clarity_alloc(n: u32) -> *mut f32 {
    let mut buffer = vec![0.0f32; n as usize].into_boxed_slice();
    let ptr = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    ptr
}

/// Give back what `clarity_alloc(n)` returned
#[no_mangle]
pub unsafe extern "C" fn clarity_free(ptr: *mut f32, n: u32) {
    if !ptr.is_null() {
        drop(Box::from_raw(slice::from_raw_parts_mut(ptr, n as usize)));
    }
}

// --- Shapes -----------------------------------------------------------------

#[no_mangle]
pub extern "C" fn clarity_soft_clip(x: f64) -> f64 {
    soft_clip(x)
}

#[no_mangle]
pub extern "C" fn clarity_resonance_to_q(mode: u32, resonance: f64) -> f64 {
    resonance_to_q(Mode::from_u32(mode), resonance)
}

#[no_mangle]
pub extern "C" fn clarity_drive_curve(x: f64, amount: f64) -> f64 {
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

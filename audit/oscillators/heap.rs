// Standalone native allocation probe. Run with memory.mjs, outside the app.
use hotmix_dsp::{
    synth::{patch::{Adsr, OscPatch, Patch}, Overrides},
    Synth, Wave,
};
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};

struct Meter;
static BYTES: AtomicUsize = AtomicUsize::new(0);
static CALLS: AtomicUsize = AtomicUsize::new(0);

// SAFETY: All pointers and layouts are forwarded unmodified to System.
// The accounting itself performs no allocations. The default realloc and
// alloc_zeroed implementations call these same methods.
unsafe impl GlobalAlloc for Meter {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let p = unsafe { System.alloc(layout) };
        if !p.is_null() {
            CALLS.fetch_add(1, Relaxed);
            BYTES.fetch_add(layout.size(), Relaxed);
        }
        p
    }

    unsafe fn dealloc(&self, p: *mut u8, layout: Layout) {
        BYTES.fetch_sub(layout.size(), Relaxed);
        unsafe { System.dealloc(p, layout) }
    }
}

#[global_allocator]
static METER: Meter = Meter;

fn main() {
    let initial = BYTES.load(Relaxed);
    let before = CALLS.load(Relaxed);
    let mut synth = std::hint::black_box(Box::new(Synth::new(48000.0, 37)));
    let calls = CALLS.load(Relaxed) - before;
    let bytes = BYTES.load(Relaxed) - initial;
    let layer = OscPatch {
        wave: Wave::Pulse, octave: 0, detune: 0.0, volume: 10.0,
        unison: 8, spread: 10.0, width: 80.0, duty: 23.0,
        filter: None, cutoff: 20000.0, resonance: 0.0, sample: None,
        envelope: Adsr { attack: 0.005, decay: 0.01, sustain: 1.0, release: 0.02 },
    };
    synth.set_patch(0, Patch { oscs: vec![layer], ..Default::default() });
    let start = CALLS.load(Relaxed);
    for id in 1..=64 {
        synth.note_on(id, 0, 7043.0, 0.01, 86.0, 60.0, 0, Overrides::none());
        synth.note_off(id, 640, f64::INFINITY);
    }
    let mut peak = 0.0_f32;
    for _ in 0..16 {
        let (mut l, mut r) = ([0.0; 128], [0.0; 128]);
        synth.render(&mut l, &mut r);
        peak = l.iter().chain(&r).fold(peak, |a, x| a.max(x.abs()));
    }
    assert!(peak > 0.0 && peak.is_finite());
    assert_eq!(synth.take_ended(&mut [0; 80]), 64);
    let audio = CALLS.load(Relaxed) - start;
    assert_eq!(audio, 0);
    drop(synth);
    assert_eq!(BYTES.load(Relaxed), initial);
    println!(r#"{{"bytes":{bytes},"constructionCalls":{calls},"audioCalls":{audio}}}"#);
}

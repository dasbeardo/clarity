//! The synth against what the JS engine does (voice.js, envelopes.js,
//! modulation.js, component-factory.js)

use super::patch::*;
use super::{Overrides, Synth};
use crate::filter::Mode;
use crate::oscillator::Wave;

const SR: f64 = 48000.0;

fn osc(wave: Wave) -> OscPatch {
    OscPatch {
        wave,
        octave: 0,
        detune: 0.0,
        volume: 100.0,
        unison: 1,
        spread: 20.0,
        width: 100.0,
        filter: None,
        cutoff: 20000.0,
        resonance: 0.0,
        envelope: Adsr { attack: 0.01, decay: 0.1, sustain: 0.5, release: 0.05 },
        duty: 50.0,
        sample: None,
    }
}

fn patch(oscs: Vec<OscPatch>) -> Patch {
    Patch { oscs, ..Default::default() }
}

fn render(s: &mut Synth, n: usize) -> (Vec<f32>, Vec<f32>) {
    let (mut l, mut r) = (vec![0.0; n], vec![0.0; n]);
    for k in (0..n).step_by(128) {
        let e = (k + 128).min(n);
        s.render(&mut l[k..e], &mut r[k..e]);
    }
    (l, r)
}

fn peak(x: &[f32]) -> f32 {
    x.iter().fold(0.0, |m, v| m.max(v.abs()))
}

/// Zero crossings per second (rising), for pitch
fn pitch(x: &[f32]) -> f64 {
    let mut ups = Vec::new();
    for i in 1..x.len() {
        if x[i - 1] <= 0.0 && x[i] > 0.0 {
            // interpolate
            let f = x[i - 1] as f64 / (x[i - 1] as f64 - x[i] as f64);
            ups.push(i as f64 - 1.0 + f);
        }
    }
    (ups.len() - 1) as f64 / ((ups[ups.len() - 1] - ups[0]) / SR)
}

#[test]
fn envelope_ramps_as_scheduled_and_release_ends_the_note() {
    let mut s = Synth::new(SR, 1);
    let mut p = osc(Wave::Square);
    p.envelope = Adsr { attack: 0.1, decay: 0.1, sustain: 0.5, release: 0.1 };
    s.set_patch(0, patch(vec![p]));
    s.note_on(7, 0, 100.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 48000);
    let sq = 1.0 / 1.179; // the square's level, matched to the browser's
    // Half way up the attack: half level
    assert!((peak(&l[2300..2500]) as f64 - 0.5 * sq).abs() < 0.03, "{}", peak(&l[2300..2500]));
    // Top of the attack
    assert!((peak(&l[4700..4900]) as f64 - sq).abs() < 0.03);
    // Sustain
    assert!((peak(&l[20000..21000]) as f64 - 0.5 * sq).abs() < 0.02);
    s.note_off(7, 48000, f64::INFINITY);
    assert_eq!(s.active_voices(), 1);
    let (l, _) = render(&mut s, 2400);
    // Half way down the release (from 0.5): a quarter
    assert!((peak(&l[2300..2400]) as f64 - 0.25 * sq).abs() < 0.03);
    render(&mut s, 2600);
    assert_eq!(s.active_voices(), 0);
    let mut ended = [0u32; 4];
    assert_eq!(s.take_ended(&mut ended), 1);
    assert_eq!(ended[0], 7);
}

#[test]
fn unison_tuning_tracks_edits_and_resets_on_reuse() {
    // Compare a cached voice with the same input after forcing recalculation
    // at each control boundary, including a change of octave and copy count.
    let run = |refresh| {
        let mut s = Synth::new(SR, 1);
        let mut layer = osc(Wave::Sawtooth);
        layer.unison = 2;
        let mut sound = patch(vec![layer]);
        sound.bend_range = 200.0;
        s.set_patch(0, sound);
        let mut stereo = Vec::new();
        for (id, count) in [(1, 1), (2, 8), (3, 2)] {
            let mut own = Overrides::none();
            own.0[0][0] = id as f32 - 2.0;
            own.0[0][5] = count as f32;
            s.note_on(id, 0, 323.0, 1.0, 100.0, 60.0, s.frame(), own);
            for block in 0..160 {
                match (id, block) {
                    (2, 30) => s.set_param(0, 0, 0, super::OSC_WIDTH, 0.0),
                    (2, 54) => s.set_param(0, 0, 0, super::OSC_SPREAD, 43.0),
                    (2, 80) => s.set_bend(0.3),
                    (2, 96) => s.set_param(0, 0, 0, super::OSC_DETUNE, 45.0),
                    _ => {}
                }
                if refresh {
                    s.voices[0].oscs[0].invalidate_tuning();
                }
                stereo.push(render(&mut s, 8));
            }
            s.stop(id, s.frame());
            render(&mut s, 512);
        }
        stereo
    };
    assert_eq!(run(false), run(true));
}

#[test]
fn stages_are_at_least_3_ms() {
    let mut s = Synth::new(SR, 1);
    let mut p = osc(Wave::Square);
    p.envelope = Adsr { attack: 0.0, decay: 0.0, sustain: 1.0, release: 0.0 };
    s.set_patch(0, patch(vec![p]));
    s.note_on(1, 0, 100.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 400);
    // 3 ms = 144 samples: at sample 72 half way
    assert!((l[72].abs() as f64 - 0.5 / 1.179).abs() < 0.02, "{}", l[72]);
}

#[test]
fn notes_start_on_their_sample_and_stop_fades_in_8_ms() {
    let mut s = Synth::new(SR, 1);
    let mut p = osc(Wave::Square);
    p.envelope = Adsr { attack: 0.0, decay: 0.0, sustain: 1.0, release: 1.0 };
    s.set_patch(0, patch(vec![p]));
    s.note_on(1, 0, 100.0, 1.0, 100.0, 60.0, 300, Overrides::none());
    let (l, _) = render(&mut s, 1000);
    assert!(l[..300].iter().all(|v| *v == 0.0));
    assert!(l[302] != 0.0);
    s.stop(1, 1000);
    let (l, _) = render(&mut s, 1000);
    assert!(l[200].abs() < l[10].abs());
    assert!(l[400..].iter().all(|v| *v == 0.0));
    assert_eq!(s.active_voices(), 0);
}

#[test]
fn configured_controls_glide_without_notes_and_new_lanes_start_fresh() {
    let mut s = Synth::new(SR, 1);
    let slot = super::MAX_PATCHES - 1;
    let mut sound = patch(vec![osc(Wave::Square), osc(Wave::Triangle)]);
    sound.mods.push(ModPatch { kind: ModKind::Lfo, wave: 1, rate: 1.0, depth: 100.0, envelope: Adsr::default() });
    sound.routes.push(Route { source: 0, target: Target::Osc(1, OscParam::Volume), unit: Unit::Percentage, amount: 1.0 });
    s.set_patch(slot, sound);
    s.set_param(slot, 0, 1, super::OSC_VOLUME, 0.0);
    s.set_param(slot, 1, 0, super::MOD_DEPTH, 0.0);
    s.set_param(slot, 2, 0, 0, 0.0);
    render(&mut s, 960); // one 20 ms time constant, still no notes
    let live = &s.lives[slot];
    let fraction = (-1.0_f64).exp();
    assert!((live.osc_volume(1) / 100.0 - fraction).abs() < 1e-12);
    assert!((live.mod_depth(0) / 100.0 - fraction).abs() < 1e-12);
    assert!((live.amount(0) - fraction).abs() < 1e-12);
    s.set_patch(slot, patch(vec![osc(Wave::Square)]));
    s.set_param(slot, 0, 1, super::OSC_VOLUME, 1.0);
    render(&mut s, 128);
    s.set_patch(slot, patch(vec![osc(Wave::Square), osc(Wave::Sine)]));
    assert_eq!(s.lives[slot].osc_volume(1), 100.0);
}

#[test]
fn pressure_waits_for_the_right_strike_and_leaves_with_a_cancelled_one() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![osc(Wave::Sine)]));
    for id in 1..=3 {
        s.note_on(id, 0, 440.0, 1.0, 100.0, 69.0, 257, Overrides::none());
    }
    s.set_note_pressure(1, 0.9);
    s.set_note_pressure(1, 0.6);
    s.set_note_pressure(2, 1.0);
    s.unschedule(2, 1);
    s.note_on(2, 0, 440.0, 1.0, 100.0, 69.0, 257, Overrides::none());
    assert_eq!(peak(&render(&mut s, 257).0), 0.0);
    render(&mut s, 1);
    let pressure = |s: &Synth, id| s.voices.iter().find(|v| v.active && v.id == id).unwrap().pressure;
    assert_eq!(pressure(&s, 1), 0.6);
    assert_eq!(pressure(&s, 2), 0.0);
    assert_eq!(pressure(&s, 3), 0.0);
    s.set_note_pressure(1, 2.0);
    assert_eq!(pressure(&s, 1), 1.0);
}

#[test]
fn an_lfo_on_detune_is_cents_and_on_volume_a_percentage() {
    // vibrato: lfo depth 100 (cents), square, so the pitch sits a semitone
    // up for the first half cycle
    let mut s = Synth::new(SR, 1);
    let mut p = patch(vec![osc(Wave::Sine)]);
    p.oscs[0].envelope.sustain = 1.0;
    p.mods.push(ModPatch { kind: ModKind::Lfo, wave: 1, rate: 1.0, depth: 100.0, envelope: Adsr::default() });
    p.routes.push(Route { source: 0, target: Target::Osc(0, OscParam::Detune), unit: Unit::Cents, amount: 1.0 });
    s.set_patch(0, p);
    s.note_on(1, 0, 440.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 24000);
    let f = pitch(&l[4800..19200]);
    assert!((f - 440.0 * 2f64.powf(100.0 / 1200.0)).abs() < 1.0, "{}", f);

    // tremolo: depth 50 on volume (percentage of 1): gain 1.5 then 0.5
    let mut s = Synth::new(SR, 1);
    let mut p = patch(vec![osc(Wave::Sine)]);
    p.oscs[0].envelope.sustain = 1.0;
    p.mods.push(ModPatch { kind: ModKind::Lfo, wave: 1, rate: 1.0, depth: 50.0, envelope: Adsr::default() });
    p.routes.push(Route { source: 0, target: Target::Osc(0, OscParam::Volume), unit: Unit::Percentage, amount: 1.0 });
    s.set_patch(0, p);
    s.note_on(1, 0, 440.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 48000);
    assert!((peak(&l[4800..20000]) - 1.5).abs() < 0.02);
    assert!((peak(&l[28800..44000]) - 0.5).abs() < 0.02);
}

#[test]
fn frequency_unit_scales_with_the_cutoff_and_velocity_counts_as_depth_100() {
    // velocity 127 (v = 100) moving the cutoff by `frequency`, amount 1:
    // cutoff + 100% of cutoff = twice the cutoff
    let mut a = Synth::new(SR, 1);
    let mut p = patch(vec![osc(Wave::Sawtooth)]);
    p.oscs[0].filter = Some(Mode::Lowpass);
    p.oscs[0].cutoff = 500.0;
    p.oscs[0].envelope.sustain = 1.0;
    p.mods.push(ModPatch { kind: ModKind::Velocity, wave: 0, rate: 0.0, depth: 100.0, envelope: Adsr::default() });
    p.routes.push(Route { source: 0, target: Target::Osc(0, OscParam::Cutoff), unit: Unit::Frequency, amount: 1.0 });
    a.set_patch(0, p.clone());
    a.note_on(1, 0, 110.0, 1.0, 127.0, 60.0, 0, Overrides::none());
    let (la, _) = render(&mut a, 9600);

    let mut b = Synth::new(SR, 1);
    let mut q = patch(vec![p.oscs[0]]);
    q.oscs[0].cutoff = 1000.0;
    b.set_patch(0, q);
    b.note_on(1, 0, 110.0, 1.0, 127.0, 60.0, 0, Overrides::none());
    let (lb, _) = render(&mut b, 9600);
    for i in 4800..9600 {
        assert!((la[i] - lb[i]).abs() < 1e-3);
    }
}

#[test]
fn an_envelope_modulator_and_steps_and_key() {
    assert_eq!(delta_for(Unit::Steps, 50.0, 3.0), 0.5);
    assert_eq!(delta_for(Unit::Percentage, 50.0, -4.0), 2.0);
    assert_eq!(delta_for(Unit::Frequency, 100.0, 0.0), 440.0);
    // key: an octave above middle C is v = 100; at amount 12, +1200 cents
    let mut s = Synth::new(SR, 1);
    let mut p = patch(vec![osc(Wave::Sine)]);
    p.oscs[0].envelope.sustain = 1.0;
    p.mods.push(ModPatch { kind: ModKind::Key, wave: 0, rate: 0.0, depth: 100.0, envelope: Adsr::default() });
    p.routes.push(Route { source: 0, target: Target::Osc(0, OscParam::Detune), unit: Unit::Cents, amount: 12.0 });
    s.set_patch(0, p);
    s.note_on(1, 0, 220.0, 1.0, 100.0, 72.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 9600);
    assert!((pitch(&l[2000..9600]) - 440.0).abs() < 1.0);
}

#[test]
fn unison_spreads_pitch_and_places_copies_across_the_field() {
    let mut s = Synth::new(SR, 1);
    let mut p = osc(Wave::Sine);
    p.unison = 2;
    p.spread = 1200.0; // an octave from lowest to highest: -600 and +600 cents
    p.width = 100.0;
    p.envelope.sustain = 1.0;
    s.set_patch(0, patch(vec![p]));
    s.note_on(1, 0, 440.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    let (l, r) = render(&mut s, 24000);
    // The lowest copy is hard left, the highest hard right
    assert!((pitch(&l[4800..24000]) - 440.0 * 2f64.powf(-0.5)).abs() < 1.0);
    assert!((pitch(&r[4800..24000]) - 440.0 * 2f64.powf(0.5)).abs() < 1.0);
    // ... each at 1/sqrt(2)
    assert!((peak(&l[4800..24000]) as f64 - 1.0 / 2f64.sqrt()).abs() < 0.01);
}

#[test]
fn a_smaller_patch_keeps_the_remaining_envelope_and_ends_once() {
    // Remove one oscillator during sustain, then repeat during release.
    for edit_at in [6600, 7500] {
        let mut s = Synth::new(SR, 1);
        s.set_patch(0, patch(vec![osc(Wave::Sine), osc(Wave::Square)]));
        s.note_on(7, 0, 440.0, 1.0, 100.0, 69.0, 0, Overrides::none());
        s.note_off(7, 7200, f64::INFINITY);
        render(&mut s, edit_at);
        s.set_patch(0, patch(vec![osc(Wave::Sine)]));
        let (tail, _) = render(&mut s, 8400 - edit_at);
        assert!(peak(&tail) > 0.1);
        assert_eq!(s.active_voices(), 1);
        let (end, _) = render(&mut s, 2400);
        assert_eq!(peak(&end[1300..]), 0.0);
        assert_eq!(s.active_voices(), 0);
        let mut ended = [0; 2];
        assert_eq!(s.take_ended(&mut ended), 1);
        assert_eq!(ended[0], 7);
    }
}

#[test]
fn restoring_removed_parts_only_affects_new_notes() {
    let mut s = Synth::new(SR, 1);
    let mut tone = osc(Wave::Sine);
    tone.envelope.sustain = 1.0;
    let mut rich = patch(vec![tone, tone]);
    rich.mods.push(ModPatch { kind: ModKind::Velocity, wave: 0, rate: 0.0, depth: 100.0, envelope: Adsr::default() });
    rich.routes.push(Route { source: 0, target: Target::Osc(0, OscParam::Volume), unit: Unit::Percentage, amount: 1.0 });
    s.set_patch(0, rich.clone());
    s.note_on(1, 0, 100.0, 1.0, 127.0, 60.0, 0, Overrides::none());
    render(&mut s, 9600);
    // Remove and restore between render calls. The old velocity route
    // and second oscillator must not resume on the surviving note.
    s.set_patch(0, patch(vec![tone]));
    s.set_patch(0, rich);
    let (held, _) = render(&mut s, 960);
    assert!((peak(&held[128..]) - 1.0).abs() < 0.01);
    s.note_off(1, s.frame(), f64::INFINITY);
    render(&mut s, 3600);
    s.note_on(2, 0, 100.0, 1.0, 127.0, 60.0, s.frame(), Overrides::none());
    let (new, _) = render(&mut s, 9600);
    assert!((peak(&new[6000..]) - 3.0).abs() < 0.01);
}

#[test]
fn typed_edits_glide_while_notes_sound() {
    let mut s = Synth::new(SR, 1);
    let mut p = osc(Wave::Square);
    p.envelope.sustain = 1.0;
    p.volume = 50.0;
    s.set_patch(0, patch(vec![p]));
    s.note_on(1, 0, 100.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    render(&mut s, 4800);
    p.volume = 100.0;
    s.set_patch(0, patch(vec![p]));
    let (l, _) = render(&mut s, 9600);
    let sq = 1.0 / 1.179;
    assert!(peak(&l[0..100]) < 0.6 * sq as f32);
    assert!((peak(&l[8000..9600]) as f64 - sq).abs() < 0.02);
}

#[test]
fn a_burst_returns_every_completion_without_growing_the_buffer() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![osc(Wave::Sine)]));
    let capacity = s.ended.capacity();
    for id in 1..=512 {
        s.note_on(id, 0, 220.0, 0.001, 100.0, 60.0, 0, Overrides::none());
    }
    render(&mut s, 128);
    for id in 1..=512 {
        s.stop(id, 128);
    }
    render(&mut s, 512);
    assert_eq!(s.active_voices(), 0);
    assert_eq!(s.ended.capacity(), capacity);
    let mut ended = [0; 512];
    assert_eq!(s.take_ended(&mut ended), 512);
    ended.sort_unstable();
    assert_eq!(ended[..], (1..=512).collect::<Vec<_>>());
}

#[test]
fn unread_completions_limit_admission_until_cancelled_or_drained() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![osc(Wave::Sine)]));
    let start = |s: &mut Synth, id| s.note_on(id, 0, 220.0, 0.001, 100.0, 60.0, s.frame(), Overrides::none());
    let queue = super::MAX_EVENTS as u32;
    let limit = super::MAX_ENDS as u32;
    for id in 1..=queue {
        assert!(start(&mut s, id));
    }
    assert!(!start(&mut s, queue + 1)); // full event queue
    render(&mut s, 128);
    for id in queue + 1..=limit {
        assert!(start(&mut s, id));
    }
    assert!(!start(&mut s, limit + 1)); // queued, sounding and unread fill the buffer
    s.unschedule(limit, 2); // removing a release cannot free a completion
    assert!(!start(&mut s, limit + 1));
    s.unschedule(limit, 1);
    assert!(start(&mut s, limit + 1));
    let mut ids = vec![0; limit as usize + 1];
    assert_eq!(s.take_ended(&mut ids[..1]), 1);
    assert!(start(&mut s, limit + 2));
    assert!(!start(&mut s, limit + 3));
    render(&mut s, 128);
    for id in s.voices.iter().filter(|v| v.active).map(|v| v.id).collect::<Vec<_>>() {
        s.stop(id, s.frame());
    }
    render(&mut s, 512);
    assert_eq!(s.take_ended(&mut ids[1..]), limit as usize);
    ids.sort_unstable();
    assert_eq!(ids, (1..=limit + 2).filter(|&id| id != limit).collect::<Vec<_>>());
    assert_eq!(s.reserved_ends, 0);
}

#[test]
fn an_instant_glide_changes_the_phase_step_between_control_updates() {
    // The voice prepares pitch every eight samples. The standalone
    // oscillator is the per-sample reference, even at off-grid events.
    let mut s = Synth::new(SR, 1);
    let mut layer = osc(Wave::Pulse);
    layer.duty = 23.0;
    layer.envelope = Adsr { attack: 0.003, decay: 0.003, sustain: 1.0, release: 0.01 };
    s.set_patch(0, patch(vec![layer]));
    s.note_on(1, 0, 3521.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    s.glide(1, 7043.0, 355, 0.0);
    s.glide(1, 439.0, 511, 0.0);
    s.glide(1, 13031.0, 769, 0.0);
    let (left, right) = render(&mut s, 1025);
    let mut reference = crate::Oscillator::new(SR, Wave::Pulse);
    reference.set_duty(0.23);
    for (i, &x) in left.iter().enumerate() {
        let hz = match i {
            0..355 => 3521.0,
            355..511 => 7043.0,
            511..769 => 439.0,
            _ => 13031.0,
        };
        let expected = reference.tick(hz) as f32;
        if i >= 288 {
            assert_eq!(x, expected, "frame {i}");
        }
    }
    assert_eq!(left, right);
}

#[test]
fn glide_moves_the_pitch() {
    let mut s = Synth::new(SR, 1);
    let mut p = osc(Wave::Sine);
    p.envelope.sustain = 1.0;
    s.set_patch(0, patch(vec![p]));
    s.note_on(1, 0, 220.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    s.glide(1, 440.0, 4800, 0.1);
    let (l, _) = render(&mut s, 24000);
    assert!((pitch(&l[1000..4800]) - 220.0).abs() < 1.0);
    assert!((pitch(&l[12000..24000]) - 440.0).abs() < 1.0);
}

#[test]
fn a_full_pool_steals_the_oldest() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![osc(Wave::Sine)]));
    for id in 0..(super::MAX_VOICES as u32 + 1) {
        s.note_on(id, 0, 220.0, 0.1, 100.0, 60.0, id as u64, Overrides::none());
    }
    render(&mut s, 256);
    let mut ended = [0u32; 4];
    assert_eq!(s.take_ended(&mut ended), 1);
    assert_eq!(ended[0], 0);
    assert_eq!(s.active_voices(), super::MAX_VOICES);
}

#[test]
fn full_pool_tracks_start_order_even_with_equal_frames_and_descending_ids() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![osc(Wave::Sine)]));
    let pool = super::MAX_VOICES as u32;
    for id in (1..=pool + 3).rev() {
        s.note_on(id, 0, 220.0, 0.01, 100.0, 60.0, 0, Overrides::none());
    }
    render(&mut s, 128);
    let mut ended = [0; 4];
    assert_eq!(s.take_ended(&mut ended), 3);
    assert_eq!(ended[..3], [pool + 3, pool + 2, pool + 1]);
}

#[test]
fn overflow_reclaims_fading_voices_before_held_notes() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![osc(Wave::Sine)]));
    // The host stops one old note on each start beyond its 64-note limit.
    // Keep the very first note held to exercise the priority over age.
    for id in 1..=96 {
        if id > 64 {
            s.stop(id - 63, 0);
        }
        s.note_on(id, 0, 220.0, 0.01, 100.0, 60.0, 0, Overrides::none());
    }
    render(&mut s, 512);
    assert_eq!(s.active_voices(), 64);
    let mut ended = [0; 96];
    let n = s.take_ended(&mut ended);
    ended[..n].sort_unstable();
    assert_eq!(ended[..n], (2..=33).collect::<Vec<_>>());
}

#[test]
fn malformed_patches_are_refused() {
    assert!(Patch::decode(&[1.0, 9.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]).is_none());
    assert!(Patch::decode(&[2.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]).is_none());
    assert!(Patch::decode(&[1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]).is_some());
}


#[test]
fn notes_play_the_patch_of_their_slot() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![osc(Wave::Sine)]));
    let mut quiet = osc(Wave::Sine);
    quiet.volume = 0.0;
    s.set_patch(1, patch(vec![quiet]));
    s.note_on(1, 1, 440.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 2400);
    assert!(peak(&l[1200..]) < 1e-6, "slot 1 is silent");
    s.note_on(2, 0, 440.0, 1.0, 100.0, 60.0, 2400, Overrides::none());
    let (l, _) = render(&mut s, 2400);
    assert!(peak(&l[1200..]) > 0.1, "slot 0 sounds");
}

#[test]
fn a_note_brings_its_own_octave_and_envelope() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![osc(Wave::Sine)]));
    let mut own = Overrides::none();
    own.0[0][0] = 1.0; // an octave up
    own.0[0][1] = 0.2; // a 200 ms attack
    s.note_on(1, 0, 220.0, 1.0, 100.0, 60.0, 0, own);
    let (l, _) = render(&mut s, 9600);
    // Still rising at 100 ms, near full by 200 ms
    let early = peak(&l[4700..4900]);
    let later = peak(&l[9400..9600]);
    assert!(early < later * 0.7, "attack {} {}", early, later);
    // 440 Hz: count rising zero crossings over the last 100 ms
    let crossings = l[4800..9600].windows(2).filter(|w| w[0] <= 0.0 && w[1] > 0.0).count();
    assert!((42..=46).contains(&crossings), "{} crossings", crossings);
}

#[test]
fn the_clock_can_follow_the_host() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![osc(Wave::Square)]));
    s.set_frame(48_000);
    s.note_on(1, 0, 220.0, 1.0, 100.0, 60.0, 48_064, Overrides::none());
    let (l, _) = render(&mut s, 128);
    assert_eq!(peak(&l[..64]), 0.0);
    assert!(peak(&l[64..]) > 0.0);
}


#[test]
fn a_release_can_be_shortened_and_a_queued_start_taken_back() {
    let mut s = Synth::new(SR, 1);
    let mut p = osc(Wave::Sine);
    p.envelope = Adsr { attack: 0.001, decay: 0.001, sustain: 1.0, release: 1.0 };
    s.set_patch(0, patch(vec![p]));
    s.note_on(1, 0, 220.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    s.note_off(1, 480, 0.01); // 10 ms, not its own second
    render(&mut s, 2400);
    let mut ended = [0u32; 4];
    assert_eq!(s.take_ended(&mut ended), 1);
    s.note_on(2, 0, 220.0, 1.0, 100.0, 60.0, 4800, Overrides::none());
    assert!(!s.unschedule(2, 2)); // release only
    assert!(!s.unschedule(3, 15)); // another note
    assert!(s.unschedule(2, 1));
    assert!(!s.unschedule(2, 1)); // already cancelled
    let (l, _) = render(&mut s, 4800);
    assert_eq!(peak(&l), 0.0);
}

#[test]
fn full_queue_keeps_off_and_stop_after_the_start() {
    for hard in [false, true] {
        let mut s = Synth::new(SR, 1);
        s.set_patch(0, patch(vec![osc(Wave::Sine)]));
        s.note_on(1, 0, 220.0, 0.1, 100.0, 60.0, 0, Overrides::none());
        render(&mut s, 128);
        s.note_on(2, 0, 220.0, 0.1, 100.0, 60.0, 512, Overrides::none());
        for i in 1..super::MAX_EVENTS {
            s.glide(1, 330.0, 640 + i as u64, 0.1);
        }
        s.note_off(1, 1800, f64::INFINITY);
        if hard {
            s.stop(2, 1801);
        } else {
            s.note_off(2, 1801, f64::INFINITY);
        }
        render(&mut s, 1800 - 128);
        assert_eq!(s.active_voices(), 2);
        assert!(s.voices.iter().filter(|v| v.active).all(|v| !v.released));
        render(&mut s, 4096);
        assert_eq!(s.active_voices(), 0);
        let mut ended = [0; 3];
        assert_eq!(s.take_ended(&mut ended), 2);
        assert!(ended.contains(&1) && ended.contains(&2));
    }
}

#[test]
fn full_queue_keeps_the_pitch_of_a_start_with_glide() {
    // SynthVoice starts at the previous pitch, then glides to the played
    // note. Either command can be the one that fills the last slot.
    for room in [1, 2] {
        let mut s = Synth::new(SR, 1);
        s.set_patch(0, patch(vec![osc(Wave::Sine)]));
        s.note_on(1, 0, 330.0, 0.1, 100.0, 64.0, 0, Overrides::none());
        render(&mut s, 128);
        for i in room..super::MAX_EVENTS {
            s.stop(3 + i as u32, 64000);
        }
        s.note_on(2, 0, 220.0, 0.1, 100.0, 69.0, 256, Overrides::none());
        s.glide(2, 440.0, 256, 0.05);
        s.note_off(1, 512, f64::INFINITY);
        let (l, _) = render(&mut s, 12000);
        assert_eq!(s.active_voices(), 1);
        assert!((pitch(&l[6000..]) - 440.0).abs() < 0.1);
    }
}

#[test]
fn full_queue_keeps_the_last_pitch_of_a_legato_line() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![osc(Wave::Sine)]));
    s.note_on(1, 0, 220.0, 0.1, 100.0, 57.0, 0, Overrides::none());
    render(&mut s, 128);
    for i in 2..super::MAX_EVENTS {
        s.stop(3 + i as u32, 64000);
    }
    s.glide(1, 330.0, 256, 0.01);
    s.glide(1, 440.0, 512, 0.01);
    s.note_off(1, 12000, f64::INFINITY);
    let (l, _) = render(&mut s, 11000);
    assert!((pitch(&l[6000..]) - 440.0).abs() < 0.1);
    render(&mut s, 4096);
    assert_eq!(s.active_voices(), 0);
}

#[test]
fn full_queue_without_glides_cancels_only_the_target_start() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![osc(Wave::Sine)]));
    s.note_on(1, 0, 220.0, 0.1, 100.0, 60.0, 0, Overrides::none());
    render(&mut s, 128);
    s.note_on(2, 0, 220.0, 0.1, 100.0, 60.0, 512, Overrides::none());
    // Fill the remaining slots with unrelated, non-replaceable events.
    for id in 3..(super::MAX_EVENTS as u32 + 2) {
        s.stop(id, 9000);
    }
    s.note_off(2, 1800, f64::INFINITY);
    render(&mut s, 4096);
    let mut ended = [0; 2];
    assert_eq!(s.take_ended(&mut ended), 1);
    assert_eq!(ended[0], 2);
    assert_eq!(s.active_voices(), 1);
    s.stop(1, s.frame());
    render(&mut s, 1024);
    assert_eq!(s.active_voices(), 0);
    assert_eq!(s.take_ended(&mut ended), 1);
    assert_eq!(ended[0], 1);
}

#[test]
fn drift_differs_from_one_seed_to_the_next() {
    let play = |seed: u64| {
        let mut s = Synth::new(SR, seed);
        let mut p = patch(vec![osc(Wave::Sawtooth)]);
        p.drift = 3.0;
        s.set_patch(0, p);
        s.note_on(1, 0, 220.0, 1.0, 127.0, 57.0, 0, Overrides::none());
        render(&mut s, 48000).0
    };
    let (a, b, a2) = (play(11), play(12345), play(11));
    assert_eq!(a, a2, "the same seed plays the same");
    let differs = a.iter().zip(&b).any(|(x, y)| (x - y).abs() > 1e-3);
    assert!(differs, "a different seed drifts differently");
}

/// Share of positive samples
fn high_share(x: &[f32]) -> f64 {
    x.iter().filter(|&&v| v > 0.0).count() as f64 / x.len() as f64
}

#[test]
fn a_pulse_plays_its_width_and_an_lfo_moves_it() {
    // duty 25: high a quarter of each cycle
    let mut s = Synth::new(SR, 1);
    let mut p = patch(vec![osc(Wave::Pulse)]);
    p.oscs[0].envelope.sustain = 1.0;
    p.oscs[0].duty = 25.0;
    s.set_patch(0, p);
    s.note_on(1, 0, 100.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 24000);
    assert!((high_share(&l[4800..24000]) - 0.25).abs() < 0.02, "{}", high_share(&l[4800..24000]));

    // a square lfo, depth 30, on duty 50 (absolute): 80 for half a second, then 20
    let mut s = Synth::new(SR, 1);
    let mut p = patch(vec![osc(Wave::Pulse)]);
    p.oscs[0].envelope.sustain = 1.0;
    p.mods.push(ModPatch { kind: ModKind::Lfo, wave: 1, rate: 1.0, depth: 30.0, envelope: Adsr::default() });
    p.routes.push(Route { source: 0, target: Target::Osc(0, OscParam::Duty), unit: Unit::Absolute, amount: 1.0 });
    s.set_patch(0, p);
    s.note_on(1, 0, 100.0, 1.0, 100.0, 60.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 48000);
    assert!((high_share(&l[4800..19200]) - 0.8).abs() < 0.03, "{}", high_share(&l[4800..19200]));
    assert!((high_share(&l[28800..43200]) - 0.2).abs() < 0.03, "{}", high_share(&l[28800..43200]));
}

#[test]
fn a_pulse_width_comes_through_the_flat_form() {
    let mut data = vec![1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0];
    data.extend_from_slice(&[4.0, 0.0, 0.0, 100.0, 1.0, 20.0, 100.0, -1.0, 20000.0, 0.0, 0.01, 0.1, 1.0, 0.05, 30.0, 0.0]);
    data.extend_from_slice(&[0.0, 1.0, 1.0, 20.0, 0.0, 0.0, 0.0, 0.0]);
    data.extend_from_slice(&[0.0, 0.0, 0.0, 6.0, 0.0, 1.0, 0.0, 0.0]);
    let p = Patch::decode(&data).unwrap();
    assert_eq!(p.oscs[0].wave, Wave::Pulse);
    assert_eq!(p.oscs[0].duty, 30.0);
    assert_eq!(p.routes[0].target, Target::Osc(0, OscParam::Duty));
}

/// A recording of a sine at `hz`, `seconds` long, at `rate`
fn sine_recording(hz: f64, seconds: f64, rate: f64) -> Vec<f32> {
    (0..(seconds * rate) as usize).map(|i| (2.0 * std::f64::consts::PI * hz * i as f64 / rate).sin() as f32).collect()
}

fn sample_osc(slot: Option<usize>, looped: bool) -> OscPatch {
    let mut p = osc(Wave::Sine);
    p.envelope = Adsr { attack: 0.0, decay: 0.0, sustain: 1.0, release: 0.01 };
    p.sample = Some(SampleSource { slot, looped });
    p
}

#[test]
fn reused_cursors_match_fresh_voices_across_wave_and_recording_changes() {
    let mut pulse = osc(Wave::Pulse);
    pulse.unison = MAX_UNISON;
    pulse.duty = 23.0;
    let mut sample = sample_osc(Some(0), true);
    sample.unison = MAX_UNISON;
    let mut narrow = pulse;
    narrow.duty = 3.0;
    narrow.unison = 1;
    let mut reused = Synth::new(SR, 37);
    for layer in [pulse, sample, narrow, sample, pulse] {
        let play = |s: &mut Synth| {
            assert!(s.set_sample(0, &sine_recording(373.0, 0.007, 44100.0), 44100.0));
            s.set_patch(0, patch(vec![layer]));
            let freq = if layer.sample.is_some() { 371.0 } else { 7043.0 };
            s.note_on(1, 0, freq, 0.1, 100.0, 60.0, s.frame(), Overrides::none());
            let audio = render(s, 1411);
            assert!(peak(&audio.0) > 0.0);
            s.stop(1, s.frame());
            render(s, 512);
            assert_eq!(s.active_voices(), 0);
            assert_eq!(s.take_ended(&mut [0; 2]), 1);
            audio
        };
        assert_eq!(play(&mut reused), play(&mut Synth::new(SR, 37)));
    }
}

#[test]
fn a_sample_plays_at_its_recorded_pitch_on_c4_and_an_octave_up_on_c5() {
    let mut s = Synth::new(SR, 1);
    // Recorded at 44.1 kHz: the synth reads it at its own rate
    assert!(s.set_sample(3, &sine_recording(300.0, 2.0, 44100.0), 44100.0));
    s.set_patch(0, patch(vec![sample_osc(Some(3), false)]));
    s.note_on(1, 0, SAMPLE_ROOT_HZ, 1.0, 100.0, 60.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 24000);
    assert!((pitch(&l[1000..20000]) - 300.0).abs() < 1.0, "{}", pitch(&l[1000..20000]));
    let mut s = Synth::new(SR, 1);
    s.set_sample(3, &sine_recording(300.0, 2.0, 44100.0), 44100.0);
    s.set_patch(0, patch(vec![sample_osc(Some(3), false)]));
    s.note_on(1, 0, SAMPLE_ROOT_HZ * 2.0, 1.0, 100.0, 72.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 24000);
    assert!((pitch(&l[1000..20000]) - 600.0).abs() < 2.0, "{}", pitch(&l[1000..20000]));
}

#[test]
fn a_sample_ends_when_its_recording_does_unless_it_loops() {
    let rec = sine_recording(300.0, 0.1, SR);
    let mut s = Synth::new(SR, 1);
    s.set_sample(0, &rec, SR);
    s.set_patch(0, patch(vec![sample_osc(Some(0), false)]));
    s.note_on(1, 0, SAMPLE_ROOT_HZ, 1.0, 100.0, 60.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 24000);
    assert!(peak(&l[0..4000]) > 0.5);
    assert_eq!(peak(&l[5000..24000]), 0.0);

    let mut s = Synth::new(SR, 1);
    s.set_sample(0, &rec, SR);
    s.set_patch(0, patch(vec![sample_osc(Some(0), true)]));
    s.note_on(1, 0, SAMPLE_ROOT_HZ, 1.0, 100.0, 60.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 24000);
    assert!(peak(&l[20000..24000]) > 0.5);
}

#[test]
fn a_sample_not_loaded_is_silent_not_a_sine() {
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![sample_osc(None, false)]));
    s.note_on(1, 0, 440.0, 1.0, 100.0, 69.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 4800);
    assert_eq!(peak(&l), 0.0);
    // An empty slot named by the patch: silent too
    let mut s = Synth::new(SR, 1);
    s.set_patch(0, patch(vec![sample_osc(Some(5), false)]));
    s.note_on(1, 0, 440.0, 1.0, 100.0, 69.0, 0, Overrides::none());
    let (l, _) = render(&mut s, 4800);
    assert_eq!(peak(&l), 0.0);
}

#[test]
fn the_flat_form_carries_a_sample_slot_and_loop() {
    let mut data = vec![0.0f32; HEADER + OSC_FIELDS];
    data[0] = VERSION;
    data[1] = 1.0;
    data[HEADER + 14] = 4.0; // slot 3
    data[HEADER + 15] = 3.0; // a sample, looped
    let p = Patch::decode(&data).unwrap();
    assert_eq!(p.oscs[0].sample, Some(SampleSource { slot: Some(3), looped: true }));
    data[HEADER + 15] = 0.0;
    assert_eq!(Patch::decode(&data).unwrap().oscs[0].sample, None);
}

#[test]
fn silent_layers_keep_the_last_decay_and_release_samples_and_finish_on_time() {
    for duration in [288, 289, 400] {
        let mut s = Synth::new(SR, 1);
        let mut layer = osc(Wave::Square);
        layer.envelope = Adsr { attack: 0.003, decay: 0.003, sustain: 0.0, release: 0.003 };
        s.set_patch(0, patch(vec![layer]));
        s.note_on(1, 0, 100.0, 1.0, 100.0, 60.0, 0, Overrides::none());
        let (l, _) = render(&mut s, duration);
        assert_ne!(l[287], 0.0);
        assert!(l[288..].iter().all(|&x| x == 0.0));
        s.note_off(1, duration as u64, f64::INFINITY);
        let (tail, _) = render(&mut s, 143);
        assert_eq!(s.active_voices(), 1);
        let (last, _) = render(&mut s, 1);
        assert_eq!(s.active_voices(), 0);
        assert_eq!(peak(&tail) > 0.0, duration == 288);
        assert_eq!(last[0] != 0.0, duration == 288);
        let mut ids = [0; 2];
        assert_eq!(s.take_ended(&mut ids), 1);
        assert_eq!(ids[0], 1);
        s.note_on(2, 0, 100.0, 1.0, 100.0, 60.0, s.frame(), Overrides::none());
        assert!(peak(&render(&mut s, 144).0) > 0.5);
    }
}

#[test]
fn muted_layers_still_track_phase_and_filter_state() {
    let run = |muted| {
        let mut s = Synth::new(SR, 1);
        let mut layer = osc(Wave::Sawtooth);
        layer.filter = Some(Mode::Lowpass);
        layer.volume = if muted { 0.0 } else { 100.0 };
        s.set_patch(0, patch(vec![layer]));
        s.note_on(1, 0, 373.0, 1.0, 100.0, 60.0, 0, Overrides::none());
        render(&mut s, 813);
        s.set_param(0, 0, 0, super::OSC_VOLUME, 100.0);
        render(&mut s, 32000);
        render(&mut s, 256)
    };
    let unmuted = run(true);
    assert!(peak(&unmuted.0) > 0.1);
    assert_eq!(unmuted, run(false));
}

#[test]
fn layered_audio_is_independent_of_where_the_host_splits_a_control_step() {
    let run = |block: usize| {
        let mut s = Synth::new(SR, 37);
        let mut pulse = osc(Wave::Pulse);
        pulse.unison = MAX_UNISON;
        pulse.filter = Some(Mode::Lowpass);
        pulse.cutoff = 8500.0;
        let mut saw = osc(Wave::Sawtooth);
        saw.envelope = Adsr { attack: 0.003, decay: 0.003, sustain: 0.0, release: 0.003 };
        let mut sound = patch(vec![pulse, sample_osc(Some(0), true), saw]);
        sound.mods.push(ModPatch { kind: ModKind::Lfo, wave: 0, rate: 5.0, depth: 40.0, envelope: Adsr::default() });
        sound.routes.push(Route { source: 0, target: Target::Osc(0, OscParam::Duty), unit: Unit::Absolute, amount: 1.0 });
        s.set_sample(0, &[0.1, 0.5, -0.4, -0.3, 0.2], 44100.0);
        s.set_patch(0, sound);
        s.note_on(1, 0, 3521.0, 0.1, 86.0, 60.0, 3, Overrides::none());
        s.glide(1, 7043.0, 355, 0.0);
        s.glide(1, 440.0, 999, 0.01);
        s.note_off(1, 2037, f64::INFINITY);
        let (mut l, mut r) = (vec![0.0; 6400], vec![0.0; 6400]);
        for (left, right) in l.chunks_mut(block).zip(r.chunks_mut(block)) {
            s.render(left, right);
        }
        assert!(peak(&l) > 0.01 && l != r);
        let mut ids = [0; 2];
        assert_eq!(s.take_ended(&mut ids), 1);
        assert_eq!(ids[0], 1);
        (l, r)
    };
    assert_eq!(run(1), run(128));
}

#[test]
fn a_single_unfiltered_wave_matches_the_standalone_oscillator_through_release() {
    use super::modulator::Envelope;
    for wave in [Wave::Sine, Wave::Triangle, Wave::Pulse, Wave::Square, Wave::Sawtooth] {
        let mut s = Synth::new(SR, 19);
        let mut layer = osc(wave);
        layer.duty = 23.0;
        layer.volume = 41.0;
        let e = layer.envelope;
        let mut env = Envelope::idle();
        env.start(SR, e.attack, e.decay, e.sustain, e.release);
        let mut reference = crate::Oscillator::new(SR, wave);
        reference.set_duty(0.23);
        s.set_patch(0, patch(vec![layer]));
        s.note_on(1, 0, 3521.0, 0.7, 100.0, 60.0, 0, Overrides::none());
        s.note_off(1, 913, f64::INFINITY);
        let (left, right) = render(&mut s, 3457);
        assert_eq!(left, right);
        for (i, x) in left.iter().enumerate() {
            if i == 913 {
                env.release();
            }
            let expected = reference.tick(3521.0) * (env.tick() * 0.41) * 0.7;
            assert_eq!(*x, expected as f32, "{wave:?} frame {i}");
        }
    }
}

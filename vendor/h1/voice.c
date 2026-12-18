/*
 * Clarity's single-note host for Jake Handy's h1 (MIT, see ../../public/h1-LICENSE.txt).
 * The two instrument renderers are excerpts of h1. This adapts synth.c's
 * control blocks and dry mix. Every note owns a fresh, fixed-size WASM
 * memory, including its own oscillators, filters and release.
 */
#include "dsp.h"

#define NALGO 9
#define CTRL 32
#define CAPACITY 512

typedef struct Voice {
    int gate, idx;
    f32 pitch, env, age, r1, r2, ph[6], s[14];
    uint32_t u[3];
} Voice;

typedef struct Blk {
    f32 k[4], sr, isr, bend;
    int algo;
} Blk;

#include "inst_koi.h"
#include "inst_tide.h"

f32 sin_tab[SIN_N + 1];
static Voice voice;
static Blk block;
static f32 stereo[2][CAPACITY];
static f32 left, right, vk, lp, lp2;
static f32 attack, decay, sustain, release;
static int attacking;

/* The instrument defaults from inst_koi and inst_tide. The knobs themselves
 * come from Clarity. Boot is called exactly once on a new instance. */
uintptr_t boot(f32 rate, int aurora, f32 midi, f32 velocity, uint32_t seed)
{
    for (int i = 0; i <= SIN_N; i++)
        sin_tab[i] = sin_turns((f32)i / (f32)SIN_N);
    block.sr = rate;
    block.isr = 1.0f / rate;
    block.algo = aurora ? 3 : 2;
    voice.pitch = midi;
    voice.gate = 1;
    voice.idx = seed & 7;
    seed = 0x02f6e2b1u + seed * 0x9e3779b9u;
    voice.r1 = rng_f(&seed);
    voice.r2 = rng_f(&seed);
    if (aurora) tide_note(&voice, &block);
    else koi_note(&voice, &block);

    attacking = 1;
    attack = 0.0015f * exp2fx((aurora ? 55 : 0) * 0.114f);
    decay = 0.02f * exp2fx(60 * 0.08f);
    sustain = aurora ? 0.8f : 1.0f;
    release = 0.015f * exp2fx((aurora ? 62 : 78) * 0.084f);

    /* h1 velocity gain and two-pole brightness, algo_gain and keyboard pan. */
    f32 x = sat(velocity);
    f32 fc = 12000.0f * exp2fx((x - 1.0f) * 5.0f);
    vk = x == 1.0f ? 1.0f : 1.0f - exp2fx(-H1_TAU * fc * block.isr * 1.442695f);
    f32 gain = 0.3f * (aurora ? 1.259f : 1.189f) * (x > 0 ? 0.1f + 0.9f * x * x : 0);
    f32 pan = clampf((midi - 64.0f) / 40.0f, -0.45f, 0.45f);
    left = gain * (1.0f - maxf(0, pan) * 0.8f);
    right = gain * (1.0f + minf(0, pan) * 0.8f);
    return (uintptr_t)stereo;
}

static void step(int n, const f32 *knobs, f32 *l, f32 *r)
{
    const f32 dt = (f32)n * block.isr;
    const f32 smooth = voice.age ? 0.06f : 1.0f;
    for (int i = 0; i < 4; i++)
        block.k[i] += (sat(knobs[i] * 0.01f) - block.k[i]) * smooth;

    f32 sample[CTRL];
    if (block.algo == 3) {
        tide_block(&block);
        tide_render(&voice, &block, sample, n);
    } else {
        koi_block(&block);
        koi_render(&voice, &block, sample, n);
    }
    voice.age += dt;

    f32 env = voice.env;
    if (!voice.gate) {
        voice.env -= env * onepole_k(release, block.sr / n) + 0.00002f;
        if (voice.env <= 0.0003f) voice.env = 0;
    } else if (attacking) {
        voice.env = minf(1, env + dt / attack);
        attacking = voice.env < 1;
    } else {
        voice.env += (sustain - env) * onepole_k(decay, block.sr / n);
    }

    const f32 delta = (voice.env - env) / n;
    for (int i = 0; i < n; i++, env += delta) {
        f32 value = sample[i] * env;
        if (vk < 1) {
            lp += (value - lp) * vk;
            lp2 += (lp - lp2) * vk;
            value = lp2;
        }
        l[i] = value * left;
        r[i] = value * right;
    }
    if (block.algo == 2) koi_post(&block, l, r, n);
}

int render(unsigned frames, int held, f32 cents, f32 a, f32 b, f32 c, f32 d)
{
    if (frames > CAPACITY) return 0;
    const f32 knobs[] = {a, b, c, d};
    voice.gate = held;
    block.bend = cents * 0.01f;
    for (unsigned i = 0; i < frames; i += CTRL)
        step(imin(CTRL, frames - i), knobs, stereo[0] + i, stereo[1] + i);
    return 1;
}

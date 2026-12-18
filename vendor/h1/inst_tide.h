/* h1 - TIDE: the pad. Detuned saws through a slow filter, and a night sea under whatever the
 * algorithm hangs in the sky. The keyboard lies across the water: every note lifts a swell at its
 * own place and lights a star above it.
 *
 *   K1 GLOW    filter cutoff                           the moon climbs and fills
 *   K2 HALO    resonance                               rings around it
 *   K3 DRIFT   detune and wander                       the sea gets choppy
 *   K4 SURGE   slow swells of filter and level         the whole sea heaves
 */

/* ---- sound ------------------------------------------------------------------------------ */
static struct {
    int algo;
    f32 cut, q, det, drift, surge;
} D;

static void tide_block(const Blk *b)
{
    D.algo = b->algo;
    D.cut = 70.0f * exp2fx(b->k[0] * 7.3f);
    D.q = 0.65f + b->k[1] * b->k[1] * 9.0f;
    D.det = 0.03f + 0.42f * b->k[2] * b->k[2];           /* semitones */
    D.drift = b->k[2];
    D.surge = b->k[3];
}

static void tide_note(Voice *v, const Blk *b)
{
    (void)b;
    if (!v->u[0]) v->u[0] = 0x51ED270Bu + v->idx * 3571u;
    if (v->env < 0.001f) {
        v->s[0] = v->s[1] = 0.0f;
        v->ph[4] = v->r1;
        v->ph[5] = v->r2;
    }
}

static void tide_render(Voice *v, const Blk *b, f32 *out, int n)
{
    Svf f;
    f32 pitch = v->pitch + b->bend, det = D.det, cut, oct = 0.0f, l1, l2, amp, bpmix = 0.0f, nz = 0.0f, sub = 0.0f, hi = 0.0f, duty = 0.5f;
    f32 da, db, dc, dd, pa = v->ph[0], pb = v->ph[1], pc = v->ph[2], pd = v->ph[3], q = D.q, shim = 0.0f;
    int i, algo = D.algo;

    /* each voice wanders a little by itself, and breathes on its own slow clock */
    v->s[3] += (rng_s(&v->u[0]) - v->s[3]) * 0.004f;
    v->s[2] += (v->s[3] - v->s[2]) * 0.01f;
    pitch += v->s[2] * D.drift * 2.2f;
    v->ph[4] = fractf(v->ph[4] + (0.07f + 0.5f * D.surge * D.surge) * (0.8f + 0.4f * v->r2) * (f32)n * b->isr);
    v->ph[5] = fractf(v->ph[5] + 0.31f * (f32)n * b->isr);
    l1 = tsin(v->ph[4]);
    l2 = tsin(v->ph[5]);
    oct = D.surge * 1.8f * l1 - 1.3f * exp2fx(-v->age * 1.6f);       /* the filter blooms open after the note starts */
    amp = 1.0f - 0.4f * D.surge * (0.5f - 0.5f * tsin(v->ph[4] + 0.2f));

    switch (algo) {
    default: sub = 0.5f; break;                                       /* MOON */
    case 1: hi = 0.3f; oct += 1.0f; break;                            /* SUN */
    case 2: bpmix = 0.6f; duty = 0.5f + 0.38f * l2; break;            /* ECLIPSE */
    case 3: shim = sat(v->age * 0.6f) * (0.5f + 0.5f * l2); oct += 0.5f * l2; break;   /* AURORA */
    case 4: nz = 0.3f; det *= 2.5f; q += 1.5f; v->s[5] += (rng_s(&v->u[0]) - v->s[5]) * 0.02f; oct += v->s[5] * 2.0f; break;   /* STORM */
    case 5: nz = 0.9f; bpmix = 0.7f; sub = 0.45f; oct += (pitch - 60.0f) * (1.0f / 14.0f); break;   /* FOG */
    case 6: pitch += 12.0f * exp2fx(-v->age * 8.0f); oct += 1.3f * exp2fx(-v->age * 1.6f) + 3.2f * exp2fx(-v->age * 2.6f); break;   /* COMET */
    case 7: pitch -= 12.0f; sub = 0.9f; oct -= 0.8f; break;           /* ABYSS */
    }
    if (algo == 5) amp *= 2.2f;
    cut = D.cut * exp2fx(oct + (pitch - 60.0f) * (1.0f / 30.0f));
    v->s[4] += (cut - v->s[4]) * 0.25f;
    svf_set(&f, v->s[4], q, b->isr);

    da = minf(mtof(pitch) * b->isr, 0.45f);
    db = minf(da * exp2fx(det * (1.0f / 12.0f)), 0.45f);
    dc = da * exp2fx(-det * 0.8f * (1.0f / 12.0f));
    dd = sub > 0.0f ? da * 0.5f : (shim > 0.0f ? minf(da * 3.0f, 0.45f) : minf(da * 2.0f, 0.45f));

    for (i = 0; i < n; i++) {
        f32 x, lo, bp;
        switch (algo) {
        case 2: x = 0.5f * (pulse_bl(pa, da, duty) + pulse_bl(pb, db, 1.0f - duty * 0.9f)); break;
        case 5: x = 0.12f * saw_bl(pa, da); break;
        default: x = 0.36f * (saw_bl(pa, da) + saw_bl(pb, db) + saw_bl(pc, dc)); break;
        }
        if (sub > 0.0f) x += sub * tsin(pd);
        else if (hi > 0.0f) x += hi * saw_bl(pd, dd);
        if (nz > 0.0f) x += nz * noise_s(&v->u[0]);
        SVF_TICK(f, &v->s[0], x, lo, bp);
        x = lo + (bp - lo) * bpmix;
        if (shim > 0.0f) x += 0.16f * shim * (tsin(pd) + 0.6f * tsin(pd * 2.0f));
        out[i] = x * amp;
        pa += da; if (pa >= 1.0f) pa -= 1.0f;
        pb += db; if (pb >= 1.0f) pb -= 1.0f;
        pc += dc; if (pc >= 1.0f) pc -= 1.0f;
        pd += dd; if (pd >= 1.0f) pd -= 1.0f;
    }
    v->ph[0] = pa; v->ph[1] = pb; v->ph[2] = pc; v->ph[3] = pd;
}

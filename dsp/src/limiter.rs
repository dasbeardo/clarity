//! A stereo sample-peak limiter for the master bus. It looks a few
//! milliseconds ahead, so the gain is already down when a peak arrives and
//! it fits under the ceiling. A quiet signal passes unchanged after
//! release, delayed by the lookahead. Intersample peaks are not measured.
//!
//! How the ceiling is kept: each sample asks for the gain that would bring
//! it down to the ceiling (1 if it is already under). The gain applied to a
//! sample is an average of the lowest requests in the windows around it,
//! every one of which includes its own, so it can never be higher than
//! what that sample asked for. The average is what makes the gain move in a
//! ramp over the lookahead rather than a step; the slow release keeps it
//! from following a low note's every cycle.

/// How far ahead it looks, and so how late its output is (seconds)
pub const LOOKAHEAD: f64 = 0.005;
/// How long the gain takes to come most of the way back (seconds)
const RELEASE: f64 = 0.12;

pub struct Limiter {
    lookahead: usize,
    // The sound, held back by the lookahead: one ring a side
    delay: [Vec<f32>; 2],
    pos: usize,
    // The lowest request among the last `lookahead + 1`: a queue of
    // candidates in rising order, each with the sample it came from
    queue_gain: Vec<f64>,
    queue_at: Vec<u64>,
    head: usize,
    len: usize,
    now: u64,
    // That minimum, let back up slowly
    held: f64,
    release: f64,
    // The last `lookahead` held values and their sum
    recent: Vec<f64>,
    recent_pos: usize,
    sum: f64,
}

impl Limiter {
    pub fn new(sample_rate: f64) -> Limiter {
        let rate = if sample_rate.is_finite() && sample_rate > 0.0 { sample_rate } else { 48000.0 };
        let lookahead = ((LOOKAHEAD * rate).round() as usize).max(1);
        Limiter {
            lookahead,
            delay: [vec![0.0; lookahead], vec![0.0; lookahead]],
            pos: 0,
            queue_gain: vec![1.0; lookahead + 2],
            queue_at: vec![0; lookahead + 2],
            head: 0,
            len: 0,
            now: 0,
            held: 1.0,
            release: 1.0 - (-1.0 / (RELEASE * rate)).exp(),
            recent: vec![1.0; lookahead],
            recent_pos: 0,
            sum: lookahead as f64,
        }
    }

    /// How late the output is, in samples
    pub fn latency(&self) -> usize {
        self.lookahead
    }

    /// One stereo sample in, the one from `latency()` samples ago out.
    /// `ceiling` is linear (1 = full scale).
    #[inline]
    pub fn tick(&mut self, l: f64, r: f64, ceiling: f64) -> (f64, f64) {
        // Whatever arrives, what leaves is a number under the ceiling
        let ceiling = if ceiling.is_finite() { ceiling.clamp(1.0e-3, 1.0) } else { 1.0 };
        let l = if l.is_finite() { l } else { 0.0 };
        let r = if r.is_finite() { r } else { 0.0 };

        let peak = l.abs().max(r.abs());
        let request = if peak > ceiling { ceiling / peak } else { 1.0 };

        // The lowest request in the window: drop candidates this one beats,
        // add it, drop the one that has left the window
        let size = self.queue_gain.len();
        while self.len > 0 && self.queue_gain[(self.head + self.len - 1) % size] >= request {
            self.len -= 1;
        }
        let back = (self.head + self.len) % size;
        self.queue_gain[back] = request;
        self.queue_at[back] = self.now;
        self.len += 1;
        if self.queue_at[self.head] + (self.lookahead as u64) < self.now {
            self.head = (self.head + 1) % size;
            self.len -= 1;
        }
        self.now += 1;
        let lowest = self.queue_gain[self.head];

        // Down at once, back up slowly
        let risen = self.held + (1.0 - self.held) * self.release;
        self.held = if lowest < risen { lowest } else { risen };

        // The average of the last `lookahead` of those: a ramp into each peak
        self.sum += self.held - self.recent[self.recent_pos];
        self.recent[self.recent_pos] = self.held;
        self.recent_pos += 1;
        if self.recent_pos == self.lookahead {
            self.recent_pos = 0;
            // Adding and taking away for hours lets the sum drift: make it
            // exact again once a turn
            self.sum = self.recent.iter().sum();
        }
        let gain = (self.sum / self.lookahead as f64).min(1.0);

        let out_l = self.delay[0][self.pos] as f64 * gain;
        let out_r = self.delay[1][self.pos] as f64 * gain;
        self.delay[0][self.pos] = l as f32;
        self.delay[1][self.pos] = r as f32;
        self.pos += 1;
        if self.pos == self.lookahead {
            self.pos = 0;
        }
        // The arithmetic above keeps to the ceiling; this is for the last
        // bit of rounding
        (out_l.clamp(-ceiling, ceiling), out_r.clamp(-ceiling, ceiling))
    }

    /// A block; a missing input is silence, a missing right side copies
    /// the left. Returns how much is still going on (the block's peak plus
    /// how far the gain is from rest), so the caller can tell when it has
    /// nothing left to do.
    pub fn process(
        &mut self,
        in_l: Option<&[f32]>,
        in_r: Option<&[f32]>,
        out_l: &mut [f32],
        mut out_r: Option<&mut [f32]>,
        ceiling: f64,
    ) -> f32 {
        let in_r = in_r.or(in_l);
        let mut peak = 0.0f64;
        for i in 0..out_l.len() {
            let l = in_l.map_or(0.0, |b| b[i] as f64);
            let r = in_r.map_or(0.0, |b| b[i] as f64);
            let (ol, or) = self.tick(l, r, ceiling);
            out_l[i] = ol as f32;
            if let Some(out) = out_r.as_deref_mut() {
                out[i] = or as f32;
            }
            let a = ol.abs().max(or.abs());
            if a > peak {
                peak = a;
            }
        }
        (peak + (1.0 - self.held)) as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_peak_on_the_right_also_controls_the_left() {
        let mut limiter = Limiter::new(48000.0);
        let n = limiter.latency();
        assert_eq!(limiter.tick(1.0, -4.0, 0.8), (0.0, 0.0));
        for _ in 1..n {
            assert_eq!(limiter.tick(0.0, 0.0, 0.8), (0.0, 0.0));
        }
        let (l, r) = limiter.tick(0.0, 0.0, 0.8);
        assert!((l - 0.2).abs() < 1e-10);
        assert!((r + 0.8).abs() < 1e-10);
        for _ in 0..4800 {
            let (l, r) = limiter.tick(f64::NAN, f64::INFINITY, 0.8);
            assert!(l.is_finite() && r.is_finite());
        }
    }
}

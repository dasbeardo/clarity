/**
 * One shared smooth-noise buffer per AudioContext. The buffer wiggles at
 * NOISE_BASE_RATE Hz so playbackRate maps 1:1 to the requested rate.
 *
 * The buffer loops seamlessly (its last segment glides back to its first
 * value), so each voice can start it at a random point and no voice hears
 * a jump where the loop wraps.
 */
export const NOISE_BASE_RATE = 1;

const buffers = new WeakMap();

export function getSharedNoiseBuffer(audioContext) {
  let buffer = buffers.get(audioContext);
  if (buffer) return buffer;

  const sampleRate = audioContext.sampleRate;
  // Smooth random walk: interpolated control points, 4 per base-rate cycle
  const interval = Math.max(1, Math.floor(sampleRate / (NOISE_BASE_RATE * 4)));
  const segments = Math.max(2, Math.round((10 * sampleRate) / interval)); // ~10 s
  const size = segments * interval;
  buffer = audioContext.createBuffer(1, size, sampleRate);
  const data = buffer.getChannelData(0);

  const points = [];
  for (let i = 0; i < segments; i++) points.push(Math.random() * 2 - 1);
  points.push(points[0]); // the loop closes on its starting value

  for (let i = 0; i < size; i++) {
    const cp = Math.floor(i / interval);
    const t = (i - cp * interval) / interval;
    const smoothT = t * t * (3 - 2 * t);
    data[i] = points[cp] + (points[cp + 1] - points[cp]) * smoothT;
  }

  buffers.set(audioContext, buffer);
  return buffer;
}

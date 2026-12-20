/**
 * Recording the master output: a compressed file through the browser's
 * MediaRecorder (webm, or mp4 on Safari) and, alongside it, the raw
 * samples for a WAV file. Both start and stop together; which one is
 * downloaded is chosen when the recording stops.
 *
 * The samples come from a small AudioWorklet on the audio thread (a
 * ScriptProcessor where the browser has none), so a busy page can't
 * drop pieces of the WAV.
 */

/** The file extension for a MediaRecorder mime type ("audio/webm;codecs=opus" → "webm") */
export function recordingExtension(mimeType) {
  const type = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (type.endsWith('/webm')) return 'webm';
  if (type.endsWith('/ogg')) return 'ogg';
  if (type.endsWith('/mp4') || type.endsWith('/aac') || type.endsWith('/x-m4a')) return 'm4a';
  if (type.endsWith('/mpeg')) return 'mp3';
  if (type.endsWith('/wav')) return 'wav';
  return 'webm';
}

/**
 * A 16-bit PCM WAV file from channel data. `channels` is an array of
 * Float32Arrays (all the same length), `sampleRate` in Hz. Returns a
 * Uint8Array of the whole file.
 */
export function encodeWav(channels, sampleRate) {
  const count = channels.length || 1;
  const frames = channels[0]?.length || 0;
  const dataBytes = frames * count * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const text = (at, s) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);          // fmt chunk size
  view.setUint16(20, 1, true);           // PCM
  view.setUint16(22, count, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * count * 2, true); // bytes per second
  view.setUint16(32, count * 2, true);   // bytes per frame
  view.setUint16(34, 16, true);          // bits per sample
  text(36, 'data');
  view.setUint32(40, dataBytes, true);
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < count; c++) {
      const v = Math.max(-1, Math.min(1, channels[c]?.[i] || 0));
      view.setInt16(at, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      at += 2;
    }
  }
  return new Uint8Array(buffer);
}

/** Join captured blocks ([[left, right], ...]) into one Float32Array per channel */
export function joinBlocks(blocks, channelCount = 2) {
  const frames = blocks.reduce((n, b) => n + (b[0]?.length || 0), 0);
  const out = Array.from({ length: channelCount }, () => new Float32Array(frames));
  let at = 0;
  for (const block of blocks) {
    const n = block[0]?.length || 0;
    for (let c = 0; c < channelCount; c++) out[c].set(block[c] || block[0], at);
    at += n;
  }
  return out;
}

const WORKLET = `
class ClarityPcmTap extends AudioWorkletProcessor {
  constructor() { super(); this.on = true; this.port.onmessage = () => { this.on = false; }; }
  process(inputs) {
    const input = inputs[0];
    if (input && input.length) {
      const left = input[0].slice();
      const right = (input[1] || input[0]).slice();
      this.port.postMessage([left, right], [left.buffer, right.buffer]);
    }
    return this.on;
  }
}
registerProcessor('clarity-pcm-tap', ClarityPcmTap);
`;

const tapLoaded = new WeakSet();

/**
 * Start capturing `source` (an AudioNode) as raw samples. Resolves to
 * { stop() → { channels, sampleRate } }, or null where the browser
 * can't capture.
 */
export async function startPcmCapture(ctx, source) {
  const blocks = [];
  if (ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
    try {
      if (!tapLoaded.has(ctx)) {
        const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
        try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
        tapLoaded.add(ctx);
      }
      const node = new AudioWorkletNode(ctx, 'clarity-pcm-tap', {
        numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit',
      });
      node.port.onmessage = (e) => blocks.push(e.data);
      source.connect(node);
      return {
        stop() {
          node.port.postMessage('stop');
          try { source.disconnect(node); } catch (e) { /* already gone */ }
          return { channels: joinBlocks(blocks), sampleRate: ctx.sampleRate };
        },
      };
    } catch (e) {
      // Fall through to the ScriptProcessor
    }
  }
  if (typeof ctx.createScriptProcessor !== 'function') return null;
  const node = ctx.createScriptProcessor(4096, 2, 2);
  node.onaudioprocess = (e) => {
    const b = e.inputBuffer;
    blocks.push([b.getChannelData(0).slice(), (b.numberOfChannels > 1 ? b.getChannelData(1) : b.getChannelData(0)).slice()]);
  };
  source.connect(node);
  node.connect(ctx.destination); // silent: it writes nothing to its output
  return {
    stop() {
      try { source.disconnect(node); node.disconnect(); } catch (e) { /* already gone */ }
      return { channels: joinBlocks(blocks), sampleRate: ctx.sampleRate };
    },
  };
}

/** Download a Blob as `filename`; the link stays valid long enough for the download to finish */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** "clarity-2026-12-20-14-05-09" (local time), the stem of a recording's file name */
export function recordingStem(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `clarity-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`;
}

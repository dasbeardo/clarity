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
 * Keep the browser recording until the requested file is ready. Its last
 * chunk arrives before the stop event, including on an automatic stop.
 */
export function startTake(recorder) {
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise(resolve => { recorder.onstop = resolve; });
  recorder.start();
  return {
    get mimeType() { return recorder.mimeType; },
    async stop(format, pcm) {
      if (recorder.state !== 'inactive') recorder.stop();
      try {
        const captured = await pcm?.stop({ discard: format !== 'wav' });
        if (format === 'wav' && captured?.channels[0]?.length) {
          const bytes = encodeWav(captured.channels, captured.sampleRate);
          return new Blob([bytes], { type: 'audio/wav' });
        }
      } catch {
        // A failed tap or an oversized WAV can still have a usable compressed take.
      }
      await stopped;
      if (!chunks.length) return null;
      const type = recorder.mimeType || chunks[0].type || 'audio/webm';
      return new Blob(chunks, { type });
    },
  };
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
class HotmixPcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = true;
    this.port.onmessage = () => {
      this.on = false;
      this.port.postMessage('stopped');
    };
  }
  process(inputs) {
    if (!this.on) return false;
    const input = inputs[0];
    if (input && input.length) {
      const left = input[0].slice();
      const right = (input[1] || input[0]).slice();
      this.port.postMessage([left, right], [left.buffer, right.buffer]);
    }
    return true;
  }
}
registerProcessor('hotmix-pcm-tap', HotmixPcmTap);
`;

const tapLoaded = new WeakSet();

/**
 * Start capturing `source` (an AudioNode) as raw samples. Resolves to
 * a tap or null. Await tap.stop() for { channels, sampleRate } or null
 * if the tap failed. Pass { discard: true } to release a compressed take
 * without waiting for or joining the PCM blocks.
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
      const node = new AudioWorkletNode(ctx, 'hotmix-pcm-tap', {
        numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit',
      });
      // Blocks posted by the renderer can still be queued on a busy page
      // at stop time. Its final message shares their port and follows them.
      let finish;
      const drained = new Promise(resolve => { finish = resolve; });
      node.port.onmessage = (e) => {
        if (e.data === 'stopped') finish(true);
        else blocks.push(e.data);
      };
      node.onprocessorerror = () => finish(false);
      source.connect(node);
      return {
        async stop({ discard = false } = {}) {
          let timeout;
          try {
            node.port.postMessage('stop');
            if (discard) return null;
            // A suspended context may never acknowledge. Keep the browser
            // recording available instead of saving a truncated WAV.
            timeout = setTimeout(() => finish(false), 1000);
            if (!await drained) return null;
            return { channels: joinBlocks(blocks), sampleRate: ctx.sampleRate };
          } finally {
            clearTimeout(timeout);
            node.port.onmessage = null;
            node.onprocessorerror = null;
            try { source.disconnect(node); } catch (e) { /* already gone */ }
          }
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
    stop({ discard = false } = {}) {
      try { source.disconnect(node); node.disconnect(); } catch (e) { /* already gone */ }
      if (discard) return null;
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

/** "hotmix-2026-12-20-14-05-09" (local time), the stem of a recording's file name */
export function recordingStem(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `hotmix-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-${p(date.getHours())}-${p(date.getMinutes())}-${p(date.getSeconds())}`;
}

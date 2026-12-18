const extensions = {
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'video/mp4': 'mp4',
  'audio/webm': 'webm', 'video/webm': 'webm', 'audio/ogg': 'ogg', 'video/ogg': 'ogg',
  'audio/mpeg': 'mp3', 'audio/aac': 'aac', 'audio/wav': 'wav', 'audio/flac': 'flac',
};

// The engine owns its master stream. A take only controls the encoder.
export function createRecorder({ onReady, onError, onChange } = {}) {
  let current = null, state = 'idle';

  function change(next) {
    state = next;
    onChange?.(state);
  }

  function finish(take) {
    if (current !== take) return;
    const { recorder, chunks } = take;
    clearTimeout(take.timeout);
    recorder.onstart = recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
    if (state === 'recording') take.error ??= new Error('Recording ended unexpectedly.');
    current = null;
    change('idle');
    if (!chunks.length) {
      onError?.(take.error ?? new Error('No audio was recorded.'));
      return;
    }

    // Safari can clear mimeType at stop. Prefer the encoded bytes' own type.
    const encoded = chunks.find(chunk => /^(audio|video)\//i.test(chunk.type))?.type;
    const type = encoded || take.type || recorder.mimeType || 'application/octet-stream';
    const extension = extensions[type.split(';')[0].trim().toLowerCase()] ?? 'bin';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    if (take.error) onError?.(take.error);
    try {
      onReady?.(new Blob(chunks, { type }), `clarity-${stamp}${take.error ? '-partial' : ''}.${extension}`);
    } catch (error) {
      onError?.(error);
    }
  }

  function stop() {
    if (state !== 'recording') return;
    const take = current;
    change('stopping');
    // An error can precede the last data and stop events. Wait for them,
    // but save the existing chunks if the encoder stops responding.
    take.timeout = setTimeout(() => {
      take.error ??= new Error('The audio encoder stopped responding.');
      finish(take);
    }, 10000);
    try {
      if (take.recorder.state !== 'inactive') take.recorder.stop();
    } catch (error) {
      take.error ??= error;
      finish(take);
    }
  }

  function start(stream) {
    if (current) return;
    try {
      if (!stream || stream.active === false) throw new Error('The master output is unavailable.');
      if (typeof MediaRecorder !== 'function') throw new Error('This browser cannot record audio.');
      const recorder = new MediaRecorder(stream);
      const take = { recorder, chunks: [] };
      recorder.onstart = () => { take.type ||= recorder.mimeType; };
      recorder.ondataavailable = ({ data }) => {
        if (data.size) take.chunks.push(data);
        take.type ||= recorder.mimeType;
      };
      recorder.onstop = () => finish(take);
      recorder.onerror = event => {
        if (current !== take || take.error) return;
        take.error = event.error ?? new Error('The audio encoder stopped.');
        stop();
      };
      // Ask for periodic chunks so an interruption can still leave a take.
      recorder.start(1000);
      take.type = recorder.mimeType;
      current = take;
    } catch (error) {
      onError?.(error);
      return;
    }
    change('recording');
  }

  return { start, stop, get state() { return state; } };
}

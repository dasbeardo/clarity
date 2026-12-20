import { createRecorder } from '../engine/recording.js';
import { encodeWav, startPcmCapture, recordingStem } from '../recording.js';
import { holdStatus, clearHeldStatus, formatElapsed } from './status.js';
import './take-recorder.css';

// Both stops end the same post-effects capture. Only an explicit download
// command chooses a format in advance. Neither path touches the transport.
export function bindTakeRecorder(engine, onRecording) {
  const button = document.getElementById('record-take');
  const time = button.querySelector('span');
  const tray = document.getElementById('recorded-take');
  const status = tray.querySelector('span');
  const dismiss = tray.querySelector('button');
  const compressed = tray.querySelector('a');
  const wav = document.createElement('a');
  compressed.before(wav);
  const choices = [wav, compressed];
  let take, timer;

  function clear() {
    take = null;
    for (const link of choices) {
      // Safari can start reading the blob after the click returns.
      const url = link.href;
      if (url) setTimeout(() => URL.revokeObjectURL(url), 30000);
      link.removeAttribute('href');
      link.hidden = true;
    }
    tray.hidden = true;
    status.textContent = '';
  }

  function offer(link, blob, extension) {
    link.href = URL.createObjectURL(blob);
    // Give both exports the same local timestamp even if the encoder lags.
    link.download = take.stem + (take.warning ? '-partial' : '') + extension;
    link.hidden = false;
    if (take.download === link) link.click();
  }

  function showChoices() {
    tray.hidden = false;
    if (compressed.hidden && wav.hidden) {
      status.textContent = take.started == null ? 'Couldn’t start recording' : 'No audio recorded';
    } else if (compressed.hidden) {
      status.textContent = 'Compressed unavailable';
    } else if (take.warning) {
      status.textContent = 'Save partial take';
    } else {
      status.textContent = wav.hidden ? 'WAV unavailable' : 'Save take';
    }
    if (take.focus && !document.hidden && [button, document.body].includes(document.activeElement)) {
      (choices.find(link => !link.hidden) || dismiss).focus();
    }
  }

  function beginCapture(current) {
    current.started = engine.audioContext.currentTime;
    startPcmCapture(engine.audioContext, engine.masterGain).then(pcm => {
      // A late worklet belongs to the original take, even after a restart.
      if (current === take && recorder.state === 'recording') current.pcm = pcm;
      else pcm?.stop();
    }).catch(() => {});
    const tick = () => {
      time.textContent = formatElapsed(1000 * (engine.audioContext.currentTime - current.started));
      holdStatus('recording ' + time.textContent, { label: 'stop', run: () => stop() });
    };
    tick();
    timer = setInterval(tick, 250);
  }

  function finishCapture(current) {
    if (!current?.pcm) return;
    const pcm = current.pcm;
    current.pcm = null;
    try {
      const captured = pcm.stop();
      if (current !== take || !captured?.channels[0]?.length) return;
      const bytes = encodeWav(captured.channels, captured.sampleRate);
      offer(wav, new Blob([bytes], { type: 'audio/wav' }), '.wav');
    } catch { /* Keep the compressed download even if WAV encoding fails. */ }
  }

  const recorder = createRecorder({
    onChange(state) {
      const active = state === 'recording';
      onRecording?.(active);
      button.title = active ? 'Stop recording' : 'Record master output';
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-pressed', active);
      button.disabled = state === 'stopping';
      if (active) return beginCapture(take);

      if (timer != null) {
        take.stem = recordingStem();
        clearInterval(timer);
        timer = null;
        clearHeldStatus();
        time.textContent = '';
      }
      if (state === 'stopping') {
        // Let MediaRecorder.stop() run before joining and encoding the PCM.
        // This also stops PCM on an encoder error, even if onstop never fires.
        const current = take;
        queueMicrotask(() => finishCapture(current));
      } else {
        // Unexpected stream end or a synchronous MediaRecorder failure.
        finishCapture(take);
      }
    },
    onError(error) {
      console.warn('Recording failed', error);
      const current = take;
      current.warning = true;
      // An interrupted encoder may still offer a partial file via onReady.
      // Announce and focus the final set of choices exactly once.
      queueMicrotask(() => {
        if (take === current && compressed.hidden) showChoices();
      });
    },
    onReady(blob, filename) {
      offer(compressed, blob, filename.slice(filename.lastIndexOf('.')));
      showChoices();
    },
  });

  function start() {
    if (recorder.state !== 'idle') return;
    const unsaved = choices.find(link => !link.hidden && link.href);
    if (unsaved && !take.saved) {
      status.textContent = 'Save or dismiss this take first';
      unsaved.focus();
      return;
    }
    clear();
    take = {};
    engine.recovery.retry();
    recorder.start(engine.recordDestination?.stream);
  }

  function stop(autoDownload = false, format = 'compressed') {
    if (recorder.state !== 'recording') return;
    if (autoDownload) take.download = format === 'wav' ? wav : compressed;
    const focused = document.activeElement;
    take.focus = button === focused || !!focused?.closest('#topbar-status');
    recorder.stop();
  }

  for (const link of choices) {
    link.textContent = link === wav ? 'WAV' : 'compressed';
    link.setAttribute('aria-label', 'Save ' + link.textContent + ' audio');
    link.onclick = () => { take.saved = true; };
  }
  button.onclick = () => recorder.state === 'idle' ? start() : stop();
  dismiss.onclick = () => {
    clear();
    button.focus();
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  window.addEventListener('pagehide', () => stop());
  return { start, stop };
}

import { createRecorder } from '../engine/recording.js';
import { encodeWav, startPcmCapture, recordingStem } from '../recording.js';
import { holdStatus, clearHeldStatus, formatElapsed, flashStatus } from './status.js';
import { chooseInPalette } from '../editor/palette.js';
import './take-recorder.css';

// Record the same post-effects signal as the visualizer. Nothing in this
// path requests a microphone or changes the transport.
export function bindTakeRecorder(engine, onRecording) {
  const button = document.getElementById('record-take');
  const time = button.querySelector('span');
  const tray = document.getElementById('recorded-take');
  const link = tray.querySelector('a');
  const status = tray.querySelector('span');
  let timer, started, download, warning, saved, url;

  let session, wavSaved;

  // The button and palette control the same take. A late worklet load
  // belongs to the original take, even if another one has begun.
  function beginCapture() {
    const take = session = {};
    startPcmCapture(engine.audioContext, engine.masterGain).then(pcm => {
      if (take === session) take.pcm = pcm;
      else pcm?.stop();
    }).catch(() => {});
  }

  function finishCapture() {
    const take = session;
    session = null;
    try { return take?.pcm?.stop(); } catch { return null; }
  }

  function chooseFormat() {
    chooseInPalette('Stop recording and save as', [
      { name: 'Compressed', run: () => stop(true) },
      { name: 'WAV', run: () => stop(true, 'wav') },
    ]);
  }

  function clear() {
    // Safari can begin reading the blob after the link click returns.
    if (url) setTimeout(URL.revokeObjectURL.bind(URL, url), 30000);
    url = null;
    link.removeAttribute('href');
    link.hidden = true;
    tray.hidden = true;
  }

  function tick() {
    time.textContent = formatElapsed(1000 * (engine.audioContext.currentTime - started));
    holdStatus('recording ' + time.textContent, { label: 'stop', run: chooseFormat });
  }

  const recorder = createRecorder({
    onChange(state) {
      onRecording?.(state === 'recording');
      const active = state !== 'idle';
      document.body.classList.toggle('recording', active);
      button.title = active ? 'Stop recording' : 'Record master output';
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-pressed', active);
      button.disabled = state === 'stopping';
      clearInterval(timer);
      if (state === 'recording') {
        beginCapture();
        started = engine.audioContext.currentTime;
        tick();
        timer = setInterval(tick, 250);
      }
      if (!active) {
        finishCapture();
        clearHeldStatus();
        time.textContent = '';
      }
    },
    onError(error) {
      if (wavSaved) return;
      console.warn('Recording failed', error);
      warning = true;
      status.textContent = started != null ? 'Recording interrupted' : 'Couldn’t start recording';
      tray.hidden = false;
    },
    onReady(blob, filename) {
      if (!wavSaved) offer(blob, filename);
    },
  });

  function offer(blob, filename) {
    url = URL.createObjectURL(blob);
    link.download = filename;
    link.href = url;
    link.textContent = warning ? 'save partial take' : 'save take';
    link.hidden = false;
    tray.hidden = false;
    if (download) link.click();
  }

  function start() {
    if (recorder.state !== 'idle') return;
    if (url && !saved) {
      status.textContent = 'Save or dismiss this take first';
      link.focus();
      return;
    }
    clear();
    wavSaved = false;
    saved = warning = download = false;
    started = null;
    status.textContent = '';
    engine.recovery.retry();
    recorder.start(engine.recordDestination?.stream);
  }

  function stop(autoDownload = false, format = 'compressed') {
    if (recorder.state !== 'recording') return;
    download = autoDownload;
    const captured = finishCapture();
    // The PCM and compressed paths finish independently. An empty encoder
    // result must not discard a valid WAV or trigger a second download.
    try {
      if (format === 'wav') {
        if (!captured?.channels[0]?.length) throw new Error('No PCM frames');
        const bytes = encodeWav(captured.channels, captured.sampleRate);
        offer(new Blob([bytes], { type: 'audio/wav' }), recordingStem() + '.wav');
        wavSaved = true;
      }
    } catch {
      download = false;
      flashStatus('WAV unavailable · save the compressed take', 4000);
    } finally {
      recorder.stop();
    }
  }

  link.onclick = () => { saved = true; };
  button.onclick = () => recorder.state === 'idle' ? start() : stop();
  tray.querySelector('button').onclick = clear;
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  window.addEventListener('pagehide', () => stop());
  return { start, stop };
}

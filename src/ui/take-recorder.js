import { createRecorder } from '../engine/recording.js';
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

  function clear() {
    // Safari can begin reading the blob after the link click returns.
    if (url) setTimeout(URL.revokeObjectURL.bind(URL, url), 30000);
    url = null;
    link.removeAttribute('href');
    link.hidden = true;
    tray.hidden = true;
  }

  function tick() {
    const seconds = Math.floor(engine.audioContext.currentTime - started);
    time.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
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
        started = engine.audioContext.currentTime;
        tick();
        timer = setInterval(tick, 250);
      }
      if (!active) time.textContent = '';
    },
    onError(error) {
      console.warn('Recording failed', error);
      warning = true;
      status.textContent = started != null ? 'Recording interrupted' : 'Couldn’t start recording';
      tray.hidden = false;
    },
    onReady(blob, filename) {
      url = URL.createObjectURL(blob);
      link.download = filename;
      link.href = url;
      link.textContent = warning ? 'save partial take' : 'save take';
      link.hidden = false;
      tray.hidden = false;
      if (download) link.click();
    },
  });

  function start() {
    if (recorder.state !== 'idle') return;
    if (url && !saved) {
      status.textContent = 'Save or dismiss this take first';
      link.focus();
      return;
    }
    clear();
    saved = warning = download = false;
    started = null;
    status.textContent = '';
    engine.recovery.retry();
    recorder.start(engine.recordDestination?.stream);
  }

  function stop(autoDownload = false) {
    if (recorder.state !== 'recording') return;
    download = autoDownload;
    recorder.stop();
  }

  link.onclick = () => { saved = true; };
  button.onclick = () => recorder.state === 'idle' ? start() : stop();
  tray.querySelector('button').onclick = clear;
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  window.addEventListener('pagehide', () => stop());
  return { start, stop };
}

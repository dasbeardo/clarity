import { visualizerPalette, onThemeChange } from './theme.js';
import { SignalAnalysis } from './signal-analysis.js';
import { displays, makeSpectrogram } from './scope-displays.js';

const STORAGE_KEY = 'clarity.visualizer';
const FPS = 30;
const descriptions = {
  terrain: 'A 1.6 second history of the spectrum above the live waveform',
  pocket: 'Dot matrix waveform and 24 spectrum bands with peak markers',
  trace: 'A stabilized waveform and 64 spectrum bands with peak markers',
  memory: 'Stereo envelopes and a spectrogram of the last 4.8 seconds',
};

const views = Object.keys(descriptions);

export function savedDisplay(name) {
  return Object.hasOwn(displays, name) ? name : 'terrain';
}

export function nextDisplay(name) {
  return views[(views.indexOf(name) + 1) % views.length];
}

// One rolling history for every mode. The analyser reuses its buffers,
// so the rows own their samples. Newest first, one row per audio-clock tick.
export class SignalHistory {
  constructor(silence) {
    this.rows = Array.from({ length: 144 }, () => structuredClone(silence));
    this.silence = structuredClone(silence);
    this.tick = null;
  }

  advance(tick, frame) {
    const steps = this.tick === null ? 1 : Math.min(tick - this.tick, this.rows.length);
    for (let i = steps; i > 0; i--) {
      // Bridge a missed repaint but don't smear one sound over a hidden tab.
      const source = i === 1 ? frame : steps > 3 ? this.silence : this.rows[0];
      const row = this.rows.pop();
      row.wave.set(source.wave);
      row.fine.set(source.fine);
      row.coarse.set(source.coarse);
      row.leftPeak = source.leftPeak;
      row.leftRms = source.leftRms;
      row.rightPeak = source.rightPeak;
      row.rightRms = source.rightRms;
      this.rows.unshift(row);
    }
    this.tick = tick;
  }
}

function bindLayout(container, expand, openView) {
  const panes = container.closest('.container');
  const mobile = matchMedia('(max-width: 760px)');
  const jump = document.getElementById('scope-jump');
  const right = container.closest('.right-pane');

  function setWide(wide) {
    panes.classList.toggle('scope-wide', wide);
    // In the narrow layout the other two panes come back on restore.
    if (!wide && mobile.matches) right.scrollIntoView({ block: 'nearest', inline: 'start' });
    const label = wide ? 'Restore visualizer size' : 'Enlarge visualizer';
    expand.title = label;
    expand.setAttribute('aria-label', label);
  }
  expand.onclick = () => setWide(!panes.classList.contains('scope-wide'));
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && panes.classList.contains('scope-wide') && !event.defaultPrevented &&
        (event.target === document.body || container.contains(event.target) || event.target.id === 'loop-play')) {
      setWide(false);
    }
  });

  // On a phone the scope is the third page of the horizontal workspace.
  function atScope() {
    return panes.scrollLeft + panes.clientWidth / 2 >= right.offsetLeft - panes.offsetLeft;
  }
  function updateJump() {
    const active = atScope();
    jump.setAttribute('aria-pressed', String(active));
    jump.title = active ? 'Show editor' : 'Show visualizer';
    jump.setAttribute('aria-label', jump.title);
  }
  jump.onclick = () => {
    const page = atScope() ? panes.querySelector('.left-pane') : right;
    page.scrollIntoView({ block: 'nearest', inline: 'start' });
  };
  panes.addEventListener('scroll', updateJump, { passive: true });
  mobile.addEventListener('change', updateJump);
  if (openView && mobile.matches) {
    requestAnimationFrame(() => right.scrollIntoView({ block: 'nearest', inline: 'start' }));
  }
  updateJump();
}

export function initializeVisualizer({ audioContext, masterGain }) {
  const canvas = document.getElementById('waveform-canvas');
  const ctx = canvas.getContext('2d');
  const container = document.getElementById('waveform-container');
  const cycle = document.getElementById('scope-cycle');
  const analysis = new SignalAnalysis(audioContext, masterGain);
  const history = new SignalHistory(analysis.frame);
  let palette, spectrogram, view = 'terrain';
  let animation = null, lastTime = null, lastSignal = -Infinity;

  function draw() {
    const frames = history.rows;
    if (view === 'memory' && !spectrogram) {
      spectrogram = makeSpectrogram(palette, frames.length, frames[0].fine.length);
    }
    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, 400, 212);
    displays[view](ctx, frames, palette, spectrogram);
  }

  function resize() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    canvas.width = Math.round(width * window.devicePixelRatio);
    canvas.height = Math.round(height * window.devicePixelRatio);
    ctx.setTransform(canvas.width / 400, 0, 0, canvas.height / 212, 0, 0);
    ctx.lineJoin = 'round';
    const size = Math.max(10, Math.min(18, 3800 / width));
    ctx.font = size + 'px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    draw();
  }

  function recolor() {
    palette = visualizerPalette();
    spectrogram = null;
    draw();
  }

  function update() {
    animation = requestAnimationFrame(update);
    const now = audioContext.currentTime;
    const tick = Math.floor(now * FPS);
    if (lastTime !== null && tick === Math.floor(lastTime * FPS)) return;
    const dt = lastTime === null ? 1 / FPS : now - lastTime;
    lastTime = now;
    if (dt > 0.25) analysis.reset();
    const frame = analysis.update(dt);
    if (Math.max(frame.leftPeak, frame.rightPeak) > 0.0001) lastSignal = now;
    // Let even the longest view roll off, then stop painting during silence.
    if (now - lastSignal > history.rows.length / FPS + 0.1) return;
    history.advance(tick, frame);
    draw();
  }
  function syncPlayback() {
    const running = audioContext.state === 'running' && !document.hidden;
    if (running && animation === null) update();
    if (!running && animation !== null) {
      cancelAnimationFrame(animation);
      animation = null;
    }
    if (audioContext.state === 'closed') analysis.disconnect();
  }

  const requested = new URLSearchParams(location.search).get('view');
  const openView = views.includes(requested);
  try { view = savedDisplay(localStorage.getItem(STORAGE_KEY)); } catch { /* private mode */ }
  if (openView) view = requested;

  function labelDisplay() {
    const name = view[0].toUpperCase() + view.slice(1);
    cycle.setAttribute('aria-label', name + '. Show ' + nextDisplay(view) + ' visualizer');
    cycle.setAttribute('aria-description', descriptions[view]);
  }
  labelDisplay();
  cycle.onclick = () => {
    view = nextDisplay(view);
    labelDisplay();
    try { localStorage.setItem(STORAGE_KEY, view); } catch { /* private mode */ }
    draw();
  };
  container.addEventListener('mousedown', event => {
    if (event.target.closest('button') && document.activeElement.id === 'virtual-keyboard') {
      event.preventDefault();
    }
  });
  bindLayout(container, document.getElementById('scope-expand'), openView);
  recolor();
  resize();
  new ResizeObserver(resize).observe(canvas);
  onThemeChange(recolor);
  // The production stylesheet can arrive after the module on a cold load.
  // Re-read the section inks once that sheet has reached the page.
  window.addEventListener('load', recolor, { once: true });
  document.fonts.ready.then(draw);
  audioContext.addEventListener('statechange', syncPlayback);
  document.addEventListener('visibilitychange', syncPlayback);
  syncPlayback();
}

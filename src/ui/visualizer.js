/**
 * The live display under the right pane: Terrain (a short history of the
 * spectrum above the live waveform) or Trace (a stabilized waveform over
 * 64 spectrum bands). Tapping the display switches between the two.
 * Displays by Corey (dasbeardo).
 */
import { visualizerPalette, onThemeChange } from './theme.js';
import { SignalAnalysis } from './signal-analysis.js';
import { displays } from './scope-displays.js';

const STORAGE_KEY = 'clarity.visualizer';
const FPS = 30;
// Terrain reaches back 48 rows; the newest row is the live frame.
const HISTORY_ROWS = 49;
const descriptions = {
  terrain: 'A 1.6 second history of the spectrum above the live waveform',
  trace: 'A stabilized waveform and 64 spectrum bands with peak markers',
};

const views = Object.keys(descriptions);

export function savedDisplay(name) {
  return Object.hasOwn(displays, name) ? name : 'terrain';
}

export function nextDisplay(name) {
  return views[(views.indexOf(name) + 1) % views.length];
}

// One rolling history for both displays. The analyser reuses its buffers,
// so the rows own their samples. Newest first, one row per audio-clock tick.
export class SignalHistory {
  constructor(silence) {
    this.rows = Array.from({ length: HISTORY_ROWS }, () => structuredClone(silence));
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

export function initializeVisualizer({ audioContext, masterGain }) {
  const canvas = document.getElementById('waveform-canvas');
  const ctx = canvas.getContext('2d');
  const container = document.getElementById('waveform-container');
  const cycle = document.getElementById('scope-cycle');
  const analysis = new SignalAnalysis(audioContext, masterGain);
  const history = new SignalHistory(analysis.frame);
  let palette, view = 'terrain', display = {};
  let animation = null, lastTime = null, lastSignal = -Infinity;

  function draw() {
    ctx.fillStyle = palette.paper;
    ctx.fillRect(0, 0, 400, 212);
    displays[view](ctx, history.rows, palette, history.tick ?? 0);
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
    palette = visualizerPalette(display);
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
    // Let the history roll off, then stop painting during silence.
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

  try { view = savedDisplay(localStorage.getItem(STORAGE_KEY)); } catch { /* private mode */ }

  function labelDisplay() {
    const name = view[0].toUpperCase() + view.slice(1);
    cycle.setAttribute('aria-label', name + '. Show ' + nextDisplay(view) + ' visualizer');
    cycle.title = descriptions[view] + '. Tap for ' + nextDisplay(view) + '.';
  }
  labelDisplay();
  cycle.onclick = () => {
    view = nextDisplay(view);
    labelDisplay();
    try { localStorage.setItem(STORAGE_KEY, view); } catch { /* private mode */ }
    draw();
  };
  // Tapping the display shouldn't take focus from the keyboard.
  container.addEventListener('mousedown', event => {
    if (event.target.closest('button') && document.activeElement.id === 'virtual-keyboard') {
      event.preventDefault();
    }
  });
  recolor();
  resize();
  new ResizeObserver(resize).observe(canvas);
  onThemeChange(recolor);
  // The production stylesheet can arrive after the module on a cold load.
  window.addEventListener('load', recolor, { once: true });
  document.fonts.ready.then(draw);
  audioContext.addEventListener('statechange', syncPlayback);
  document.addEventListener('visibilitychange', syncPlayback);
  syncPlayback();

  // The document's display section sets Terrain's colours
  return {
    configure(store) {
      const read = attr => {
        const raw = store.getTriggerAttribute('display', attr);
        return raw && typeof raw === 'object' ? raw.value : raw;
      };
      const next = { front: read('front'), slices: read('slices') };
      if (next.front === display.front && next.slices === display.slices) return;
      display = next;
      recolor();
    },
  };
}

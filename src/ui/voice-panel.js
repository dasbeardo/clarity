import { ExpressionEvaluator } from '../dsl/expression.js';

export const instrumentName = voice => voice.scopeKey.slice('instrument_'.length);

// Wire samples the pick at note-on. The palm and second string can
// change mid-note. Use the same groups for sliders and variable links.
export function wireControlGroups(section) {
  const targets = new Map();
  for (const [timing, names] of [
    ['next pluck', ['point', 'hardness']],
    ['while ringing', ['damp', 'pair']],
  ]) {
    const group = document.createElement('div');
    group.className = 'wire-group';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', timing);
    const caption = document.createElement('strong');
    caption.setAttribute('aria-hidden', 'true');
    caption.textContent = timing.replace(' ', '\n');
    const rows = document.createElement('div');
    rows.className = 'wire-rows';
    group.append(caption, rows);
    section.appendChild(group);
    for (const name of names) targets.set(name, rows);
  }
  return targets;
}

/** The controls each variable actually drives, in document order. */
export function voiceDestinations(store) {
  const links = new Map();
  for (const scopeKey of store.getTriggersByType('instrument')) {
    const voice = store.getInstrumentVoice(scopeKey);
    if (!voice) continue;
    const overrides = store.components.triggers[scopeKey].variableOverrides;
    for (const [attribute, { value }] of Object.entries(voice.attributes)) {
      const names = value?.type === 'variable_ref' ? [value.value]
        : value?.type === 'expression' ? ExpressionEvaluator.check(value.value).variables : [];
      for (const name of names) {
        if (Object.hasOwn(overrides, name) || !store.getVariableMetadata(name)) continue;
        if (!links.has(name)) links.set(name, []);
        links.get(name).push({ scopeKey, instrument: instrumentName(voice), attribute });
      }
    }
  }
  return links;
}

/**
 * Instrument portraits: a small print of the current settings. The only
 * interpolated data are the engine's four bounded numeric controls. No
 * timer or audio analyser. Light the print separately at note onset.
 */
export function voicePrint(model, values) {
  const paint = 'var(--spot, var(--accent))';
  const paper = 'var(--bg-deep)';
  let shapes = '';
  if (model === 'wire') {
    shapes = wirePrint(values, paint);
  } else if (model === 'kalimba') {
    const { mallet, ripple, linger, sink } = values;
    // Mallet lights the tines outwards. Linger stretches the centre ones,
    // ripple offsets their ends and sink lowers the bridge.
    for (let k = -7; k <= 7; k++) {
      const x = 144 + 18 * k;
      const weight = 1 - Math.abs(k) / 7;
      const bottom = 54 + (19 + linger * .29) * weight + 5 * Math.sin(k * .8) * ripple / 100;
      const y = 16 - weight * 9;
      const fill = Math.abs(k) <= Math.round(mallet * .07) ? paint : paper;
      shapes += `<rect class="tine" data-pitch="${(k + 12) % 12}" x="${x - 6}" y="${y}" width="12" height="${bottom - y}" rx="6" fill="${fill}"/>
        <path d="M${x - 4} ${bottom - 9}h8"/>`;
    }
    shapes += `<path d="M2 ${23 + sink * .1}h284m-284 7h284" stroke-width="2"/>`;
  } else if (model === 'aurora') {
    const { glow, halo, drift, surge } = values;
    // Glow lifts the silhouette, halo separates its contours, and
    // drift and surge shift and deepen the folds.
    for (let i = 0; i < 12; i++) {
      const phase = drift * .048 + i * (.11 + halo * .002);
      const height = (42 + glow * .51) * (1 - i * (.033 + halo * .00028));
      let d = 'M2 92';
      for (let j = 1; j <= 64; j++) {
        const t = j / 64;
        const fold = .77 + (.1 + surge * .0013) * Math.sin(t * 9 + phase);
        const y = 92 - height * fold * Math.sin(Math.PI * t);
        d += `L${2 + 284 * t} ${y.toFixed(1)}`;
      }
      shapes += `<path d="${d}Z" fill="${i === 11 ? paint : paper}"/>`;
    }
  }
  return `<svg aria-hidden="true" viewBox="0 0 288 104" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round">${shapes}</svg>`;
}

// Twelve strings share two pins. The pick travels from the bridge to
// the midpoint. A softer pick rounds the bend, a palm narrows the fan,
// and a second pass of the section ink opens into the paired course.
function wirePrint({ point, hardness, damp, pair }, paint) {
  const x = 26 + 1.18 * point;
  const spread = 37 - .15 * damp;
  const offset = spread / 11 * pair / 100;
  const round = (100 - hardness) * .0066;
  const left = x - (x - 10) * round;
  const right = x + (278 - x) * round;
  const line = y => `M10 55Q${left.toFixed(2)} ${y} ${x.toFixed(2)} ${y}Q${right.toFixed(2)} ${y} 278 55`;
  let strings = '', twins = '';
  for (let pitch = 0; pitch < 12; pitch++) {
    const y = 55 + (1 - 2 * pitch / 11) * spread;
    if (pair) twins += line((y + offset).toFixed(2));
    strings += `<g class="wire-course" data-pitch="${pitch}">
      <path d="${line(y.toFixed(2))}"/>
      <circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(spread / 11).toFixed(2)}" fill="${paint}"/>
    </g>`;
  }
  const tip = (2 + (100 - hardness) * .14).toFixed(2);
  return `<g fill="none">
    ${pair ? `<path d="${twins}" stroke="${paint}" stroke-width="${(.55 + pair * .007).toFixed(2)}"/>` : ''}
    ${strings}
  </g>
  <circle cx="10" cy="55" r="7" fill="currentColor"/>
  <circle cx="278" cy="55" r="7" fill="currentColor"/>
  <g fill="${paint}">
    <circle cx="10" cy="55" r="3" stroke="none"/>
    <circle cx="278" cy="55" r="3" stroke="none"/>
    <path d="M${x.toFixed(2)} ${(51 - spread).toFixed(2)}c-${tip} -4 -14 -13 0 -13s${tip} 9 0 13Z"/>
  </g>`;
}

// One field for a complementary pair. The picture belongs to the
// variable and survives renames, different limits and expressions.
export function linkedPair(store, destinations) {
  const scopes = new Set(destinations.map(d => d.scopeKey));
  if (scopes.size !== 2) return;
  const pair = [...scopes].map(key => store.getInstrumentVoice(key));
  const tines = pair.find(v => v?.model === 'kalimba');
  const air = pair.find(v => v?.model === 'aurora');
  if (tines && air) return { tines, air };
}

export function horizonPrint(position, { mallet, ripple, linger, sink }, { glow, drift, surge, halo }) {
  const sky = Number.isFinite(position) ? Math.min(1, Math.max(0, position)) : 0;
  const sun = 101 - sky * 61;
  const bridge = 91 + sink * .09;
  const paper = 'var(--bg-deep)';
  let tines = '', waves = '';
  for (let i = 0; i < 12; i++) {
    const x = 19 + i * 11;
    const weight = 1 - Math.abs(i - 5.5) / 6;
    const length = 12 + weight * (16 + linger * .16) + ripple * .055 * Math.sin(i * 1.6);
    const fill = Math.min(100, Math.max(0, (weight - 1 + mallet / 100) * 600 + 50));
    tines += `<rect class="tine" data-pitch="${i}" x="${x}" y="${bridge}" width="7" height="${length.toFixed(1)}" rx="3.5"
      fill="color-mix(in srgb, var(--tines) ${fill}%, currentColor)"/>`;
  }

  // Two crests bending past one another. Beziers keep the print sharp
  // while allowing the slider to redraw the whole family cheaply.
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const crest = 244 + drift * .65 + (94 + .48 * halo) * t;
    const y = 86 - (39 + .38 * glow) * (1 - .6 * t);
    const slope = (crest - 110) * (.25 + surge * .0035);
    const tail = (480 - crest) * (.16 + .004 * halo);
    const d = `M108 87 C${crest - slope} 87 ${crest - slope} ${y} ${crest} ${y}
      C${crest + tail} ${y} ${457 - surge * .65} 87 480 87`;
    waves += `<path d="${d}" fill="${i === 16 ? 'var(--air)' : paper}" />`;
  }
  return `<svg aria-hidden="true" viewBox="0 0 480 154" fill="none">
    <circle cx="83" cy="${sun}" r="37" fill="var(--sun)"/>
    <rect y="87" width="480" height="63" fill="${paper}"/>
    <g class="ridge" stroke="currentColor" stroke-width="1.2">${waves}</g>
    <path d="M0 87H480" stroke="currentColor" stroke-width="2"/>
    ${tines}
  </svg>`;
}

// Use the same audio clock and refresh as the note display. Ignore the
// lookahead queue, including notes cancelled before their start time.
export function playingNotes(voices, now) {
  const notes = new Map();
  for (const v of voices) {
    if (!v.instrument || v.audible === false || v.startTime > now || (v.released && !(v.releaseAt > now))) continue;
    if (!notes.has(v.instrument)) notes.set(v.instrument, new Set());
    // Match the pitch sent to the renderer. A frequency round trip can
    // leave a key such as F♯2 a fraction above its integer MIDI number.
    notes.get(v.instrument).add(Math.round(v.env.midi) % 12);
  }
  return notes;
}

// Redrawing settings during a held note must not blink the strings off
// between ticks of the note display. Only the current print owns its lights.
const lit = new WeakMap();

function lightPitches(element, pitches) {
  for (const mark of element.querySelectorAll('[data-pitch]')) {
    mark.classList.toggle('struck', !!pitches?.has(Number(mark.dataset.pitch)));
  }
}

export function drawPrint(element, svg) {
  element.innerHTML = svg;
  if (lit.has(element)) lightPitches(element, lit.get(element));
}

export function lightNotes(engine) {
  const prints = document.querySelectorAll('.voice-landscape, .voice-print');
  if (!prints.length) return;
  const playing = playingNotes(engine.voices.values(), engine.audioContext.currentTime);
  for (const element of prints) {
    const { instrument, tines, air } = element.dataset;
    const pitches = playing.get(instrument ?? tines);
    element.classList.toggle('rising', playing.has(instrument ?? air));
    if (!pitches && !lit.has(element)) continue;
    lightPitches(element, pitches);
    if (pitches) lit.set(element, pitches);
    else lit.delete(element);
  }
}

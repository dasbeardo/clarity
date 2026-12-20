// A saved part is a small playable Clarity document. Only code belonging
// to this sound and the selected events crosses the document boundary.
import { InstanceStore } from '../dsl/instance-store.js';
import { Parser } from '../dsl/parser.js';
import * as schemas from '../dsl/schemas.js';

function read(text) {
  const store = new InstanceStore();
  const parser = new Parser(schemas, store);
  const { success, loop, sourceMap } = parser.parse(text);
  if (!success) throw new Error('Check the score before saving a part.');

  // Use the parser's resolved references. Enum values, model names, colours
  // and comments can all look like names but must never be substituted.
  const refs = new Map(), builtIns = new Set();
  for (const link of parser.context.pending) {
    if (link.ref?.builtIn) {
      builtIns.add(link.line);
      continue;
    }
    const names = refs.get(link.line) ?? new Set();
    for (const name of link.variables ?? [link.name]) names.add(name);
    refs.set(link.line, names);
  }
  const lines = text.split('\n');
  const instruments = new Map(), globals = new Map();
  let block;
  for (const [line, node] of sourceMap.lines) {
    const code = lines[line - 1].replace(/\s#(?:\s.*|$)/, '').trimEnd();
    if (/^\S/.test(code)) {
      block = null;
      if (node.kind === 'trigger' && node.type === 'instrument') {
        block = [];
        instruments.set(node.scopeKey.slice('instrument_'.length), block);
      } else if (node.kind === 'variable' ||
          (node.kind === 'component' && schemas.MODULATOR_TYPES.includes(node.type))) {
        block = [];
        globals.set(node.name, block);
      }
    }
    if (!block) continue;
    const declaration = node.kind === 'variable' || (node.kind === 'component' && node.type !== 'voice');
    const names = refs.get(line) ?? new Set();
    if (declaration) names.add(node.name);
    block.push({ code, names, builtIn: builtIns.has(line), declared: declaration && !node.override ? node.name : null });
  }
  return { loop, instruments, globals, store };
}

function definitions(score, instrument) {
  const sound = score.instruments.get(instrument);
  if (!sound) throw new Error('Choose a track with a named instrument.');
  const local = new Set(sound.map(row => row.declared).filter(Boolean));
  const dependencies = new Map();
  function visit(rows) {
    for (const row of rows) for (const name of row.names) {
      if (local.has(name) || dependencies.has(name)) continue;
      const block = score.globals.get(name);
      if (!block) throw new Error('Cannot bring “' + name + '” from another section.');
      dependencies.set(name, block);
      visit(block);
    }
  }
  visit(sound);
  return { sound, dependencies };
}

function render(rows, rename = new Map()) {
  return rows.map(({ code, names, builtIn }) => {
    if (!names.size) return code;
    // A built-in can also occur as a variable in its own amount.
    const prefix = builtIn ? code.indexOf('*') + 1 : code.match(/^\s*\S+\s+/)[0].length;
    return code.slice(0, prefix) + code.slice(prefix).replace(/[a-zA-Z_]\w*/g,
      id => names.has(id) ? rename.get(id) ?? id : id);
  }).join('\n');
}

function singleTrack(loop) {
  if (loop?.tracks?.length !== 1 || loop.song) throw new Error('Use one plain loop track.');
  const [track] = loop.tracks;
  if (!track.events.length || track.phrases || track.events.some(e => e.groupLine)) {
    throw new Error('Use plain notes and rests from one track.');
  }
  return track;
}

export function capturePart(doc, trackName, selection) {
  const score = read(doc.toString());
  const tracks = score.loop?.tracks ?? [];
  let track = tracks.find(t => t.name === trackName);
  let events = track?.events;
  if (selection && selection.from !== selection.to) {
    const first = doc.lineAt(selection.from).number;
    const last = doc.lineAt(selection.to - 1).number;
    track = tracks.find(t => t.line <= first && t.endLine >= last);
    events = track?.events.filter(e => first <= e.line && e.line <= last);
  }
  if (!events?.length || track.phrases || events.some(e => e.groupLine)) {
    throw new Error('Select notes or rests in one plain track, or clear the selection to save the track.');
  }
  const { instrument, step, name } = track;
  const { sound, dependencies } = definitions(score, instrument);
  const pattern = ['loop part', '  track ' + name, '    instrument ' + instrument,
    '    step 1/' + 1 / step, ...events.map(e => '    ' + doc.line(e.line).text.replace(/\s+#.*/, '').trim())];
  const text = [...Array.from(dependencies.values(), rows => render(rows)), render(sound),
    pattern.join('\n')].join('\n\n');
  const restored = singleTrack(read(text).loop);
  if (restored.events.length !== events.length || restored.step !== step) throw new Error('Check the selected notes.');
  return { text, track: restored, dependencies: [...dependencies.keys()] };
}

function unique(name, used) {
  let candidate = name, n = 2;
  while (used.has(candidate)) candidate = name + n++;
  return candidate;
}

function renameInstrument(code, name) {
  return code.replace(/^instrument\s+\S+/, 'instrument ' + name);
}

// A numbered name can identify a previous Keep only as part of a matching
// instrument. Two independent controls can easily have the same value.
function existingSound(target, instrument, sound, dependencies) {
  const related = (id, key) => key === id || (key.startsWith(id) && /^\d+$/.test(key.slice(id.length)));
  for (const name of new Set([instrument, ...target.instruments.keys()])) {
    if (!related(instrument, name)) continue;
    const trial = new Map();
    function matches(rows, candidate, isSound = false) {
      if (rows.length !== candidate?.length) return false;
      for (const [i, row] of rows.entries()) {
        // Pair only parser-resolved names, then verify the entire line.
        const other = candidate[i];
        if (row.names.size !== other.names.size || !!row.declared !== !!other.declared) return false;
        const names = other.names.values();
        for (const id of row.names) {
          const key = names.next().value;
          if (!related(id, key) || (trial.has(id) && trial.get(id) !== key)) return false;
          trial.set(id, key);
        }
      }
      const code = render(rows, trial);
      return (isSound ? renameInstrument(code, name) : code) === render(candidate);
    }
    if (!matches(sound, target.instruments.get(name), true)) continue;
    // definitions() visits each dependency before its own references, so
    // the parent has already supplied the destination name for every check.
    const complete = [...dependencies].every(([id, rows]) => {
      const key = trial.get(id);
      return matches(rows, target.globals.get(key));
    });
    if (!complete || new Set(trial.values()).size !== trial.size) continue;
    return { name, rename: new Map([...trial].filter(([a, b]) => a !== b)) };
  }
}

// Fit against the written score, never the last preview. Reserve incoming
// names too so renaming "body" cannot steal a later "body2" declaration.
export function savedSource(text, doc) {
  const source = read(text);
  const track = singleTrack(source.loop);
  const { instrument } = track;
  const { sound, dependencies } = definitions(source, instrument);
  const target = read(doc.toString());
  const existing = existingSound(target, instrument, sound, dependencies);
  const name = existing?.name ?? unique(instrument, target.instruments);
  const used = new Set([...target.store.nameRegistry.keys(), ...source.store.nameRegistry.keys()]);
  const rename = existing?.rename ?? new Map();
  const additions = [];
  function reserve(id) {
    if (!target.store.nameRegistry.has(id)) return;
    const fresh = unique(id, used);
    used.add(fresh);
    rename.set(id, fresh);
  }
  const fitted = new Set();
  function fit(id, rows) {
    if (fitted.has(id)) return;
    fitted.add(id);
    for (const row of rows) for (const ref of row.names) {
      if (dependencies.has(ref)) fit(ref, dependencies.get(ref));
    }
    const sameName = target.globals.get(id);
    if (!sameName || render(rows, rename) !== render(sameName)) {
      reserve(id);
      additions.push(rows);
    }
  }
  const blocks = [];
  if (!existing) {
    for (const [id, rows] of dependencies) fit(id, rows);
    for (const rows of additions) blocks.push(render(rows, rename));
    for (const { declared } of sound) if (declared) reserve(declared);
    blocks.push(renameInstrument(render(sound, rename), name));
  }
  const moves = [...rename].map(([a, b]) => a + ' → ' + b);
  if (name !== instrument) moves.unshift(instrument + ' → ' + name);
  return {
    ...track, instrument: name, value: name, saved: true, originalName: instrument,
    definition: blocks.join('\n\n'), dependencies: [...dependencies.keys()], moves,
    destination: doc,
  };
}

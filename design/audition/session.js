// The demo's score is separate from the private catalogue used to play previews.
// All five choices already exist in Clarity. No prototype language is required.
import { EditorState } from '@codemirror/state';
import { changeTrackInstrument } from '../../src/editor/loop-edits.js';
import * as schemas from '../../src/dsl/schemas.js';
import { InstanceStore } from '../../src/dsl/instance-store.js';
import { Parser } from '../../src/dsl/parser.js';
import { TRACK_INSTRUMENTS } from '../../src/track-instruments.js';
import { PRESETS } from '../../src/presets.js';

schemas.initializeChordValues();
const initial = PRESETS.find(p => p.name === 'Daybreak').doc;
export const names = ['lantern', 'mist', 'glass', 'felt', 'tines'];

function parse(text, store = new InstanceStore()) {
  const score = new Parser(schemas, store).parse(text);
  if (score.errors.length) throw Error('Invalid study score ' + JSON.stringify(score.errors));
  return score;
}

export function catalogue() {
  const store = new InstanceStore();
  const extra = names.slice(2).map(name => TRACK_INSTRUMENTS[name]);
  const { loop, loopTempo } = parse([initial, ...extra].join('\n\n'), store);
  return { store, tracks: loop.tracks, tempo: loopTempo };
}

export class Session {
  mode = 0;
  focus = 0;
  proposed = null;
  comparing = false;
  inLoop = false;
  history = [];
  state = EditorState.create({ doc: initial });
  score = parse(this.text);

  get text() { return this.state.doc.toString(); }
  get tracks() { return this.score.loop.tracks; }
  get original() { return this.tracks[this.focus].instrument; }
  get keys() { return this.proposed ?? this.original; }
  get heard() {
    if (this.mode === 0) return this.comparing ? this.original : this.keys;
    if (this.mode === 1) return this.inLoop ? this.keys : this.original;
    return this.comparing ? this.keys : this.original;
  }
  get parts() {
    return this.tracks.map((t, i) => i === this.focus ? this.heard : t.instrument);
  }

  cancel() {
    this.proposed = null;
    this.inLoop = this.comparing = false;
  }

  select(mode, focus) {
    this.cancel();
    this.mode = mode;
    this.focus = focus;
  }

  try(name) {
    if (!names.includes(name)) throw Error('Unknown study instrument');
    this.proposed = name === this.original ? null : name;
    this.comparing = false;
  }

  keep() {
    if (!this.proposed) return;
    const name = this.proposed;
    const defined = this.text.split('\n').includes('instrument ' + name);
    const changes = changeTrackInstrument(this.state.doc, this.tracks[this.focus], name,
      defined ? null : TRACK_INSTRUMENTS[name]);
    const next = this.state.update({ changes }).state;
    const score = parse(next.doc.toString());
    this.history.push({ state: this.state, focus: this.focus });
    this.state = next;
    this.score = score;
    this.cancel();
  }

  undo() {
    if (!this.history.length) return;
    const { state, focus } = this.history.pop();
    this.select(this.mode, focus);
    this.state = state;
    this.score = parse(this.text);
  }
}

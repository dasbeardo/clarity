/**
 * The docs' play buttons: an example plays through HOT MIX's own engine,
 * in the page. One audio context and one engine serve every example; each
 * press parses that example into the engine's store first, so what you
 * hear is exactly what the text says.
 *
 * An example with a loop plays the loop (or its song) through the
 * sequencer's own player instead.
 *
 * Loaded on the first press only, so reading the docs fetches no audio code.
 */
import { AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils, initializeChordValues } from '../src/dsl/schemas.js';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import { AudioEngine } from '../src/engine/engine.js';
import { Transport } from '../src/engine/transport.js';
import { TrackPlayer } from '../src/engine/track-player.js';
import { loadNewEngine, onEngineChange } from '../src/engine/dsp/next.js';
import workletUrl from '../src/engine/dsp/worklet.js?worker&url';

initializeChordValues();

let engine = null;
let parser = null;
let player = null; // the loop playing now, one at a time

function setUp() {
  if (engine) return;
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const store = new InstanceStore();
  parser = new Parser({ AttributeType, ComponentRole, COMPONENT_SCHEMAS, TRIGGER_SCHEMAS, SchemaUtils }, store);
  engine = new AudioEngine(ctx, store);
  window.audioEngine = engine; // as in the app, for checks from the console
  const transport = new Transport(ctx);
  engine.setTransport(transport);
  transport.start();
  // The new engine's processors arrive a moment later; rebuild onto them
  onEngineChange(() => engine.applySnapshot());
  loadNewEngine(ctx, workletUrl);
}

/**
 * Start the example's sound on a note (middle C unless given), optionally
 * as if a key or pad were held (`key_1`, `pad_2`); returns a stop function
 */
export function start(text, midiNote = 60, keyScope = null) {
  setUp();
  stopLoop(); // one example at a time: its text is the store
  parser.parse(text);
  engine.applySnapshot();
  const handle = engine.noteOn(midiNote, { velocity: 100, keyScope });
  return () => engine.noteOff(handle);
}

/**
 * Play the example's loop, or its song, from the top. Calls `onEnd` when
 * it stops by itself (a song's last bar) or another example takes over;
 * returns a stop function.
 */
export function startLoop(text, onEnd = () => {}) {
  setUp();
  stopLoop();
  const result = parser.parse(text);
  engine.applySnapshot();
  if (!result.loop) return () => {};
  const mine = new TrackPlayer(engine);
  player = { tracks: mine, onEnd };
  mine.start(result.loop, result.loopTempo ?? 100);
  const watch = setInterval(() => {
    if (!mine.running || player?.tracks !== mine) {
      clearInterval(watch);
      if (player?.tracks === mine) player = null;
      onEnd();
    }
  }, 200);
  return () => { if (player?.tracks === mine) stopLoop(); };
}

function stopLoop() {
  if (!player) return;
  player.tracks.stop({ letRing: true });
  player = null;
}

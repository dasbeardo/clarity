import { AudioEngine } from '../../src/engine/engine.js';
import { Transport } from '../../src/engine/transport.js';
import { LoopPlayer } from '../../src/engine/loop-player.js';
import { prepareH1 } from '../../src/engine/h1/index.js';
import { loadNewEngine } from '../../src/engine/dsp/next.js';
import worklet from '../../src/engine/dsp/worklet.js?url';
import { catalogue, material } from './score.js';

// A live level edit must not strike held notes again. Play new notes at
// the written velocity. Glide already scheduled voices by the corresponding
// gain ratio. For h1, the brightness of a strike still belongs to its onset.
const velocity = (level) => Math.round((level * 127) / 100);
function laneFor(engine, choice) {
  const source = Symbol('part');
  const levels = new WeakMap();
  const adapter = Object.create(engine);
  let current = velocity(choice.level);
  adapter.voiceOn = (note, hz, opts) => {
    const id = engine.voiceOn(note, hz, { ...opts, velocity: current, source });
    const voice = engine.voices.get(id);
    if (voice) levels.set(voice, voice.voiceGain.gain.value);
    return id;
  };
  const lane = new LoopPlayer(adapter);
  // Match the velocity curve in vendor/h1/voice.c for these two models.
  const gain = (v) => (choice.sound < 4 ? v / 127 : 0.1 + 0.9 * (v / 127) ** 2);
  lane.setLevel = (level) => {
    if (current === velocity(level)) return;
    current = velocity(level);
    for (const voice of engine.voices.values()) {
      if (voice.source !== source) continue;
      const p = voice.voiceGain.gain;
      const now = engine.audioContext.currentTime;
      p.cancelScheduledValues(now);
      p.setTargetAtTime((levels.get(voice) * gain(current)) / gain(voice.velocity), now, 0.015);
    }
  };
  return lane;
}

// Keep the written take running silently while comparing. Joining a loop
// uses its original clock so a change never sends the other track to bar 1.
export class Player {
  lanes = new Map();
  playing = false;
  ticket = 0;
  async prepare() {
    if (!this.ctx) this.ctx = new AudioContext();
    const ctx = this.ctx;
    await Promise.all([ctx.resume(), prepareH1(ctx), (this.ready ??= loadNewEngine(ctx, worklet))]);
    if (this.engine) return;
    const engine = (this.engine = new AudioEngine(ctx, catalogue()));
    engine.setTransport(new Transport(ctx));
    engine.applySnapshot();
  }
  async start(request) {
    const ticket = ++this.ticket;
    try {
      await this.prepare();
      if (ticket !== this.ticket) return false;
      this.engine.transport.start();
      this.origin = this.ctx.currentTime + 0.014;
      this.playing = true;
      this.update(request());
      return true;
    } catch (err) {
      if (ticket !== this.ticket) return false;
      this.stop();
      throw err;
    }
  }
  update({ pair, target, trial, hear, source }) {
    if (!this.playing) return;
    const wanted = new Map();
    const add = (choice, i, audible) => {
      const id = [i, choice.sound, choice.notes].join(':');
      if (audible || !wanted.has(id)) wanted.set(id, { choice, i, audible });
    };
    if (source) add(source, 0, true);
    else {
      pair.forEach((c, i) => add(c, i, i !== target || !trial || !hear));
      if (trial) add(trial, target, hear);
    }
    for (const [id, lane] of this.lanes) {
      if (wanted.has(id)) continue;
      lane.stop();
      this.lanes.delete(id);
    }
    for (const [id, { choice, i, audible }] of wanted) {
      let lane = this.lanes.get(id);
      if (!lane) {
        lane = laneFor(this.engine, choice);
        this.lanes.set(id, lane);
        const late = this.ctx.currentTime > this.origin + 0.004;
        if (late) lane.setMuted(true);
        lane.setAudible(audible);
        lane.start(material(choice, i), this.tempo, this.origin);
        if (late) lane.setMuted(false);
      }
      lane.setLevel(choice.level);
      lane.setAudible(audible);
    }
  }
  get beats() {
    return this.playing ? Math.max(0, ((this.ctx.currentTime - this.origin) * this.tempo) / 60) : 0;
  }
  stop() {
    ++this.ticket;
    this.playing = false;
    if (!this.engine) return;
    for (const lane of this.lanes.values()) lane.stop();
    this.lanes.clear();
    this.engine.transport.stop();
    this.engine.panic();
  }
}

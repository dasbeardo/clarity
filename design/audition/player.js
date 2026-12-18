import { AudioEngine } from '../../src/engine/engine.js';
import { LoopPlayer } from '../../src/engine/loop-player.js';
import { Transport } from '../../src/engine/transport.js';
import { prepareH1 } from '../../src/engine/h1/index.js';
import { catalogue } from './session.js';

// Study-only adapter. Give a part its own fader ahead of Clarity's shared
// room. Manual notes and other uses of the same instrument skip this fader.
// The editor would need a supported output argument on voiceOn instead.
function routed(engine, output) {
  const lane = Object.create(engine);
  lane.voiceOn = (...args) => {
    const id = engine.voiceOn(...args);
    const { outGain } = engine.voices.get(id);
    outGain.disconnect(engine.busIn);
    outGain.connect(output);
    return id;
  };
  return lane;
}

class Take {
  constructor(engine, track, name, tempo, origin, join = false) {
    this.name = name;
    this.ctx = engine.audioContext;
    this.fader = this.ctx.createGain();
    this.fader.connect(engine.busIn);
    this.player = new LoopPlayer(routed(engine, this.fader));
    // Skip elapsed steps. The first listen starts a fresh attack for any
    // remaining gate. After that both takes follow the same clock.
    if (join) this.player.setMuted(true);
    this.player.start({ ...track, instrument: name }, tempo, origin);
    if (join) this.player.setMuted(false);
  }

  listen(on) {
    if (this.on === on) return;
    this.on = on;
    this.fader.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.004);
  }

  stop() {
    this.player.stop();
    // Leave the short stop fade intact, then release this route.
    setTimeout(() => this.fader.disconnect(), 100);
  }
}

// Daybreak has two repeating tracks. Songs also need active phrase spans.
// Keep at most one extra take alive, only while comparing a candidate.
export class Player {
  running = false;
  players = [];
  handles = new Map();
  constructor(onError) {
    this.onError = onError;
    Object.assign(this, catalogue());
    this.period = this.tracks[0].length * this.tracks[0].step * 240 / this.tempo;
  }

  startAudio() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.engine = new AudioEngine(this.ctx, this.store);
      this.engine.onVoiceError = this.onError;
      this.engine.setTransport(new Transport(this.ctx));
      this.engine.applySnapshot();
    }
    // A new gesture can retry an interrupted download. Scheduled notes cannot.
    return Promise.all([prepareH1(this.ctx), this.ctx.state === 'running' ? null : this.ctx.resume()]);
  }

  start(session) {
    this.engine.transport.start();
    this.origin = this.ctx.currentTime;
    this.running = true;
    this.update(session);
  }

  update(session) {
    if (!this.running) return;
    const parts = session.parts;
    this.tracks.forEach((track, i) => {
      const written = session.tracks[i].instrument;
      const proposed = session.focus === i ? session.proposed : null;
      const takes = this.players[i] ??= new Map();
      for (const [name, take] of takes) {
        if (name === written || name === proposed) continue;
        take.stop();
        takes.delete(name);
      }
      // The take we just kept becomes the written take without restarting.
      for (const name of [written, proposed]) {
        if (!name || takes.has(name)) continue;
        if (name === proposed && parts[i] !== name) continue;
        const join = this.ctx.currentTime > this.origin + 0.003;
        const take = new Take(this.engine, track, name, this.tempo, this.origin, join);
        take.fader.gain.value = name === parts[i] ? 1 : 0;
        takes.set(name, take);
      }
      for (const [name, take] of takes) take.listen(name === parts[i]);
    });
  }

  get position() {
    return this.running ? ((this.ctx.currentTime - this.origin) / this.period) % 1 : 0;
  }

  roots() {
    return this.players.map(takes => takes.values().next().value.player.position()?.event?.midi ?? null);
  }

  down(id, midi, instrument) {
    this.up(id);
    this.handles.set(id, this.engine.noteOn(midi, { instrument, velocity: 93 }));
  }

  up(id) {
    this.handles.get(id)?.off();
    this.handles.delete(id);
  }

  stop() {
    for (const id of this.handles.keys()) this.up(id);
    if (!this.engine?.transport) return;
    for (const takes of this.players) for (const take of takes.values()) take.stop();
    this.players = [];
    this.engine.transport.stop();
    this.running = false;
  }
}

export function supportsWorkletVoices(ctx) {
  return Boolean(ctx.audioWorklet && globalThis.AudioWorkletNode && globalThis.WebAssembly);
}

// The host owns the audio graph, clock, gate, loading and failure policy.
// Each sound family supplies its own processor and independently loaded Wasm.
export function workletFamily({ name, label, binary, processor }) {
  const installations = new WeakMap();
  let compiled;
  let sequence = 0;

  async function loadModule() {
    const response = await fetch(binary);
    if (!response.ok) throw new Error('Could not load ' + label + '.');
    return WebAssembly.compile(await response.arrayBuffer());
  }

  async function install(ctx, entry) {
    if (!supportsWorkletVoices(ctx)) {
      throw new Error('These instruments need AudioWorklet and WebAssembly over HTTPS or localhost.');
    }
    // Compilation is shared across contexts. Registration belongs to just
    // one context. Keep the successful half if the other one fails.
    compiled ??= loadModule().catch(error => {
      compiled = undefined;
      throw error;
    });
    entry.processor ??= Promise.resolve(ctx.audioWorklet.addModule(processor)).catch(error => {
      entry.processor = undefined;
      throw error;
    });
    const [module] = await Promise.all([compiled, entry.processor]);
    return module;
  }

  /** Start loading, join a pending request, or explicitly retry a failure. */
  function prepare(ctx) {
    let entry = installations.get(ctx);
    if (!entry) {
      entry = {};
      installations.set(ctx, entry);
    }
    if (!entry.ready || entry.failed) {
      entry.failed = false;
      entry.ready = install(ctx, entry).then(module => {
        entry.module = module;
        return module;
      }, error => {
        entry.failed = true;
        throw error;
      });
    }
    return entry.ready;
  }

  function ready(ctx) {
    return !!installations.get(ctx)?.module;
  }

  /**
   * All times are absolute AudioContext seconds. Re-booking a release/stop
   * replaces its previous time, including edits to a future loop boundary.
   * The single gate record also covers taps made while the module is loading.
   */
  function create(ctx, { model, values, midi, velocity = 1, when = ctx.currentTime, onError }) {
    const frame = time => Math.round(time * ctx.sampleRate);
    const gate = { values, release: Infinity, silence: Infinity, stop: Infinity };
    const seed = sequence++;
    let node, bridge, ended = false;
    const update = () => node?.port.postMessage(gate);
    const source = {
      tail: 2.5,
      onended: null,
      refresh(values) {
        if (values.every((value, i) => value === gate.values[i])) return;
        gate.values = values;
        update();
      },
      release(at, maxRelease = Infinity) {
        // Live key-up arrives at the current clock. The sequencer books
        // future gates up front and should never replay already missed steps.
        gate.live = at <= ctx.currentTime;
        gate.release = frame(at);
        gate.silence = frame(at + Math.min(source.tail, maxRelease));
        update();
      },
      stop(at) {
        gate.stop = frame(at);
        update();
      },
    };

    function finish(error) {
      if (ended) return;
      ended = true;
      node?.port.close();
      node?.disconnect();
      bridge?.stop();
      bridge?.disconnect();
      source.onended?.();
      if (error) onError?.(error, model);
    }

    function start(module) {
      // Never resurrect a canceled step or a stopped transport after loading.
      const now = frame(ctx.currentTime);
      if (gate.stop <= Math.max(now + frame(0.01), frame(when)) || gate.silence <= now) return finish();
      // Let a short first tap still strike, without replaying a backlog of notes.
      if (gate.release <= now) {
        if (!gate.live || now - gate.release > frame(0.25) || gate.stop <= now + frame(0.02)) return finish();
        gate.release = now + frame(0.02);
      }
      node = new AudioWorkletNode(ctx, name, {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { module, model, midi, velocity, seed, start: frame(when), ...gate },
      });
      node.port.onmessage = () => finish();
      node.onprocessorerror = () => finish(new Error('The ' + label + ' audio processor stopped.'));
      const detune = node.parameters.get('detune');
      if (bridge) {
        bridge.connect(detune);
        node.connect(source.output);
      } else {
        source.output = node;
        source.detune = detune;
      }
    }

    // The engine wires a voice synchronously, even during startup.
    function proxy() {
      source.output = ctx.createGain();
      bridge = ctx.createConstantSource();
      source.detune = bridge.offset;
      source.detune.value = 0;
      bridge.start();
    }

    const entry = installations.get(ctx);
    if (entry?.module) {
      try {
        start(entry.module);
      } catch (error) {
        // Worklet construction can fail independently of module registration.
        // Preserve other tracks and let the engine install onended before cleanup.
        proxy();
        queueMicrotask(() => finish(error));
      }
    } else {
      proxy();
      // A running loop can schedule dozens of notes while offline. Reuse
      // the failed attempt until a caller explicitly requests another.
      const loaded = entry?.ready ?? prepare(ctx);
      loaded.then(start).catch(finish);
    }
    return source;
  }

  return { prepare, ready, create };
}

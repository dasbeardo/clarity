// A key belongs to its input, channel and pitch. Decide what it plays on
// press only. The score can gain or lose a pad definition before release.
function inputSource(port, channel) {
  return `midi-${port}-${channel}`;
}

export function createMidiKeys({ start, stop, padFor, holdPad, setBend, cutSource }) {
  const keys = new Map();
  const pedals = new Map(); // input -> channels with sustain down
  const pads = new Map();   // a shared modifier lasts until its last owner lifts
  let wheel = null;

  function release(id, key, reset = false) {
    keys.delete(id);
    if (!key.scope) return stop(id);
    const pad = pads.get(key.scope);
    if (--pad.count === 0) {
      pads.delete(key.scope);
      pad.lift({ reset });
    }
  }

  function note(port, channel, pitch, velocity) {
    const source = inputSource(port, channel);
    const id = `${source}-${pitch}`;
    const key = keys.get(id);
    if (!velocity) {
      if (!key || key.sustained) return;
      if (!key.scope && pedals.get(port)?.has(channel)) key.sustained = true;
      else release(id, key);
      return;
    }

    const scope = padFor(channel, pitch);
    if (scope && key?.scope === scope) return;
    if (key) release(id, key); // retrigger, including a note held by the pedal
    keys.set(id, { port, channel, scope });
    if (!scope) return start(id, pitch, { velocity, source });
    hold(scope);
  }

  function hold(scope) {
    if (!pads.has(scope)) pads.set(scope, { count: 0, lift: holdPad(scope) });
    pads.get(scope).count++;
  }

  // A CC chord button uses the same last-owner release as a note pad,
  // with an independent ID even if the controller number matches a pitch.
  function button(port, channel, cc, scope) {
    const id = inputSource(port, channel) + '-cc-' + cc;
    const key = keys.get(id);
    if (key?.scope === scope) return;
    if (key) release(id, key);
    if (!scope) return;
    keys.set(id, { port, channel, scope });
    hold(scope);
  }

  function sustain(port, channel, down) {
    if (down) {
      if (!pedals.has(port)) pedals.set(port, new Set());
      pedals.get(port).add(channel);
      return;
    }
    if (!pedals.get(port)?.delete(channel)) return;
    if (!pedals.get(port).size) pedals.delete(port);
    for (const [id, key] of keys) {
      if (key.sustained && key.port === port && key.channel === channel) release(id, key);
    }
  }

  function bend(port, channel, amount) {
    wheel = amount ? { port, channel } : null;
    setBend(amount);
  }

  // Release notes before lifting pads so revoicing skips the lost input.
  // All Notes Off behaves like lifting the keys, including sustain.
  function releaseKeys(port, channel, respectPedal) {
    const matches = key => key.port === port && (channel == null || key.channel === channel);
    for (const [id, key] of keys) {
      if (key.scope || !matches(key)) continue;
      if (respectPedal && pedals.get(port)?.has(channel)) key.sustained = true;
      else release(id, key);
    }
    for (const [id, key] of keys) if (key.scope && matches(key)) release(id, key);
  }

  // Controller messages belong to one port and channel. The transport,
  // other inputs and the shared effects belong to the whole performance.
  function channelMode(port, channel, cc) {
    if (cc === 121) {
      sustain(port, channel, false);
      if (wheel?.port === port && wheel.channel === channel) bend(port, channel, 0);
    } else if (cc === 120 || cc === 123) {
      releaseKeys(port, channel, cc === 123);
      if (cc === 120) cutSource(inputSource(port, channel));
    } else return false;
    return true;
  }

  function disconnect(port) {
    pedals.delete(port);
    releaseKeys(port);
    if (wheel?.port === port) bend(port, wheel.channel, 0);
  }

  function clear() {
    pedals.clear();
    for (const [id, key] of keys) release(id, key, true);
    if (wheel) bend(wheel.port, wheel.channel, 0);
  }

  return { note, button, sustain, bend, channelMode, disconnect, clear };
}

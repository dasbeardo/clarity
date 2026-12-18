import { supportsPickup } from './midi-pickup.js';

// One proposal per open editor. The assignment is global by number, but
// only the physical knob we heard can establish its pickup position.
export function createMidiLearn() {
  let listening = false, number = null, gesture = null;

  function select(next, armed = false) {
    number = next;
    listening = armed;
    gesture = null;
  }

  function capture(cc, raw, port, channel) {
    if (!supportsPickup(cc)) return false;
    if (listening) {
      select(cc);
      gesture = { number, raw, port, channel };
    }
    if (number !== cc) return false;
    if (gesture && gesture.port === port && gesture.channel === channel) gesture.raw = raw;
    return true;
  }

  return {
    arm: () => select(null, true),
    type: value => select(value),
    get listening() { return listening; },
    get gesture() { return gesture; },
    capture,
  };
}

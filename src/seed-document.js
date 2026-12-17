/**
 * Seed document — the instrument users see on first launch, and the
 * fixture the test suite parses. If a DSL change breaks this document,
 * CI fails.
 *
 * (note-specific overrides are not working yet in the parser;
 * will return as: note c4 with variable vibrato_depth = 40)
 */
const SEED_DOCUMENT_LINES = [
  '# Play notes on the letter keys. Hold a number key (1-8) for a chord.',
  '',
  'variable vibrato_depth = 20 [0, 60]',
  'variable vibrato_rate = 5 [0, 20]',
  '',
  'variable lead_volume = 50 [0, 100]',
  'variable bass_volume = 45 [0, 100]',
  '',
  'oscillator lead',
  '  wave triangle',
  '  octave 0',
  '  volume lead_volume',
  '  plays chord',
  '  pitch 0',
  '    modulation vibrato',
  '',
  'oscillator bass',
  '  wave sine',
  '  octave 0',
  '  volume bass_volume',
  '  plays bass',
  '',
  // LFO for vibrato (order doesn't matter - parser handles forward references)
  'lfo vibrato',
  '  rate vibrato_rate + 2',
  '  depth vibrato_depth * 0.5',
  '  wave sine',
  '',
  'master',
  '  volume 80',
  '  attack 10',
  '  sustain 100',
  '  release 500',
  '  leading on',
  '  register c4',
  '',
  // The bass oscillator plays the root an octave below whatever you play
  'bass',
  '  mode root',
  '  octave -1',
  '',
  'key 1',
  '  chord major',
  'key 2',
  '  chord minor',
  'key 3',
  '  chord dominant7',
  'key 4',
  '  chord major7',
  'key 5',
  '  chord minor7',
  'key 6',
  '  chord sus4',
  'key 7',
  '  chord diminished',
  'key 8',
  '  chord add9',
  '',
];

const SEED_DOCUMENT = SEED_DOCUMENT_LINES.join('\n');

export { SEED_DOCUMENT_LINES, SEED_DOCUMENT };

import './player.css';

// These are the same editable documents used by the listening study.
// Keep Nick's regular catalog available after the featured instruments.
import { CHORD_KEYS, PRESETS as stock } from '../../src/presets.js';
import filament from '../../audit/music/voices/Filament.mix?raw';
import linden from '../../audit/oscillators/Linden.mix?raw';
import wire from '../../audit/music/voices/Wire-Native.mix?raw';
import shoal from '../../audit/music/voices/Shoal.mix?raw';
import hull from '../../audit/music/voices/Hull.mix?raw';
import crossing from '../../audit/music/full/First-Light-Crossing.mix?raw';
import ferry from '../../audit/music/full/Night-Ferry.mix?raw';

export { DUSK_PHRASE } from '../../src/presets.js';

const chords = doc => doc.trimEnd() + '\n\n' + CHORD_KEYS.join('\n') + '\n';
const voice = (id, name, description, doc, keyboardOctave = 0) => ({
  id, name, description, keyboardOctave, doc: chords(doc),
});
const lead = stock.find(p => p.name === 'Plain Lead');
const firstLight = stock.find(p => p.name === 'First Light · Full Song');

export const PRESETS = [
  { ...voice('filament', 'Filament', 'Raise glint and try the same line an octave higher.', filament), initial: true },
  voice('linden', 'Linden', 'Play a broken chord. Raise bloom to hear the bronze ring.', linden),
  voice('wire', 'Wire Native', 'A Hot Mix pluck. Move point, then damp the strings.', wire),
  voice('shoal', 'Shoal', 'Hold a chord and move tide to bring in the reed.', shoal),
  voice('hull', 'Hull', 'Low bass. Short notes bring out the pick. Try bite.', hull, -2),
  { ...lead, id: 'lead', keyboardOctave: 0 },
  { id: 'crossing', name: 'First Light · Crossing', doc: crossing, keyboardOctave: 0,
    description: 'Play the 48-bar song with all five study instruments. Try glint on the melody.' },
  { id: 'ferry', name: 'Night Ferry', doc: chords(ferry), keyboardOctave: 0,
    description: 'Play Linden over the six-part arrangement. Move tide on the long chords.' },
  { ...firstLight, id: 'first-light', keyboardOctave: 0 },
  ...stock.filter(p => p !== lead && p !== firstLight).map(p => ({ ...p, keyboardOctave: 0 })),
];

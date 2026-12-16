import { describe, it, expect } from 'vitest';
import { EditorState } from '@codemirror/state';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { PRESETS } from '../src/presets.js';
import { sectionColors, sectionInk } from '../src/ui/section-colors.js';
import { sectionColorHighlight, setSectionColors } from '../src/editor/section-colors.js';
import { findTheme, themeCommands } from '../src/ui/themes.js';

schemas.initializeChordValues();

describe('Splash', () => {
  it('accepts both the local and upstream theme names with a single menu entry', () => {
    expect(findTheme('splash')).toBe(findTheme('spray'));
    expect(themeCommands().filter(cmd => cmd.preview.spray).map(cmd => cmd.name)).toEqual(['Theme: Splash']);
  });

  it('keeps the track, instrument and score colours together in First Light', () => {
    const doc = PRESETS.find(p => p.name === 'First Light · Full Song').doc;
    const result = new Parser(schemas, new InstanceStore()).parse(doc);
    const { cards, headings } = sectionColors(result);
    const state = EditorState.create({ doc, extensions: [sectionColorHighlight] })
      .update({ effects: setSectionColors.of(headings) }).state;
    const markers = state.field(sectionColorHighlight);
    expect(markers.size).toBe(headings.size);
    for (const [i, track] of result.loop.tracks.entries()) {
      const scopeKey = 'instrument_' + track.instrument;
      const declaration = result.sourceMap.nodeToLine({ kind: 'trigger', scopeKey });
      expect(headings.get(track.line)).toBe(sectionInk(i));
      expect(headings.get(declaration)).toBe(sectionInk(i));
      expect(cards.get('trigger:' + scopeKey)).toBe(sectionInk(i));
    }
    expect(headings.has(2)).toBe(false);
    expect(sectionInk(6)).toBe(sectionInk(0));
  });

  it('uses the first part’s colour on shared instruments and preserves the second part’s own colour', () => {
    const tracks = [{ line: 2, instrument: 'bell' }, { line: 6, instrument: 'bell' }];
    const { cards, headings } = sectionColors({ loop: { tracks }, sourceMap: { lines: new Map() } });
    expect(cards.get('trigger:instrument_bell')).toBe(headings.get(2));
    expect(headings.get(6)).not.toBe(headings.get(2));
  });
});

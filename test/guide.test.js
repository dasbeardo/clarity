import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { content as help, currentLesson } from '../src/ui/help.js';
import { selectionSpan } from '../src/editor/selection-audition.js';
import { rowNotes, shapes } from '../src/ui/guide/fourths.js';
import { PRESETS } from '../src/presets.js';
import source from '../docs/guide.md?raw';
import { InstanceStore } from '../src/dsl/instance-store.js';
import { Parser } from '../src/dsl/parser.js';
import * as schemas from '../src/dsl/schemas.js';
import { readGuide } from '../src/ui/guide/book.js';
import { diagramFor } from '../src/ui/guide/diagram.js';

schemas.initializeChordValues();
const parse = text => new Parser(schemas, new InstanceStore()).parse(text);
const examples = readGuide(source).chapters.flatMap(({ title, blocks }) =>
  blocks.filter(block => block.type === 'score').map(({ text }) => ({ title, text }))
);
const score = name => examples.find(({ text }) => text.split('\n').includes(`loop ${name}`)).text;

describe('Music guide', () => {
  it('opens a real guide chapter from each Help shortcut', () => {
    const { chapters } = readGuide(source);
    const page = {
      documentElement: { dataset: {}, hasAttribute: key => key === 'data-wire' },
      querySelector: () => false,
    };
    const check = title => {
      const lesson = currentLesson(page);
      expect(lesson).toBe(title);
      expect([...help(lesson).matchAll(/data-chapter="([^"]+)"/g)].map(m => m[1])).toEqual([title]);
      expect(chapters.filter(c => c.title === title)).toHaveLength(1);
    };
    expect(help()).not.toContain('data-chapter');
    expect(help()).toContain('data-action="guide"');
    check('Wire');
    page.querySelector = query => query.startsWith('#loop-hear');
    check('Hear selection');
    page.querySelector = () => true;
    check('Parts');
    page.documentElement.dataset.performing = 'fourths';
    check('Fourths');
    for (const [, name] of source.matchAll(/\*\*starters → ([^*]+)\*\*/g)) {
      expect(PRESETS.some(p => p.name === name)).toBe(true);
    }
  });

  it('teaches the same two-row hand shape a whole tone higher', () => {
    const [major, minor, higher] = shapes;
    expect(shapes.map(s => s.pads.map(i => rowNotes[i]))).toEqual([
      ['C3', 'E3', 'G3'], ['C3', 'E♭3', 'G3'], ['D3', 'F♯3', 'A3'],
    ]);
    expect(higher.pads).toEqual(major.pads.map(i => i + 2));
    expect(minor.pads[1]).toBe(major.pads[1] - 1);
  });

  it('finds the five-step Hear selection exercise in the shipped Wire starter', () => {
    const doc = PRESETS.find(p => p.name === 'Wire').doc;
    const anchor = doc.indexOf('note g4 for 2');
    const head = doc.indexOf('note a4 for 2', anchor) + 'note a4 for 2'.length;
    const state = EditorState.create({ doc, selection: { anchor, head } });
    const track = parse(doc).loop.tracks.find(t => t.name === 'melody');
    expect(selectionSpan(state, track)?.steps).toBe(5);
  });

  it('keeps score indentation and separates the exercise from the copyable text', () => {
    const guide = readGuide([
      '# Music', '', '## Start', '', '### Listen', '', 'Play once.', '',
      '```clarity', 'loop one', '  note c4', '```', '', '> Add a rest.',
    ].join('\r\n'));
    expect(guide.title).toBe('Music');
    expect(guide.chapters[0]).toEqual({
      title: 'Start',
      blocks: [
        { type: 'h3', text: 'Listen' },
        { type: 'p', text: 'Play once.' },
        { type: 'score', text: 'loop one\n  note c4' },
        { type: 'exercise', text: 'Add a rest.' },
      ],
    });
  });

  it.each(examples)('$title opens on its own with a drawable score', ({ text }) => {
    const { errors, warnings } = parse(text);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(diagramFor(text).beats).toBeGreaterThan(0);
  });

  it('leaves the first offbeat empty and holds D through beats three and four', () => {
    const { beats, lanes } = diagramFor(score('window'));
    expect(beats).toBe(4);
    expect(lanes[0].marks).toEqual([
      { start: 0, beats: 0.5, midi: 60 },
      { start: 1, beats: 0.5, midi: 64 },
      { start: 1.5, beats: 0.5, midi: 67 },
      { start: 2, beats: 2, midi: 62 },
    ]);
  });

  it('repeats the shorter parts under a single two-bar G', () => {
    const { lanes: [sky, bass, tick] } = diagramFor(score('crossing'));
    expect(sky.marks).toEqual([{ start: 0, beats: 8, midi: 67 }]);
    expect(bass.marks.map(m => m.start)).toEqual([0, 2, 4, 6]);
    expect(tick.marks.at(-1)).toEqual({ start: 7.5, beats: 0.25, midi: 62 });
  });

  it('shows the two-beat gap before sky returns at the end of the song', () => {
    const { beats, song, lanes } = diagramFor(score('tide'));
    expect(song).toBe(true);
    expect(beats).toBe(16);
    expect(lanes[0].marks).toEqual([
      { start: 0, beats: 12 }, { start: 14, beats: 2 },
    ]);
  });

  it('keeps the listening guide aligned with First Light', () => {
    const preset = PRESETS.find(p => p.name === 'First Light · Full Song');
    const { song, tracks } = parse(preset.doc).loop;
    expect(song.beats).toBe(192);
    expect(song.sections.map(row => row.start / 4 + 1)).toEqual([1, 3, 5, 13, 21, 25, 29, 33, 37, 45]);
    expect(song.sections[8].phrases.melody).toBe('lift');
    expect(tracks.find(t => t.name === 'horizon').events[0]).toMatchObject({ pitch: 'g4', duration: 16 });
  });

  it('lets keys.lift override the final chorus without renaming the section', () => {
    const { song } = parse(score('light')).loop;
    expect(song.sections.map(row => row.phrases.keys)).toEqual(['verse', 'chorus', 'lift']);
    const { lanes } = diagramFor(score('light'));
    expect(lanes[1].marks).toEqual([{ start: 0, beats: 20 }]);
    expect(lanes[0].marks.map(m => m.phrase)).toEqual(['verse', 'chorus', 'lift']);
    expect(song.sections.at(-1)).toMatchObject({ label: 'chorus', start: 16, beats: 4 });
  });
});

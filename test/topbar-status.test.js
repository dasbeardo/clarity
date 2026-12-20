import { describe, it, expect, vi } from 'vitest';
import { statusView, formatElapsed, flashStatus, holdStatus, clearHeldStatus } from '../src/ui/status.js';
import { recordingExtension, encodeWav, joinBlocks, recordingStem } from '../src/recording.js';
import { fileNameFor, nameFromFileName, readInstrumentFile, CLARITY_FILE_EXTENSION } from '../src/instrument-file.js';

describe('top bar status', () => {
  it('shows the name, or "untitled", with a dot only when unsaved', () => {
    expect(statusView({ name: 'bells', dirty: false })).toEqual({ text: 'bells', dirty: false, kind: 'name' });
    expect(statusView({ name: null, dirty: true })).toEqual({ text: 'untitled', dirty: true, kind: 'name' });
  });
  it('a message takes the name\'s place, even over a running recording', () => {
    expect(statusView({ name: 'bells', dirty: true, flash: 'link copied' })).toMatchObject({ text: 'link copied', dirty: false });
    expect(statusView({ name: 'bells', held: { text: 'recording 0:12' } })).toMatchObject({ text: 'recording 0:12', kind: 'held' });
    expect(statusView({ held: { text: 'recording 0:12' }, flash: 'saved' }).text).toBe('saved');
  });
  it('starts the clock immediately even if a starter just opened', () => {
    vi.useFakeTimers();
    const bar = { dataset: {}, replaceChildren() {}, append() {}, querySelector() {} };
    vi.stubGlobal('document', { getElementById: () => bar, createElement: () => ({}) });
    try {
      flashStatus('opened Wire', 3000);
      holdStatus('recording 0:00');
      expect(bar.dataset.kind).toBe('held');
      flashStatus('saved', 1000);
      holdStatus('recording 0:01');
      expect(bar.dataset.kind).toBe('flash');
      vi.advanceTimersByTime(1000);
      expect(bar.dataset.kind).toBe('held');
    } finally {
      clearHeldStatus();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
  it('formats recording time as m:ss', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(12_400)).toBe('0:12');
    expect(formatElapsed(125_000)).toBe('2:05');
  });
});

describe('recording files', () => {
  it('names the file for what the browser actually recorded', () => {
    expect(recordingExtension('audio/webm;codecs=opus')).toBe('webm');
    expect(recordingExtension('audio/mp4')).toBe('m4a');      // Safari
    expect(recordingExtension('audio/ogg; codecs=opus')).toBe('ogg');
    expect(recordingExtension('')).toBe('webm');
  });
  it('writes a valid 16-bit stereo WAV', () => {
    const left = new Float32Array([0, 1, -1, 0.5]);
    const right = new Float32Array([0, -1, 1, 2]); // 2 clips to 1
    const bytes = encodeWav([left, right], 48000);
    const view = new DataView(bytes.buffer);
    const tag = (at) => String.fromCharCode(...bytes.slice(at, at + 4));
    expect(tag(0)).toBe('RIFF');
    expect(tag(8)).toBe('WAVE');
    expect(tag(36)).toBe('data');
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(40, true)).toBe(4 * 2 * 2);
    expect(bytes.length).toBe(44 + 16);
    expect(view.getInt16(44 + 4, true)).toBe(32767);  // left, frame 1
    expect(view.getInt16(44 + 6, true)).toBe(-32768); // right, frame 1
    expect(view.getInt16(44 + 14, true)).toBe(32767); // right 2 → clipped
  });
  it('joins captured blocks in order', () => {
    const [l, r] = joinBlocks([[new Float32Array([1, 2]), new Float32Array([3, 4])], [new Float32Array([5]), new Float32Array([6])]]);
    expect([...l]).toEqual([1, 2, 5]);
    expect([...r]).toEqual([3, 4, 6]);
  });
  it('stamps recordings with local date and time', () => {
    expect(recordingStem(new Date(2026, 11, 20, 9, 5, 3))).toBe('clarity-2026-12-20-09-05-03');
  });
});

describe('instrument files', () => {
  it('names files .clarity', () => {
    expect(CLARITY_FILE_EXTENSION).toBe('.clarity');
    expect(fileNameFor('my bells')).toBe('my bells.clarity');
    expect(fileNameFor(null)).toBe('untitled.clarity');
    expect(fileNameFor('a/b: c?')).toBe('a-b- c-.clarity');
  });
  it('takes the name back off a file', () => {
    expect(nameFromFileName('my bells.clarity')).toBe('my bells');
    expect(nameFromFileName('pad.txt')).toBe('pad');
    expect(nameFromFileName('.clarity')).toBe(null);
  });
  const file = (content, name = 'x.clarity') => {
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer };
  };
  it('reads plain text, tidying line endings and a byte-order mark', async () => {
    expect(await readInstrumentFile(file('\uFEFFoscillator a\r\n  wave sine\r\n'))).toEqual({ text: 'oscillator a\n  wave sine\n' });
  });
  it('refuses binaries and empty files', async () => {
    expect((await readInstrumentFile(file(new Uint8Array([0xff, 0xfe, 0x00, 0x81]), 'a.wav'))).error).toMatch(/isn't a text file/);
    expect((await readInstrumentFile(file('   \n'))).error).toMatch(/empty/);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRecorder } from '../src/engine/recording.js';

class Encoder {
  constructor(stream) {
    this.stream = stream;
    this.mimeType = stream.type;
    Encoder.latest = this;
  }
  start(interval) {
    if (this.stream.failure) throw this.stream.failure;
    this.interval = interval;
    this.state = 'recording';
  }
  stop = vi.fn(() => { this.state = 'inactive'; });
  chunk(text, type = '') {
    this.ondataavailable({ data: new Blob([text], { type }) });
  }
}

describe('Recording the master output', () => {
  let recorder, onChange, onReady, onError;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('MediaRecorder', Encoder);
    onChange = vi.fn();
    onReady = vi.fn();
    onError = vi.fn();
    recorder = createRecorder({ onChange, onReady, onError });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    ['audio/mp4; codecs=mp4a.40.2', 'audio/webm', 'm4a'],
    ['audio/webm;codecs=opus', '', 'webm'],
    ['', 'audio/ogg; codecs=opus', 'ogg'],
  ])('keeps final bytes and names the file using %s or %s', async (type, fallback, extension) => {
    const stream = { type: fallback };
    recorder.start(stream);
    const encoder = Encoder.latest;
    expect(encoder.stream).toBe(stream);
    expect(encoder.interval).toBeGreaterThan(0);
    encoder.chunk('');
    encoder.chunk('one', type);
    recorder.stop();
    recorder.stop();
    recorder.start({});
    expect(Encoder.latest).toBe(encoder);
    expect(encoder.stop).toHaveBeenCalledOnce();
    expect(recorder.state).toBe('stopping');
    expect(onReady).not.toHaveBeenCalled();
    encoder.mimeType = '';
    encoder.chunk('two');
    encoder.onstop();
    expect(onChange.mock.calls.flat()).toEqual(['recording', 'stopping', 'idle']);
    const [blob, filename] = onReady.mock.calls[0];
    expect(await blob.text()).toBe('onetwo');
    expect(blob.type).toBe(type || fallback);
    expect(filename.endsWith('.' + extension)).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('recovers both earlier chunks and final data after an encoder error', async () => {
    recorder.start({ type: 'audio/mp4' });
    const encoder = Encoder.latest;
    encoder.chunk('first');
    encoder.state = 'inactive';
    const error = new Error('interrupted');
    encoder.onerror({ error });
    expect(encoder.stop).not.toHaveBeenCalled();
    expect(recorder.state).toBe('stopping');
    encoder.chunk('last');
    encoder.onstop();
    expect(onError).toHaveBeenCalledWith(error);
    const [blob, name] = onReady.mock.calls[0];
    expect(await blob.text()).toBe('firstlast');
    expect(name.endsWith('-partial.m4a')).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('saves available data even when the failed encoder never sends stop', () => {
    recorder.start({ type: 'audio/webm' });
    const encoder = Encoder.latest;
    const lateStop = encoder.onstop;
    encoder.chunk('one');
    encoder.onerror({});
    vi.runAllTimers();
    expect(onReady).toHaveBeenCalledOnce();
    expect(recorder.state).toBe('idle');
    recorder.start({});
    lateStop();
    expect(recorder.state).toBe('recording');
    expect(onReady).toHaveBeenCalledOnce();
  });

  it('retains the format and available bytes when an interruption ends the stream', () => {
    recorder.start({});
    const encoder = Encoder.latest;
    encoder.mimeType = 'audio/mp4';
    encoder.onstart();
    encoder.mimeType = '';
    encoder.chunk('take', 'application/octet-stream');
    encoder.onstop();
    expect(onReady.mock.calls[0][1].endsWith('-partial.m4a')).toBe(true);
    expect(onError).toHaveBeenCalledOnce();
    expect(recorder.state).toBe('idle');
  });

  it('returns to idle after start, stop and empty capture failures', () => {
    recorder.start({ failure: new Error('cannot start') });
    expect(recorder.state).toBe('idle');
    recorder.start({});
    Encoder.latest.stop.mockImplementation(() => { throw new Error('cannot stop'); });
    recorder.stop();
    expect(recorder.state).toBe('idle');
    recorder.start({});
    recorder.stop();
    Encoder.latest.chunk('');
    Encoder.latest.onstop();
    expect(recorder.state).toBe('idle');
    expect(onReady).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(3);
  });

  it('reports missing output or unsupported recording without entering record', () => {
    recorder.start(null);
    recorder.start({ active: false });
    vi.stubGlobal('MediaRecorder', undefined);
    recorder.start({});
    expect(onError).toHaveBeenCalledTimes(3);
    expect(onChange).not.toHaveBeenCalled();
    expect(recorder.state).toBe('idle');
  });
});

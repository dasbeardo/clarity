import { describe, expect, it, vi } from 'vitest';
import { recordingExtension, startTake } from '../src/recording.js';

function setup(type = 'audio/mp4') {
  const recorder = {
    state: 'inactive',
    mimeType: type,
    start() { this.state = 'recording'; },
    stop: vi.fn(function () { this.state = 'inactive'; }),
    data(text) { this.ondataavailable({ data: new Blob([text], { type }) }); },
  };
  return { recorder, take: startTake(recorder) };
}

describe('save a take recorded in two formats', () => {
  it.each([
    ['tap still loading', null],
    ['no frames', { stop: () => ({ channels: [new Float32Array()] }) }],
    ['tap failed', { stop: () => { throw Error('tap failed'); } }],
  ])('keeps the final compressed chunk if WAV is unavailable (%s)', async (_, pcm) => {
    const { recorder, take } = setup();
    recorder.data('first');
    const saved = take.stop('wav', pcm);
    expect(recorder.stop).toHaveBeenCalledOnce();
    // MediaRecorder sends its last chunk asynchronously, then the stop event.
    await Promise.resolve();
    recorder.data('last');
    recorder.onstop();
    const file = await saved;
    expect(recordingExtension(file.type)).toBe('m4a');
    expect(await file.text()).toBe('firstlast');
  });

  it('uses PCM for a real WAV, even with a silent first frame', async () => {
    const { recorder, take } = setup();
    const pcm = { stop: () => ({ channels: [new Float32Array([0, 0.5])], sampleRate: 44100 }) };
    const saved = take.stop('wav', pcm);
    recorder.data('other');
    recorder.onstop();
    const file = await saved;
    expect(file.type).toBe('audio/wav');
    expect(new DataView(await file.arrayBuffer()).getUint32(40, true)).toBe(4);
  });

  it('reports no file if neither recorder has any data', async () => {
    const { recorder, take } = setup();
    const saved = take.stop('wav', null);
    recorder.data('');
    recorder.onstop();
    expect(await saved).toBeNull();
  });

  it('retains the compressed file after a recorder has stopped by itself', async () => {
    const { recorder, take } = setup('audio/webm;codecs=opus');
    recorder.state = 'inactive';
    recorder.data('compressed');
    recorder.onstop();
    const file = await take.stop('compressed', null);
    expect(recorder.stop).not.toHaveBeenCalled();
    expect(recordingExtension(file.type)).toBe('webm');
    expect(await file.text()).toBe('compressed');
  });
});

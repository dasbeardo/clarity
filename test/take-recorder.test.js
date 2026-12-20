import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindTakeRecorder } from '../src/ui/take-recorder.js';
import { startPcmCapture } from '../src/recording.js';
import { clearHeldStatus, holdStatus } from '../src/ui/status.js';

vi.mock('../src/recording.js', async original => ({ ...await original(), startPcmCapture: vi.fn() }));
vi.mock('../src/ui/status.js', async original => ({
  ...await original(), holdStatus: vi.fn(), clearHeldStatus: vi.fn(),
}));

// Drive both controls through the actual MediaRecorder adapter. Leave the
// encoder's final data/stop events under test control like they are on Safari.
class Encoder {
  constructor() {
    Encoder.latest = this;
    this.mimeType = 'audio/webm';
  }
  start() { this.state = 'recording'; }
  stop = vi.fn(() => { this.state = 'inactive'; });
  finish(data = 'audio') {
    if (data) this.ondataavailable({ data: new Blob([data]) });
    this.onstop();
  }
}

function element(children = {}) {
  return {
    hidden: false,
    querySelector: name => children[name],
    setAttribute(key, value) { this[key] = String(value); },
    removeAttribute(key) { delete this[key]; },
    focus() { document.activeElement = this; },
    closest: () => null,
    click: vi.fn(function () { this.onclick(); }),
  };
}

function capture() {
  return { stop: vi.fn(() => ({ channels: [new Float32Array([0.5])], sampleRate: 44100 })) };
}

describe('One take, two downloads', () => {
  let button, tray, wav, compressed, dismiss, status, takes, pcm, recording;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('MediaRecorder', Encoder);
    const body = { closest: () => null };
    button = element({ span: element() });
    compressed = element();
    compressed.hidden = true;
    compressed.before = link => { wav = link; };
    dismiss = element();
    status = element();
    tray = element({ span: status, a: compressed, button: dismiss });
    tray.hidden = true;
    vi.stubGlobal('document', Object.assign(new EventTarget(), {
      body, activeElement: body, createElement: () => element(),
      getElementById: id => id === 'record-take' ? button : tray,
    }));
    vi.stubGlobal('window', new EventTarget());
    vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => 'blob:' + blob.type);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    pcm = capture();
    startPcmCapture.mockResolvedValue(pcm);
    recording = vi.fn();
    takes = bindTakeRecorder({
      recovery: { retry: vi.fn() }, audioContext: { currentTime: 0 }, recordDestination: { stream: {} },
    }, recording);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it.each(['square', 'status'])('ends capture on %s before asking for a format', async control => {
    button.click();
    await Promise.resolve();
    const encoder = Encoder.latest;
    if (control === 'square') {
      button.focus();
      button.click();
    } else {
      document.activeElement = { closest: () => true };
      holdStatus.mock.lastCall[1].run();
      document.activeElement = document.body;
    }
    expect(encoder.stop).toHaveBeenCalledOnce();
    expect(button['aria-pressed']).toBe('false');
    expect(clearHeldStatus).toHaveBeenCalledOnce();
    expect(recording).toHaveBeenLastCalledWith(false);
    await Promise.resolve();
    expect(pcm.stop).toHaveBeenCalledOnce();
    expect(encoder.stop.mock.invocationCallOrder[0]).toBeLessThan(pcm.stop.mock.invocationCallOrder[0]);
    vi.advanceTimersByTime(1500);
    encoder.finish();
    expect(tray.hidden).toBe(false);
    expect(document.activeElement).toBe(wav);
    expect(status.textContent).toBe('Save take');
    expect(wav.download).toMatch(/\.wav$/);
    expect(compressed.download).toBe(wav.download.replace(/\.wav$/, '.webm'));
    expect(wav.click).not.toHaveBeenCalled();
    expect(compressed.click).not.toHaveBeenCalled();
    takes.start();
    expect(Encoder.latest).toBe(encoder);
    expect(status.textContent).toMatch(/save or dismiss/i);
    wav.click();
    takes.start();
    expect(Encoder.latest).not.toBe(encoder);
    expect(tray.hidden).toBe(true);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30000);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it.each(['compressed', 'wav'])('downloads only %s on an explicit command', async format => {
    takes.start();
    await Promise.resolve();
    takes.stop(true, format);
    await Promise.resolve();
    Encoder.latest.finish();
    expect(wav.click).toHaveBeenCalledTimes(format === 'wav' ? 1 : 0);
    expect(compressed.click).toHaveBeenCalledTimes(format === 'compressed' ? 1 : 0);
  });

  it('keeps WAV available when compressed data is empty, without substituting a download', async () => {
    takes.start();
    await Promise.resolve();
    takes.stop(true);
    Encoder.latest.finish('');
    await Promise.resolve();
    expect(wav.hidden).toBe(false);
    expect(wav.click).not.toHaveBeenCalled();
    expect(compressed.hidden).toBe(true);
    expect(status.textContent).toMatch(/compressed unavailable/i);
    takes.start();
    expect(startPcmCapture).toHaveBeenCalledOnce();
    dismiss.click();
    expect(document.activeElement).toBe(button);
    expect(tray.hidden).toBe(true);
  });

  it('keeps a requested WAV after a synchronous encoder failure without a second download', async () => {
    takes.start();
    await Promise.resolve();
    Encoder.latest.stop.mockImplementation(() => { throw new Error('encoder stopped'); });
    takes.stop(true, 'wav');
    await Promise.resolve();
    expect(pcm.stop).toHaveBeenCalledOnce();
    expect(wav.click).toHaveBeenCalledOnce();
    expect(wav.hidden).toBe(false);
    expect(tray.hidden).toBe(false);
    expect(compressed.hidden).toBe(true);
  });

  it('lets a new take start after a failed start without saving an empty file', async () => {
    vi.stubGlobal('MediaRecorder', undefined);
    takes.start();
    await Promise.resolve();
    expect(status.textContent).toMatch(/start recording/i);
    expect(wav.hidden && compressed.hidden).toBe(true);
    expect(startPcmCapture).not.toHaveBeenCalled();
    vi.stubGlobal('MediaRecorder', Encoder);
    takes.start();
    expect(startPcmCapture).toHaveBeenCalledOnce();
    expect(tray.hidden).toBe(true);
  });

  it('offers compressed alone if PCM fails, without substituting a download', async () => {
    pcm.stop.mockImplementation(() => { throw new Error('no samples'); });
    takes.start();
    await Promise.resolve();
    takes.stop(true, 'wav');
    Encoder.latest.finish();
    expect(status.textContent).toMatch(/wav unavailable/i);
    expect(wav.hidden).toBe(true);
    expect(compressed.hidden).toBe(false);
    expect(compressed.click).not.toHaveBeenCalled();
  });

  it('stops PCM on encoder error, including when no final stop event arrives', async () => {
    takes.start();
    await Promise.resolve();
    Encoder.latest.onerror({});
    await Promise.resolve();
    expect(pcm.stop).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(10000);
    expect(tray.hidden).toBe(false);
    expect(wav.hidden).toBe(false);
    expect(compressed.hidden).toBe(true);
  });

  it('marks recovered bytes as partial on an unexpected end', async () => {
    takes.start();
    await Promise.resolve();
    Encoder.latest.finish();
    await Promise.resolve();
    expect(pcm.stop).toHaveBeenCalledOnce();
    expect(status.textContent).toMatch(/partial/i);
    expect(compressed.download).toMatch(/-partial\.webm$/);
    expect(wav.hidden).toBe(false);
  });

  it('disposes a late PCM tap after a background stop without touching the next take', async () => {
    const late = Promise.withResolvers();
    const stale = capture();
    startPcmCapture.mockReturnValueOnce(late.promise);
    takes.start();
    document.hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    Encoder.latest.finish();
    document.hidden = false;
    expect(wav.hidden).toBe(true);
    expect(compressed.hidden).toBe(false);
    expect(compressed.click).not.toHaveBeenCalled();
    dismiss.click();
    takes.start();
    late.resolve(stale);
    await late.promise;
    expect(stale.stop).toHaveBeenCalledOnce();
    expect(pcm.stop).not.toHaveBeenCalled();
    expect(tray.hidden).toBe(true);
    takes.stop();
    Encoder.latest.finish();
    expect(pcm.stop).toHaveBeenCalledOnce();
    expect(wav.hidden).toBe(false);
  });
});

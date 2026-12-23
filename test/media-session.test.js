import { describe, it, expect } from 'vitest';
import { mediaState } from '../src/ui/media-session.js';

describe('the lock screen media control (CL-76)', () => {
  it('names the instrument and HOT MIX while something sounds', () => {
    const s = mediaState({ sounding: true, name: 'bells' });
    expect(s.playbackState).toBe('playing');
    expect(s.metadata.title).toBe('bells');
    expect(s.metadata.artist).toBe('HOT MIX');
    expect(s.metadata.artwork[0].src).toMatch(/apple-touch-icon/);
  });
  it('says HOT MIX for unnamed work, never "app"', () => {
    expect(mediaState({ sounding: true, name: null }).metadata.title).toBe('HOT MIX');
  });
  it('lets go when nothing sounds', () => {
    expect(mediaState({ sounding: false, name: 'bells' })).toEqual({ metadata: null, playbackState: 'none' });
  });
});

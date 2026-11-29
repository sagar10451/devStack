import type { HighlightRegion } from './types.ts';

export const BRUSH_HIGHLIGHT_SOUND_VOLUME = .08;

export function getRegionSoundEnabled(region: HighlightRegion) {
  if (region.type === 'highlight' && region.brush) return region.soundEnabled ?? false;
  if (region.type === 'glow' || (region.type === 'mask' && region.revealType === 'swipe' && region.noBlur)) {
    return region.soundEnabled ?? true;
  }
  return undefined;
}

export function getTimedRegionSound(region: HighlightRegion) {
  if (getRegionSoundEnabled(region) === false) return undefined;
  if (region.type === 'highlight' && region.brush) return { file: 'highlight_line.mp3', volume: BRUSH_HIGHLIGHT_SOUND_VOLUME };
  if ((region.path?.length ?? 0) < 3) return undefined;
  if (region.type === 'glow') return { file: 'short_reveal.mp3', volume: .7 };
  if (region.type === 'mask' && region.revealType === 'swipe') {
    return region.noBlur ? { file: 'swipe2.mp3', volume: .4 } : { file: 'highlight_line.mp3', volume: .2 };
  }
  return undefined;
}

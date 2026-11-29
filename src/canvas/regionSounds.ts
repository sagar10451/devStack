import type { HighlightRegion } from './types.ts';

export const BRUSH_HIGHLIGHT_SOUND_VOLUME = .08;

export function getTimedRegionSound(region: HighlightRegion) {
  if ((region.path?.length ?? 0) < 3) return undefined;
  if (region.type === 'glow') return { file: 'short_reveal.mp3', volume: .7 };
  if (region.type === 'mask' && region.revealType === 'swipe') {
    return region.noBlur ? { file: 'swipe2.mp3', volume: .4 } : { file: 'highlight_line.mp3', volume: .2 };
  }
  return undefined;
}

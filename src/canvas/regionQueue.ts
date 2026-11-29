import { BRUSH_BW_LABEL, getBrushStepLabel } from './brushMask.ts';
import { GLOW_SECONDS, GLOW_STEP_LABEL } from './glowRegion.ts';
import { SWIPE_SECONDS } from './swipeReveal.ts';
import type { AnimationStep, HighlightRegion } from './types.ts';

export const PAINT_BW_NO_BLUR_LABEL = 'Paint B&W No Blur';

export function usesRegionQueue(region: HighlightRegion) {
  return !!region.brush || region.requiresQueue === true;
}

export function queuedRegionStep(region: HighlightRegion) {
  if (region.brush) {
    return { label: getBrushStepLabel(region), duration: region.type === 'highlight' ? 100 : SWIPE_SECONDS * 1000 };
  }
  return region.type === 'glow'
    ? { label: GLOW_STEP_LABEL, duration: GLOW_SECONDS * 1000 }
    : { label: PAINT_BW_NO_BLUR_LABEL, duration: 100 };
}

export function matchesQueuedRegionStep(region: HighlightRegion, step: AnimationStep | undefined) {
  return step?.label === queuedRegionStep(region).label
    && step.pageId === region.pageId && step.shapeIds.includes(region.imageShapeId);
}

export function getPendingQueueRegions(regions: HighlightRegion[], steps: AnimationStep[]) {
  const stepsById = new Map(steps.map(step => [step.id, step]));
  return regions.filter(region => usesRegionQueue(region) && !matchesQueuedRegionStep(region, stepsById.get(region.stepId)));
}

export function getPendingQueueMessage(regions: HighlightRegion[]) {
  const stroke = regions.some(region => !region.brush) ? 'pending stroke'
    : regions.some(region => region.type === 'highlight') ? 'brush stroke' : `${BRUSH_BW_LABEL} stroke`;
  return `Add every ${stroke} to the timeline before presenting, playing, or exporting.`;
}

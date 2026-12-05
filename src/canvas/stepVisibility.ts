import type { AnimationStep } from './types.ts';
import { isBrushStep } from './brushMask.ts';
import { isGlowStepLabel } from './glowRegion.ts';
import { PAINT_BW_NO_BLUR_LABEL } from './regionQueue.ts';

const overlays = new Set(['Highlight', 'Mask', 'Paint B&W', 'Pointer', PAINT_BW_NO_BLUR_LABEL]);
export const isOverlayStep = (step: AnimationStep) => overlays.has(step.label) || isBrushStep(step) || isGlowStepLabel(step.label);

// Region overlays follow their image's visibility, not their own reveal step.
// Untracked/static and preloaded images are already visible before playback.
export function isShapeVisibleAtStep(steps: AnimationStep[], shapeId: string, currentStep: number) {
  const relevant = steps.filter(step => !isOverlayStep(step) && step.action !== 'none' && (step.shapeIds.includes(shapeId) || step.exitShapeIds?.includes(shapeId)));
  let visible = relevant.length === 0 || relevant.some(step => (step.preload || step.animation === 'none') && (step.action || 'enter') === 'enter' && step.shapeIds.includes(shapeId));
  for (let index = 0; index <= currentStep && index < steps.length; index++) {
    const step = steps[index];
    if (step.preload || !relevant.includes(step)) continue;
    const action = step.action || 'enter';
    if (action.startsWith('topic') || action === 'logoGlow' || action === 'blink') continue;
    if (action === 'exit' || step.exitShapeIds?.includes(shapeId)) visible = false;
    else visible = true;
  }
  return visible;
}

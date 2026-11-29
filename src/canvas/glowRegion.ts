import type { AnimationStep } from './types.ts';

export const GLOW_SECONDS = .5;
export const GLOW_STEP_LABEL = `${GLOW_SECONDS} sec Glow`;
const previousGlowLabel = '1 sec Glow';

export function isGlowStepLabel(label: string) {
  return label === GLOW_STEP_LABEL || label === previousGlowLabel;
}

export function normalizeGlowStep(step: AnimationStep) {
  if (step.label !== previousGlowLabel) return step;
  const duration = step.duration === 1000 ? GLOW_SECONDS * 1000 : step.duration;
  return { ...step, label: GLOW_STEP_LABEL, duration };
}

type Point = { x: number; y: number };

export function getGlowLoopPath(path: readonly Point[], aspect = 1) {
  if (path.length < 3 || !Number.isFinite(aspect) || aspect <= 0) return undefined;
  const points: Point[] = [];
  for (const { x: normalizedX, y } of path) {
    const x = normalizedX * aspect;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
    const previous = points.at(-1);
    if (!previous || x !== previous.x || y !== previous.y) points.push({ x, y });
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (first.x === last.x && first.y === last.y) points.pop();
  if (points.length < 3) return undefined;
  return `M${points.map(({ x, y }) => `${x},${y}`).join('L')}Z`;
}

export function lightSweepProgressAt(elapsed: number) {
  if (elapsed < 0 || elapsed + 1e-8 >= GLOW_SECONDS) return undefined;
  const progress = elapsed / GLOW_SECONDS;
  // Cross the edges quickly and spend more of the cue near the center.
  return progress + .12 * Math.sin(2 * Math.PI * progress);
}

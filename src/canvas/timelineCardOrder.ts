import type { AnimationStep } from './types.ts';

export type TimelineCardDestination = 'start' | 'end' | { position: number; mode: 'before' | 'after' };

export function isMainTimelineCard(step: AnimationStep, hiddenShapeIds?: ReadonlySet<string>) {
  return !hiddenShapeIds?.has(step.shapeIds[0]);
}

export function insertTimelineStepOnPage(steps: AnimationStep[], step: AnimationStep, pageIds: string[]) {
  const pageId = step.pageId || 'page:page';
  let index = steps.findLastIndex(candidate => (candidate.pageId || 'page:page') === pageId) + 1;
  if (!index) {
    const followingPages = new Set(pageIds.slice(pageIds.indexOf(pageId) + 1));
    const firstLaterStep = steps.findIndex(candidate => followingPages.has(candidate.pageId || 'page:page'));
    index = firstLaterStep === -1 ? steps.length : firstLaterStep;
  }
  return [...steps.slice(0, index), step, ...steps.slice(index)];
}

export function moveTimelineCard(steps: AnimationStep[], id: string, destination: TimelineCardDestination, hiddenShapeIds?: ReadonlySet<string>) {
  const moved = steps.find(step => step.id === id);
  if (!moved || !isMainTimelineCard(moved, hiddenShapeIds)) return;
  const pageId = moved.pageId || 'page:page';
  const onPage = (step: AnimationStep) => (step.pageId || 'page:page') === pageId && isMainTimelineCard(step, hiddenShapeIds);
  const pageSteps = steps.filter(onPage);
  const from = pageSteps.indexOf(moved);
  let to: number;
  if (destination === 'start') to = 0;
  else if (destination === 'end') to = pageSteps.length - 1;
  else {
    const anchor = destination.position - 1;
    if (!Number.isInteger(anchor) || anchor < 0 || anchor >= pageSteps.length || anchor === from) return;
    to = anchor + (destination.mode === 'after' ? 1 : 0) - (from < anchor ? 1 : 0);
  }
  if (from === to) return;
  pageSteps.splice(from, 1);
  pageSteps.splice(to, 0, moved);
  let index = 0;
  return steps.map(step => onPage(step) ? pageSteps[index++] : step);
}

import type { AnimationStep } from './types';

export interface NarrationCue {
  id: string;
  pageId: string;
  start: number;
  preloaded?: boolean;
  pageEntry?: boolean;
}

export interface NarrationCard extends NarrationCue {
  cueIndex: number;
  stepIndex: number;
  pageStepIndex: number;
}

export function indexNarrationCards(cues: NarrationCue[], steps: AnimationStep[], excludedPages: ReadonlySet<string>, rough: boolean) {
  const pages = new Map<string, AnimationStep[]>();
  const stepsById = new Map<string, { index: number; local: number }>();
  for (const [index, step] of steps.entries()) {
    const pageId = step.pageId || 'page:page';
    const page = pages.get(pageId) ?? [];
    stepsById.set(step.id, { index, local: page.length });
    page.push(step);
    pages.set(pageId, page);
  }

  const pageStepIndexes = new Map<string, number>();
  const timesByStep = new Map<string, number>();
  const cards: NarrationCard[] = [];
  let stepIndex = -1;
  for (const [cueIndex, cue] of cues.entries()) {
    if (excludedPages.has(cue.pageId) || !Number.isFinite(cue.start) || cue.start < 0) continue;
    const step = stepsById.get(cue.id);
    if (step) {
      let groupEnd = step.index;
      if (rough) {
        while (groupEnd + 1 < steps.length && steps[groupEnd + 1].pageId === steps[step.index].pageId && !steps[groupEnd + 1].cameraPosition) {
          groupEnd++;
        }
      }
      for (let index = step.index; index <= groupEnd; index++) timesByStep.set(steps[index].id, cue.start);
      pageStepIndexes.set(cue.pageId, step.local + groupEnd - step.index);
      stepIndex = groupEnd;
    }
    cards.push({ ...cue, cueIndex, stepIndex, pageStepIndex: pageStepIndexes.get(cue.pageId) ?? -1 });
  }
  return { cards, pages, timesByStep };
}

/** Last card at or before the time, including cards that share a cue. */
export function narrationCardAt(cards: NarrationCard[], time: number, inclusive = true) {
  let left = 0;
  let right = cards.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    const start = cards[middle].start;
    if (start < time || inclusive && start === time) left = middle + 1;
    else right = middle;
  }
  return left - 1;
}

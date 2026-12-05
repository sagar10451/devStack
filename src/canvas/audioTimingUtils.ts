import type { AnimationStep } from './types.ts';

export const AUTO_GAP = 0.5;
export const DEFAULT_DURATION = 2;
export const SYNC_TIME_STEP = 0.25;
export const AUDIO_SYNC_GAPS: readonly number[] = [0, 0.5, 1, 1.5, 2, 2.5, 3];

export function normalizeAudioSyncGap(value: unknown): number {
  return typeof value === 'number' && AUDIO_SYNC_GAPS.includes(value) ? value : 0;
}

export interface GoNextTimesParams {
  steps: AnimationStep[];
  pageIds: string[];
  durations: Record<string, number>;
  pageTopicVisible: Set<string>;
  pageSubtitleVisible: Set<string>;
  pageTopicModes: Record<string, string>;
  pageSubtitleModes: Record<string, string>;
}

interface TimelineTimingCard {
  id: string;
  pageId: string;
  preloaded: boolean;
  preload?: true;
  intro?: boolean;
}

export const preloadDelayKey = (id: string) => `__preload_delay_${id}`;
export const pageBoundaryDurationKey = (id: string) => `__page_boundary_duration_${id}`;
export const pageEntryEndKey = (id: string) => `__page_entry_end_${id}`;

function timingDuration(card: TimelineTimingCard, durations: Record<string, number>) {
  return durations[card.id] ?? (card.preloaded ? 0 : DEFAULT_DURATION);
}

function hasTiming(card: TimelineTimingCard) {
  return !card.preload && !(card.preloaded && (card.id.startsWith('__topic__') || card.id.startsWith('__subtitle__')));
}

export function precedingPreloadRun(cards: TimelineTimingCard[], index: number) {
  const pageId = cards[index].pageId;
  let start = index;
  while (start > 0 && cards[start - 1].preload && cards[start - 1].pageId === pageId) start--;
  return start === index ? -1 : start;
}

export function timelineCardTimes(cards: TimelineTimingCard[], durations: Record<string, number>) {
  const starts: number[] = [];
  let next = durations[`__start_${cards[0]?.id}`] ?? 0;
  for (const [index, card] of cards.entries()) {
    if (index > 0 && durations[`__merge_${card.id}`] === 1) {
      starts.push(starts[index - 1]);
      continue;
    }
    const delay = durations[preloadDelayKey(card.id)];
    const run = !card.preload && delay !== undefined ? precedingPreloadRun(cards, index) : -1;
    if (run >= 0) {
      const pageOpen = starts[run];
      // These cards render together. Their old hidden slots must not sort after
      // the newly timed card when its start is moved earlier.
      for (let i = run + 1; i < index; i++) starts[i] = pageOpen;
      next = pageOpen + delay;
    }
    starts.push(next);
    const duration = timingDuration(card, durations);
    next += duration + (duration > 0 ? AUTO_GAP : 0);
  }
  // Keep the saved end and subsequent cues when moving the page opening.
  const times = cards.map((card, index) => ({
    start: starts[index], end: starts[index] + timingDuration(card, durations),
    linkedStart: false, linkedEnd: false, linkedPageEntry: false, endLimit: Infinity, offset: 0,
  }));
  let previousTimed = -1;
  let previousIntro = false;
  let previousStart = 0;
  for (let first = 0; first < cards.length;) {
    const pageId = cards[first].pageId;
    let after = first + 1;
    while (after < cards.length && cards[after].pageId === pageId) after++;
    const pageCards = cards.slice(first, after);
    const firstTimed = pageCards.findIndex(hasTiming);
    const lastTimed = pageCards.findLastIndex((card, index) =>
      hasTiming(card) && (index === firstTimed || durations[`__merge_${card.id}`] !== 1));
    const intro = pageCards.some(card => card.intro);
    if (previousTimed >= 0 && !previousIntro && !intro) {
      const previous = times[previousTimed];
      const durationOverride = durations[pageBoundaryDurationKey(cards[previousTimed].id)];
      if (durationOverride !== undefined) previous.end = previous.start + durationOverride;
      previous.linkedEnd = true;
      const opening = previous.end;
      let linkedThrough = firstTimed < 0 ? after - 1 : first + firstTimed;
      while (linkedThrough + 1 < after && durations[`__merge_${cards[linkedThrough + 1].id}`] === 1) linkedThrough++;
      if (firstTimed >= 0) {
        times[first + firstTimed].linkedPageEntry = true;
        const nextStart = times[linkedThrough + 1]?.start ?? Infinity;
        previous.endLimit = Math.max(opening, Math.min(times[first + firstTimed].end, nextStart));
      }
      for (let index = first; index <= linkedThrough; index++) {
        times[index].start = opening;
        times[index].linkedStart = true;
      }
    }
    for (let index = first; index < after; index++) {
      const time = times[index];
      time.start = Math.max(previousStart, time.start);
      time.end = Math.max(time.start, time.end);
      previousStart = time.start;
    }
    if (lastTimed >= 0) previousTimed = first + lastTimed;
    if (lastTimed >= 0) previousIntro = intro;
    first = after;
  }
  // Keep the opening group together, then shift later cues by the End edit.
  let offset = 0;
  let pendingOffset = 0;
  for (const [index, time] of times.entries()) {
    const { id, pageId } = cards[index];
    if (cards[index - 1]?.pageId !== pageId || durations[`__merge_${id}`] !== 1) {
      offset += pendingOffset;
      pendingOffset = 0;
    }
    time.offset = offset;
    time.start += offset;
    time.end += offset;
    time.endLimit += offset;
    if (!time.linkedPageEntry || time.linkedEnd) continue;
    const savedEnd = durations[pageEntryEndKey(id)];
    if (Number.isFinite(savedEnd)) {
      const end = Math.max(time.start, savedEnd + offset);
      pendingOffset = end - time.end;
      time.end = end;
    }
  }
  return times;
}

/**
 * Computes the goNextTimes array — the audio timestamps at which each step should fire.
 * Used by both GlobalAudioTimeline (UI display) and LessonCanvas (playback engine).
 * Single source of truth for timing.
 */
export function computeTimedEntries(params: GoNextTimesParams) {
  const { steps, pageIds, durations, pageTopicVisible, pageSubtitleVisible, pageTopicModes, pageSubtitleModes } = params;
  const introPages = new Set(steps.filter(step => step.introEffect).map(step => step.pageId));
  const firstContentPage = pageIds.find(id => !introPages.has(id));

  // Group steps by page
  const stepsByPage = new Map<string, AnimationStep[]>();
  for (const step of steps) {
    const pid = step.pageId || 'page:page';
    if (!stepsByPage.has(pid)) stepsByPage.set(pid, []);
    stepsByPage.get(pid)!.push(step);
  }

  // Build unified step ID list (same order as GlobalAudioTimeline's unifiedSteps)
  const entries: (TimelineTimingCard & { pageEntry?: boolean })[] = [];

  for (let pi = 0; pi < pageIds.length; pi++) {
    const pid = pageIds[pi];

    // Topic (page 1 only)
    if (pid === firstContentPage && pageTopicVisible.has(pid)) {
      const topicMode = pageTopicModes[pid] || 'preload';
      entries.push({ id: `__topic__${pid}`, pageId: pid, preloaded: topicMode === 'preload' });
    }

    // Subtitle (every page)
    if (pageSubtitleVisible.has(pid)) {
      const subMode = pageSubtitleModes[pid] || 'preload';
      entries.push({ id: `__subtitle__${pid}`, pageId: pid, preloaded: subMode === 'preload' });
    }

    // Element steps
    const pageSteps = stepsByPage.get(pid) || [];
    for (const [index, step] of pageSteps.entries()) {
      const isPreloaded = step.animation === 'none' && (step.action || 'enter') === 'enter';
      entries.push({ id: step.id, pageId: pid, preloaded: isPreloaded, preload: step.preload,
        intro: !!step.introEffect, pageEntry: index === 0 && step.preload });
    }
  }

  const times = timelineCardTimes(entries, durations);
  return entries.map((entry, index) => ({
    ...entry, start: times[index].start,
    duration: times[index].end - times[index].start,
  }));
}

export function computeGoNextTimes(params: GoNextTimesParams): number[] {
  return computeTimedEntries(params).map(entry => entry.start);
}

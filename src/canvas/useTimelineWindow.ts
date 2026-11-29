import { useCallback, useLayoutEffect, useRef, useState } from 'react';

export const TIMELINE_CARD_WIDTH = 184;
export const TIMELINE_SEPARATOR_WIDTH = 15;
export const TIMELINE_TRACK_PADDING = 12;
const OVERSCAN = TIMELINE_CARD_WIDTH * 3;
export type TimelineRevealRequest = { stepId: string };

// offsets includes the end of the final card as its last entry.
export function useTimelineWindow(offsets: number[], minimized: boolean, revealIndex = -1, revealRequest?: TimelineRevealRequest | null) {
  const ref = useRef<HTMLDivElement>(null);
  const [window, setWindow] = useState({ start: 0, end: 16 });
  const updateWindow = useCallback(() => {
    const track = ref.current;
    if (!track) return;
    const left = track.scrollLeft - TIMELINE_TRACK_PADDING - OVERSCAN;
    const right = track.scrollLeft + track.clientWidth + OVERSCAN;
    const count = offsets.length - 1;
    let start = 0;
    while (start < count && offsets[start + 1] < left) start++;
    let end = start;
    while (end < count && offsets[end] < right) end++;
    setWindow(previous => previous.start === start && previous.end === end ? previous : { start, end });
  }, [offsets]);

  useLayoutEffect(() => {
    const track = ref.current;
    if (minimized || !track) return;
    updateWindow();
    const observer = new ResizeObserver(updateWindow);
    observer.observe(track);
    return () => observer.disconnect();
  }, [minimized, updateWindow]);

  useLayoutEffect(() => {
    const track = ref.current;
    if (!track || minimized || !revealRequest || revealIndex < 0 || revealIndex >= offsets.length - 1) return;
    const left = TIMELINE_TRACK_PADDING + offsets[revealIndex];
    const right = TIMELINE_TRACK_PADDING + offsets[revealIndex + 1];
    if (left >= track.scrollLeft && right <= track.scrollLeft + track.clientWidth) return;
    track.scrollLeft = (left + right - track.clientWidth) / 2;
    updateWindow();
  }, [minimized, offsets, revealIndex, revealRequest, updateWindow]);

  const count = offsets.length - 1;
  const start = Math.min(window.start, count);
  const end = Math.min(window.end, count);
  return { ref, updateWindow, start, end, before: offsets[start], after: offsets[count] - offsets[end] };
}

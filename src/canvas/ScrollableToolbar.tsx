import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export default function ScrollableToolbar({ children, className, revealSelector }: {
  children: ReactNode;
  className: string;
  revealSelector?: string;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const contents = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ overflow: false, left: false, right: false });

  const updateEdges = useCallback(() => {
    if (!wrapper.current || !track.current || !contents.current) return;
    const { scrollLeft, scrollWidth, clientWidth } = track.current;
    // Measure overflow against the full wrapper so the arrow buttons do not
    // themselves keep the toolbar in its overflow layout after a resize.
    const overflow = contents.current.scrollWidth > wrapper.current.clientWidth + 1;
    const left = overflow && scrollLeft > 1;
    const right = overflow && scrollLeft + clientWidth < scrollWidth - 1;
    setEdges(previous => previous.overflow === overflow && previous.left === left && previous.right === right
      ? previous : { overflow, left, right });
  }, []);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(updateEdges);
    for (const element of [wrapper.current, track.current, contents.current]) {
      if (element) observer.observe(element);
    }
    updateEdges();
    return () => observer.disconnect();
  }, [updateEdges]);

  useLayoutEffect(() => {
    const element = track.current;
    const target = revealSelector && element?.querySelector(revealSelector);
    if (!element || !target) return;
    const viewport = element.getBoundingClientRect();
    const controls = target.getBoundingClientRect();
    if (controls.left < viewport.left || controls.width > viewport.width) {
      element.scrollLeft += controls.left - viewport.left;
    } else if (controls.right > viewport.right) {
      element.scrollLeft += controls.right - viewport.right;
    }
  }, [revealSelector, edges.overflow]);

  const scroll = (direction: -1 | 1) => {
    const element = track.current;
    if (element) element.scrollBy({ left: direction * Math.max(48, element.clientWidth * .55), behavior: 'smooth' });
  };
  const arrowClass = 'flex h-9 w-8 shrink-0 touch-manipulation items-center justify-center rounded-lg border border-blue-500/25 bg-[#101214] text-blue-200 hover:border-blue-400/50 disabled:opacity-30';

  return (
    <div ref={wrapper} className={`flex min-w-0 items-center gap-1 ${className}`}>
      {edges.overflow && (
        <button type="button" aria-label="Scroll toolbar left" disabled={!edges.left} onClick={() => scroll(-1)} className={arrowClass}>
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      <div ref={track} role="group" aria-label="Canvas toolbar" onScroll={updateEdges} className="min-w-0 flex-1 overflow-x-auto"
        style={{ scrollbarWidth: 'none', overscrollBehavior: 'contain', overflowAnchor: 'none' }}>
        <div ref={contents} className="flex w-max items-center gap-2">
          {children}
        </div>
      </div>
      {edges.overflow && (
        <button type="button" aria-label="Scroll toolbar right" disabled={!edges.right} onClick={() => scroll(1)} className={arrowClass}>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

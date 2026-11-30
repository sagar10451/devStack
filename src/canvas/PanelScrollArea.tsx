import { useId, useLayoutEffect, useRef, useState, type ComponentProps, type PointerEvent, type RefObject } from 'react';

type Props = Omit<ComponentProps<'div'>, 'id' | 'ref'> & {
  label: string;
  horizontal?: boolean;
  layoutClassName?: string;
  viewportRef?: RefObject<HTMLDivElement | null>;
  showScrollbar?: boolean;
};

export default function PanelScrollArea({
  label, horizontal = false, layoutClassName = '', viewportRef, showScrollbar = true,
  className, style, children, ...viewportProps
}: Props) {
  const ownRef = useRef<HTMLDivElement>(null);
  const viewport = viewportRef ?? ownRef;
  const viewportId = useId();
  const drag = useRef<{ pointerId: number; offset: number } | null>(null);
  const [metrics, setMetrics] = useState({ length: 0, range: 0, position: 0 });

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !showScrollbar) return;
    const measure = () => {
      const length = horizontal ? element.clientWidth : element.clientHeight;
      const content = horizontal ? element.scrollWidth : element.scrollHeight;
      const range = Math.max(0, content - length);
      const position = Math.max(0, Math.min(range, horizontal ? element.scrollLeft : element.scrollTop));
      setMetrics(previous => previous.length === length && previous.range === range && previous.position === position
        ? previous : { length, range, position });
    };
    const resize = new ResizeObserver(measure);
    const observeContent = () => {
      resize.disconnect();
      resize.observe(element);
      for (const child of element.children) resize.observe(child);
      measure();
    };
    const mutation = new MutationObserver(observeContent);
    mutation.observe(element, { childList: true });
    observeContent();
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      resize.disconnect();
      mutation.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [horizontal, showScrollbar, viewport]);

  const { length, range, position } = metrics;
  const thumbSize = range > 0 && length > 0
    ? Math.max(Math.min(32, length / 2), length * length / (length + range))
    : 0;
  const travel = length - thumbSize;
  const thumbStart = range > 0 ? position / range * travel : 0;
  const scrollTo = (value: number) => {
    const element = viewport.current;
    if (!element) return;
    const next = Math.max(0, Math.min(range, value));
    if (horizontal) element.scrollLeft = next;
    else element.scrollTop = next;
  };
  const trackPosition = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return horizontal ? event.clientX - bounds.left : event.clientY - bounds.top;
  };

  return (
    <div className={`flex min-h-0 min-w-0 ${horizontal ? 'flex-col' : ''} ${layoutClassName}`}>
      <div {...viewportProps} id={viewportId} ref={viewport} className={className}
        style={showScrollbar ? { ...style, scrollbarWidth: 'none' } : style}>
        {children}
      </div>
      {showScrollbar && range > 0 && travel > 0 && (
        <div role="scrollbar" aria-label={label} aria-controls={viewportId} aria-orientation={horizontal ? 'horizontal' : 'vertical'}
          aria-valuemin={0} aria-valuemax={range} aria-valuenow={Math.round(position)} tabIndex={0}
          className={`relative shrink-0 touch-none select-none cursor-grab rounded bg-slate-500/15 outline-none active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-300 ${horizontal ? 'h-5' : 'w-5'}`}
          onPointerDown={event => {
            if (event.button !== 0 || (drag.current && event.currentTarget.hasPointerCapture(drag.current.pointerId))) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            const coordinate = trackPosition(event);
            const onThumb = coordinate >= thumbStart && coordinate <= thumbStart + thumbSize;
            const offset = onThumb ? coordinate - thumbStart : thumbSize / 2;
            drag.current = { pointerId: event.pointerId, offset };
            if (!onThumb) scrollTo((coordinate - offset) / travel * range);
          }}
          onPointerMove={event => {
            if (drag.current?.pointerId !== event.pointerId) return;
            scrollTo((trackPosition(event) - drag.current.offset) / travel * range);
          }}
          onLostPointerCapture={event => {
            if (drag.current?.pointerId === event.pointerId) drag.current = null;
          }}
          onKeyDown={event => {
            const forward = horizontal ? 'ArrowRight' : 'ArrowDown';
            const backward = horizontal ? 'ArrowLeft' : 'ArrowUp';
            let next: number;
            switch (event.key) {
              case forward: next = position + 40; break;
              case backward: next = position - 40; break;
              case 'PageDown': next = position + length; break;
              case 'PageUp': next = position - length; break;
              case 'Home': next = 0; break;
              case 'End': next = range; break;
              default: return;
            }
            event.preventDefault();
            event.stopPropagation();
            scrollTo(next);
          }}>
          <div aria-hidden="true" data-scrollbar-thumb
            className={`pointer-events-none absolute rounded-full bg-slate-400 ${horizontal ? 'inset-y-1' : 'inset-x-1'}`}
            style={horizontal ? { left: thumbStart, width: thumbSize } : { top: thumbStart, height: thumbSize }} />
        </div>
      )}
    </div>
  );
}

import { memo, useLayoutEffect, useRef, type ComponentProps } from 'react';
import { BRUSH_HIGHLIGHT_SECONDS, getBrushGeometry, getBrushHighlightPath } from './brushMask';
import { useRegionElapsed, type createRegionPlaybackClock } from './regionPlaybackClock';
import type { BrushStroke } from './types';

const BrushHighlight = memo(function BrushHighlight({
  brush, color, left, top, width, height, elapsed, noSwipe, className, regionId, stepId, zIndex = 20,
}: {
  brush: BrushStroke;
  color: string;
  left: number;
  top: number;
  width: number;
  height: number;
  elapsed: number;
  noSwipe?: boolean;
  className?: string;
  regionId?: string;
  stepId?: string;
  zIndex?: number;
}) {
  if (elapsed < 0) return null;
  const geometry = getBrushGeometry(brush);
  const { bounds } = geometry;
  const outline = noSwipe ? geometry.outline : getBrushHighlightPath(brush, elapsed / BRUSH_HIGHLIGHT_SECONDS);
  if (!outline) return null;
  const w = bounds.right - bounds.left;
  const h = bounds.bottom - bounds.top;
  return (
    <svg aria-hidden="true" data-region-id={regionId} data-overlay-step={stepId} className={className}
      viewBox={`${bounds.left} ${bounds.top} ${w} ${h}`} preserveAspectRatio="none"
      style={{
        position: 'absolute', pointerEvents: 'none', mixBlendMode: 'multiply', zIndex,
        left: left + bounds.left * width, top: top + bounds.top * height, width: w * width, height: h * height,
      }}
    >
      <path d={outline} fill={color} />
    </svg>
  );
});

export default BrushHighlight;

type LiveBrushProps = Omit<ComponentProps<typeof BrushHighlight>, 'elapsed' | 'regionId'> & {
  clock: ReturnType<typeof createRegionPlaybackClock>;
  locked: boolean;
  regionId: string;
  revealed: boolean;
  isCueDue?: (id: string) => boolean;
};

export const LiveBrushHighlight = memo(function LiveBrushHighlight(props: LiveBrushProps) {
  return props.isCueDue ? <NarratedBrushHighlight {...props} /> : <ManualBrushHighlight {...props} />;
});

function ManualBrushHighlight({
  clock, locked, regionId, revealed, ...props
}: LiveBrushProps) {
  const elapsed = useRegionElapsed(clock, regionId, locked, revealed ? BRUSH_HIGHLIGHT_SECONDS : -1);
  return <BrushHighlight {...props} regionId={regionId} elapsed={locked ? elapsed : BRUSH_HIGHLIGHT_SECONDS} />;
}

function NarratedBrushHighlight({
  brush, color, left, top, width, height, noSwipe, className, zIndex = 20, clock, regionId, isCueDue,
}: LiveBrushProps) {
  const element = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const svg = element.current;
    if (!svg) return;
    let path = svg.firstElementChild;
    let previousOutline: string | undefined;
    const draw = () => {
      const elapsed = clock.get(regionId) ?? -1;
      if (elapsed < 0 || !isCueDue?.(regionId)) {
        path?.remove();
        path = null;
        previousOutline = undefined;
        svg.style.visibility = 'hidden';
        svg.removeAttribute('data-region-id');
        return;
      }
      const geometry = getBrushGeometry(brush);
      const outline = noSwipe ? geometry.outline : getBrushHighlightPath(brush, elapsed / BRUSH_HIGHLIGHT_SECONDS);
      if (!outline || outline === previousOutline) return;
      const { left: x, top: y, right, bottom } = geometry.bounds;
      if (!path) {
        path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        svg.appendChild(path);
      }
      if (previousOutline === undefined) {
        svg.setAttribute('viewBox', `${x} ${y} ${right - x} ${bottom - y}`);
        Object.assign(svg.style, {
          left: `${left + x * width}px`, top: `${top + y * height}px`,
          width: `${(right - x) * width}px`, height: `${(bottom - y) * height}px`,
        });
        svg.dataset.regionId = regionId;
        path.setAttribute('fill', color);
        svg.style.visibility = 'visible';
      }
      path.setAttribute('d', outline);
      previousOutline = outline;
    };
    draw();
    return clock.subscribe(regionId, draw);
  }, [brush, color, left, top, width, height, noSwipe, clock, regionId, isCueDue]);
  // The narration clock paints the path directly, including the first frame of
  // each cue. React still owns the SVG's lifetime and the editing renderer.
  return <svg ref={element} aria-hidden="true" className={className} preserveAspectRatio="none"
    style={{ position: 'absolute', pointerEvents: 'none', mixBlendMode: 'multiply', visibility: 'hidden', zIndex }} />;
}

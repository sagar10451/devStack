import { memo, type ComponentProps } from 'react';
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

export const LiveBrushHighlight = memo(function LiveBrushHighlight({
  clock, locked, regionId, revealed, ...props
}: Omit<ComponentProps<typeof BrushHighlight>, 'elapsed' | 'regionId'> & {
  clock: ReturnType<typeof createRegionPlaybackClock>;
  locked: boolean;
  regionId: string;
  revealed: boolean;
}) {
  const elapsed = useRegionElapsed(clock, regionId, locked, revealed ? BRUSH_HIGHLIGHT_SECONDS : -1);
  return <BrushHighlight {...props} regionId={regionId} elapsed={locked ? elapsed : BRUSH_HIGHLIGHT_SECONDS} />;
});

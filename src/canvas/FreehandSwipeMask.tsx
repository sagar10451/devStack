import { memo, useId } from 'react';
import { getSwipeOutline, SWIPE_SECONDS, swipeRevealAt } from './swipeReveal';
import { getBrushGeometry, getRevealingBrushPath } from './brushMask';
import type { BrushStroke } from './types';

export default memo(function FreehandSwipeMask({ path, brush, noBlur, elapsed, left, top, width, height, stepId, regionId, imageShapeId, zIndex = 20, frostScale = 1, className }: {
  path: { x: number; y: number }[]; elapsed: number;
  brush?: BrushStroke;
  noBlur?: boolean;
  left: number; top: number; width: number; height: number;
  stepId?: string; regionId?: string; zIndex?: number;
  frostScale?: number; className?: string;
  imageShapeId?: string;
}) {
  const clipId = useId();
  if (elapsed >= SWIPE_SECONDS) return null;
  const outline = getSwipeOutline(path);
  const { progress, front, maskClip } = elapsed <= 0
    ? { progress: 0, front: 0, maskClip: outline }
    : swipeRevealAt(path, elapsed);
  const style = { position: 'absolute' as const, left, top, width, height, pointerEvents: 'none' as const, zIndex };
  const edge = front * width;
  const filter = noBlur ? 'grayscale(1)' : `grayscale(1) blur(${3 * frostScale}px)`;
  const brushOutline = brush ? getBrushGeometry(brush).outline : undefined;
  return <>
    {brush && (
      <svg aria-hidden="true" className="absolute pointer-events-none" width="0" height="0">
        <defs>
          <clipPath id={clipId} clipPathUnits="objectBoundingBox">
            <path d={progress > 0 ? getRevealingBrushPath(brush, front) : brushOutline} />
          </clipPath>
          {progress > 0 && <clipPath id={`${clipId}-outline`} clipPathUnits="objectBoundingBox"><path d={brushOutline} /></clipPath>}
        </defs>
      </svg>
    )}
    <div className={className} data-mask-image={imageShapeId} data-region-id={regionId} data-overlay-step={stepId} style={{ ...style, background: noBlur ? 'transparent' : 'rgba(255,255,255,0.1)', backdropFilter: filter, WebkitBackdropFilter: filter, clipPath: brush ? `url("#${clipId}")` : maskClip }} />
    {progress > 0 && <div data-mask-image={imageShapeId} data-mask-opacity={Math.min(1, progress / .08, (1 - progress) / .12)} data-overlay-step={stepId} style={{
      ...style,
      clipPath: brush ? `url("#${clipId}-outline")` : outline,
      opacity: Math.min(1, progress / .08, (1 - progress) / .12),
      background: `linear-gradient(90deg, transparent ${edge - 14}px, rgba(255,213,128,0.15) ${edge - 7}px, rgba(255,226,166,0.65) ${edge - 2}px, rgba(255,255,246,0.95) ${edge}px, rgba(255,226,166,0.65) ${edge + 2}px, rgba(255,213,128,0.15) ${edge + 7}px, transparent ${edge + 14}px)`,
    }} />}
  </>;
});

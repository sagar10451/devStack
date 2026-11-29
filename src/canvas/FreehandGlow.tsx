import { memo, useId, useMemo } from 'react';
import type { ComponentProps } from 'react';
import { getGlowLoopPath, lightSweepProgressAt } from './glowRegion';
import { useRegionElapsed } from './regionPlaybackClock';
import type { createRegionPlaybackClock } from './regionPlaybackClock';

const sweepDirection = { x: Math.sqrt(3) / 2, y: .5 };

const FreehandGlow = memo(function FreehandGlow({
  path, elapsed, left, top, width, height, scale = 1, regionId, stepId, zIndex = 20, editing = false,
}: {
  path: { x: number; y: number }[];
  elapsed: number;
  left: number;
  top: number;
  width: number;
  height: number;
  scale?: number;
  regionId?: string;
  stepId?: string;
  zIndex?: number;
  editing?: boolean;
}) {
  const lightId = useId();
  const aspect = width / height;
  const loop = useMemo(() => {
    const outline = getGlowLoopPath(path, aspect);
    if (!outline) return;
    let start = Infinity, end = -Infinity;
    for (const { x, y } of path) {
      const projected = x * aspect * sweepDirection.x + y * sweepDirection.y;
      start = Math.min(start, projected);
      end = Math.max(end, projected);
    }
    return { outline, start, end };
  }, [path, aspect]);
  const unit = scale / height;
  const progress = lightSweepProgressAt(elapsed);
  if (!loop || (!editing && progress === undefined)) return null;
  const { outline, start, end } = loop;
  const bandWidth = Math.max(.43 * (end - start), 20 * unit);
  const bandStart = start - bandWidth + (end - start + bandWidth) * (progress ?? 0);
  const bandEnd = bandStart + bandWidth;
  return (
    <svg aria-hidden="true" data-glow-sweep={editing ? undefined : ''} data-glow-outline={editing ? '' : undefined}
      data-region-id={regionId} data-overlay-step={stepId}
      viewBox={`0 0 ${aspect} 1`} preserveAspectRatio="none"
      style={{ position: 'absolute', left, top, width, height, zIndex, overflow: 'visible', pointerEvents: 'none' }}
    >
      {!editing ? (
        <>
          <defs>
            <linearGradient id={lightId} gradientUnits="userSpaceOnUse"
              x1={bandStart * sweepDirection.x} y1={bandStart * sweepDirection.y}
              x2={bandEnd * sweepDirection.x} y2={bandEnd * sweepDirection.y}>
              <stop offset="0" stopColor="#ffc465" stopOpacity="0" />
              <stop offset=".3" stopColor="#ffc465" stopOpacity=".34" />
              <stop offset=".46" stopColor="#ffefc2" stopOpacity=".74" />
              <stop offset=".5" stopColor="#fffbee" stopOpacity=".86" />
              <stop offset=".54" stopColor="#ffefc2" stopOpacity=".74" />
              <stop offset=".7" stopColor="#ffc465" stopOpacity=".34" />
              <stop offset="1" stopColor="#ffc465" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={outline} fill={`url(#${lightId})`} fillRule="evenodd" />
        </>
      ) : (
        <g fill="none" strokeLinejoin="round">
          <path d={outline} stroke="#171208" strokeWidth={3.5 * unit} opacity=".65" />
          <path d={outline} stroke="#ffca69" strokeWidth={1.75 * unit} strokeDasharray={`${5 * unit} ${4 * unit}`} />
        </g>
      )}
    </svg>
  );
});

export default FreehandGlow;

export const LiveFreehandGlow = memo(function LiveFreehandGlow({ clock, locked, regionId, ...props }: Omit<ComponentProps<typeof FreehandGlow>, 'elapsed' | 'regionId' | 'editing'> & {
  clock: ReturnType<typeof createRegionPlaybackClock>;
  locked: boolean;
  regionId: string;
}) {
  const elapsed = useRegionElapsed(clock, regionId, locked);
  return <FreehandGlow {...props} regionId={regionId} elapsed={elapsed} editing={!locked} />;
});

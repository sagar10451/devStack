import { memo, type ComponentProps } from 'react';
import FreehandSwipeMask from './FreehandSwipeMask';
import { useRegionElapsed } from './regionPlaybackClock';
import type { createRegionPlaybackClock } from './regionPlaybackClock';

type Props = Omit<ComponentProps<typeof FreehandSwipeMask>, 'elapsed' | 'regionId'> & {
  regionId: string;
  clock: ReturnType<typeof createRegionPlaybackClock>;
  locked: boolean;
  fallbackElapsed: number;
};

export default memo(function LiveSwipeMask({ clock, locked, regionId, fallbackElapsed, ...mask }: Props) {
  const elapsed = useRegionElapsed(clock, regionId, locked, fallbackElapsed);
  return <FreehandSwipeMask {...mask} regionId={regionId} elapsed={elapsed} />;
});

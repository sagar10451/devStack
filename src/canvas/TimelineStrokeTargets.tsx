import type { Editor, TLShapeId } from 'tldraw';
import { getBrushGeometry } from './brushMask';
import { getGlowLoopPath } from './glowRegion';
import type { SceneCamera } from './sceneLayout';
import { isSwipeInViewport } from './swipeReveal';
import type { HighlightRegion } from './types';
import { generateHandDrawnHighlightPath } from './video/highlightGeometry';

export default function TimelineStrokeTargets({ editor, camera, regions, onSelect }: {
  editor: Editor;
  camera: SceneCamera;
  regions: HighlightRegion[];
  onSelect: (stepId: string) => void;
}) {
  const imageBounds = new Map<string, ReturnType<Editor['getShapePageBounds']>>();
  const viewport = editor.getViewportScreenBounds();
  return regions.map(region => {
    if (!imageBounds.has(region.imageShapeId)) {
      imageBounds.set(region.imageShapeId, editor.getShapePageBounds(region.imageShapeId as TLShapeId));
    }
    const image = imageBounds.get(region.imageShapeId);
    if (!image) return null;
    const cloud = region.shape === 'cloud' && !region.path?.length && !region.brush;
    const bounds = cloud ? {
      x: image.x + (region.x - .03 * region.w) * image.w,
      y: image.y + (region.y - .15 * region.h) * image.h,
      w: region.w * image.w * 1.06,
      h: region.h * image.h * 1.3,
    } : image;
    const screen = {
      left: (bounds.x + camera.x) * camera.z, top: (bounds.y + camera.y) * camera.z,
      width: bounds.w * camera.z, height: bounds.h * camera.z,
    };
    if (region.path?.length && !isSwipeInViewport(region.path, screen, viewport)) return null;
    const outline = region.brush ? getBrushGeometry(region.brush).outline
      : cloud ? generateHandDrawnHighlightPath(region.id)
      : region.path?.length ? getGlowLoopPath(region.path)
      : `M${region.x},${region.y}h${region.w}v${region.h}h${-region.w}Z`;
    if (!outline) return null;
    return (
      <svg key={region.id} viewBox={cloud ? '0 0 200 50' : '0 0 1 1'} preserveAspectRatio="none"
        className="pointer-events-none absolute" style={{ ...screen, zIndex: region.type === 'mask' ? 29 : 30 }}>
        <path d={outline} fill="transparent" fillRule={region.brush ? 'nonzero' : 'evenodd'} pointerEvents="fill"
          className="stroke-action-target cursor-pointer" vectorEffect="non-scaling-stroke"
          role="button" tabIndex={0} aria-label="Show stroke in timeline" data-stroke-timeline-target={region.id}
          onClick={event => { event.stopPropagation(); onSelect(region.stepId); }}
          onKeyDown={event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            event.stopPropagation();
            onSelect(region.stepId);
          }} />
      </svg>
    );
  });
}

import type { AnimationStep, BrushStroke, HighlightRegion } from './types.ts';

export const BRUSH_BW_LABEL = 'Brush B&W';
export const BRUSH_HIGHLIGHT_LABEL = 'Brush Highlight';
export const BRUSH_HIGHLIGHT_SECONDS = .5;

export function isBrushStep(step: AnimationStep) {
  return step.label === BRUSH_BW_LABEL || step.label === BRUSH_HIGHLIGHT_LABEL;
}

export function getBrushStepLabel(region: HighlightRegion) {
  return region.type === 'highlight' ? BRUSH_HIGHLIGHT_LABEL : BRUSH_BW_LABEL;
}

type Point = { x: number; y: number };
type Bounds = { left: number; top: number; right: number; bottom: number };
type Polygon = { points: Point[]; bounds: Bounds };
type BrushPolygon = Polygon & { outline: string; segment: number };

const brushGeometry = new WeakMap<BrushStroke, { polygons: BrushPolygon[]; bounds: Bounds; outline: string; path: Point[] }>();
const epsilon = 1e-9;
const brushEdgeAllowance = .2;

function getBounds(points: Point[]): Bounds {
  return points.reduce((bounds, point) => ({
    left: Math.min(bounds.left, point.x), right: Math.max(bounds.right, point.x),
    top: Math.min(bounds.top, point.y), bottom: Math.max(bounds.bottom, point.y),
  }), { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
}

function clip(points: Point[], axis: 'x' | 'y', value: number, keepGreater: boolean) {
  const result: Point[] = [];
  const inside = (point: Point) => keepGreater ? point[axis] >= value : point[axis] <= value;
  for (let index = 0; index < points.length; index++) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    if (inside(a)) result.push(a);
    if (inside(a) !== inside(b)) {
      const t = (value - a[axis]) / (b[axis] - a[axis]);
      result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, [axis]: value });
    }
  }
  return result;
}

function capsule(a: Point, b: Point, brush: BrushStroke) {
  const heading = Math.atan2((b.y - a.y) / brush.radiusY, (b.x - a.x) / brush.radiusX);
  const points: Point[] = [];
  for (const [center, start] of [[b, heading - Math.PI / 2], [a, heading + Math.PI / 2]] as const) {
    for (let index = 0; index <= 8; index++) {
      const angle = start + index * Math.PI / 8;
      points.push({ x: center.x + brush.radiusX * Math.cos(angle), y: center.y + brush.radiusY * Math.sin(angle) });
    }
  }
  return points;
}

function svgPath(points: Point[]) {
  if (points.length < 3) return '';
  return `M${points.map(point => `${point.x.toFixed(6)},${point.y.toFixed(6)}`).join('L')}Z`;
}

function clippedCapsule(a: Point, b: Point, brush: BrushStroke) {
  return clip(clip(clip(clip(capsule(a, b, brush), 'x', 0, true), 'x', 1, false), 'y', 0, true), 'y', 1, false);
}

function brushPolygons(brush: BrushStroke) {
  const polygons: (Polygon & { segment: number })[] = [];
  if (brush.radiusX > 0 && brush.radiusY > 0 && brush.points.length) {
    for (let index = 0; index < Math.max(1, brush.points.length - 1); index++) {
      const a = brush.points[index];
      const b = brush.points[index + 1] ?? a;
      const points = clippedCapsule(a, b, brush);
      if (points.length >= 3) polygons.push({ points, bounds: getBounds(points), segment: index });
    }
  }
  return polygons;
}

export function getBrushGeometry(brush: BrushStroke) {
  const cached = brushGeometry.get(brush);
  if (cached) return cached;
  const polygons = brushPolygons(brush).map(polygon => ({ ...polygon, outline: svgPath(polygon.points) }));
  const bounds = getBounds(polygons.flatMap(polygon => polygon.points));
  const { left, top, right, bottom } = bounds;
  const path = left < right && top < bottom
    ? [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }]
    : [];
  const geometry = { polygons, bounds, outline: polygons.map(polygon => polygon.outline).join(''), path };
  brushGeometry.set(brush, geometry);
  return geometry;
}

export function getRevealingBrushPath(brush: BrushStroke, front: number) {
  return getBrushGeometry(brush).polygons.map(({ points, bounds, outline }) => {
    if (bounds.right < front) return '';
    return bounds.left >= front ? outline : svgPath(clip(points, 'x', front, true));
  }).join('');
}

const brushTraceGeometry = new WeakMap<BrushStroke, { distances: number[]; outlineOffsets: number[] }>();

export function getBrushHighlightPath(brush: BrushStroke, progress: number) {
  const { outline, polygons } = getBrushGeometry(brush);
  if (!outline || progress >= 1 || brush.points.length < 2) return outline;
  let trace = brushTraceGeometry.get(brush);
  if (!trace) {
    const distances = [0];
    const outlineOffsets = [];
    let offset = 0;
    let polygon = 0;
    for (let i = 0; i < brush.points.length - 1; i++) {
      const a = brush.points[i], b = brush.points[i + 1];
      distances.push(distances[i] + Math.hypot((b.x - a.x) / brush.radiusX, (b.y - a.y) / brush.radiusY));
      outlineOffsets.push(offset);
      if (polygons[polygon]?.segment === i) offset += polygons[polygon++].outline.length;
    }
    trace = { distances, outlineOffsets };
    brushTraceGeometry.set(brush, trace);
  }
  const { distances, outlineOffsets } = trace;
  const distance = (distances.at(-1) ?? 0) * Math.max(0, progress);
  let first = 0, last = distances.length - 2;
  while (first < last) {
    const middle = (first + last) >>> 1;
    if (distances[middle + 1] < distance) first = middle + 1;
    else last = middle;
  }
  const a = brush.points[first], b = brush.points[first + 1];
  const length = distances[first + 1] - distances[first];
  const t = length > 0 ? (distance - distances[first]) / length : 0;
  const tip = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  return outline.slice(0, outlineOffsets[first]) + svgPath(clippedCapsule(a, tip, brush));
}

function boundsOverlap(a: Bounds, b: Bounds) {
  return a.right >= b.left && a.left <= b.right && a.top <= b.bottom && a.bottom >= b.top;
}

function cross(a: Point, b: Point, c: Point) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function edgeIntersects(a: Point, b: Point, c: Point, d: Point) {
  if (Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x)
    || Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) return false;
  const crosses = (u: Point, v: Point, p: Point, q: Point) => {
    const first = cross(u, v, p);
    const second = cross(u, v, q);
    return Math.min(first, second) <= epsilon && Math.max(first, second) >= -epsilon;
  };
  return crosses(a, b, c, d) && crosses(c, d, a, b);
}

function insidePolygon(point: Point, vertices: Point[]) {
  let winding = 0;
  for (let index = 0; index < vertices.length; index++) {
    const a = vertices[index];
    const b = vertices[(index + 1) % vertices.length];
    if (a.y <= point.y && b.y > point.y && cross(a, b, point) > 0) winding++;
    if (a.y > point.y && b.y <= point.y && cross(a, b, point) < 0) winding--;
  }
  return winding !== 0;
}

function polygonsOverlap(a: Polygon, b: Polygon) {
  if (!boundsOverlap(a.bounds, b.bounds)) return false;
  if (insidePolygon(a.points[0], b.points) || insidePolygon(b.points[0], a.points)) return true;
  return a.points.some((point, index) => b.points.some((other, otherIndex) =>
    edgeIntersects(point, a.points[(index + 1) % a.points.length], other, b.points[(otherIndex + 1) % b.points.length]),
  ));
}

export function hasBlockingBrushOverlap(brush: BrushStroke, regions: HighlightRegion[]) {
  const candidate = getBrushGeometry(brush);
  const candidateCores = new Map<string, Polygon[]>();
  return regions.some(region => {
    if (region.brush) {
      const other = region.brush;
      if (!boundsOverlap(candidate.bounds, getBrushGeometry(other).bounds)) return false;
      // Allow contact in the outer fifth of the narrower stroke's width.
      // Use the smaller radii so a wide stroke can't swallow a thin stroke.
      const trimX = Math.min(brush.radiusX, other.radiusX) * brushEdgeAllowance;
      const trimY = Math.min(brush.radiusY, other.radiusY) * brushEdgeAllowance;
      const key = `${trimX}:${trimY}`;
      let core = candidateCores.get(key);
      if (!core) {
        core = brushPolygons({ ...brush, radiusX: brush.radiusX - trimX, radiusY: brush.radiusY - trimY });
        candidateCores.set(key, core);
      }
      const otherCore = brushPolygons({ ...other, radiusX: other.radiusX - trimX, radiusY: other.radiusY - trimY });
      return core.some(polygon => otherCore.some(other => polygonsOverlap(polygon, other)));
    }
    if (region.type !== 'mask' || region.revealType !== 'swipe' || !region.path || region.path.length < 3) return false;
    const existing = { points: region.path, bounds: getBounds(region.path) };
    return candidate.polygons.some(polygon => polygonsOverlap(polygon, existing));
  });
}

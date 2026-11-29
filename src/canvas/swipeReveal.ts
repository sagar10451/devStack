export const SWIPE_SECONDS = .8;
export const SWIPE_GLOW_SECONDS = 1;
type Point = { x: number; y: number };
const geometryByPath = new WeakMap<readonly Point[], { minX: number; maxX: number; minY: number; maxY: number; outline: string }>();
const emptyClip = 'polygon(0% 0%, 0% 0%, 0% 0%)';

function polygon(points: readonly Point[]) {
  return points.length < 3 ? emptyClip : `polygon(${points.map(p => `${p.x * 100}% ${p.y * 100}%`).join(', ')})`;
}

function pathGeometry(points: readonly Point[]) {
  const cached = geometryByPath.get(points);
  if (cached) return cached;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  const geometry = { minX, maxX, minY, maxY, outline: polygon(points) };
  geometryByPath.set(points, geometry);
  return geometry;
}

export const getSwipeOutline = (points: readonly Point[]) => pathGeometry(points).outline;

export function isSwipeInViewport(
  points: readonly Point[],
  image: { left: number; top: number; width: number; height: number },
  viewport: { width: number; height: number },
) {
  const { minX, maxX, minY, maxY } = pathGeometry(points);
  if (viewport.width <= 0 || viewport.height <= 0) return true;
  // Leave room for the reveal edge and editor selection outline.
  const padding = 24;
  return image.left + image.width * maxX >= -padding
    && image.left + image.width * minX <= viewport.width + padding
    && image.top + image.height * maxY >= -padding
    && image.top + image.height * minY <= viewport.height + padding;
}

function bezierProgress(progress: number, x1: number, y1: number, x2: number, y2: number) {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  const sample = (t: number, a: number, b: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 32; i++) {
    const t = (lo + hi) / 2;
    if (sample(t, x1, x2) < progress) lo = t; else hi = t;
  }
  return sample((lo + hi) / 2, y1, y2);
}

// Same curve as .reveal-shown: cubic-bezier(0.4, 0, 0.2, 1).
export function swipeProgressAt(elapsed: number) {
  return bezierProgress(elapsed / SWIPE_SECONDS, .4, 0, .2, 1);
}

function clipRight(points: readonly Point[], x: number): Point[] {
  const clipped: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const aIn = a.x >= x, bIn = b.x >= x;
    if (aIn !== bIn) clipped.push({ x, y: a.y + (x - a.x) / (b.x - a.x) * (b.y - a.y) });
    if (bIn) clipped.push(b);
  }
  return clipped;
}

export function swipeRevealAt(points: readonly Point[], elapsed: number) {
  const progress = swipeProgressAt(elapsed);
  const { minX, maxX, outline } = pathGeometry(points);
  const front = minX + (maxX - minX) * progress;
  const maskClip = progress === 0 ? outline : progress === 1 ? emptyClip : polygon(clipRight(points, front));
  // Same one-second ease-out envelope as reveal-glow-pulse. Keep glow on a
  // separate outline so its filter never interferes with backdrop grayscale.
  const glow = elapsed < 0 ? 0 : 1 - bezierProgress(elapsed / SWIPE_GLOW_SECONDS, 0, 0, .58, 1);
  return { progress, front, maskClip, glow };
}

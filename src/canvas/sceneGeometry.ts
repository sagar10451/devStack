// Keep saved guides in their original coordinates; scale the complete guide
// to the output frame instead of resizing shapes or changing saved cameras.
export const SCENE = { width: 1600, height: 900, outputWidth: 1920, outputHeight: 1080 };

export type SceneCamera = { x: number; y: number; z: number };
export type SceneOrigin = { x: number; y: number };

export function nextSceneOrigin(origins: readonly SceneOrigin[]): SceneOrigin {
  if (origins.length === 0) return { x: 0, y: 0 };
  // Put new scenes beyond every existing scene's right edge, even if those
  // scenes have been dragged or overlap. Never move a saved scene.
  return { x: Math.max(...origins.map(origin => origin.x + SCENE.width)) + 80, y: origins[0].y };
}

export function resolveSceneGuides(count: number, saved: readonly SceneOrigin[] = []) {
  const origins = saved.slice(0, count);
  while (origins.length < count) origins.push(nextSceneOrigin(origins));
  return origins;
}

export function isSameSceneGuide(current: SceneCamera, target: SceneCamera, guides: readonly SceneOrigin[]) {
  if (guides.length < 2) return true;
  const nearestGuide = (camera: SceneCamera) => {
    const x = -camera.x / SCENE.width + .5 / camera.z;
    const y = -camera.y / SCENE.height + .5 / camera.z;
    const distance = (guide: SceneOrigin) => Math.hypot(x - guide.x / SCENE.width - .5, y - guide.y / SCENE.height - .5);
    return guides.reduce((closest, guide) => distance(guide) < distance(closest) ? guide : closest);
  };
  return nearestGuide(current) === nearestGuide(target);
}

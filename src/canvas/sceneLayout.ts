import type { Editor, TLImageShape } from 'tldraw';

import { SCENE, type SceneCamera } from './sceneGeometry.ts';

export { SCENE, nextSceneOrigin, resolveSceneGuides, isSameSceneGuide } from './sceneGeometry.ts';
export type { SceneCamera, SceneOrigin } from './sceneGeometry.ts';

export function getSceneOutputCamera(camera: SceneCamera): SceneCamera {
  return { ...camera, z: camera.z * SCENE.outputWidth / SCENE.width };
}

export function clampGuideIndex(index: number, count: number) {
  return Math.max(0, Math.min(Number.isFinite(index) ? Math.floor(index) : 0, count - 1));
}

export function fitImageToScene(width: number, height: number, origin = { x: 0, y: 0 }) {
  if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) return null;
  const scale = Math.min(SCENE.width / width, SCENE.height / height);
  const w = width * scale;
  const h = height * scale;
  return { x: origin.x + (SCENE.width - w) / 2, y: origin.y + (SCENE.height - h) / 2, w, h };
}

export function getSceneImageFit(editor: Editor, image: TLImageShape, origin: { x: number; y: number }) {
  const asset = image.props.assetId ? editor.getAsset(image.props.assetId) : undefined;
  const { w, h } = asset?.type === 'image' ? asset.props : image.props;
  const fitted = fitImageToScene(w, h, origin);
  if (!fitted) return null;
  return { id: image.id, type: image.type, x: fitted.x, y: fitted.y, rotation: 0,
    props: { w: fitted.w, h: fitted.h, crop: null } };
}

export function isWithinSceneGuide(bounds: { x: number; y: number; maxX: number; maxY: number }, origin: { x: number; y: number }) {
  const tolerance = 1e-6;
  return bounds.x >= origin.x - tolerance && bounds.y >= origin.y - tolerance &&
    bounds.maxX <= origin.x + SCENE.width + tolerance && bounds.maxY <= origin.y + SCENE.height + tolerance;
}

// tldraw stays at its actual displayed size, so drawing, selection and overlays
// continue using real screen coordinates. Only saved camera zoom is normalized.
export function getSceneScale(editor: Editor): number {
  return Number(editor.getContainer().closest<HTMLElement>('[data-scene-scale]')?.dataset.sceneScale) || 1;
}

export function getSceneCamera(editor: Editor): SceneCamera {
  const { x, y, z } = editor.getCamera();
  return { x, y, z: z / getSceneScale(editor) };
}

export function setSceneCamera(editor: Editor, camera: SceneCamera, options?: Parameters<Editor['setCamera']>[1]) {
  return editor.setCamera({ ...camera, z: camera.z * getSceneScale(editor) }, options);
}

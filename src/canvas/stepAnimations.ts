import { getSceneCamera, setSceneCamera } from './sceneLayout';
/**
 * Step animation executor.
 * CSS-only for visual effects. Clone-based for Move/Teleport.
 * NEVER modifies position/transform on existing tldraw shapes.
 */

import type { AnimationType } from './types';
import { createShapeId } from 'tldraw';

const isIdleAnimation = (anim: string) => anim.startsWith('idle');

function clearStepAnimation(el: HTMLElement) {
  el.classList.forEach(cls => {
    if (cls.startsWith('step-anim-') || cls.startsWith('step-exit-')) el.classList.remove(cls);
  });
  el.style.removeProperty('--step-duration');
}

function findElement(shapeId: string): HTMLElement | null {
  if (shapeId.includes(':')) {
    return document.querySelector(`[data-shape-id="${shapeId}"]`) as HTMLElement | null
      ?? document.getElementById(shapeId) as HTMLElement | null;
  }
  return document.querySelector(`[data-id="${shapeId}"]`) as HTMLElement | null;
}

// ─── Entrance ────────────────────────────────────────────────────────────────

export function applyStepAnimation(shapeIds: string[], animation: AnimationType, duration: number) {
  if (animation === 'none') return;
  const animClass = `step-anim-${animation}`;
  const durationMs = `${duration}ms`;
  const isLooping = isIdleAnimation(animation);
  requestAnimationFrame(() => {
    const elements = shapeIds.flatMap(id => {
      const shape = findElement(id);
      const frost = ['appear', 'fadeIn', 'fadeOut'].includes(animation)
        ? [...document.querySelectorAll<HTMLElement>(`[data-mask-image="${CSS.escape(id)}"]`)] : [];
      return [...(shape ? [shape] : []), ...frost];
    });
    for (const el of elements) {
      if (!el) continue;
      clearStepAnimation(el);
      void el.offsetHeight;
      el.style.setProperty('--step-duration', durationMs);
      el.classList.add(animClass);
      if (!isLooping) {
        const cleanup = () => { clearStepAnimation(el); el.removeEventListener('animationend', cleanup); };
        el.addEventListener('animationend', cleanup);
      }
    }
  });
}

// ─── Exit ────────────────────────────────────────────────────────────────────

export function applyExitAnimation(shapeIds: string[], animation: AnimationType, duration: number, onComplete?: () => void) {
  const exitClass = `step-exit-${animation}`;
  const durationMs = `${duration}ms`;
  let completed = 0;
  const total = shapeIds.length;
  requestAnimationFrame(() => {
    for (const id of shapeIds) {
      const el = findElement(id);
      if (!el) { completed++; continue; }
      clearStepAnimation(el);
      void el.offsetHeight;
      el.style.setProperty('--step-duration', durationMs);
      el.classList.add(exitClass);
      const cleanup = () => {
        clearStepAnimation(el);
        el.removeEventListener('animationend', cleanup);
        completed++;
        if (completed >= total && onComplete) onComplete();
      };
      el.addEventListener('animationend', cleanup);
    }
    if (total === 0 && onComplete) onComplete();
  });
}

// ─── Blink ───────────────────────────────────────────────────────────────────

export function applyBlinkAnimation(shapeIds: string[], duration: number) {
  const durationMs = `${duration}ms`;
  requestAnimationFrame(() => {
    for (const id of shapeIds) {
      const el = findElement(id);
      if (!el) continue;
      clearStepAnimation(el);
      void el.offsetHeight;
      el.style.setProperty('--step-duration', durationMs);
      el.classList.add('step-anim-blink');
      const cleanup = () => { clearStepAnimation(el); el.removeEventListener('animationend', cleanup); };
      el.addEventListener('animationend', cleanup);
    }
  });
}

// ─── Move (clone-based) ──────────────────────────────────────────────────────

export interface MoveRecord {
  originalId: string;
  cloneId: string;
  originalOpacity: number;
  cancelPending?: () => void;
}

/**
 * Move: hide original shape, create a clone at the target position.
 * Returns records of what was done so it can be undone on rewind.
 */
export function applyMoveAnimation(
  shapeIds: string[],
  targetPosition: { x: number; y: number },
  duration: number,
  editor: any,
): MoveRecord[] {
  if (!editor) return [];
  const records: MoveRecord[] = [];

  editor.updateInstanceState({ isReadonly: false });

  for (const id of shapeIds) {
    if (!id.includes(':')) continue; // Only tldraw shapes
    const shape = editor.getShape(id);
    if (!shape) continue;

    // Hide original
    editor.updateShape({ id: shape.id, type: shape.type, opacity: 0 });

    // Create clone at target position
    const cloneId = createShapeId();
    const cloneProps = { ...shape.props };
    editor.createShape({
      id: cloneId,
      type: shape.type,
      x: targetPosition.x,
      y: targetPosition.y,
      rotation: shape.rotation,
      props: cloneProps,
      opacity: 1,
    });

    records.push({ originalId: id, cloneId: cloneId as unknown as string, originalOpacity: shape.opacity });
  }

  editor.updateInstanceState({ isReadonly: true });

  // Apply entrance animation to clones
  const cloneIds = records.map(r => r.cloneId);
  if (cloneIds.length > 0 && duration > 0) {
    applyStepAnimation(cloneIds, 'fadeIn', duration);
  }

  return records;
}

/**
 * Teleport: hide original, pause, create clone at target.
 */
export function applyTeleportAnimation(
  shapeIds: string[],
  targetPosition: { x: number; y: number },
  duration: number,
  editor: any,
): MoveRecord[] {
  if (!editor) return [];
  const records: MoveRecord[] = [];
  const halfDuration = Math.floor(duration / 2);

  editor.updateInstanceState({ isReadonly: false });

  // Hide originals immediately
  for (const id of shapeIds) {
    if (!id.includes(':')) continue;
    const shape = editor.getShape(id);
    if (!shape) continue;
    editor.updateShape({ id: shape.id, type: shape.type, opacity: 0 });
    records.push({ originalId: id, cloneId: '', originalOpacity: shape.opacity });
  }

  editor.updateInstanceState({ isReadonly: true });

  // After half duration, create clones at new position
  const timer = setTimeout(() => {
    editor.updateInstanceState({ isReadonly: false });

    for (let i = 0; i < records.length; i++) {
      const origShape = editor.getShape(records[i].originalId);
      if (!origShape) continue;

      const cloneId = createShapeId();
      editor.createShape({
        id: cloneId,
        type: origShape.type,
        x: targetPosition.x,
        y: targetPosition.y,
        rotation: origShape.rotation,
        props: { ...origShape.props },
        opacity: 1,
      });

      records[i].cloneId = cloneId as unknown as string;
      records[i].cancelPending = undefined;
    }

    editor.updateInstanceState({ isReadonly: true });

    // Animate clones appearing
    const cloneIds = records.map(r => r.cloneId).filter(Boolean);
    if (cloneIds.length > 0) {
      applyStepAnimation(cloneIds, 'fadeIn', halfDuration);
    }
  }, halfDuration);
  for (const record of records) record.cancelPending = () => clearTimeout(timer);

  return records;
}

/**
 * Rewind move/teleport: delete clones, show originals.
 */
export function rewindMoveRecords(records: MoveRecord[], editor: any) {
  if (!editor || records.length === 0) return;

  editor.updateInstanceState({ isReadonly: false });

  const cloneIdsToDelete: string[] = [];
  for (const rec of records) {
    rec.cancelPending?.();
    // Show original
    const shape = editor.getShape(rec.originalId);
    if (shape) {
      editor.updateShape({ id: shape.id, type: shape.type, opacity: rec.originalOpacity });
    }
    // Collect clone for deletion
    if (rec.cloneId) {
      cloneIdsToDelete.push(rec.cloneId);
    }
  }

  // Delete clones
  if (cloneIdsToDelete.length > 0) {
    editor.deleteShapes(cloneIdsToDelete);
  }

  editor.updateInstanceState({ isReadonly: true });
}

// ─── Cleanup ─────────────────────────────────────────────────────────────────

export function clearStepAnimations(shapeIds: string[]) {
  for (const id of shapeIds) {
    const el = findElement(id);
    if (el) clearStepAnimation(el);
  }
}

// ─── Zoom (camera) ───────────────────────────────────────────────────────────

/**
 * Zoom: smoothly animate the camera to a captured position.
 * If no captured position, falls back to framing the given shapes.
 * Returns the camera state before the zoom so it can be restored on rewind.
 */
export function applyZoomToShapes(
  shapeIds: string[],
  duration: number,
  editor: any,
  capturedCamera?: { x: number; y: number; z: number },
): { x: number; y: number; z: number } | null {
  if (!editor) return null;

  // Save current camera for rewind
  const cam = getSceneCamera(editor);
  const savedCamera = { x: cam.x, y: cam.y, z: cam.z };

  // If we have a captured camera position, use it directly
  if (capturedCamera) {
    // Skip if camera is already close to the captured position (prevents micro-nudge)
    const dx = Math.abs(cam.x - capturedCamera.x);
    const dy = Math.abs(cam.y - capturedCamera.y);
    const dz = Math.abs(cam.z - capturedCamera.z);
    if (dx < 5 && dy < 5 && dz < 0.05) {
      return savedCamera;
    }
    setSceneCamera(editor, capturedCamera, {
      force: true,
      animation: { duration: 800, easing: (t: number) => 1 - Math.pow(1 - t, 3) },
    });
    return savedCamera;
  }

  // Fallback: calculate bounds from shapes
  const tldrawIds = shapeIds.filter(id => id.includes(':'));
  if (tldrawIds.length === 0) return savedCamera;

  const shapes = tldrawIds.map((id: string) => editor.getShape(id)).filter(Boolean);
  if (shapes.length === 0) return savedCamera;

  // Calculate combined bounds
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const shape of shapes) {
    const bounds = editor.getShapePageBounds(shape.id);
    if (!bounds) continue;
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
    maxX = Math.max(maxX, bounds.x + bounds.w);
    maxY = Math.max(maxY, bounds.y + bounds.h);
  }

  if (minX === Infinity) return savedCamera;

  // Zoom to bounds with padding
  editor.zoomToBounds(
    { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
    {
      force: true,
      inset: 80,
      animation: { duration: Math.max(duration, 300), easing: (t: number) => 1 - Math.pow(1 - t, 3) },
    },
  );

  return savedCamera;
}

/**
 * Rewind zoom: restore the camera to the saved position.
 */
export function rewindZoom(
  savedCamera: { x: number; y: number; z: number },
  editor: any,
) {
  if (!editor || !savedCamera) return;
  setSceneCamera(editor, savedCamera, {
    force: true,
    animation: { duration: 300, easing: (t: number) => 1 - Math.pow(1 - t, 3) },
  });
}


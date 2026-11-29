import type { LessonCanvasData } from './types.ts';

export const CANVAS_REVISION_HEADER = 'X-Canvas-Revision';

export function isLessonCanvasData(value: unknown): value is LessonCanvasData {
  if (!value || typeof value !== 'object') return false;
  const data = value as Partial<LessonCanvasData>;
  const snapshot = data.snapshot as { document?: { store?: unknown }; store?: unknown } | null | undefined;
  const store = snapshot?.document?.store ?? snapshot?.store;
  return data.version === 2 && !!data.meta && Array.isArray(data.animationSteps)
    && !!store && typeof store === 'object' && !Array.isArray(store)
    && Object.values(store).some(record => record?.typeName === 'page');
}

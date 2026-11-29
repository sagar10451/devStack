import type { Editor, TLShapeId } from 'tldraw';
import type { AnimationStep, HighlightRegion, PointerArrow } from './types';

export function audioSyncShapeIds(step: AnimationStep) {
  return [...new Set([...step.shapeIds, ...(step.exitShapeIds ?? [])])];
}

function canvasShapeId(id: string) {
  return id.replace(/:line:\d+$/, '') as TLShapeId;
}

function imagePage(editor: Editor, region: HighlightRegion) {
  const image = editor.getShape(region.imageShapeId as TLShapeId);
  return image ? editor.getAncestorPageId(image) : undefined;
}

export function getAudioSyncPageLabel(pages: ReturnType<Editor['getPages']>, pageId: string) {
  const index = pages.findIndex(page => page.id === pageId);
  const page = pages[index];
  if (!page) return undefined;
  const duplicate = pages.some(other => other.id !== page.id && other.name === page.name);
  return duplicate ? `${page.name} (${index + 1} of ${pages.length})` : page.name;
}

export function getAudioSyncPage(editor: Editor, step: AnimationStep, regions: HighlightRegion[], arrows: PointerArrow[]) {
  const ids = audioSyncShapeIds(step);
  // The image owns the drawing's coordinates, even if a saved region still lists an earlier page.
  const pages: string[] = regions.filter(region => region.stepId === step.id)
    .flatMap(region => imagePage(editor, region) ?? []);
  pages.push(...arrows.filter(arrow => arrow.stepId === step.id).map(arrow => arrow.pageId));
  if (!pages.length) {
    for (const id of ids) {
      const shape = editor.getShape(canvasShapeId(id));
      const page = shape && editor.getAncestorPageId(shape);
      if (page) pages.push(page);
    }
  }
  const current = editor.getCurrentPageId();
  return pages.includes(current) ? current : pages[0] ?? (ids.length ? step.pageId : undefined);
}

export function getAudioSyncBounds(editor: Editor, step: AnimationStep, regions: HighlightRegion[], arrows: PointerArrow[]) {
  const pageId = editor.getCurrentPageId();
  const regionBounds = regions.filter(region => region.stepId === step.id && imagePage(editor, region) === pageId).flatMap(region => {
    const image = editor.getShapePageBounds(region.imageShapeId as TLShapeId);
    if (!image) return [];
    if (!region.path?.length) {
      return [{ id: region.id, x: image.x + region.x * image.w, y: image.y + region.y * image.h, w: region.w * image.w, h: region.h * image.h }];
    }
    let left = 1, top = 1, right = 0, bottom = 0;
    for (const point of region.path) {
      left = Math.min(left, point.x);
      top = Math.min(top, point.y);
      right = Math.max(right, point.x);
      bottom = Math.max(bottom, point.y);
    }
    return [{ id: region.id, x: image.x + left * image.w, y: image.y + top * image.h, w: (right - left) * image.w, h: (bottom - top) * image.h }];
  });
  const arrowBounds = arrows.filter(arrow => arrow.stepId === step.id && arrow.pageId === pageId)
    .map(arrow => ({ id: arrow.id, x: arrow.x - 20, y: arrow.y - 20, w: 40, h: 40 }));
  if (regionBounds.length || arrowBounds.length) return [...regionBounds, ...arrowBounds];

  return [...new Set(audioSyncShapeIds(step).map(canvasShapeId))].flatMap(id => {
    if (!editor.getShape(id) || editor.getAncestorPageId(id) !== pageId) return [];
    const bounds = editor.getShapePageBounds(id);
    return bounds ? [{ id, x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }] : [];
  });
}

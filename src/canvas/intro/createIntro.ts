import { createShapeId, getIndexBelow, PageRecordType, type Editor } from 'tldraw';
import type { AnimationStep } from '../types';
import { INTRO_ELECTRIC_SECONDS } from './playback';
import { INTRO_CHAPTER_WIDTH, type IntroShape } from './IntroShape';
import { SCENE } from '../sceneLayout';
import type { SubTopicLabel } from '../types';

export function introStepsForPage(editor: Editor, pageId: string): AnimationStep[] {
  const shapes = [...editor.getPageShapeIds(pageId as any)].map(id => editor.getShape(id)).filter(shape => shape?.type === 'intro-scene') as IntroShape[];
  const logo = shapes.find(shape => shape.props.role === 'logo'), chapter = shapes.find(shape => shape.props.role === 'chapter');
  return [
    ...(logo ? [
      { id: `intro-logo-${logo.id}`, shapeIds: [logo.id], animation: 'none' as const, action: 'enter' as const, duration: 0, label: 'Channel logo', pageId, cameraPosition: { x: 0, y: 0, z: 1 } },
      { id: logo.props.effectStepId, shapeIds: [logo.id], animation: 'none' as const, action: 'none' as const, duration: INTRO_ELECTRIC_SECONDS * 1000, label: 'Channel · Gold sheen', pageId, introEffect: 'electricity' as const },
    ] : []),
    ...(chapter ? [{ id: chapter.props.effectStepId, shapeIds: [chapter.id], animation: 'none' as const, action: 'none' as const, duration: 800, label: 'Chapter · Highlight', pageId, introEffect: 'chapter' as const }] : []),
  ];
}

export function rebaseIntroLabels(labels: SubTopicLabel[], oldPages: string[], pages: string[], oldSteps: AnimationStep[], steps: AnimationStep[]) {
  const pageIndex = (index: number) => Math.max(0, pages.indexOf(oldPages[index]));
  const stepIndex = (index: number) => Math.max(0, steps.findIndex(step => step.id === oldSteps[index]?.id));
  return labels.map(label => ({ ...label, startStep: stepIndex(label.startStep), endStep: stepIndex(label.endStep),
    ...(label.startPage !== undefined ? { startPage: pageIndex(label.startPage) } : {}),
    ...(label.endPage !== undefined ? { endPage: pageIndex(label.endPage) } : {}),
  }));
}

export function prepareIntroPage(editor: Editor, steps: AnimationStep[], title: string) {
  const pages = editor.getPages();
  const existing = pages.find(page => page.meta.introPage === true);
  const first = pages[0];
  const pageId = existing?.id ?? PageRecordType.createId();
  const chapterX = (SCENE.width - INTRO_CHAPTER_WIDTH) / 2;
  if (!existing) {
    editor.createPage({ id: pageId, name: 'Intro', index: getIndexBelow(first.index), meta: { introPage: true } });
    if (!editor.getPage(pageId)) return null;
    pages.forEach((page, index) => {
      if (page.name === `Page ${index + 1}`) editor.renamePage(page.id, `Page ${index + 2}`);
    });
    editor.setCurrentPage(pageId);
    const logoId = createShapeId();
    const titleId = createShapeId();
    editor.createShapes<IntroShape>([
      { id: createShapeId(), type: 'intro-scene', parentId: pageId, x: 0, y: 0, isLocked: true, props: { w: 1600, h: 900, role: 'background', text: '', effectStepId: '' }, meta: { isIntroDecoration: true } },
      { id: logoId, type: 'intro-scene', parentId: pageId, x: 100, y: 25, isLocked: true, props: { w: 1400, h: 1400 * 195 / 1140, role: 'logo', text: '', effectStepId: `intro-electric-${logoId}` } },
      { id: titleId, type: 'intro-scene', parentId: pageId, x: chapterX, y: 295, props: { w: INTRO_CHAPTER_WIDTH, h: 150, role: 'chapter', text: title || 'Chapter name', effectStepId: `intro-title-${titleId}` } },
    ]);
  } else if (existing.id !== first.id) {
    editor.updatePage({ id: pageId, index: getIndexBelow(first.index) });
  }
  if (existing) {
    for (const id of editor.getPageShapeIds(pageId)) {
      const shape = editor.getShape<IntroShape>(id);
      if (shape?.type === 'intro-scene' && shape.props.role === 'chapter' &&
        shape.parentId === pageId && shape.x === 200 && shape.props.w === 1200 && !shape.rotation) {
        editor.updateShape<IntroShape>({ id, type: 'intro-scene', x: chapterX, props: { w: INTRO_CHAPTER_WIDTH } });
      }
    }
  }
  if (editor.getPages().length === 1) editor.createPage({ name: 'Page 2' });
  if (existing?.id === first.id) return { pageId, created: false, steps };

  const orderedPages = editor.getPages();
  const pageOrder = new Map(orderedPages.map((page, index) => [page.id as string, index]));
  const pageNumber = (number: number) => {
    const index = pageOrder.get(pages[number - 1]?.id);
    return index === undefined ? number : index + 1;
  };
  const previous = steps.map(step => ({ ...step, pageId: step.pageId || first.id,
    ...(step.titlePageRange && typeof step.titlePageRange === 'object' ? {
      titlePageRange: { from: pageNumber(step.titlePageRange.from), to: pageNumber(step.titlePageRange.to) },
    } : {}),
  }));
  const introSteps = existing ? [] : introStepsForPage(editor, pageId);
  const stepOrder = (step: AnimationStep) => pageOrder.get(step.pageId ?? first.id) ?? 0;
  const orderedSteps = [...introSteps, ...previous].sort((a, b) => stepOrder(a) - stepOrder(b));
  return { pageId, created: !existing, steps: orderedSteps };
}

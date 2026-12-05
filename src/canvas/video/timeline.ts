import type { AnimationStep, LessonCanvasData } from '../types.ts';
import { computeTimedEntries, normalizeAudioSyncGap } from '../audioTimingUtils.ts';
import { SWIPE_GLOW_SECONDS } from '../swipeReveal.ts';
import { INTRO_NARRATION_DELAY_SECONDS, introDuration, withoutIntroBrandingSteps } from '../intro/playback.ts';
import { BRUSH_HIGHLIGHT_LABEL, BRUSH_HIGHLIGHT_SECONDS } from '../brushMask.ts';
import { getPendingQueueMessage, getPendingQueueRegions } from '../regionQueue.ts';
import { GLOW_SECONDS, GLOW_STEP_LABEL, getGlowLoopPath, normalizeGlowStep } from '../glowRegion.ts';
import { isOverlayStep } from '../stepVisibility.ts';
import { isSameSceneGuide, resolveSceneGuides, type SceneCamera } from '../sceneGeometry.ts';

export const VIDEO = { width: 1920, height: 1080, fps: 30 } as const;
export interface SnapshotRecord {
  id: string; typeName: string; type?: string; index?: string; parentId?: string;
  x?: number; y?: number; rotation?: number; opacity?: number;
  props?: Record<string, unknown>;
  meta?: Record<string, unknown>;
}
export function documentRecords(lesson: LessonCanvasData): SnapshotRecord[] {
  const snapshot = lesson.snapshot as { document?: { store?: Record<string, SnapshotRecord> } };
  if (!snapshot?.document?.store) throw new Error('The lesson has no valid saved canvas snapshot.');
  return Object.values(snapshot.document.store);
}
function excludedVideoPages(lesson: LessonCanvasData, records: SnapshotRecord[]) {
  const excluded = new Set(lesson.excludedPages || []);
  for (const record of records) {
    if (record.typeName !== 'page' || record.meta?.introPage !== true) continue;
    if (lesson.includeIntro !== true) excluded.add(record.id);
  }
  return excluded;
}
export function includedVideoRecords(lesson: LessonCanvasData) {
  const records = documentRecords(lesson);
  const byId = new Map(records.map(record => [record.id, record]));
  const excluded = excludedVideoPages(lesson, records);
  const shapes = records.filter(record => {
    if (record.typeName !== 'shape') return false;
    let parent = record.parentId;
    const seen = new Set<string>();
    while (parent && byId.get(parent)?.typeName !== 'page') {
      if (seen.has(parent)) throw new Error('The canvas contains a circular group.');
      seen.add(parent); parent = byId.get(parent)?.parentId;
    }
    return !!parent && !excluded.has(parent);
  });
  const assetIds = new Set(shapes.map(shape => shape.props?.assetId));
  return { shapes, assets: records.filter(record => record.typeName === 'asset' && assetIds.has(record.id)) };
}
export interface TimedStep { step: AnimationStep; start: number; index: number; cameraPosition?: SceneCamera }
export interface VideoTimeline {
  lesson: LessonCanvasData; pages: string[]; steps: AnimationStep[]; events: TimedStep[];
  introLogoEffectId?: string; narrationStart: number;
  gapStart?: number;
  duration: number; frameCount: number;
}
export interface VideoOptions {
  renderer?: 'standard' | 'remotion';
  tailSeconds: number;
  narration: boolean;
  background: { enabled: boolean; volume: number; loop: boolean };
}
export interface VideoPayload {
  lesson: LessonCanvasData; siteId: string; options: VideoOptions;
}
export { isOverlayStep };

export function compileVideoTimeline(lesson: LessonCanvasData, audioDuration = 0, tailSeconds = 1): VideoTimeline {
  if (!lesson.sceneLayout) throw new Error('Enable 16:9 Scene before exporting.');
  const records = documentRecords(lesson);
  const excluded = excludedVideoPages(lesson, records);
  const allPages = records.filter(r => r.typeName === 'page')
    .sort((a, b) => (a.index || '') < (b.index || '') ? -1 : (a.index || '') > (b.index || '') ? 1 : 0).map(r => r.id);
  const pages = allPages.filter(id => !excluded.has(id));
  if (!pages.length) throw new Error('There are no included pages to export.');
  const lessonSteps = withoutIntroBrandingSteps(lesson.animationSteps);
  const steps = pages.flatMap(pageId => lessonSteps.filter(s => (s.pageId || allPages[0]) === pageId)
    .map(s => normalizeGlowStep(s.pageId ? s : { ...s, pageId: allPages[0] })));
  const logo = records.find(record => record.typeName === 'shape' && record.type === 'intro-scene' &&
    record.parentId === pages[0] && record.props?.role === 'logo');
  const introLogoEffectId = typeof logo?.props?.effectStepId === 'string' ? logo.props.effectStepId : undefined;
  const narrationStart = introLogoEffectId ? INTRO_NARRATION_DELAY_SECONDS : 0;
  const timings = lesson.globalAudioDurations || {};
  for (const [key, value] of Object.entries(timings)) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid timeline duration: ${key}`);
  }
  // Narration is mixed from the full recording. Keep the original clock for
  // included visuals even when an intermediate content page is hidden.
  const hiddenIntroPages = new Set(records.filter(record => record.typeName === 'page' && record.meta?.introPage === true && lesson.includeIntro !== true).map(record => record.id));
  const timingPages = audioDuration > 0 ? allPages.filter(id => !hiddenIntroPages.has(id)) : pages;
  const timingSteps = audioDuration > 0
    ? lessonSteps.map(step => step.pageId ? step : { ...step, pageId: allPages[0] }) : steps;
  const entries = computeTimedEntries({
    steps: timingSteps, pageIds: timingPages, durations: timings,
    pageTopicVisible: new Set(lesson.pageTopicVisible || []),
    pageSubtitleVisible: new Set(lesson.pageSubtitleVisible || []),
    pageTopicModes: lesson.pageTopicModes || {}, pageSubtitleModes: lesson.pageSubtitleModes || {},
  }).filter(entry => pages.includes(entry.pageId));
  const starts = new Map(entries.map(entry => [entry.id, entry.start]));
  let groupStart = 0;
  const rough = lesson.canvasMode === 'rough' || lesson.roughMode;
  let playbackPage = pages[0];
  let playbackCamera = defaultCamera(lesson, playbackPage);
  const firstStepByPage = new Map<string, string>();
  for (const step of steps) if (step.pageId && !firstStepByPage.has(step.pageId)) firstStepByPage.set(step.pageId, step.id);
  const guidesByPage = new Map(pages.map(page => {
    const saved = lesson.guideBordersMap?.[page] ?? lesson.guideBordersMap?._default ?? lesson.guideBorders ?? [];
    const count = lesson.guideCountMap?.[page] ?? lesson.guideCountMap?._default ?? lesson.guideCount ?? Math.max(1, saved.length);
    return [page, resolveSceneGuides(count, saved)] as const;
  }));
  const events = steps.map((step, index) => {
    if (!Number.isFinite(step.duration) || step.duration < 0) throw new Error(`Invalid animation duration: ${step.label}`);
    if (step.cameraPosition && (![step.cameraPosition.x, step.cameraPosition.y, step.cameraPosition.z].every(Number.isFinite) || step.cameraPosition.z <= 0)) throw new Error(`Invalid saved camera: ${step.label}`);
    const page = step.pageId ?? pages[0];
    const staticOnly = step.preload && firstStepByPage.get(page) !== step.id;
    if (rough && step.cameraPosition && !staticOnly) {
      if (step.audioStartTime === undefined || !Number.isFinite(step.audioStartTime) || step.audioStartTime < groupStart) {
        throw new Error(`Set ordered audio start times on every camera group (step ${index + 1}).`);
      }
      groupStart = step.audioStartTime;
    }
    const pageChanged = page !== playbackPage;
    if (pageChanged) {
      playbackPage = page;
      playbackCamera = defaultCamera(lesson, page);
    }
    const cameraPosition = staticOnly ? undefined : !rough && index > 0 && !pageChanged && step.cameraPosition && isOverlayStep(step) &&
      isSameSceneGuide(playbackCamera, step.cameraPosition, guidesByPage.get(page) ?? []) ? undefined : step.cameraPosition;
    if (cameraPosition) playbackCamera = cameraPosition;
    return { step, index, cameraPosition, start: narrationStart + (rough ? groupStart : starts.get(step.id) ?? 0) };
  });
  let end = narrationStart + Math.max(0, audioDuration, ...entries.map(e => rough ? 0 : e.start + e.duration));
  for (const event of events) {
    if (event.step.preload) { end = Math.max(end, event.start + 1 / VIDEO.fps); continue; }
    end = Math.max(end, event.start + event.step.duration / 1000);
    if (event.step.introEffect) end = Math.max(end, event.start + introDuration(event.step));
    if (event.step.label === BRUSH_HIGHLIGHT_LABEL) end = Math.max(end, event.start + BRUSH_HIGHLIGHT_SECONDS + 1 / VIDEO.fps);
    if (event.step.audio && !event.step.audio.loop) end = Math.max(end, event.start + event.step.audio.endTime - event.step.audio.startTime);
  }
  for (const region of lesson.highlightRegions || []) {
    if ((region.path?.length ?? 0) < 3 || !pages.includes(region.pageId)) continue;
    const event = events.find(event => event.step.id === region.stepId);
    if (!event || event.step.preload) continue;
    if (region.type === 'glow') end = Math.max(end, event.start + GLOW_SECONDS + 1 / VIDEO.fps);
    if (region.type === 'mask' && region.revealType === 'swipe') end = Math.max(end, event.start + SWIPE_GLOW_SECONDS);
  }
  for (const [pageId, strokes] of Object.entries(lesson.laserStrokes || {})) {
    if (!pages.includes(pageId)) continue;
    for (const stroke of strokes) {
      if (!Array.isArray(stroke.path) || !stroke.path.length) throw new Error('A laser stroke has no recorded points.');
      let previous = -1;
      for (const point of stroke.path) {
        if (![point.x, point.y].every(Number.isFinite) || point.t !== undefined && (!Number.isFinite(point.t) || point.t < previous)) throw new Error('A laser stroke has invalid positions or timestamps.');
        if (point.t !== undefined) previous = point.t;
      }
      const id = (stroke as typeof stroke & { id?: string }).id;
      if (!id || !Number.isFinite(lesson.laserTimings?.[id]) || lesson.laserTimings![id] < 0) throw new Error('Every laser stroke needs a saved Laser Sync start time.');
      const last = stroke.path.at(-1)?.t || Math.max(0, stroke.path.length - 1) * 50;
      end = Math.max(end, narrationStart + lesson.laserTimings![id] + last / 1000);
    }
  }
  if (!Number.isFinite(tailSeconds) || tailSeconds < 0 || tailSeconds > 30) throw new Error('Final hold must be between 0 and 30 seconds.');
  const gap = normalizeAudioSyncGap(lesson.audioSyncGap);
  const gapStart = gap > 0 ? (audioDuration > 0 ? narrationStart + audioDuration : end) : undefined;
  const duration = Math.max(1 / VIDEO.fps, (gapStart ?? end) + (gapStart === undefined ? tailSeconds : gap));
  const frameCount = Math.ceil(duration * VIDEO.fps - 1e-8);
  return { lesson, pages, steps, events, introLogoEffectId, narrationStart, gapStart, duration: frameCount / VIDEO.fps, frameCount };
}

export function videoGapFrame(timeline: VideoTimeline): number {
  return timeline.gapStart === undefined ? timeline.frameCount : Math.ceil(timeline.gapStart * VIDEO.fps - 1e-8);
}

export function videoPlaybackTime(timeline: VideoTimeline, time: number): number {
  if (timeline.gapStart === undefined || time < timeline.gapStart) return time;
  return Math.max(0, videoGapFrame(timeline) - 1) / VIDEO.fps;
}

function defaultCamera(lesson: LessonCanvasData, pageId: string): SceneCamera {
  // Playback starts at guide 1; an editing selection never chooses export order.
  const origin = (lesson.guideBordersMap?.[pageId] ?? lesson.guideBordersMap?._default ?? lesson.guideBorders)?.[0] ?? { x: 0, y: 0 };
  return { x: -origin.x, y: -origin.y, z: 1 };
}
export function videoStateAt(timeline: VideoTimeline, time: number) {
  if (!Number.isFinite(time) || time < 0) throw new Error('Invalid video time.');
  time = videoPlaybackTime(timeline, time);
  let pageId = timeline.pages[0];
  let currentStep = -1;
  let camera = defaultCamera(timeline.lesson, pageId);
  let transition: { from: SceneCamera; to: SceneCamera; start: number } | undefined;
  const sample = (at: number) => {
    if (!transition) return camera;
    const t = Math.max(0, Math.min(1, (at - transition.start) / 0.8));
    const eased = 1 - Math.pow(1 - t, 3);
    return { x: transition.from.x + (transition.to.x - transition.from.x) * eased, y: transition.from.y + (transition.to.y - transition.from.y) * eased, z: transition.from.z + (transition.to.z - transition.from.z) * eased };
  };
  for (const event of timeline.events) {
    if (event.start > time) break;
    const nextPage = event.step.pageId || timeline.pages[0];
    const pageChanged = nextPage !== pageId;
    if (event.step.preload && !pageChanged && event.index !== 0) continue;
    currentStep = event.index;
    camera = sample(event.start);
    if (pageChanged) { pageId = nextPage; camera = defaultCamera(timeline.lesson, pageId); transition = undefined; }
    const target = event.cameraPosition;
    if (!target) continue;
    if (![target.x, target.y, target.z].every(Number.isFinite) || target.z <= 0) throw new Error('Invalid saved camera.');
    if (pageChanged || event.index === 0) { camera = { ...target }; transition = undefined; }
    else transition = { from: { ...camera }, to: target, start: event.start };
  }
  camera = sample(time);
  return { pageId, currentStep, camera };
}

export interface ShapeVideoState { visible: boolean; animation?: string; elapsed: number; duration: number; position?: { x: number; y: number }; preload?: true }
type ShapeHistory = { events: TimedStep[]; preloaded?: TimedStep };
const shapeHistories = new WeakMap<VideoTimeline, Map<string, ShapeHistory>>();
function shapeHistory(timeline: VideoTimeline, id: string): ShapeHistory {
  let histories = shapeHistories.get(timeline);
  if (!histories) {
    histories = new Map();
    for (const event of timeline.events) {
      if (isOverlayStep(event.step) || event.step.action === 'none') continue;
      for (const target of new Set([...event.step.shapeIds, ...(event.step.exitShapeIds || [])])) {
        const history = histories.get(target) || { events: [] };
        if (!event.step.preload) history.events.push(event);
        if (!history.preloaded && (event.step.preload || event.step.animation === 'none') && (event.step.action || 'enter') === 'enter' && event.step.shapeIds.includes(target)) history.preloaded = event;
        histories.set(target, history);
      }
    }
    shapeHistories.set(timeline, histories);
  }
  return histories.get(id) || { events: [] };
}
export function shapeStateAt(timeline: VideoTimeline, id: string, time: number): ShapeVideoState {
  time = videoPlaybackTime(timeline, time);
  const { events, preloaded } = shapeHistory(timeline, id);
  let state: ShapeVideoState = { visible: events.length === 0, elapsed: 0, duration: 0 };
  if (preloaded) state.visible = true;
  if (preloaded?.step.preload) state.preload = true;
  for (const event of events) {
    if (event.start > time) break;
    const step = event.step;
    const action = step.action || 'enter';
    if (action === 'none' || action.startsWith('topic') || action === 'logoGlow') continue;
    if (action === 'exit' || step.exitShapeIds?.includes(id)) { state.visible = false; continue; }
    const elapsed = time - event.start;
    const configured = timeline.lesson.globalAudioDurations?.[step.id];
    const duration = Math.min(step.duration / 1000, configured === undefined ? Infinity : configured);
    if (action === 'blink') {
      if (elapsed < duration) state = { ...state, animation: 'blink', elapsed, duration };
      continue;
    }
    if (action === 'move' || action === 'teleport') {
      const half = action === 'teleport' ? duration / 2 : 0;
      state = { visible: elapsed >= half, elapsed: Math.max(0, elapsed - half), duration: action === 'teleport' ? half : duration, animation: 'fadeIn', position: step.targetPosition };
    } else {
      state = { ...state, visible: true, animation: preloaded?.step.id === step.id ? undefined : step.animation, elapsed, duration };
    }
  }
  return state;
}

// Fail explicitly for features that don't yet have a faithful frame-based implementation.
export function videoPreflight(lesson: LessonCanvasData): string[] {
  const errors: string[] = [];
  let records: SnapshotRecord[], timeline: VideoTimeline;
  try {
    const excluded = excludedVideoPages(lesson, documentRecords(lesson));
    const pendingRegions = getPendingQueueRegions(lesson.highlightRegions ?? [], lesson.animationSteps)
      .filter(region => !excluded.has(region.pageId));
    if (pendingRegions.length) return [getPendingQueueMessage(pendingRegions)];
    const included = includedVideoRecords(lesson);
    records = [...included.shapes, ...included.assets]; timeline = compileVideoTimeline(lesson);
  } catch (error) { return [(error as Error).message]; }
  const supported = new Set(['image', 'text', 'geo', 'arrow', 'line', 'draw', 'highlight', 'group', 'frame', 'note', 'code-block', 'md-block', 'glow-notes', 'sticky-note', 'chapter-name', 'intro-scene']);
  for (const r of records) {
    if (r.typeName === 'shape' && !supported.has(r.type || '')) errors.push(`Unsupported shape: ${r.type} (${r.id}).`);
    if (r.typeName === 'asset' && (r.type === 'video' || r.props?.isAnimated || r.props?.mimeType === 'image/gif')) errors.push('Animated images and embedded videos are not supported in this export version.');
  }
  const validIds = new Set([...records.map(record => record.id), ...(lesson.diagramData?.nodes || []).map(node => (node as { id: string }).id), ...(lesson.diagramData?.edges || []).map(edge => (edge as { id: string }).id)]);
  const recordById = new Map(records.map(record => [record.id, record]));
  const actions = new Set(['enter', 'exit', 'blink', 'move', 'teleport', 'swap', 'none', 'topicRollCall', 'topicGlowOne', 'logoGlow']);
  const animations = new Set('none appear fadeIn fadeOut flyInLeft flyInRight flyInTop flyInBottom zoomIn zoomOut pop pulse bounce typewriter drawLine slideInLeft slideInRight slideInTop slideInBottom idleFloat idleShake idlePulse idleBounce idleBreathe idleWiggle idleSway revealLeft revealRight revealTop revealBottom revealCenter'.split(' '));
  for (const pageId of timeline.pages) {
    const count = lesson.guideCountMap?.[pageId] ?? lesson.guideCountMap?._default ?? lesson.guideCount ?? 1;
    if (count > 1 && !timeline.events.some(event => event.step.pageId === pageId && event.step.cameraPosition)) errors.push('Pages with multiple guides need saved timeline camera positions. Use Lock on their timeline steps.');
  }
  for (const step of timeline.steps) {
    if (step.action && !actions.has(step.action)) errors.push(`Unsupported action: ${step.action}.`);
    if (!animations.has(step.animation)) errors.push(`Unsupported animation: ${step.animation}.`);
    for (const id of [...step.shapeIds, ...(step.exitShapeIds || [])]) {
      if (!validIds.has(id.replace(/:line:\d+$/, ''))) errors.push(`Missing timeline element: ${id}.`);
      if (recordById.get(id)?.type === 'group') errors.push('Ungroup animated groups before exporting this version. Static groups are supported.');
    }
    if (step.pinAsTitle || step.pinAsSubtitle) errors.push('Pinned title/subtitle overlays need export support before this lesson can be exported.');
    if (step.action === 'logoGlow') errors.push('Logo Glow targets the app header, which is outside the video stage. Remove that step before export.');
    if ((step.action === 'move' || step.action === 'teleport') && !step.targetPosition) errors.push(`Missing destination for ${step.label}.`);
    if (step.audio && !step.audio.data) errors.push(`Reattach audio clip: ${step.audio.fileName}.`);
  }
  const eventIds = new Set(timeline.steps.map(step => step.id));
  for (const region of lesson.highlightRegions || []) {
    if (!timeline.pages.includes(region.pageId)) continue;
    if (!eventIds.has(region.stepId) || !validIds.has(region.imageShapeId)) errors.push('A highlight/mask is missing its image or timeline step.');
    if (![region.x, region.y, region.w, region.h].every(Number.isFinite) || region.w <= 0 || region.h <= 0) errors.push('A highlight/mask has invalid dimensions.');
    if (region.path?.some(point => ![point.x, point.y].every(Number.isFinite))) errors.push('A freehand region has invalid path points.');
    if (region.type === 'glow' && !getGlowLoopPath(region.path ?? [])) errors.push(`A ${GLOW_STEP_LABEL} stroke needs a valid loop.`);
  }
  for (const arrow of lesson.pointerArrows || []) {
    if (timeline.pages.includes(arrow.pageId) && (!eventIds.has(arrow.stepId) || ![arrow.x, arrow.y, arrow.rotation, arrow.keepDuration].every(Number.isFinite))) errors.push('A pointer arrow has invalid timing or geometry.');
  }
  if (lesson.canvasSplitEnabled) errors.push('The Audio Notes splitter is not yet supported for video export.');
  return [...new Set(errors)];
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileVideoTimeline, shapeStateAt, videoGapFrame, videoStateAt, videoPreflight, includedVideoRecords } from '../src/canvas/video/timeline.ts';
import { computeGoNextTimes, computeTimedEntries, pageBoundaryDurationKey, pageEntryEndKey, preloadDelayKey, timelineCardTimes } from '../src/canvas/audioTimingUtils.ts';
import { createFramePlan, reuseUntilFrame } from '../src/canvas/video/framePlan.ts';
import { SWIPE_SECONDS, swipeProgressAt, swipeRevealAt } from '../src/canvas/swipeReveal.ts';
import { INTRO_ELECTRIC_SECONDS, logoSheenStateAt, introPlaybackAt } from '../src/canvas/intro/playback.ts';
import { isShapeVisibleAtStep } from '../src/canvas/stepVisibility.ts';
import { BRUSH_BW_LABEL, BRUSH_HIGHLIGHT_LABEL, BRUSH_HIGHLIGHT_SECONDS, getBrushGeometry, getBrushHighlightPath } from '../src/canvas/brushMask.ts';
import { GLOW_STEP_LABEL, getGlowLoopPath, lightSweepProgressAt } from '../src/canvas/glowRegion.ts';
import { getPendingQueueRegions, PAINT_BW_NO_BLUR_LABEL, queuedRegionStep } from '../src/canvas/regionQueue.ts';
import { getTimedRegionSound } from '../src/canvas/regionSounds.ts';
import { moveTimelineCard } from '../src/canvas/timelineCardOrder.ts';

function lesson(steps = []) {
  return {
    sceneLayout: true, snapshot: { document: { store: {
      'page:a': { id: 'page:a', typeName: 'page', index: 'a1' },
      'page:b': { id: 'page:b', typeName: 'page', index: 'a2' },
      'shape:a': { id: 'shape:a', typeName: 'shape', type: 'image', parentId: 'page:a', props: { assetId: 'asset:a' } },
      'shape:b': { id: 'shape:b', typeName: 'shape', type: 'image', parentId: 'page:b', props: { assetId: 'asset:b' } },
      'asset:a': { id: 'asset:a', typeName: 'asset', type: 'image', props: {} },
      'asset:b': { id: 'asset:b', typeName: 'asset', type: 'image', props: {} },
    } } }, animationSteps: steps, shapeAnimations: {}, subTopicLabels: [],
  };
}
function step(id, patch = {}) {
  return { id, shapeIds: ['shape:a'], pageId: 'page:a', label: id, animation: 'appear', duration: 400, ...patch };
}
test('Audio Sync Gap holds the last narrated frame and replaces the export hold', () => {
  const source = lesson([
    step('first', { animation: 'none' }),
    step('move', { action: 'move', targetPosition: { x: 180, y: 80 }, duration: 1000 }),
    step('later', { pageId: 'page:b', shapeIds: ['shape:b'] }),
  ]);
  source.globalAudioDurations = { first: .5, move: 1 };
  source.audioSyncGap = 1.5;
  const timeline = compileVideoTimeline(source, 1.42, 7);
  assert.equal(timeline.gapStart, 1.42);
  assert.equal(videoGapFrame(timeline), 43);
  assert.equal(timeline.frameCount, 88);
  const lastNarratedFrame = 42 / 30;
  assert.deepEqual(videoStateAt(timeline, 2.9), videoStateAt(timeline, lastNarratedFrame));
  assert.deepEqual(shapeStateAt(timeline, 'shape:a', 2.9), shapeStateAt(timeline, 'shape:a', lastNarratedFrame));
  assert.equal(videoStateAt(timeline, 2.9).pageId, 'page:a', 'a later page cannot appear during the gap');
  assert.ok(createFramePlan(timeline).boundaries.includes(43));
  assert.equal(compileVideoTimeline({ ...source, audioSyncGap: 0 }, 1.42, 7).gapStart, undefined);
});
test('moving a card only reorders editable slots on its own page', () => {
  const a = step('a'), b = step('b'), other = step('other', { pageId: 'page:b' });
  const helper = step('helper', { shapeIds: ['shape:helper'] });
  const steps = [a, other, helper, b];
  const hidden = new Set(['shape:helper']);
  assert.deepEqual(moveTimelineCard(steps, 'b', 'start', hidden), [b, other, helper, a]);
  assert.deepEqual(moveTimelineCard(steps, 'a', { position: 2, mode: 'after' }, hidden), [b, other, helper, a]);
  assert.equal(moveTimelineCard(steps, 'b', { position: 3, mode: 'after' }, hidden), undefined);
  assert.equal(moveTimelineCard(steps, 'helper', 'end', hidden), undefined);
  assert.equal(moveTimelineCard(steps, 'other', 'start', hidden), undefined);
  assert.deepEqual(steps, [a, other, helper, b]);
});
test('frost stays hidden until its image appears and follows exits and rewinds', () => {
  const steps = [step('other', { shapeIds: ['shape:b'] }), step('image'), step('mask', { label: 'Paint B&W' }), step('exit', { action: 'exit' })];
  assert.equal(isShapeVisibleAtStep(steps, 'shape:a', -1), false, 'no floating frost on a blank locked canvas');
  assert.equal(isShapeVisibleAtStep(steps, 'shape:a', 0), false, 'another image playing cannot reveal this overlay');
  assert.equal(isShapeVisibleAtStep(steps, 'shape:a', 1), true, 'cover the image before its Free S reveal');
  assert.equal(isShapeVisibleAtStep(steps, 'shape:a', 3), false);
  assert.equal(isShapeVisibleAtStep(steps, 'shape:a', -1), false, 'rewind restores the blank state');
  assert.equal(isShapeVisibleAtStep([step('image', { animation: 'none' })], 'shape:a', -1), true, 'preloaded images keep their frost');
  assert.equal(isShapeVisibleAtStep([step('mask', { label: 'Paint B&W' })], 'shape:a', -1), true, 'overlay-only images remain visible');
});
test('export shares normal playback timestamps, including merged and preloaded steps', () => {
  const source = lesson([step('first', { animation: 'none' }), step('second'), step('third')]);
  source.globalAudioDurations = { first: .5, second: 1, __merge_third: 1 };
  const timeline = compileVideoTimeline(source);
  const expected = computeGoNextTimes({ steps: source.animationSteps, pageIds: ['page:a', 'page:b'], durations: source.globalAudioDurations, pageTopicVisible: new Set(), pageSubtitleVisible: new Set(), pageTopicModes: {}, pageSubtitleModes: {} });
  assert.deepEqual(timeline.events.map(event => event.start), expected);
  assert.deepEqual(expected, [0, 1, 1]);
});
test('multiple guides use timeline cameras, never the guide selected during editing', () => {
  const source = lesson([step('first', { cameraPosition: { x: 0, y: 0, z: 1 } }), step('second', { cameraPosition: { x: -2000, y: -100, z: 1 } }), step('page', { pageId: 'page:b', cameraPosition: { x: 0, y: 0, z: 1 } })]);
  source.activeGuideMap = { 'page:a': 1 };
  const timeline = compileVideoTimeline(source);
  assert.deepEqual(videoStateAt(timeline, 0).camera, { x: 0, y: 0, z: 1 });
  assert.deepEqual(videoStateAt(timeline, 4.4).camera, { x: -2000, y: -100, z: 1 });
  assert.equal(videoStateAt(timeline, 7).pageId, 'page:b');
  assert.deepEqual(videoStateAt(timeline, 7).camera, { x: 0, y: 0, z: 1 });
  const expected = videoStateAt(timeline, 3.9);
  videoStateAt(timeline, 20); videoStateAt(timeline, 0);
  assert.deepEqual(videoStateAt(timeline, 3.9), expected);
});
test('highlights keep the image camera within a guide and can still switch guides', () => {
  const imageCamera = { x: -42, y: -20, z: 1.08 };
  const nextGuide = { x: -2000, y: 0, z: 1 };
  const source = lesson([
    step('image', { cameraPosition: imageCamera }),
    step('highlight', { label: BRUSH_HIGHLIGHT_LABEL, cameraPosition: { ...imageCamera, y: -6 } }),
    step('next-guide', { label: BRUSH_HIGHLIGHT_LABEL, cameraPosition: nextGuide }),
  ]);
  source.guideBordersMap = { 'page:a': [{ x: 0, y: 0 }, { x: 2000, y: 0 }] };
  const timeline = compileVideoTimeline(source);
  assert.equal(timeline.events[1].cameraPosition, undefined);
  assert.deepEqual(videoStateAt(timeline, 4).camera, imageCamera);
  assert.deepEqual(videoStateAt(timeline, 8).camera, nextGuide);
  assert.equal(source.animationSteps[1].cameraPosition.y, -6, 'saved card cameras are preserved');
});
test('overlapping camera moves start from the prior move at the new event time', () => {
  const source = lesson([step('a', { cameraPosition: { x: 0, y: 0, z: 1 } }), step('b', { cameraPosition: { x: -100, y: 0, z: 1 } }), step('c', { cameraPosition: { x: -200, y: 0, z: 1 } })]);
  source.globalAudioDurations = { a: 0, b: .1 };
  const timeline = compileVideoTimeline(source);
  // a and b start at 0; c starts at .6 while b is still moving.
  const before = -100 * (1 - (.25 ** 3));
  assert.ok(Math.abs(videoStateAt(timeline, .6).camera.x - before) < 1e-9);
  assert.equal(videoStateAt(timeline, 2).camera.x, -200);
});
test('visibility, move, teleport and backwards seeks are independent of playback history', () => {
  const source = lesson([step('show'), step('move', { action: 'move', targetPosition: { x: 200, y: 300 } }), step('exit', { action: 'exit' })]);
  const before = structuredClone(source);
  const timeline = compileVideoTimeline(source);
  assert.equal(shapeStateAt(timeline, 'shape:a', 0).visible, true);
  assert.deepEqual(shapeStateAt(timeline, 'shape:a', 4).position, { x: 200, y: 300 });
  assert.equal(shapeStateAt(timeline, 'shape:a', 8).visible, false);
  assert.equal(shapeStateAt(timeline, 'shape:a', 0).position, undefined);
  assert.deepEqual(source, before);
  const teleport = compileVideoTimeline(lesson([step('teleport', { action: 'teleport', duration: 1000, targetPosition: { x: 1, y: 2 } })]));
  assert.equal(shapeStateAt(teleport, 'shape:a', .25).visible, false);
  assert.equal(shapeStateAt(teleport, 'shape:a', .75).visible, true);
});
test('overlay-only steps and timing-only steps never hide their base image', () => {
  const overlays = compileVideoTimeline(lesson([step('mask', { label: 'Mask' })]));
  assert.equal(shapeStateAt(overlays, 'shape:a', 0).visible, true);
  const timing = compileVideoTimeline(lesson([step('wait', { action: 'none' })]));
  assert.equal(shapeStateAt(timing, 'shape:a', 0).visible, true);
});
test('leading Preload shows a static image and heading on the previous page end', () => {
  const onPage = { pageId: 'page:b', shapeIds: ['shape:b'] };
  const source = lesson([step('red'), step('green', onPage), step('heading', { ...onPage, label: BRUSH_HIGHLIGHT_LABEL }), step('later', { ...onPage, action: 'none', shapeIds: [] })]);
  source.globalAudioDurations = { red: .5, green: 1, heading: 4, later: .5, __merge_heading: 1 };
  const brush = { points: [{ x: .1, y: .1 }, { x: .3, y: .1 }], radiusX: .02, radiusY: .02 };
  source.highlightRegions = [{ id: 'heading', stepId: 'heading', type: 'highlight', imageShapeId: 'shape:b',
    pageId: 'page:b', color: '#ff0', x: 0, y: 0, w: 1, h: 1, brush, path: getBrushGeometry(brush).path }];
  const marked = structuredClone(source);
  marked.animationSteps[1].preload = true;
  marked.animationSteps[2].preload = true;
  const after = compileVideoTimeline(marked);
  assert.deepEqual(after.events.map(event => event.start), [0, .5, .5, .5]);
  assert.equal(videoStateAt(after, .49).pageId, 'page:a');
  assert.equal(videoStateAt(after, .5).pageId, 'page:b');
  assert.equal(shapeStateAt(after, 'shape:b', .5).visible, true);
  assert.equal(shapeStateAt(after, 'shape:b', .5).animation, undefined);
  assert.equal(videoStateAt(after, .5).currentStep, 3);
  assert.deepEqual(createFramePlan(after).dynamicWindows, []);
});
test('a page boundary follows the previous end and preserves the first card end and later cues', () => {
  const page = { pageId: 'page:b', shapeIds: ['shape:b'] };
  const source = lesson([step('red'), step('image', { ...page, preload: true }),
    step('heading', { ...page, preload: true, label: BRUSH_HIGHLIGHT_LABEL }), step('later', page), step('next', page)]);
  const timings = { red: .5, image: 1, heading: 0, later: .5, next: .5, [preloadDelayKey('later')]: .75 };
  source.globalAudioDurations = timings;
  const entries = () => computeTimedEntries({
    steps: source.animationSteps, pageIds: ['page:a', 'page:b'], durations: timings,
    pageTopicVisible: new Set(), pageSubtitleVisible: new Set(), pageTopicModes: {}, pageSubtitleModes: {},
  });
  const verify = opening => {
    const timeline = compileVideoTimeline(source);
    assert.deepEqual(timeline.events.map(event => event.start), [0, opening, opening, opening, 2.75]);
    const [red, , , later] = entries();
    assert.equal(red.start + red.duration, opening);
    assert.equal(later.start + later.duration, 2.25);
    assert.equal(videoStateAt(timeline, opening - .01).pageId, 'page:a');
    assert.equal(videoStateAt(timeline, opening).currentStep, 3);
  };
  verify(.5);
  timings[pageBoundaryDurationKey('red')] = .75;
  verify(.75);
  timings[pageBoundaryDurationKey('red')] = .25;
  verify(.25);
});

test('editing the first timed card end shifts later cues while keeping the opening fixed', () => {
  const page = { pageId: 'page:b', shapeIds: ['shape:b'] };
  const source = lesson([step('outgoing'), step('image', { ...page, preload: true }), step('first', page), step('next', page)]);
  const timings = { outgoing: 1, image: 2, first: 0, next: 2 };
  source.globalAudioDurations = timings;
  const entries = () => computeTimedEntries({
    steps: source.animationSteps, pageIds: ['page:a', 'page:b'], durations: timings,
    pageTopicVisible: new Set(), pageSubtitleVisible: new Set(), pageTopicModes: {}, pageSubtitleModes: {},
  });
  const starts = entries().map(card => card.start);
  assert.deepEqual(starts, [0, 1, 1, 4]);
  assert.equal(entries()[2].duration, 3);
  for (const [end, expectedEnd] of [[3.75, 3.75], [0, 1], [4.25, 4.25]]) {
    timings[pageEntryEndKey('first')] = end;
    const edited = entries();
    const expectedStarts = [0, 1, 1, expectedEnd];
    assert.deepEqual(edited.map(card => card.start), expectedStarts);
    assert.equal(edited[2].start + edited[2].duration, expectedEnd);
    assert.deepEqual(compileVideoTimeline(source, 10).events.map(event => event.start), expectedStarts);
  }
  timings[pageEntryEndKey('first')] = NaN;
  assert.equal(entries()[2].duration, 3, 'the editor falls back to the original end for an invalid value');
  assert.throws(() => compileVideoTimeline(source, 10), /Invalid timeline duration/);
  delete timings[pageEntryEndKey('first')];
  timings[pageEntryEndKey('next')] = 4;
  assert.equal(entries()[3].duration, 2, 'ordinary cards keep their existing End behavior');
});

test('page-entry End edits shift downstream pages and preserve starts of merged cards', () => {
  const cards = [
    ['outgoing', 'a'], ['first', 'b'], ['merged', 'b'], ['next', 'b'], ['later', 'c'], ['last', 'c'],
  ].map(([id, pageId]) => ({ id, pageId, preloaded: false }));
  const timings = { outgoing: 1, first: 2, merged: 1, next: 2, later: 1, last: 2, __merge_merged: 1 };
  const baseline = timelineCardTimes(cards, timings);
  const adjusted = timelineCardTimes(cards, {
    ...timings,
    [pageEntryEndKey('first')]: baseline[1].end - .25,
    [pageEntryEndKey('later')]: baseline[4].end + .5,
  });
  assert.deepEqual(adjusted.map((time, index) => time.start - baseline[index].start), [0, 0, 0, -.25, -.25, .25]);
  assert.equal(adjusted[4].end, baseline[4].end + .25);
});

test('an independent page-entry end cannot change the opening of a following page', () => {
  const cards = ['first', 'middle', 'last'].map(id => ({ id, pageId: id, preloaded: false }));
  const timings = { first: 1, middle: 2, last: 1, [pageEntryEndKey('middle')]: 1.25 };
  const baseline = timelineCardTimes(cards, { first: 1, middle: 2, last: 1 });
  assert.deepEqual(timelineCardTimes(cards, timings), baseline);
  assert.equal(baseline[1].linkedEnd, true);
});

test('page boundaries also close the gap when there is no Preload card', () => {
  const page = { pageId: 'page:b', shapeIds: ['shape:b'] };
  const source = lesson([step('red'), step('green', page), step('later', page)]);
  source.globalAudioDurations = { red: 1, green: 1, later: 1 };
  assert.deepEqual(compileVideoTimeline(source).events.map(event => event.start), [0, 1, 3]);
});

test('a trailing merged card follows the last timed end on the outgoing page', () => {
  const source = lesson([step('red'), step('merged'), step('green', { pageId: 'page:b', shapeIds: ['shape:b'] })]);
  source.globalAudioDurations = { red: 1, merged: 8, __merge_merged: 1, green: 1 };
  assert.deepEqual(compileVideoTimeline(source).events.map(event => event.start), [0, 0, 1]);
});

test('Brush Highlight needs its own queued step and exports its full reveal', () => {
  const image = step('image');
  const exit = step('exit', { action: 'exit' });
  const highlight = step('brush-highlight', { label: BRUSH_HIGHLIGHT_LABEL, duration: 100 });
  const source = lesson([image, exit]);
  source.globalAudioDurations = { image: .2, exit: .2, [highlight.id]: .1 };
  const brush = { points: [{ x: .2, y: .4 }, { x: .5, y: .55 }], radiusX: .02, radiusY: .025 };
  source.highlightRegions = [{
    id: 'stroke', type: 'highlight', color: '#FFE66D', x: 0, y: 0, w: 1, h: 1,
    imageShapeId: 'shape:a', pageId: 'page:a', stepId: highlight.id, brush, path: getBrushGeometry(brush).path,
  }];
  assert.match(videoPreflight(source).join(' '), /Add every brush stroke/);
  source.animationSteps.push({ ...highlight, label: BRUSH_BW_LABEL });
  assert.match(videoPreflight(source).join(' '), /Add every brush stroke/);
  source.animationSteps[2] = highlight;
  assert.deepEqual(videoPreflight(source), []);
  assert.equal(isShapeVisibleAtStep(source.animationSteps, 'shape:a', 2), false);
  const timeline = compileVideoTimeline(source, 0, 0);
  const { start } = timeline.events[2];
  assert.equal(shapeStateAt(timeline, 'shape:a', start).visible, false);
  assert.ok(timeline.duration >= start + BRUSH_HIGHLIGHT_SECONDS);
  assert.ok(createFramePlan(timeline).dynamicWindows.some(window => window.start <= start * 30 && window.end >= (start + BRUSH_HIGHLIGHT_SECONDS) * 30));
  source.highlightRegions[0].noSwipe = true;
  const staticTimeline = compileVideoTimeline(source, 0, 0);
  const staticPlan = createFramePlan(staticTimeline);
  assert.equal(staticTimeline.events[2].start, start);
  assert.equal(staticTimeline.duration, timeline.duration);
  assert.ok(staticPlan.boundaries.includes(Math.ceil(start * 30)));
  assert.deepEqual(staticPlan.dynamicWindows, []);
});
test('Brush Highlight traces an elbow stroke from its drawn start at brush width', () => {
  const brush = { points: [{ x: .7, y: .2 }, { x: .3, y: .2 }, { x: .3, y: .6 }], radiusX: .02, radiusY: .02 };
  const coordinates = progress => getBrushHighlightPath(brush, progress).match(/[\d.]+,[\d.]+/g).map(pair => pair.split(',').map(Number));
  const early = coordinates(.25);
  assert.equal(Math.min(...early.map(([x]) => x)), .48);
  assert.ok(Math.abs(Math.max(...early.map(([, y]) => y)) - Math.min(...early.map(([, y]) => y)) - .04) < 1e-6);
  const turning = coordinates(.75);
  assert.equal(Math.max(...turning.map(([, y]) => y)), .42);
  assert.equal(getBrushHighlightPath(brush, 1), getBrushGeometry(brush).outline);
});
test('all three drawing tools share the export queue and older saved loops keep their steps', () => {
  const path = [{ x: .1, y: .1 }, { x: .3, y: .1 }, { x: .3, y: .3 }];
  const base = { color: '#fff8db', x: 0, y: 0, w: 1, h: 1, imageShapeId: 'shape:a', pageId: 'page:a', path };
  const glow = { ...base, id: 'glow', stepId: 'glow', type: 'glow', requiresQueue: true };
  const noBlur = { ...base, id: 'no-blur', stepId: 'no-blur', type: 'mask', revealType: 'swipe', noBlur: true, requiresQueue: true };
  const brush = { ...base, id: 'brush', stepId: 'brush', type: 'highlight', brush: { points: path, radiusX: .02, radiusY: .03 } };
  const legacy = { ...base, id: 'legacy', stepId: 'legacy', type: 'mask', revealType: 'swipe', noBlur: true };
  const source = lesson([step(legacy.stepId, { label: 'Paint B&W' })]);
  source.highlightRegions = [glow, noBlur, brush, legacy];
  const pending = () => getPendingQueueRegions(source.highlightRegions, source.animationSteps);
  assert.deepEqual(pending(), [glow, noBlur, brush]);
  assert.match(videoPreflight(source).join(' '), /pending stroke/);
  for (const region of [noBlur, brush, glow]) source.animationSteps.push(step(region.stepId, queuedRegionStep(region)));
  assert.deepEqual(source.animationSteps.map(step => step.label), ['Paint B&W', PAINT_BW_NO_BLUR_LABEL, BRUSH_HIGHLIGHT_LABEL, GLOW_STEP_LABEL]);
  assert.deepEqual(pending(), []);
  assert.deepEqual(videoPreflight(source), []);
  const timeline = compileVideoTimeline(source);
  assert.equal(shapeStateAt(timeline, 'shape:a', 0).animation, undefined);
});
test('timed sound cues honor defaults and per-stroke overrides', () => {
  const path = [{ x: .1, y: .1 }, { x: .4, y: .1 }, { x: .4, y: .4 }];
  const mask = { type: 'mask', revealType: 'swipe', path };
  assert.equal(getTimedRegionSound({ ...mask, noBlur: true }).file, 'swipe2.mp3');
  assert.equal(getTimedRegionSound({ ...mask, noBlur: true, soundEnabled: false }), undefined);
  assert.equal(getTimedRegionSound(mask).file, 'highlight_line.mp3');
  assert.equal(getTimedRegionSound({ type: 'glow', path }).file, 'short_reveal.mp3');
  assert.equal(getTimedRegionSound({ type: 'glow', path, soundEnabled: false }), undefined);
  assert.equal(getTimedRegionSound({ type: 'glow', path: [] }), undefined);
  const highlight = { type: 'highlight', path, brush: { points: path, radiusX: .02, radiusY: .02 } };
  assert.equal(getTimedRegionSound(highlight), undefined);
  assert.deepEqual(getTimedRegionSound({ ...highlight, soundEnabled: true }), { file: 'highlight_line.mp3', volume: .08 });
});
test('0.5 sec Glow sweeps across the loop and slows near the center', () => {
  const path = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  assert.equal(getGlowLoopPath(path, 2), 'M0,0L2,0L2,1L0,1Z');
  assert.equal(lightSweepProgressAt(-.01), undefined);
  assert.equal(lightSweepProgressAt(0), 0);
  assert.equal(lightSweepProgressAt(.25), .5);
  const centerTravel = lightSweepProgressAt(.3) - lightSweepProgressAt(.2);
  assert.ok(centerTravel > 0 && centerTravel < lightSweepProgressAt(.1));
  assert.equal(lightSweepProgressAt(.5), undefined);
});
test('saved glow steps export half a second of motion and end with a clear frame', () => {
  const source = lesson([step('glow', { label: '1 sec Glow', duration: 1000 })]);
  source.globalAudioDurations = { glow: .1 };
  source.highlightRegions = [{
    id: 'loop', type: 'glow', color: '#fff8db', x: 0, y: 0, w: 1, h: 1,
    imageShapeId: 'shape:a', pageId: 'page:a', stepId: 'glow',
    path: [{ x: .1, y: .1 }, { x: .2, y: .1 }, { x: .2, y: .2 }],
  }];
  assert.deepEqual(videoPreflight(source), []);
  const timeline = compileVideoTimeline(source, 0, 0);
  assert.equal(timeline.steps[0].label, GLOW_STEP_LABEL);
  assert.equal(timeline.steps[0].duration, 500);
  assert.equal(source.animationSteps[0].duration, 1000);
  assert.equal(timeline.frameCount, 16);
  assert.equal(shapeStateAt(timeline, 'shape:a', 0).animation, undefined);
  assert.equal(reuseUntilFrame(createFramePlan(timeline), 7, false), 8);
});
test('audio and laser tails determine the full duration without accumulating frame drift', () => {
  const source = lesson([step('first')]);
  source.globalAudioDurations = { first: .1 };
  source.animationSteps[0].audio = { startTime: 0, endTime: 9, loop: false };
  assert.equal(compileVideoTimeline(source, 10, .5).frameCount, 315);
  assert.equal(compileVideoTimeline(source, 0, 1).duration, 10);
  source.laserStrokes = { 'page:a': [{ id: 'laser', path: [{ x: 0, y: 0, t: 0 }, { x: 1, y: 1, t: 2000 }] }] };
  source.laserTimings = { laser: 10 };
  assert.equal(compileVideoTimeline(source, 0, 0).duration, 12);
});
test('excluded pages do not contribute events, missing assets, or laser timing failures', () => {
  const source = lesson([step('old', { pageId: undefined }), step('new', { pageId: 'page:b', shapeIds: ['shape:b'] })]);
  source.excludedPages = ['page:a'];
  source.laserStrokes = { 'page:a': [{ path: [] }] };
  assert.deepEqual(compileVideoTimeline(source).events.map(e => e.step.id), ['new']);
  assert.deepEqual(includedVideoRecords(source).assets.map(r => r.id), ['asset:b']);
});
test('excluding a page preserves the other pages’ cue positions when exporting narration', () => {
  const source = lesson([
    step('red'), step('omit', { pageId: 'page:middle' }), step('green', { pageId: 'page:b', preload: true }),
  ]);
  source.snapshot.document.store['page:middle'] = { id: 'page:middle', typeName: 'page', index: 'a1V' };
  source.globalAudioDurations = { red: 1, omit: 8, green: 0 };
  const full = compileVideoTimeline(source, 12);
  const partial = compileVideoTimeline({ ...source, excludedPages: ['page:middle'] }, 12);
  assert.deepEqual(partial.events.map(event => [event.step.id, event.start]), full.events
    .filter(event => event.step.id !== 'omit').map(event => [event.step.id, event.start]));
  assert.equal(videoStateAt(partial, 8).pageId, 'page:a');
  assert.equal(videoStateAt(partial, 9.5).pageId, 'page:b');
});
test('invalid and unsupported inputs are reported before an output can be produced', () => {
  assert.throws(() => compileVideoTimeline(lesson([step('bad', { duration: -1 })])), /duration/);
  assert.throws(() => compileVideoTimeline(lesson([step('bad', { cameraPosition: { x: 0, y: 0, z: 0 } })])), /camera/);
  assert.ok(videoPreflight(lesson([step('pin', { pinAsTitle: true })])).some(error => error.includes('Pinned')));
  const missing = lesson([step('missing', { shapeIds: ['shape:missing'] })]);
  assert.ok(videoPreflight(missing).some(error => error.includes('Missing timeline')));
  const noCamera = lesson([step('first')]); noCamera.guideCountMap = { 'page:a': 2 };
  assert.ok(videoPreflight(noCamera).some(error => error.includes('camera positions')));
  const rough = lesson([step('first', { cameraPosition: { x: 0, y: 0, z: 1 } })]); rough.canvasMode = 'rough';
  assert.throws(() => compileVideoTimeline(rough), /audio start/);
});

test('static pauses can reuse pixels without removing any output frames', () => {
  const source = lesson([step('still', { animation: 'none' })]);
  source.globalAudioDurations = { still: 10 };
  const timeline = compileVideoTimeline(source, 0, 0);
  const plan = createFramePlan(timeline);
  assert.equal(timeline.frameCount, 300);
  assert.equal(reuseUntilFrame(plan, 1, false), 300);
  assert.equal(reuseUntilFrame(plan, 100, true), 101, 'an actual running/looping CSS effect always disables reuse');
});
test('reuse stops on both sides of fractional event times and strict arrow expiry', () => {
  const source = lesson([step('a', { animation: 'none' }), step('b')]);
  source.globalAudioDurations = { a: .25 };
  source.pointerArrows = [{ id: 'arrow', stepId: 'b', pageId: 'page:a', keepDuration: .5 }];
  const timeline = compileVideoTimeline(source);
  const plan = createFramePlan(timeline);
  // b starts at .75 (between output frames 22 and 23).
  assert.equal(reuseUntilFrame(plan, 1, false), 22);
  assert.ok(plan.boundaries.includes(23));
  assert.ok(plan.boundaries.includes(38), 'expiry at 1.25s must not be skipped');
  assert.ok(plan.boundaries.includes(39), 'the first frame after expiry must not be skipped');
});
test('camera, laser and swipe windows cannot be replaced by held screenshots', () => {
  const source = lesson([step('a', { cameraPosition: { x: 0, y: 0, z: 1 } }), step('b', { cameraPosition: { x: -2000, y: 0, z: 1 } })]);
  source.globalAudioDurations = { a: .5 };
  source.laserStrokes = { 'page:a': [{ id: 'laser', path: [{ x: 0, y: 0, t: 0 }, { x: 1, y: 1, t: 1000 }] }] };
  source.laserTimings = { laser: 4 };
  source.highlightRegions = [{ pageId: 'page:a', stepId: 'b', type: 'mask', path: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }], revealType: 'swipe' }];
  const plan = createFramePlan(compileVideoTimeline(source));
  assert.equal(reuseUntilFrame(plan, 40, false), 41, 'camera / swipe is changing at this frame');
  assert.equal(reuseUntilFrame(plan, 135, false), 136, 'laser stroke is still being drawn');
  assert.ok(reuseUntilFrame(plan, 152, false) > 153, 'a completed stroke can stay unchanged during a pause');
});
test('SVG image animation cannot accidentally enter the static screenshot cache', () => {
  const source = lesson([step('still', { animation: 'none' })]);
  const asset = source.snapshot.document.store['asset:a'];
  asset.props = { mimeType: 'image/svg+xml', src: `data:image/svg+xml;base64,${Buffer.from('<svg><animate attributeName="opacity" dur="1s"/></svg>').toString('base64')}` };
  const plan = createFramePlan(compileVideoTimeline(source));
  assert.equal(reuseUntilFrame(plan, 10, false), 11);
});

test('short highlight steps keep their full wipe and glow, for rectangles and clouds', () => {
  for (const shape of [undefined, 'cloud']) {
    const source = lesson([step('highlight', { label: 'Highlight', duration: 100 })]);
    source.highlightRegions = [{ pageId: 'page:a', stepId: 'highlight', type: 'highlight', shape }];
    const plan = createFramePlan(compileVideoTimeline(source, 0, 3));
    assert.equal(reuseUntilFrame(plan, 0, false), 1);
    assert.equal(reuseUntilFrame(plan, 7, false), 8, 'wipe continues after the 100ms step');
    assert.ok(plan.boundaries.includes(15), 'wipe finishes at .5s');
    assert.equal(reuseUntilFrame(plan, 22, false), 23, 'glow continues after the wipe');
    assert.equal(reuseUntilFrame(plan, 30, false), 31, 'capture the final glow frame');
    assert.ok(reuseUntilFrame(plan, 31, false) > 32, 'static caching resumes after the glow');
  }
});

test('Free S uses .8s with the highlight easing regardless of region position or width', () => {
  assert.equal(SWIPE_SECONDS, .8);
  assert.equal(swipeProgressAt(-1), 0);
  assert.equal(swipeProgressAt(0), 0);
  // Bezier parameter t=.5 gives x=.35, y=.5 for cubic-bezier(.4,0,.2,1).
  assert.ok(Math.abs(swipeProgressAt(.28) - .5) < 1e-8);
  assert.ok(Math.abs(swipeProgressAt(.4) - .7755613111) < 1e-8);
  assert.equal(swipeProgressAt(.8), 1);
  for (const [left, right] of [[0, 1], [.4, .6], [.8, .85]]) {
    const path = [{ x: left, y: .2 }, { x: right, y: .2 }, { x: right, y: .4 }, { x: left, y: .4 }];
    const middle = swipeRevealAt(path, .28);
    assert.ok(Math.abs(middle.front - (left + right) / 2) < 1e-8);
    assert.equal(swipeRevealAt(path, .8).progress, 1);
    assert.ok(swipeRevealAt(path, .6).glow > 0, 'glow continues after the swipe');
    assert.equal(swipeRevealAt(path, 1).glow, 0);
    assert.equal(swipeRevealAt(path, -1).progress, 0, 'backward seeking restores the full grayscale region');
    assert.equal(swipeRevealAt(path, -1).glow, 0);
  }
});

test('Free S screenshot caching waits for the .8s wipe and one-second glow', () => {
  const source = lesson([step('swipe', { label: 'Paint B&W', duration: 100 })]);
  source.highlightRegions = [{ pageId: 'page:a', stepId: 'swipe', type: 'mask', revealType: 'swipe', path: [{ x: .4, y: .2 }, { x: .6, y: .2 }, { x: .6, y: .4 }] }];
  source.globalAudioDurations = { swipe: .1 };
  assert.equal(compileVideoTimeline(source, 0, 0).duration, 1, 'the final swipe/glow cannot be truncated by zero final hold');
  const plan = createFramePlan(compileVideoTimeline(source, 0, 3));
  assert.ok(plan.boundaries.includes(24));
  for (const frame of [0, 7, 15, 22, 30]) assert.equal(reuseUntilFrame(plan, frame, false), frame + 1);
  assert.ok(reuseUntilFrame(plan, 31, false) > 32);
});

test('audio timing gives merged Free S steps their own reveal phase even when the step index advances past them', () => {
  const steps = [step('image', { animation: 'none' }), step('swipe', { label: 'Paint B&W' }), step('next')];
  const times = new Map(computeTimedEntries({
    steps, pageIds: ['page:a'], durations: { __merge_swipe: 1, __merge_next: 1 },
    pageTopicVisible: new Set(), pageSubtitleVisible: new Set(), pageTopicModes: {}, pageSubtitleModes: {},
  }).map(entry => [entry.id, entry.start]));
  assert.equal(times.get('swipe'), times.get('next'), 'automatic playback can land on next without visiting swipe separately');
  const path = [{ x: .4, y: .2 }, { x: .6, y: .2 }, { x: .6, y: .4 }, { x: .4, y: .4 }];
  const audioTime = times.get('swipe') + .28;
  const reveal = swipeRevealAt(path, audioTime - times.get('swipe'));
  assert.ok(Math.abs(reveal.front - .5) < 1e-8, 'the audio clock still places the swipe halfway across the region');
  assert.equal(swipeRevealAt(path, times.get('swipe') - .1 - times.get('swipe')).progress, 0);
  assert.equal(swipeRevealAt(path, audioTime + .8 - times.get('swipe')).progress, 1);
});

test('intro effects stay deterministic on backward seeks and disable static frame reuse until finished', () => {
  const source = lesson([
    step('intro-logo-shape:a', { label: 'Channel logo', animation: 'none' }),
    step('electric', { animation: 'none', action: 'none', introEffect: 'electricity', duration: 2200 }),
    step('chapter', { animation: 'none', action: 'none', introEffect: 'chapter', duration: 800 }),
  ]);
  source.snapshot.document.store['shape:a'] = { id: 'shape:a', typeName: 'shape', type: 'intro-scene', parentId: 'page:a', props: { role: 'logo', effectStepId: 'electric' } };
  source.snapshot.document.store['page:a'].meta = { introPage: true };
  source.includeIntro = true;
  source.globalAudioDurations = { electric: 6, chapter: .1, __start_chapter: .5 };
  const timeline = compileVideoTimeline(source, 2, 0);
  assert.equal(timeline.narrationStart, 1.9, 'narration starts one second after the sheen');
  assert.equal(timeline.duration, 3.9, 'the narration gets its full length after the opening');
  assert.deepEqual(timeline.events.map(event => [event.step.id, event.start]), [['chapter', 2.4]]);
  const playbackAt = time => introPlaybackAt(timeline.events, time, timeline.introLogoEffectId);
  assert.equal(playbackAt(.2).elapsed.electric, .2);
  assert.ok(playbackAt(2.3).elapsed.chapter < 0, 'the chapter marker uses narration time');
  assert.equal(playbackAt(2.4).elapsed.chapter, 0);
  const expected = playbackAt(.2);
  playbackAt(10);
  assert.deepEqual(playbackAt(.2), expected);
  const active = logoSheenStateAt(.6);
  assert.ok(active.visible && active.opacity > 0);
  assert.deepEqual(logoSheenStateAt(.6), active);
  assert.equal(logoSheenStateAt(-1).visible, false);
  assert.equal(logoSheenStateAt(INTRO_ELECTRIC_SECONDS).visible, false);
  assert.equal(reuseUntilFrame(createFramePlan(timeline), 18, false), 19);
  assert.ok(reuseUntilFrame(createFramePlan(timeline), 36, false) > 37, 'the still logo frame can be reused during the hold');
  const withoutIntro = { ...source, includeIntro: false };
  const content = compileVideoTimeline(withoutIntro, 2, 0);
  assert.equal(content.narrationStart, 0);
  assert.equal(content.introLogoEffectId, undefined);
  assert.deepEqual(content.pages, ['page:b']);
  assert.equal(includedVideoRecords(withoutIntro).shapes.some(record => record.type === 'intro-scene'), false);
  assert.deepEqual(compileVideoTimeline({ ...source, includeIntro: undefined }, 2, 0).pages, content.pages);
  source.excludedPages = ['page:a'];
  assert.equal(compileVideoTimeline(source, 2, 0).narrationStart, 0);
});

test('adding an intro preserves the original first content page topic in Audio Sync', () => {
  const entries = computeTimedEntries({
    steps: [step('chapter', { pageId: 'page:intro', introEffect: 'chapter', action: 'none' }), step('lesson')],
    pageIds: ['page:intro', 'page:a'], durations: {},
    pageTopicVisible: new Set(['page:a']), pageSubtitleVisible: new Set(), pageTopicModes: { 'page:a': 'animate' }, pageSubtitleModes: {},
  });
  assert.deepEqual(entries.map(entry => entry.id), ['chapter', '__topic__page:a', 'lesson']);
});

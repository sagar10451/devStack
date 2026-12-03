import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';
import { BRUSH_BW_LABEL, getBrushGeometry, getRevealingBrushPath, hasBlockingBrushOverlap } from '../src/canvas/brushMask.ts';
import { compileVideoTimeline, videoPreflight } from '../src/canvas/video/timeline.ts';

const directory = await mkdtemp(join(tmpdir(), 'devstack-brush-test-'));
const fixture = join(directory, 'lesson.json');
execFileSync(process.execPath, ['scripts/create-video-fixture.mjs', fixture]);
const payload = JSON.parse(await readFile(fixture, 'utf8'));
const narration = await readFile(join(directory, 'fixture-tone.wav'));
const { lesson } = payload;
lesson.includeIntro = true;
lesson.globalAudioFile = 'brush-fixture.wav';
for (const step of lesson.animationSteps) delete step.audio;
const freeS = {
  id: 'existing-free-s', stepId: 'free-s-step', imageShapeId: 'shape:red', pageId: 'page:one',
  type: 'mask', revealType: 'swipe', x: 0, y: 0, w: 1, h: 1, color: '#111',
  path: [{ x: .45, y: .20 }, { x: .60, y: .20 }, { x: .60, y: .31 }, { x: .45, y: .31 }],
};
lesson.highlightRegions = [freeS];
lesson.animationSteps.splice(2, 0, {
  id: freeS.stepId, pageId: freeS.pageId, shapeIds: [freeS.imageShapeId],
  label: 'Paint B&W', animation: 'appear', duration: 100,
});

const horizontal = { points: [{ x: .1, y: .45 }, { x: .3, y: .45 }], radiusX: .015, radiusY: .022 };
assert.ok(getBrushGeometry(horizontal).outline);
assert.equal(getRevealingBrushPath(horizontal, 1), '');
assert.ok(getRevealingBrushPath(horizontal, .2).length > 0);
const existingBrush = { ...freeS, brush: horizontal };
assert.ok(hasBlockingBrushOverlap({ ...horizontal, points: [{ x: .5, y: 0 }, { x: .5, y: .8 }] }, [freeS]));
assert.ok(hasBlockingBrushOverlap({ ...horizontal, points: [{ x: .43, y: .25 }, { x: .436, y: .25 }] }, [freeS]), 'even a slight Free S overlap blocks');
assert.ok(!hasBlockingBrushOverlap(horizontal, [freeS]));
assert.ok(!hasBlockingBrushOverlap({ ...horizontal, points: [{ x: .1, y: .49 }, { x: .3, y: .49 }] }, [existingBrush]), 'allow a small edge overlap between strokes');
assert.ok(hasBlockingBrushOverlap({ ...horizontal, points: [{ x: .1, y: .48 }, { x: .3, y: .48 }] }, [existingBrush]), 'reject a deeper edge overlap');
assert.ok(hasBlockingBrushOverlap({ ...horizontal, points: [{ x: .2, y: .46 }], radiusX: .002, radiusY: .004 }, [existingBrush]), 'reject a thin stroke covered by a wider one');
assert.ok(!hasBlockingBrushOverlap({ ...horizontal, points: [{ x: .2, y: .7 }] }, [existingBrush]));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--incognito'],
  defaultViewport: { width: 1700, height: 1000 },
});
const base = process.env.VIDEO_TEST_URL || 'http://127.0.0.1:5173';
const surface = '[data-testid="brush-bw-surface"]';
const brushButton = '[data-tool="brushbw"]';
const queueButton = '[data-tool="queuebrush"]';
let saved;
let renderPayload;
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let confirmDelete = true;
  let deleteWarning = '';
  page.on('dialog', dialog => {
    if (dialog.message().startsWith('Delete this ')) {
      deleteWarning = dialog.message();
      void (confirmDelete ? dialog.accept() : dialog.dismiss());
    } else {
      void dialog.accept();
    }
  });
  await page.setRequestInterception(true);
  const toolbarChoices = new Set();
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('/snapshot') && renderPayload) {
      void request.respond({ contentType: 'application/json', body: JSON.stringify({ payload: renderPayload, audioDuration: 0 }) });
    } else if (pathname === '/__load-audio') {
      void request.respond({ contentType: 'audio/wav', body: narration });
    } else if (pathname === '/__toolbar-preferences') {
      if (request.method() === 'POST') {
        const { id, enabled } = JSON.parse(request.postData());
        if (enabled) toolbarChoices.add(id);
        else toolbarChoices.delete(id);
      }
      void request.respond({ contentType: 'application/json', body: JSON.stringify({ hiddenTools: [...toolbarChoices] }) });
    } else if (request.method() !== 'GET') {
      if (pathname === '/__save-canvas') saved = JSON.parse(request.postData()).data;
      void request.respond({ contentType: 'application/json', body: '{"success":true,"hiddenTools":[]}' });
    } else void request.continue();
  });
  const mount = async data => {
    await page.goto(`${base}/__intro-test`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(async fixture => (await import('/scripts/intro-test-harness.tsx')).mountLesson(fixture, true), data);
    await page.waitForFunction(() => window.__introEditor?.getIsReadonly());
  };
  const clickLock = label => page.evaluate(text => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === text).click(), label);
  const goTo = async (id, imageId) => {
    await page.evaluate(id => window.__introEditor.setCurrentPage(id), id);
    await page.waitForSelector(`[data-shape-id="${imageId}"] img`, { visible: true });
  };
  const point = (shape, x, y) => page.$eval(`[data-shape-id="${shape}"]`, (element, x, y) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.left + x * rect.width, y: rect.top + y * rect.height };
  }, x, y);
  const stroke = async (shape, from, to) => {
    await page.waitForSelector(surface);
    const a = await point(shape, ...from);
    const b = await point(shape, ...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 12 });
    await page.mouse.up();
  };
  const queueAt = async (region, shape) => {
    const { id, brush } = region;
    const middle = brush.points[Math.floor(brush.points.length / 2)];
    const { x, y } = middle;
    await page.waitForFunction((id, shape, x, y) => {
      const image = document.querySelector(`[data-shape-id="${shape}"]`);
      if (!image) return false;
      const rect = image.getBoundingClientRect();
      return document.elementFromPoint(rect.left + x * rect.width, rect.top + y * rect.height)?.getAttribute('data-brush-pending') === id;
    }, {}, id, shape, x, y);
    const position = await point(shape, x, y);
    await page.mouse.click(position.x, position.y);
  };
  const save = async () => {
    saved = undefined;
    await page.click('[data-tool="save"]');
    for (let attempt = 0; !saved && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(saved, 'fixture save completed');
    return saved;
  };
  const brushRegions = data => data.highlightRegions.filter(region => region.brush);
  const stepIds = data => data.animationSteps.filter(step => step.label === BRUSH_BW_LABEL).map(step => step.id);
  const waitCount = text => page.waitForFunction((selector, name) => document.querySelector(selector)?.textContent.trim() === name, {}, queueButton, `Queue strokes (${text})`);

  await mount(lesson);
  await clickLock('Locked');
  await page.waitForSelector('[data-shape-id="shape:red"] img', { visible: true });
  const toolbarSettings = 'button[title="Show/hide toolbar buttons"]';
  const optInToolbarControls = ['sceneguide', 'fitimage', 'resetzoom'];
  for (const id of optInToolbarControls) assert.equal(await page.$(`[data-tool="${id}"]`), null);
  await page.click(toolbarSettings);
  for (const id of optInToolbarControls) {
    await page.locator(`input[type="checkbox"][value="${id}"]:enabled:not(:checked)`).click();
  }
  await page.click(toolbarSettings);
  for (const id of optInToolbarControls) await page.waitForSelector(`[aria-label="Canvas toolbar"] [data-tool="${id}"]`);
  await page.waitForSelector('[data-tool="fitimage"]:disabled[title="Select an image to fit it to the guide"]');
  await page.click('[data-tool="brushhighlight"]');
  const brushControls = '[aria-label="Canvas toolbar"] [aria-label="Brush Highlight controls"]';
  for (const control of ['[aria-label="Brush size"]', '[data-tool="highlightcolors"]', '[aria-label="Stroke history"]']) {
    await page.waitForSelector(`${brushControls} ${control}`, { visible: true });
  }
  await page.waitForFunction(selector => {
    const controls = document.querySelector(selector);
    const toolbar = controls?.closest('[aria-label="Canvas toolbar"]');
    if (!toolbar || !controls) return false;
    const viewport = toolbar.getBoundingClientRect();
    const group = controls.getBoundingClientRect();
    return toolbar.scrollLeft > 0 && group.left >= viewport.left - 1 && group.right <= viewport.right + 1;
  }, {}, brushControls);
  const undo = '[aria-label="Undo stroke"]';
  const redo = '[aria-label="Redo stroke"]';
  await page.waitForSelector(`${undo}:disabled`);
  await page.waitForSelector(`${redo}:disabled`);
  const start = await point('shape:red', .12, .64);
  const end = await point('shape:red', .32, .64);
  const previewOpacity = await page.$eval(surface, (element, { start, end }) => {
    // Synthetic pointer events have no browser-owned capture. Simulate losing
    // the first contact without any terminal event, then starting a new one.
    element.setPointerCapture = () => {};
    const dispatch = (target, type, id, position, pointerType = 'pen') => target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: id, pointerType, isPrimary: pointerType === 'pen' || id === 10, button: 0,
      clientX: position.x, clientY: position.y,
    }));
    dispatch(element, 'pointerdown', 8, start);
    const opacity = getComputedStyle(document.querySelector('[data-testid="brush-tip"]').previousElementSibling).strokeOpacity;
    dispatch(element, 'pointerdown', 9, start);
    dispatch(element, 'pointerdown', 10, start, 'touch');
    dispatch(element, 'pointerdown', 11, start, 'touch');
    dispatch(element, 'lostpointercapture', 9, start);
    dispatch(document.body, 'pointerup', 9, end);
    dispatch(element, 'pointerdown', 12, start);
    dispatch(element, 'pointercancel', 12, start);
    return Number(opacity);
  }, { start, end });
  assert.ok(previewOpacity > 0 && previewOpacity < 1, 'the preview must let content show through while the stroke is in progress');
  await waitCount(1);
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent.includes('Stroke interrupted'));

  const drawLoop = async (tool, y) => {
    await page.click(`[data-tool="${tool}"]`);
    const [first, ...corners] = await Promise.all([[.12, y], [.30, y], [.30, y + .07], [.12, y + .07], [.12, y]]
      .map(([x, y]) => point('shape:red', x, y)));
    await page.mouse.move(first.x, first.y);
    await page.mouse.down();
    for (const corner of corners) await page.mouse.move(corner.x, corner.y, { steps: 5 });
    await page.mouse.up();
  };
  await drawLoop('onesecglow', .2);
  await drawLoop('paintbwnoblur', .42);
  const drawingTypes = data => data.highlightRegions.filter(region => region.id !== freeS.id)
    .map(region => region.noBlur ? 'no-blur' : region.type);
  const drawingLabels = ['Brush Highlight', '0.5 sec Glow', 'Paint B&W No Blur'];
  const checkDrawings = async expected => {
    const data = await save();
    assert.deepEqual(drawingTypes(data), expected);
    assert.ok(!data.animationSteps.some(step => drawingLabels.includes(step.label)), 'drawing and redo keep strokes in the queue');
  };
  await checkDrawings(['highlight', 'glow', 'no-blur']);
  for (const expected of [['highlight', 'glow'], ['highlight'], []]) {
    await page.click(`${undo}:enabled`);
    await checkDrawings(expected);
  }
  await page.waitForSelector(`${undo}:disabled`);
  for (const expected of [['highlight'], ['highlight', 'glow'], ['highlight', 'glow', 'no-blur']]) {
    await page.click(`${redo}:enabled`);
    await checkDrawings(expected);
  }
  await page.waitForSelector(`${redo}:disabled`);
  await page.click(brushButton);
  assert.equal(await page.$(undo), null);
  console.log('Brush preview opacity and toolbar Undo/Redo for all three drawing tools passed.');

  const strokeDrafts = (await save()).highlightRegions.filter(region => region.id !== freeS.id);
  await page.click(queueButton);
  const queueSequence = [2, 0, 1].map(index => strokeDrafts[index].id);
  for (const [index, id] of queueSequence.entries()) {
    const badge = `[data-queue-badge="${id}"]`;
    await page.waitForSelector(badge, { visible: true });
    await page.click(badge);
    await waitCount(queueSequence.length - index - 1);
  }
  const queuedDrawings = await save();
  const pageEnd = queuedDrawings.animationSteps.findLastIndex(step => step.pageId === 'page:one');
  const stepSequence = queueSequence.map(id => strokeDrafts.find(region => region.id === id).stepId);
  assert.deepEqual(queuedDrawings.animationSteps.slice(pageEnd - queueSequence.length, pageEnd + 1).map(step => step.id),
    [freeS.stepId, ...stepSequence], 'queue clicks set the order at the end of the current page');
  assert.equal(queuedDrawings.animationSteps[pageEnd + 1].pageId, 'page:two');
  const soundSwitch = 'input[role="switch"][name="soundEnabled"]';
  const noSwipeSwitch = 'input[role="switch"][name="noSwipe"]';
  const selectStroke = async id => {
    const target = `[data-queue-edit="${id}"]`;
    await page.$eval(target, path => path.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await page.waitForSelector(soundSwitch, { visible: true });
    return page.$eval(soundSwitch, control => control.checked);
  };
  await page.click('[data-tool="editbrush"]');
  for (const [index, region] of strokeDrafts.entries()) {
    assert.equal(await selectStroke(region.id), index > 0, 'each stroke type starts with its own sound default');
    await page.click(soundSwitch);
    if (index === 0) {
      assert.equal(await page.$eval(noSwipeSwitch, control => control.checked), false);
      for (const checked of [true, false, true]) {
        await page.click(noSwipeSwitch);
        assert.equal(await page.$eval(noSwipeSwitch, control => control.checked), checked);
      }
    } else {
      assert.equal(await page.$(noSwipeSwitch), null, 'No Swipe is specific to Brush Highlight');
    }
  }
  const syncLesson = await save();
  const drawn = syncLesson.highlightRegions.filter(region => region.id !== freeS.id);
  assert.deepEqual(drawn.map(region => region.soundEnabled), [true, false, false]);
  assert.deepEqual(drawn.map(region => region.noSwipe), [true, undefined, undefined]);
  const staticHighlightLesson = structuredClone(syncLesson);
  const movedMask = { ...drawn[2], id: 'moved-mask', stepId: 'moved-mask-step', pageId: 'page:two' };
  syncLesson.highlightRegions.push(movedMask);
  const arrow = { id: 'sync-arrow', stepId: 'sync-arrow-step', pageId: 'page:one', x: 700, y: 300, rotation: 0, keepDuration: 2 };
  syncLesson.pointerArrows = [arrow];
  syncLesson.animationSteps.push(
    { id: arrow.stepId, shapeIds: [], pageId: arrow.pageId, label: 'Pointer', action: 'enter', animation: 'appear', duration: 500 },
    { id: movedMask.stepId, shapeIds: [movedMask.imageShapeId], pageId: movedMask.pageId, label: 'Paint B&W No Blur', action: 'enter', animation: 'appear', duration: 500 },
  );
  await mount(syncLesson);
  await clickLock('Locked');
  await goTo('page:one', 'shape:red');
  await page.click('[data-tool="editbrush"]');
  for (const [index, region] of drawn.entries()) {
    assert.equal(await selectStroke(region.id), index === 0, 'sound overrides survive saving and reopening');
    if (index === 0) assert.equal(await page.$eval(noSwipeSwitch, control => control.checked), true, 'No Swipe survives saving and reopening');
  }
  await page.click('[data-tool="editbrush"]');
  console.log('Per-stroke sound defaults, edits, and saved overrides passed.');
  const scene = '[data-testid="lesson-scene"]';
  const dock = '[aria-label="Audio Sync timeline"]';
  const audioSync = '[data-tool="audiosync"]';
  const measureSync = () => page.evaluate(({ scene, dock, ids }) => {
    const stage = document.querySelector(scene).getBoundingClientRect();
    const image = document.querySelector('[data-shape-id="shape:red"] img').getBoundingClientRect();
    return { width: stage.width, height: stage.height, bottom: stage.bottom, dockTop: document.querySelector(dock)?.getBoundingClientRect().top,
      overlays: ids.map(([attribute, id]) => {
        const rect = document.querySelector(`[${attribute}="${id}"]`).getBoundingClientRect();
        return [(rect.x - image.x) / image.width, (rect.y - image.y) / image.height, rect.width / image.width, rect.height / image.height];
      }) };
  }, { scene, dock, ids: [...drawn.map(region => ['data-region-id', region.id]), ['data-pointer-arrow', arrow.id]] });
  const full = await measureSync();
  const originalCamera = await page.evaluate(({ scene }) => {
    const editor = window.__introEditor;
    const scale = Number(document.querySelector(scene).dataset.sceneScale);
    const camera = { x: -25, y: -15, z: 1.1 };
    editor.setCamera({ ...camera, z: camera.z * scale }, { force: true });
    return camera;
  }, { scene });
  await page.click(audioSync);
  await page.waitForFunction((scene, height) => document.querySelector(scene).getBoundingClientRect().height < height - 10, {}, scene, full.height);
  const fittedScene = await measureSync();
  assert.ok(Math.abs(fittedScene.width / fittedScene.height - 16 / 9) < .002);
  assert.ok(fittedScene.bottom <= fittedScene.dockTop + 1, 'the entire scene must fit above Audio Sync');
  for (let index = 0; index < full.overlays.length; index++) {
    for (let coordinate = 0; coordinate < 4; coordinate++) {
      assert.ok(Math.abs(full.overlays[index][coordinate] - fittedScene.overlays[index][coordinate]) < .003,
        `overlay ${index} must stay aligned with its image when the scene fits`);
    }
  }
  const card = id => `[data-audio-sync-card="${id}"] > button`;
  const outline = id => `[data-audio-sync-highlight="${id}"]`;
  for (const [index, coords] of [[.2, .64], [.2, .235], [.2, .455]].entries()) {
    const target = `[data-stroke-timeline-target="${drawn[index].id}"]`;
    await page.waitForSelector(target);
    const hit = await point('shape:red', ...coords);
    await page.mouse.click(hit.x, hit.y);
    await page.waitForSelector(`${card(drawn[index].stepId)}[aria-pressed="true"]`);
    assert.equal(await page.$eval(target, path => document.activeElement === path), true);
    assert.equal(await page.$eval(target, path => getComputedStyle(path).outlineStyle), 'none',
      'focus must not paint the browser outline across the normalized SVG');
  }
  const keyboardTarget = `[data-stroke-timeline-target="${drawn[0].id}"]`;
  await page.keyboard.press('Tab');
  await page.$eval(keyboardTarget, path => path.focus());
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${card(drawn[0].stepId)}[aria-pressed="true"]`);
  assert.equal(await page.$eval(keyboardTarget, path => getComputedStyle(path).strokeWidth), '2px',
    'keyboard focus stays visible on the stroke itself');
  await page.click(card(drawn[0].stepId));
  await page.waitForSelector(outline(drawn[0].id), { visible: true });
  await page.click(card(movedMask.stepId));
  await page.waitForSelector(outline(movedMask.id), { visible: true });
  assert.equal(await page.$(`${dock} [role="status"]`), null, 'use the image page if a saved mask points to an earlier page');
  await page.click(card('blue'));
  await page.waitForFunction(() => Math.abs(window.__introEditor.getCamera().x + 2000) < .1);
  await page.waitForSelector(outline('shape:blue'), { visible: true });
  await page.click(card('green'));
  await page.waitForFunction(() => [...document.querySelectorAll('[role="status"]')].some(status => status.textContent.includes('This element is on Page 3.')));
  assert.match(await page.$eval(`${dock} [role="status"]`, status => status.textContent), /Viewing Page 2/);
  assert.equal(await page.evaluate(() => window.__introEditor.getCurrentPageId()), 'page:one');
  const goToPage = `${dock} [role="status"] + button`;
  assert.equal(await page.$eval(goToPage, button => button.textContent.trim()), 'Go to Page 3');
  await page.click(goToPage);
  await page.waitForSelector(outline('shape:green'), { visible: true });
  await page.waitForSelector(`${card('green')}[aria-pressed="true"]`);
  const savedDuringSync = await save();
  assert.equal(savedDuringSync.editingPageId, 'page:one');
  assert.ok(Math.abs(savedDuringSync.camera.x - originalCamera.x) < .001 && Math.abs(savedDuringSync.camera.y - originalCamera.y) < .001);
  assert.ok(Math.abs(savedDuringSync.camera.z - originalCamera.z) < .001);
  await page.click(audioSync);
  await page.waitForSelector(dock, { hidden: true });
  await page.waitForFunction((scene, expected) => {
    const editor = window.__introEditor;
    const camera = editor.getCamera();
    return editor.getCurrentPageId() === 'page:one' && Math.abs(camera.x - expected.x) < .001 && Math.abs(camera.y - expected.y) < .001 &&
      Math.abs(camera.z / Number(document.querySelector(scene).dataset.sceneScale) - expected.z) < .001;
  }, {}, scene, originalCamera);
  assert.equal(await page.$('[data-audio-sync-highlight]'), null);
  console.log('Audio Sync fits the full scene with aligned drawings, previews cards across guides and pages, and restores the editing view.');

  const pageSteps = savedDuringSync.animationSteps.filter(step => step.pageId === 'page:one').map(step => step.id);
  const movedCardId = pageSteps.at(-1);
  const otherSteps = savedDuringSync.animationSteps.filter(step => step.pageId !== 'page:one');
  const moveButton = '[aria-label="Move card position"]';
  const moveMenu = '[aria-label="Move card within page"]';
  const pageNumberInput = `${moveMenu} [aria-label="Page card number"]`;
  const pageModeInput = `${moveMenu} [aria-label="Move relative to page card"]`;
  const confirmMove = `${moveMenu} button[type="submit"]`;
  const audioCard = id => `[data-audio-sync-card="${id}"]`;
  const mainCard = id => `[data-timeline-step="${id}"]`;
  const openMoveMenu = async cardSelector => {
    const button = `${cardSelector} ${moveButton}`;
    await page.waitForSelector(button, { visible: true });
    await page.click(button);
    await page.waitForSelector(moveMenu, { visible: true });
  };
  await page.click(audioSync);
  await page.waitForSelector(dock);
  await openMoveMenu(audioCard(movedCardId));
  assert.equal(await page.$eval(pageNumberInput, input => Number(input.max)), pageSteps.length);
  await page.locator(pageNumberInput).fill(String(pageSteps.length + 1));
  await page.waitForSelector(`${confirmMove}:disabled`);
  await page.click(`${moveMenu} button:first-of-type`);
  await page.waitForSelector(moveMenu, { hidden: true });
  const firstOnPage = [movedCardId, ...pageSteps.filter(id => id !== movedCardId)];
  const afterAudioMove = await save();
  assert.deepEqual(afterAudioMove.animationSteps.filter(step => step.pageId === 'page:one').map(step => step.id), firstOnPage);
  assert.deepEqual(afterAudioMove.animationSteps.filter(step => step.pageId !== 'page:one'), otherSteps);
  assert.deepEqual(afterAudioMove.globalAudioDurations, savedDuringSync.globalAudioDurations);
  await openMoveMenu(audioCard(movedCardId));
  await page.locator(pageNumberInput).fill('2');
  await page.click(confirmMove);
  await page.waitForSelector(moveMenu, { hidden: true });
  await page.click('[data-tool="maintimeline"]');
  await page.waitForSelector(mainCard(movedCardId));
  const mainOrder = () => page.$$eval('[data-timeline-step]', cards => cards.map(card => card.dataset.timelineStep));
  assert.deepEqual(await mainOrder(), [firstOnPage[1], movedCardId, ...firstOnPage.slice(2)]);
  await openMoveMenu(mainCard(movedCardId));
  await page.select(pageModeInput, 'before');
  await page.locator(pageNumberInput).fill('1');
  await page.click(confirmMove);
  await page.waitForSelector(moveMenu, { hidden: true });
  assert.deepEqual(await mainOrder(), firstOnPage);
  await openMoveMenu(mainCard(movedCardId));
  await page.click(`${moveMenu} button:nth-of-type(2)`);
  await page.click(audioSync);
  await page.waitForSelector(audioCard(movedCardId));
  const pageOrderInAudioSync = await page.$$eval('[data-audio-sync-card]', (cards, pageSteps) =>
    cards.map(card => card.dataset.audioSyncCard).filter(id => pageSteps.includes(id)), pageSteps);
  assert.deepEqual(pageOrderInAudioSync, pageSteps, 'moves in Main Timeline must also appear in Audio Sync');
  console.log('Same-page timeline moves, shared card order, and preserved audio settings passed.');

  const deleteButton = '[aria-label="Delete stroke"]';
  confirmDelete = false;
  await page.click(`${audioCard(drawn[0].stepId)} ${deleteButton}`);
  assert.match(deleteWarning, /Brush Highlight.*canvas and both timelines/);
  assert.ok((await save()).highlightRegions.some(region => region.id === drawn[0].id), 'cancel keeps the stroke');
  confirmDelete = true;
  await page.click(`${audioCard(drawn[0].stepId)} ${deleteButton}`);
  await page.waitForSelector(audioCard(drawn[0].stepId), { hidden: true });
  await page.click('[data-tool="maintimeline"]');
  await page.waitForSelector(mainCard(drawn[1].stepId));
  assert.equal(await page.$(mainCard(drawn[0].stepId)), null);
  await page.click(`${mainCard(drawn[1].stepId)} ${deleteButton}`);
  await page.waitForSelector(mainCard(drawn[1].stepId), { hidden: true });
  await page.click(audioSync);
  await page.waitForSelector(audioCard(drawn[2].stepId));
  assert.equal(await page.$(audioCard(drawn[1].stepId)), null);
  const afterDeletion = await save();
  for (const deleted of drawn.slice(0, 2)) {
    assert.ok(!afterDeletion.animationSteps.some(step => step.id === deleted.stepId));
    assert.ok(!afterDeletion.highlightRegions.some(region => region.id === deleted.id));
  }
  assert.ok(await page.$('[data-shape-id="shape:red"] img'), 'the original image is preserved');
  console.log('Confirmed deletion from both timelines, cancellation, and preservation of the source image passed.');

  await mount(lesson);
  await page.waitForSelector('[data-intro-logo] [aria-label="The Revision League"]');
  await clickLock('Locked');
  await page.waitForSelector('[data-shape-id="shape:red"] img', { visible: true });
  await page.waitForSelector('.tlui-main-toolbar', { visible: true });
  assert.equal(await page.$$eval('.tlui-main-toolbar button', buttons => buttons.filter(button => button.getClientRects().length > 0).length), 3);
  assert.equal(await page.$('.tlui-navigation-panel'), null);
  await page.click(brushButton);
  await page.click('[data-tool="paintbwfrees"]');
  await page.waitForSelector(`${brushButton}[aria-pressed="false"]`);
  await page.click(brushButton);
  assert.equal(await page.$eval('[data-tool="paintbwfrees"]', button => button.getAttribute('aria-pressed')), 'false');
  const toolbar = '[aria-label="Canvas toolbar"]';
  const leftArrow = '[aria-label="Scroll toolbar left"]';
  const rightArrow = '[aria-label="Scroll toolbar right"]';
  await page.$eval(toolbar, element => { element.scrollLeft = 0; });
  await page.waitForSelector(`${leftArrow}:disabled`);
  await page.waitForSelector(`${rightArrow}:enabled`);
  const pen = await page.createCDPSession();
  const tapArrow = async selector => {
    const { x, y } = await page.$eval(selector, element => {
      const bounds = element.getBoundingClientRect();
      return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    });
    for (const type of ['mousePressed', 'mouseReleased']) {
      await pen.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, pointerType: 'pen' });
    }
  };
  await tapArrow(rightArrow);
  await page.waitForFunction(selector => document.querySelector(selector)?.scrollLeft > 20, {}, toolbar);
  await page.waitForSelector(`${leftArrow}:enabled`);
  await tapArrow(leftArrow);
  await page.waitForSelector(`${leftArrow}:disabled`);
  await pen.detach();
  const trackBounds = await page.$eval(toolbar, element => {
    const bounds = element.getBoundingClientRect();
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  });
  await page.mouse.move(trackBounds.x, trackBounds.y);
  await page.mouse.wheel({ deltaX: 100 });
  await page.waitForFunction(selector => document.querySelector(selector)?.scrollLeft > 20, {}, toolbar);
  await page.$eval(toolbar, element => { element.scrollLeft = element.scrollWidth; });
  await page.waitForSelector(`${rightArrow}:disabled`);
  assert.equal(await page.$eval(brushButton, button => button.getAttribute('aria-pressed')), 'true');
  console.log('Pinned toolbar arrows, pen taps, native scrolling, and active brush retention passed.');
  const fittedZoom = await page.evaluate(() => window.__introEditor.getZoomLevel());
  const pivot = await point('shape:red', .22, .40);
  const wheel = deltaY => page.$eval(surface, (element, { x, y, deltaY }) => {
    element.dispatchEvent(new WheelEvent('wheel', {
      clientX: x, clientY: y, deltaY, ctrlKey: true, bubbles: true, cancelable: true,
    }));
  }, { ...pivot, deltaY });
  const zoomedIn = zoom => page.waitForFunction(baseline => window.__introEditor.getZoomLevel() > baseline, {}, zoom);
  const viewGuide = async () => {
    await page.click('[data-tool="viewguide"]');
    await page.waitForFunction(zoom => Math.abs(window.__introEditor.getZoomLevel() - zoom) < .0001, {}, fittedZoom);
    assert.equal(await page.$eval(brushButton, button => button.getAttribute('aria-pressed')), 'true');
  };
  await wheel(-100);
  await zoomedIn(fittedZoom);
  const picker = '[aria-label="Brush size"]';
  const custom = '[aria-label="Custom size in pixels"]';
  await page.waitForSelector(picker, { visible: true });
  assert.deepEqual(await page.$$eval(`${picker} button`, buttons => buttons.map(button => button.textContent.trim())),
    ['15', '20', '25', '30', '35', '40', '45', 'C']);
  await page.click(`${picker} [aria-label="Custom brush size"]`);
  await page.locator(custom).fill('48');
  await page.keyboard.press('Enter');
  await page.waitForSelector(custom, { hidden: true });
  await stroke('shape:red', [.12, .40], [.32, .40]);
  await waitCount(1);
  const newMask = '[data-region-id]:not([data-region-id="existing-free-s"])';
  const maskWidth = () => page.$eval(newMask, mask => mask.getBoundingClientRect().width);
  const zoomedMaskWidth = await maskWidth();
  await viewGuide();
  await page.waitForFunction((selector, width) => document.querySelector(selector)?.getBoundingClientRect().width < width, {}, newMask, zoomedMaskWidth);
  const client = await page.createCDPSession();
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  const finger = (id, offset) => ({ id, x: pivot.x + offset, y: pivot.y });
  const touch = (type, touchPoints) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
  await touch('touchStart', [finger(1, -40)]);
  await touch('touchStart', [finger(1, -40), finger(2, 40)]);
  await touch('touchMove', [finger(1, -75), finger(2, 75)]);
  await zoomedIn(fittedZoom);
  const expandedZoom = await page.evaluate(() => window.__introEditor.getZoomLevel());
  await touch('touchMove', [finger(1, -55), finger(2, 55)]);
  await page.waitForFunction(zoom => window.__introEditor.getZoomLevel() < zoom, {}, expandedZoom);
  await touch('touchEnd', []);
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await client.detach();
  await waitCount(1);
  await viewGuide();
  console.log('Trackpad zoom, two-finger pinch, and View Guide with the brush still active passed.');
  await page.mouse.move(pivot.x, pivot.y);
  await page.waitForSelector('[data-testid="brush-tip"][visibility="visible"]');
  const tipMatchesSize = size => page.waitForFunction(expected => {
    const tip = document.querySelector('[data-testid="brush-tip"]');
    const zoom = window.__introEditor.getZoomLevel();
    return tip && Math.abs(Number(tip.getAttribute('r')) * 2 / zoom - expected) < .01;
  }, {}, size);
  await tipMatchesSize(48);
  await page.locator(`${picker} button::-p-text(25)`).click();
  await page.waitForFunction(selector => document.querySelector(`${selector} button[aria-pressed="true"]`)?.textContent.trim() === '25', {}, picker);
  await tipMatchesSize(25);
  await stroke('shape:red', [.12, .4375], [.32, .4375]);
  await waitCount(2);
  assert.equal(await page.$('[data-tool="editbrush"]'), null);
  await page.keyboard.down('Control');
  await page.keyboard.press('z');
  await page.keyboard.up('Control');
  await waitCount(1);
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await page.keyboard.press('Z');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  await waitCount(2);
  await stroke('shape:red', [.20, .38], [.20, .46]);
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent.includes('overlaps'));
  await page.click('[role="alert"] button');
  await stroke('shape:red', [.40, .25], [.68, .25]);
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent.includes('overlaps'));
  await waitCount(2);
  await goTo('page:two', 'shape:green');
  await stroke('shape:green', [.12, .45], [.32, .45]);
  await waitCount(3);
  const drafts = await save();
  assert.equal(brushRegions(drafts).length, 3);
  assert.deepEqual(stepIds(drafts), []);
  assert.ok(brushRegions(drafts)[0].brush.radiusX > brushRegions(drafts)[1].brush.radiusX);
  const [lower, upper] = brushRegions(drafts).map(region => region.brush);
  assert.ok(Math.abs(lower.points[0].y - upper.points[0].y) < lower.radiusY + upper.radiusY, 'the accepted strokes really overlap');
  assert.ok(Math.abs(brushRegions(drafts)[0].brush.points[0].x - .12) < .015);
  assert.ok(Math.abs(brushRegions(drafts)[0].brush.points[0].y - .40) < .015);
  assert.match(videoPreflight(drafts).join(' '), /Add every Brush B&W stroke/);
  console.log('Drawing, brush sizes, both overlap rules, draft saving, and server preflight passed.');

  await mount(drafts);
  await page.$eval('[data-testid="fixture-present"]', button => button.click());
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent.includes('Add every Brush B&W'));
  assert.equal(await page.evaluate(() => document.fullscreenElement), null);
  await page.click('aside[role="alert"] > button');
  await page.click('[data-tool="playback"]');
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent.includes('Add every Brush B&W'));
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('presenting-mode')), false);
  await page.click('aside[role="alert"] > button');
  await page.click('[data-tool="video"]');
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent.includes('Add every Brush B&W'));
  assert.equal(await page.$('[role="dialog"]'), null);
  const reportedPages = await page.$$eval('[role="alert"] button', buttons => buttons.map(b => b.textContent));
  assert.ok(reportedPages.includes('Page 2 · 2') && reportedPages.includes('Page 3 · 1'), reportedPages.join(', '));
  await page.locator('aside[role="alert"] button').filter(button => button.textContent?.trim() === 'Page 2 · 2').click();
  await page.waitForSelector(`${queueButton}[aria-pressed="true"]`);
  await page.waitForSelector('[data-brush-pending]', { visible: true });
  assert.equal((await page.$$('[data-brush-pending]')).length, 2);
  const [a, b, c] = brushRegions(drafts);
  await queueAt(b, 'shape:red');
  await waitCount(2);
  await queueAt(a, 'shape:red');
  await waitCount(1);
  await page.locator('aside[role="alert"] button').filter(button => button.textContent?.trim() === 'Page 3 · 1').click();
  await page.waitForSelector('[data-shape-id="shape:green"] img', { visible: true });
  const greenImage = () => page.evaluate(() => {
    const editor = window.__introEditor;
    const { x, y, props: { w, h } } = editor.getShape('shape:green');
    return { x, y, w, h, selected: editor.getSelectedShapeIds() };
  });
  const originalGreen = await greenImage();
  const queuePen = await page.createCDPSession();
  const missStroke = async () => {
    const start = await point('shape:green', .63, .7);
    const end = await point('shape:green', .78, .8);
    for (const destination of [start, end]) {
      await queuePen.send('Input.dispatchMouseEvent', { ...start, type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen' });
      if (destination === end) await queuePen.send('Input.dispatchMouseEvent', { ...end, type: 'mouseMoved', buttons: 1, pointerType: 'pen' });
      await queuePen.send('Input.dispatchMouseEvent', { ...destination, type: 'mouseReleased', button: 'left', clickCount: 1, pointerType: 'pen' });
    }
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    assert.deepEqual(await greenImage(), originalGreen, 'Queue mode must prevent selecting or dragging the image');
  };
  await missStroke();
  await waitCount(1);
  await queueAt(c, 'shape:green');
  await waitCount(0);
  await missStroke();
  await queuePen.detach();
  const queued = await save();
  assert.deepEqual(stepIds(queued), [b.stepId, a.stepId, c.stepId]);
  assert.equal(queued.animationSteps[queued.animationSteps.findIndex(step => step.id === b.stepId) - 1].id, freeS.stepId);
  assert.deepEqual(videoPreflight(queued), []);
  const queueUndo = '[aria-label="Undo queued stroke"]';
  await page.click(queueUndo);
  await waitCount(1);
  await page.waitForSelector(`[data-brush-pending="${c.id}"]`);
  await page.click(queueUndo);
  await waitCount(2);
  const undone = await save();
  assert.deepEqual(undone.animationSteps, queued.animationSteps.filter(step => step.id !== a.stepId && step.id !== c.stepId));
  assert.deepEqual(undone.highlightRegions, queued.highlightRegions);
  assert.deepEqual(undone.globalAudioDurations, queued.globalAudioDurations);
  await goTo('page:one', 'shape:red');
  await queueAt(a, 'shape:red');
  await goTo('page:two', 'shape:green');
  await queueAt(c, 'shape:green');
  await waitCount(0);
  assert.deepEqual(stepIds(await save()), [b.stepId, a.stepId, c.stepId]);
  console.log('Repeated queue undo restored pending strokes across pages and preserved other cards and audio settings.');

  await page.click(queueButton);
  await page.evaluate(() => {
    const editor = window.__introEditor;
    const image = editor.getShape('shape:green');
    editor.updateShape({ id: image.id, type: 'image', x: image.x + 198, y: image.y - 144 });
  });
  const greenPoint = await point('shape:green', .6, .6);
  await page.mouse.click(greenPoint.x, greenPoint.y);
  await page.waitForSelector('[aria-label="Fit image to Guide 1"]', { visible: true });
  await page.click('[aria-label="Fit image to Guide 1"]');
  assert.deepEqual(await greenImage(), { ...originalGreen, selected: ['shape:green'] });
  const afterImageFit = await save();
  assert.deepEqual(afterImageFit.animationSteps, queued.animationSteps);
  assert.deepEqual(afterImageFit.highlightRegions, queued.highlightRegions);
  assert.deepEqual(afterImageFit.globalAudioDurations, queued.globalAudioDurations);
  console.log('Queue mode rejected pen taps and drags on the image, and Fit Image preserved its strokes and timeline.');

  await goTo('page:one', 'shape:red');
  await page.click('[data-tool="editbrush"]');
  await page.waitForFunction(id => document.querySelector(`[data-brush-edit="${id}"]`), {}, b.id);
  const deletePoint = await point('shape:red', .22, .4375);
  await page.mouse.click(deletePoint.x, deletePoint.y);
  await page.waitForSelector(`[data-region-id="${b.id}"]`, { hidden: true });
  assert.ok(await page.$('[data-shape-id="shape:red"]'));
  await page.click('[data-tool="audiosync"]');
  await page.waitForFunction(dock => document.querySelector(dock)?.textContent.includes('Brush B&W'), {}, dock);
  const remaining = await save();
  assert.deepEqual(stepIds(remaining), [a.stepId, c.stepId]);
  assert.deepEqual(brushRegions(remaining).map(region => region.id), [a.id, c.id]);
  console.log('Draft reload, cross-page review, Present/Play/Export guards, queue order, and deletion passed.');

  renderPayload = structuredClone({ ...payload, lesson: queued });
  renderPayload.lesson.excludedPages = Object.values(remaining.snapshot.document.store).filter(record => record.typeName === 'page' && record.id !== 'page:one').map(record => record.id);
  const compiled = compileVideoTimeline(renderPayload.lesson, 0, .1);
  const event = compiled.events.find(event => event.step.id === a.stepId);
  const firstSwipe = compiled.events.find(event => event.step.id === b.stepId);
  await page.setViewport({ width: 1920, height: 1080 });
  await page.goto(`${base}/__video-render?job=brush-test`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lessonVideo || window.__lessonVideoError);
  assert.equal(await page.evaluate(() => window.__lessonVideoError), undefined);
  async function frame(at) {
    await page.evaluate(frame => window.__lessonVideo.seekFrame(frame), at);
    return page.screenshot({ type: 'png' });
  }
  function pixel(png, x, y) {
    return [...execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', `crop=2:2:${x}:${y},scale=1:1`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: png })];
  }
  const before = await frame(0);
  const frosted = pixel(before, 384, 432);
  assert.ok(Math.max(...frosted) - Math.min(...frosted) < 12, `brush pixel must be grayscale: ${frosted}`);
  const untouched = pixel(before, 730, 432);
  assert.ok(untouched[0] > untouched[1] * 3, `outside the brush stays red: ${untouched}`);
  await frame(Math.ceil((firstSwipe.start + .8) * 30));
  assert.equal(await page.$(`[data-overlay-step="${b.stepId}"]`), null, 'first brush has revealed');
  assert.ok(await page.$(`[data-overlay-step="${a.stepId}"]`), 'overlapping brush stays frosted until its own step');
  const after = pixel(await frame(Math.ceil((event.start + .8) * 30)), 384, 432);
  assert.ok(after[0] > after[1] * 3, `revealed brush pixel returns to red: ${after}`);
  const rewind = pixel(await frame(0), 384, 432);
  assert.deepEqual(rewind, frosted);
  assert.deepEqual(errors, []);
  console.log('Export renderer pixels passed: frosted brush clip, untouched image, swipe reveal, and backward seek.');

  renderPayload = { ...payload, lesson: staticHighlightLesson };
  const staticTimeline = compileVideoTimeline(staticHighlightLesson, 0, payload.options.tailSeconds);
  const staticStart = staticTimeline.events.find(event => event.step.id === drawn[0].stepId).start;
  const firstStaticFrame = Math.ceil(staticStart * 30);
  await page.goto(`${base}/__video-render?job=no-swipe-test`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__lessonVideo || window.__lessonVideoError);
  assert.equal(await page.evaluate(() => window.__lessonVideoError), undefined);
  const staticPath = `[data-overlay-step="${drawn[0].stepId}"] path`;
  const seek = at => page.evaluate(at => window.__lessonVideo.seekFrame(at), at);
  await seek(firstStaticFrame - 1);
  assert.equal(await page.$(staticPath), null, 'static highlight is hidden before its cue');
  await seek(firstStaticFrame);
  assert.equal(await page.$eval(staticPath, path => path.getAttribute('d')), getBrushGeometry(drawn[0].brush).outline);
  await seek(firstStaticFrame + 2);
  assert.equal(await page.$eval(staticPath, path => path.getAttribute('d')), getBrushGeometry(drawn[0].brush).outline);
  await seek(firstStaticFrame - 1);
  assert.equal(await page.$(staticPath), null, 'rewinding hides the static highlight');
  console.log('No Swipe shows the complete stroke from its first video frame and respects rewind.');

  const imageStep = staticHighlightLesson.animationSteps.find(step => step.id === 'red');
  const highlightStep = staticHighlightLesson.animationSteps.find(step => step.id === drawn[0].stepId);
  await mount({ ...staticHighlightLesson, includeIntro: false, roughMode: false, globalAudioDurations: {},
    highlightRegions: [drawn[0]], animationSteps: [{ ...imageStep, animation: 'appear' }, highlightStep] });
  const livePath = `[data-region-id="${drawn[0].id}"] path`;
  await page.click('[data-tool="nextstep"]');
  await page.waitForSelector('[data-shape-id="shape:red"] img', { visible: true });
  assert.equal(await page.$(livePath), null, 'the static stroke waits for its own manual step');
  await page.click('[data-tool="nextstep"]');
  await page.waitForSelector(livePath);
  assert.equal(await page.$eval(livePath, path => path.getAttribute('d')), getBrushGeometry(drawn[0].brush).outline);
  await page.click('[data-tool="previousstep"]');
  await page.waitForSelector(livePath, { hidden: true });
  console.log('No Swipe shows the complete stroke on manual reveal and hides it on rewind.');

  await mount(lesson);
  await clickLock('Locked');
  await goTo('page:two', 'shape:green');
  await page.evaluate(() => {
    const ed = window.__introEditor;
    ed.createShapes(['first', 'second'].map((name, index) => ({
      id: `shape:autofit-${name}`, type: 'image', x: 30 + index, y: 40,
      props: { assetId: 'asset:green', w: 160, h: 100 },
    })));
  });
  await page.waitForFunction(() => {
    const ed = window.__introEditor;
    const first = ed.getShape('shape:autofit-first');
    const second = ed.getShape('shape:autofit-second');
    return first?.props.w === 1600 && second?.props.w === 1600
      && first.x >= 1600 && second.x >= first.x + 1600 && ed.getShape('shape:green').x === 0
      && document.querySelector('[data-tool="sceneguide"]')?.value === '2';
  });
  const fitted = await save();
  const imageSteps = fitted.animationSteps.filter(step => step.shapeIds.some(id => id.startsWith('shape:autofit-')));
  assert.equal(imageSteps.length, 2);
  assert.ok(imageSteps.every(step => step.cameraPosition.x < 0 && step.cameraPosition.z === 1));
  console.log('Automatic image fit passed: occupied guide preserved, one fresh guide per image, and separate timeline cameras.');

  const fittedGuide = await page.evaluate(() => {
    const editor = window.__introEditor;
    const camera = editor.getCamera();
    const guide = document.querySelector('[data-tool="sceneguide"]').value;
    editor.setCamera({ x: camera.x + 220, y: camera.y - 130, z: camera.z * 1.5 }, { force: true });
    return { pageId: editor.getCurrentPageId(), camera, guide };
  });
  await page.click('[aria-label="Reset zoom"]');
  await page.waitForFunction(expected => {
    const editor = window.__introEditor;
    const { x, y, z } = editor.getCamera();
    return editor.getCurrentPageId() === expected.pageId
      && document.querySelector('[data-tool="sceneguide"]').value === expected.guide
      && Math.abs(x - expected.camera.x) < .001 && Math.abs(y - expected.camera.y) < .001
      && Math.abs(z - expected.camera.z) < .001;
  }, {}, fittedGuide);
  console.log('Reset Zoom restored the fitted zoom and position on the active guide.');

  const longLesson = structuredClone(lesson);
  const extraSteps = Array.from({ length: 30 }, (_, index) => ({
    id: `scroll-test-${index}`, pageId: 'page:one', shapeIds: ['shape:red'],
    label: `Scroll test ${index + 1}`, animation: 'appear', action: 'enter', duration: 100,
  }));
  longLesson.animationSteps.push(...extraSteps);
  await mount(longLesson);
  await clickLock('Locked');
  await goTo('page:one', 'shape:red');
  const penDrag = await page.createCDPSession();
  const dragScrollbar = async (label, horizontal) => {
    const scrollbar = `[role="scrollbar"][aria-label="${label}"]`;
    await page.waitForSelector(`${scrollbar}[aria-valuenow="0"]`, { visible: true });
    const { x, y, endX, endY } = await page.$eval(scrollbar, (element, horizontal) => {
      const track = element.getBoundingClientRect();
      const thumb = element.querySelector('[data-scrollbar-thumb]').getBoundingClientRect();
      const x = thumb.x + thumb.width / 2;
      const y = thumb.y + thumb.height / 2;
      return { x, y, endX: horizontal ? track.right + 10 : x, endY: horizontal ? y : track.bottom + 10 };
    }, horizontal);
    await penDrag.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen' });
    await penDrag.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: endX, y: endY, buttons: 1, pointerType: 'pen' });
    await penDrag.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: endX, y: endY, button: 'left', clickCount: 1, pointerType: 'pen' });
    await page.waitForFunction(selector => {
      const bar = document.querySelector(selector);
      const content = document.getElementById(bar.getAttribute('aria-controls'));
      return Number(bar.getAttribute('aria-valuenow')) === Number(bar.getAttribute('aria-valuemax'))
        && (bar.getAttribute('aria-orientation') === 'horizontal' ? content.scrollLeft : content.scrollTop) > 0;
    }, {}, scrollbar);
    return scrollbar;
  };
  const settings = 'button[title="Show/hide toolbar buttons"]';
  await page.click(settings);
  await dragScrollbar('Scroll Toolbar Settings', false);
  await page.click(settings);
  await page.evaluate(() => {
    const editor = window.__introEditor;
    editor.run(() => {
      for (let index = 0; index < 20; index++) editor.createPage({ name: `Scroll page ${index + 1}` });
    });
  });
  const pagesButton = 'button[aria-controls="lesson-pages"]';
  await page.click(pagesButton);
  await dragScrollbar('Scroll Pages', false);
  assert.equal(await page.evaluate(() => window.__introEditor.getCurrentPageId()), 'page:one');
  await page.click(pagesButton);
  await page.click('[data-tool="maintimeline"]');
  const scrollbar = await dragScrollbar('Scroll Main Timeline', true);
  await page.waitForSelector(mainCard(extraSteps.at(-1).id));
  await page.keyboard.press('Home');
  await page.waitForSelector(`${scrollbar}[aria-valuenow="0"]`);
  await page.click(audioSync);
  await dragScrollbar('Scroll Audio Sync', true);
  await page.click(audioSync);
  const initialScrollOrder = longLesson.animationSteps.filter(step => step.id.startsWith('scroll-test-')).map(step => step.id);
  const savedScrollOrder = (await save()).animationSteps.filter(step => step.id.startsWith('scroll-test-')).map(step => step.id);
  assert.deepEqual(savedScrollOrder, initialScrollOrder, 'pen scrolling must leave timeline order intact');
  await penDrag.detach();
  console.log('Pen scrollbars passed for Pages, both timelines, and Toolbar Settings.');
} finally {
  await browser.close();
}

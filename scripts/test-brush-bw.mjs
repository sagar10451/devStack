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
  args: ['--autoplay-policy=no-user-gesture-required'],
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
  page.on('dialog', dialog => void dialog.accept());
  await page.setRequestInterception(true);
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('/snapshot') && renderPayload) {
      void request.respond({ contentType: 'application/json', body: JSON.stringify({ payload: renderPayload, audioDuration: 0 }) });
    } else if (pathname === '/__load-audio') {
      void request.respond({ contentType: 'audio/wav', body: narration });
    } else if (request.method() !== 'GET' || pathname === '/__toolbar-preferences') {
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
  const setBrushSize = value => page.$eval('[aria-label="Brush size"]', (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);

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
  await setBrushSize(48);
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
  const largeTip = Number(await page.$eval('[data-testid="brush-tip"]', tip => tip.getAttribute('r')));
  await setBrushSize(24);
  await page.waitForFunction(radius => Number(document.querySelector('[data-testid="brush-tip"]')?.getAttribute('r')) < radius, {}, largeTip);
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
  await page.click('[role="alert"] button:first-of-type');
  await page.waitForSelector('[data-brush-pending][role="button"]', { visible: true });
  assert.equal((await page.$$('[data-brush-pending]')).length, 2);
  const [a, b, c] = brushRegions(drafts);
  await queueAt(b, 'shape:red');
  await waitCount(2);
  await queueAt(a, 'shape:red');
  await waitCount(1);
  await page.click('[role="alert"] div button');
  await page.waitForSelector('[data-shape-id="shape:green"] img', { visible: true });
  await queueAt(c, 'shape:green');
  await waitCount(0);
  const queued = await save();
  assert.deepEqual(stepIds(queued), [b.stepId, a.stepId, c.stepId]);
  assert.equal(queued.animationSteps[queued.animationSteps.findIndex(step => step.id === b.stepId) - 1].id, freeS.stepId);
  assert.deepEqual(videoPreflight(queued), []);

  await goTo('page:one', 'shape:red');
  await page.click('[data-tool="editbrush"]');
  await page.waitForFunction(id => document.querySelector(`[data-brush-edit="${id}"]`), {}, b.id);
  const deletePoint = await point('shape:red', .22, .4375);
  await page.mouse.click(deletePoint.x, deletePoint.y);
  await page.waitForSelector(`[data-region-id="${b.id}"]`, { hidden: true });
  assert.ok(await page.$('[data-shape-id="shape:red"]'));
  await page.click('[data-tool="audiosync"]');
  await page.waitForFunction(() => document.querySelector('.hide-tldraw-toolbar')?.parentElement?.parentElement?.textContent.includes('Brush B&W'));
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
} finally {
  await browser.close();
}

import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { getBrushGeometry } from '../src/canvas/brushMask.ts';
import { computeTimedEntries } from '../src/canvas/audioTimingUtils.ts';

const base = process.env.VIDEO_TEST_URL || 'http://127.0.0.1:5173';
const directory = await mkdtemp(join(tmpdir(), 'devstack-intro-test-'));
const fixture = join(directory, 'lesson.json');
execFileSync(process.execPath, ['scripts/create-video-fixture.mjs', fixture], { stdio: 'inherit' });
const payload = JSON.parse(await readFile(fixture, 'utf8'));
payload.lesson.includeIntro = true;
const narration = join(directory, 'narration.wav');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12:sample_rate=48000', narration]);
const narrationBytes = await readFile(narration);
payload.lesson.globalAudioFile = 'intro-test.wav';
const firstImageCamera = { x: -42, y: -20, z: 1.08 };
Object.assign(payload.lesson.animationSteps.find(step => step.id === 'red'), { animation: 'appear', cameraPosition: firstImageCamera });
const firstHighlightId = 'intro-test-first-highlight';
payload.lesson.animationSteps.splice(payload.lesson.animationSteps.findIndex(step => step.id === 'red') + 1, 0, {
  id: firstHighlightId, label: 'Brush Highlight', pageId: 'page:one', shapeIds: ['shape:red'], action: 'enter', animation: 'appear', duration: 100,
  cameraPosition: { ...firstImageCamera, y: firstImageCamera.y + 14 },
});
payload.lesson.highlightRegions = [...(payload.lesson.highlightRegions ?? []), {
  id: firstHighlightId, stepId: firstHighlightId, type: 'highlight', pageId: 'page:one', imageShapeId: 'shape:red', color: '#ffeb00',
  x: 0, y: 0, w: 1, h: 1, soundEnabled: true, noSwipe: true, path: [{ x: .1, y: .2 }, { x: .4, y: .2 }, { x: .4, y: .24 }, { x: .1, y: .24 }],
  brush: { points: [{ x: .12, y: .22 }, { x: .38, y: .22 }], radiusX: .01, radiusY: .02 },
}];
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, defaultViewport: { width: 1600, height: 1000 } });
let saved;
try {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    window.__narrationStarts = [];
    window.__sheenStarts = [];
    window.__highlightSounds = 0;
    window.__chapterSounds = 0;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.src.endsWith('/sounds/highlight_line.mp3')) {
        window.__highlightSounds++;
        if (this.volume === .2) window.__chapterSounds++;
      }
      if (this.src.endsWith('/sounds/intro-sheen.wav')) window.__sheenStarts.push(performance.now());
      return play.call(this);
    };
  });
  page.on('dialog', dialog => void dialog.accept());
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    // All app writes are intercepted. These tests never save a user lesson,
    // toolbar preferences, guide presets, or uploads to the running editor.
    if (request.method() === 'POST') {
      if (url.pathname === '/__save-canvas') saved = JSON.parse(request.postData()).data;
      void request.respond({ status: 200, contentType: 'application/json', body: '{"success":true}' });
    } else if (url.pathname === '/__load-audio') void request.respond({ status: 200, contentType: 'audio/wav', body: narrationBytes });
    else if (url.pathname === '/__toolbar-preferences') void request.respond({ status: 200, contentType: 'application/json', body: '{"hiddenTools":[]}' });
    else void request.continue();
  });
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.log('Intro page error:', error.message); });
  await page.goto(`${base}/__intro-test`);
  await page.evaluate(async () => {
    const { trackNarration } = await import('/scripts/intro-test-harness.tsx');
    trackNarration((audio, time) => {
      window.__narrationStarts.push({ time, startedAt: performance.now() });
      window.__narration = audio;
    });
  });
  await page.evaluate(async lesson => {
    const { mountLesson } = await import('/scripts/intro-test-harness.tsx');
    mountLesson(lesson);
  }, payload.lesson);
  await page.waitForSelector('.tl-canvas');
  await page.waitForSelector('[data-intro-logo]');
  const first = await page.evaluate(() => {
    const editor = window.__introEditor;
    return { pages: editor.getPages(), shapes: editor.getCurrentPageShapes(), oldShape: editor.getShape('shape:red') };
  });
  assert.deepEqual(first.pages.map(p => p.name), ['Intro', 'Page 2', 'Page 3']);
  assert.equal(first.oldShape.x, 0); assert.equal(first.oldShape.y, 0);
  assert.equal(first.oldShape.parentId, first.pages[1].id);
  assert.equal(first.shapes.filter(shape => shape.type === 'intro-scene').length, 3);
  const introPage = first.pages[0].id;
  const chapter = first.shapes.find(shape => shape.props.role === 'chapter');
  assert.deepEqual({ x: chapter.x, width: chapter.props.w }, { x: 80, width: 1440 });
  await page.waitForFunction(() => window.__introEditor.getIsReadonly());
  await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Locked').click());
  await page.waitForFunction(id => window.__introEditor.getCurrentPageId() === id, {}, first.pages[1].id);
  assert.equal(await page.$('[data-tool="intro"]'), null, 'the intro requires no toolbar action');
  await page.evaluate(id => window.__introEditor.setCurrentPage(id), introPage);
  await page.waitForSelector('[data-intro-logo]');
  const editChapter = async value => {
    await page.evaluate(id => window.__introEditor.setEditingShape(id), chapter.id);
    const input = '[aria-label="Intro chapter name"]';
    await page.waitForSelector(input);
    await page.$eval(input, (element, title) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, title);
      element.dispatchEvent(new InputEvent('input', { bubbles: true, data: title }));
    }, value);
    await page.waitForFunction((id, title) => window.__introEditor.getShape(id).props.text === title, {}, chapter.id, value);
    await page.evaluate(() => window.__introEditor.setEditingShape(null));
    await page.waitForFunction(title => document.querySelector('[data-intro-chapter] span')?.textContent === title, {}, value);
  };
  await editChapter('The Rise of Nationalism in Europe');
  const shortSize = await page.$eval('[data-intro-chapter] span', span => parseFloat(getComputedStyle(span).fontSize));
  await editChapter('From the French Revolution to the Unification of Italy and Germany and the Rise of Nationalism Across Nineteenth-Century Europe');
  const longTitle = await page.$eval('[data-intro-chapter] span', span => {
    const range = document.createRange();
    range.selectNodeContents(span);
    const bounds = range.getBoundingClientRect();
    const card = span.closest('[data-intro-chapter]').getBoundingClientRect();
    return { size: parseFloat(getComputedStyle(span).fontSize), lines: range.getClientRects().length, inside: bounds.left > card.left && bounds.right < card.right };
  });
  assert.ok(longTitle.size < shortSize && longTitle.lines === 1 && longTitle.inside, JSON.stringify(longTitle));
  await editChapter('The Rise of Nationalism in Europe');
  await page.evaluate(() => window.__introEditor.createShapes([{ id: 'shape:intro-png-test', type: 'image', x: 260, y: 500, props: { assetId: 'asset:red', w: 300, h: 168.75 } }]));
  await new Promise(resolve => setTimeout(resolve, 500));
  await page.click('[data-tool="audiosync"]');
  const gap = '[aria-label="Audio Sync timeline"] select[title="Silent hold after narration ends"]';
  await page.waitForSelector(gap);
  assert.deepEqual(await page.$eval(gap, select => Array.from(select.options, option => Number(option.value))),
    [0, .5, 1, 1.5, 2, 2.5, 3]);
  await page.select(gap, '1');
  await page.waitForFunction(() => [...document.querySelectorAll('span')].some(span => span.textContent === 'Chapter · Highlight'));
  await page.evaluate(() => {
    const label = [...document.querySelectorAll('span')].find(span => span.textContent === 'Chapter · Highlight');
    if (label.parentElement.firstElementChild.textContent !== '01') throw new Error('Chapter · Highlight must be the first Audio Sync card');
    const card = label.parentElement.parentElement;
    const start = [...card.querySelectorAll('span')].find(span => span.textContent === 'Start');
    start.parentElement.querySelector('[aria-label="Increase start by 250 ms"]').click();
  });
  const chapterCard = await page.evaluate(() => {
    const label = [...document.querySelectorAll('span')].find(span => span.textContent === 'Chapter · Highlight');
    return label.closest('[data-audio-sync-card]').dataset.audioSyncCard;
  });
  const card = `[data-audio-sync-card="${chapterCard}"]`;
  const timingButton = (direction, endpoint) => `${card} [aria-label="${direction} ${endpoint} by 250 ms"]`;
  const readTime = endpoint => page.$eval(timingButton('Decrease', endpoint), button => {
    const [minutes, seconds] = button.nextElementSibling.textContent.split(':').map(Number);
    return minutes * 60 + seconds;
  });
  assert.equal(await readTime('start'), .25);
  await page.click(timingButton('Decrease', 'start'));
  assert.equal(await readTime('start'), 0);
  await page.click(timingButton('Increase', 'start'));
  await page.click(timingButton('Increase', 'start'));
  const originalEnd = await readTime('end');
  await page.click(timingButton('Increase', 'end'));
  assert.equal(await readTime('end'), originalEnd + .25);
  await page.click(timingButton('Decrease', 'end'));
  assert.equal(await readTime('end'), originalEnd);
  await page.click('[data-tool="save"]');
  for (let i = 0; i < 50 && !saved?.animationSteps.some(step => step.shapeIds.includes('shape:intro-png-test')); i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(saved, 'the intro must save with the lesson');
  assert.equal(saved.audioSyncGap, 1);
  const introSteps = saved.animationSteps.filter(step => step.pageId === introPage);
  assert.equal(introSteps.length, 2, 'only the chapter highlight and PNG are timeline steps');
  assert.equal(introSteps[0].introEffect, 'chapter');
  assert.equal(saved.globalAudioDurations[`__start_${introSteps[0].id}`], .5);
  assert.ok(saved.animationSteps.some(step => step.id === 'red'), 'existing steps must remain');
  assert.equal(saved.subTopicLabels[0].startPage, 1, 'topic associations must follow their original page');
  assert.equal(saved.globalAudioDurations.red, .5, 'existing audio timings must be preserved');
  const titleRecord = saved.snapshot.document.store[chapter.id];
  assert.equal(titleRecord.props.text, 'The Rise of Nationalism in Europe');
  assert.equal(titleRecord.props.effectStepId, chapter.props.effectStepId, 'editing title must preserve its timing identity');
  await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Unlocked').click());
  await page.waitForFunction(() => document.querySelector('[data-intro-logo]')?.dataset.introLocked === 'true');
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  try { await page.waitForSelector('[data-intro-electricity]', { timeout: 5000 }); }
  catch (error) { console.log(await page.evaluate(() => ({ logo: document.querySelector('[data-intro-logo]')?.outerHTML.slice(0, 300), counter: document.querySelector('[data-tool="nextstep"]')?.parentElement.textContent }))); throw error; }
  await page.screenshot({ path: join(directory, 'intro-electricity.png') });
  assert.equal(await page.$('[data-intro-highlight]'), null, 'chapter highlight waits for its own step');
  assert.equal(await page.evaluate(() => window.__chapterSounds), 0, 'the first arrow plays only the sheen');
  assert.equal(await page.$eval('[data-intro-chapter] > div', element => getComputedStyle(element).clipPath), 'none', 'chapter text stays visible before its highlight');
  await page.waitForSelector('[data-intro-electricity]', { hidden: true });
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  await page.waitForFunction(() => Number(document.querySelector('[data-intro-highlight]')?.dataset.progress) === 1);
  assert.equal(await page.evaluate(() => window.__chapterSounds), 1, 'manual chapter reveal plays once');
  await page.evaluate(pageId => {
    const editor = window.__introEditor;
    const setCamera = editor.setCamera;
    window.__firstPageCameraCalls = [];
    editor.setCamera = function (camera, options) {
      if (this.getCurrentPageId() === pageId) window.__firstPageCameraCalls.push({ x: camera.x, y: camera.y, animated: !!options?.animation });
      return setCamera.call(this, camera, options);
    };
  }, first.pages[1].id);
  await page.waitForSelector('[data-tool="playback"]:not([disabled])');
  await page.click('[data-tool="playback"]');
  try { await page.waitForSelector('[data-intro-electricity]', { timeout: 6000 }); }
  catch (error) {
    console.log(await page.evaluate(() => ({ narration: window.__narrationStarts, sheen: window.__sheenStarts,
      page: window.__introEditor.getCurrentPage().name, presenting: document.documentElement.className,
      logo: document.querySelector('[data-intro-logo]')?.outerHTML.slice(0, 230), playback: document.querySelector('[data-tool="playback"]')?.textContent })));
    throw error;
  }
  assert.deepEqual(await page.evaluate(() => window.__narrationStarts), [], 'the sheen plays before narration');
  await page.waitForSelector('[data-intro-electricity]', { hidden: true });
  assert.deepEqual(await page.evaluate(() => window.__narrationStarts), [], 'the logo holds after the sheen before narration starts');
  await page.waitForFunction(() => window.__narrationStarts.length === 1);
  assert.equal(await page.evaluate(() => window.__narrationStarts[0].time), 0, 'narration starts at zero');
  assert.ok(await page.evaluate(() => window.__narrationStarts[0].startedAt - window.__sheenStarts.at(-1) >= 1890), 'narration waits for the sheen and one-second hold');
  await page.waitForFunction(() => document.querySelector('[data-intro-highlight]'));
  assert.ok(await page.evaluate(() => window.__narration.currentTime >= .5), 'chapter highlight waits for its narration offset');
  await page.waitForFunction(() => Number(document.querySelector('[data-intro-highlight]')?.dataset.progress) === 1, { timeout: 10000 });
  assert.equal(await page.evaluate(() => window.__chapterSounds), 2, 'Quick Play plays the chapter cue once at its saved timing');
  assert.ok(await page.evaluate(() => document.fullscreenElement !== null || document.documentElement.classList.contains('presenting-mode')), 'Quick Play must run the intro in presentation');
  await page.waitForSelector('[data-shape-id="shape:red"] img', { visible: true, timeout: 12000 });
  const imageFrames = await page.evaluate(async () => {
    const editor = window.__introEditor;
    const image = document.querySelector('[data-shape-id="shape:red"] img');
    const frames = [];
    for (let i = 0; i < 8; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const { x, y, width } = image.getBoundingClientRect();
      const camera = editor.getCamera();
      frames.push({ x, y, width, camera: { x: camera.x, y: camera.y } });
    }
    return { frames, cameraCalls: window.__firstPageCameraCalls };
  });
  // tldraw initializes its own page camera inside the page-switch transaction.
  const firstFramedCall = imageFrames.cameraCalls.findIndex(camera => camera.x === firstImageCamera.x && camera.y === firstImageCamera.y);
  assert.ok(firstFramedCall >= 0 && imageFrames.cameraCalls.slice(firstFramedCall).every(camera =>
    !camera.animated && camera.x === firstImageCamera.x && camera.y === firstImageCamera.y), JSON.stringify(imageFrames.cameraCalls));
  for (const frame of imageFrames.frames) {
    assert.deepEqual(frame.camera, { x: firstImageCamera.x, y: firstImageCamera.y });
    assert.ok(['x', 'y', 'width'].every(key => Math.abs(frame[key] - imageFrames.frames[0][key]) < .5), 'the first visible image must stay still');
  }
  const soundsBefore = await page.evaluate(() => window.__highlightSounds);
  const highlightSelector = `[data-region-id="${firstHighlightId}"] path`;
  assert.equal(await page.$(highlightSelector), null, 'No Swipe waits for its narration cue');
  await page.waitForSelector(highlightSelector, { visible: true, timeout: 10000 });
  const brush = payload.lesson.highlightRegions.find(region => region.id === firstHighlightId).brush;
  assert.equal(await page.$eval(highlightSelector, path => path.getAttribute('d')), getBrushGeometry(brush).outline);
  const yDuringHighlight = await page.$eval('[data-shape-id="shape:red"] img', async image => {
    const positions = [];
    for (let i = 0; i < 12; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      positions.push(image.getBoundingClientRect().y);
    }
    return positions;
  });
  assert.ok(yDuringHighlight.every(y => Math.abs(y - imageFrames.frames[0].y) < .5),
    `The image must stay still when its first highlight starts. Before: ${imageFrames.frames[0].y}. During: ${yDuringHighlight.join(', ')}.`);
  assert.equal(await page.evaluate(() => window.__highlightSounds), soundsBefore + 1, 'an enabled Brush Highlight plays its sound once');
  await page.evaluate(() => {
    const probe = document.createElement('i');
    document.querySelector('#canvas-export-area').append(probe);
    window.__gapProbe = probe.animate([{ opacity: .1 }, { opacity: .4 }], { duration: 1000, iterations: Infinity });
    window.__narration.currentTime = window.__narration.duration - .15;
  });
  await page.waitForFunction(() => window.__narration.paused && window.__narration.currentTime === window.__narration.duration && window.__gapProbe.playState === 'paused');
  const holding = () => page.evaluate(() => ({
    pageId: window.__introEditor.getCurrentPageId(), frameTime: window.__gapProbe.currentTime,
  }));
  const finalFrame = await holding();
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.deepEqual(await holding(), finalFrame, 'the narration gap holds the page and freezes its animations');
  await page.waitForFunction(() => window.__gapProbe.playState === 'running');
  assert.equal(await page.evaluate(() => window.__chapterSounds), 2, 'the chapter cue stays silent when manual control returns after the gap');
  assert.deepEqual(errors, []);

  const reordered = structuredClone(saved);
  const records = reordered.snapshot.document.store;
  const logo = first.shapes.find(shape => shape.props.role === 'logo');
  reordered.animationSteps.unshift(
    { id: `intro-logo-${logo.id}`, label: 'Channel logo', shapeIds: [logo.id], animation: 'none', action: 'enter', duration: 0, pageId: introPage },
    { id: logo.props.effectStepId, label: 'Channel electricity', shapeIds: [logo.id], animation: 'none', action: 'none', duration: 900, pageId: introPage, introEffect: 'electricity' },
  );
  records[chapter.id].x = 200;
  records[chapter.id].props.w = 1200;
  [records[introPage].index, records[first.pages[1].id].index] = [records[first.pages[1].id].index, records[introPage].index];
  await page.goto(`${base}/__intro-test`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async lesson => {
    const { mountLesson } = await import('/scripts/intro-test-harness.tsx');
    mountLesson(lesson);
  }, reordered);
  await page.waitForSelector('[data-intro-logo]');
  assert.deepEqual(await page.evaluate(() => window.__introEditor.getPages().map(p => p.id)), first.pages.map(p => p.id), 'reopening keeps the same intro and page order');
  assert.equal(await page.evaluate(id => window.__introEditor.getShape(id).props.text, chapter.id), 'The Rise of Nationalism in Europe');
  assert.deepEqual(await page.evaluate(id => {
    const card = window.__introEditor.getShape(id);
    return { x: card.x, width: card.props.w };
  }, chapter.id), { x: 80, width: 1440 }, 'old default chapter cards widen on reopen');

  const introToggle = '[role="switch"]';
  await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Locked').click());
  await page.waitForSelector(`${introToggle}[aria-checked="true"]`);
  await page.click(introToggle);
  await page.waitForSelector(`${introToggle}[aria-checked="false"]`);
  await page.click('[data-tool="audiosync"]');
  await page.waitForSelector('[aria-label="Audio Sync timeline"]');
  assert.equal(await page.$eval('[aria-label="Audio Sync timeline"]', element => element.textContent.includes('Chapter · Highlight')), false);
  await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Unlocked').click());
  await page.waitForFunction(id => window.__introEditor.getCurrentPageId() === id, {}, first.pages[1].id);
  const stepCounter = '[data-tool="nextstep"]';
  await page.waitForSelector(stepCounter);
  const beforeAdvance = await page.$eval(stepCounter, button => button.previousElementSibling.textContent);
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  await page.waitForFunction((selector, before) =>
    document.querySelector(selector)?.previousElementSibling.textContent !== before, {}, stepCounter, beforeAdvance);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => window.__chapterSounds), 0, 'the hidden intro stays silent on manual advance');
  await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Locked').click());
  await page.click(introToggle);
  await page.waitForSelector('[data-intro-logo]');
  assert.equal(await page.evaluate(id => window.__introEditor.getShape(id).props.text, chapter.id), 'The Rise of Nationalism in Europe');

  await page.goto(`${base}/__intro-test`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    const { mountLesson } = await import('/scripts/intro-test-harness.tsx');
    mountLesson(null);
  });
  await page.waitForFunction(() => window.__introEditor.getIsReadonly());
  assert.equal(await page.evaluate(() => window.__introEditor.getPages().some(page => page.meta.introPage)), false);
  await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Locked').click());
  await page.waitForSelector(`${introToggle}[aria-checked="false"]`);
  await page.click(introToggle);
  await page.waitForSelector('[data-intro-logo]');
  const freshPages = await page.evaluate(() => window.__introEditor.getPages());
  assert.deepEqual(freshPages.map(p => p.name), ['Intro', 'Page 2']);
  await page.click(introToggle);
  await page.waitForFunction(id => window.__introEditor.getCurrentPageId() === id, {}, freshPages[1].id);
  assert.equal(await page.evaluate(() => window.__introEditor.getCurrentPageShapeIds().size), 0);
  await page.click('button[aria-controls="lesson-pages"]');
  await page.click('#lesson-pages button[title="Create new page"]');
  await page.waitForFunction(() => {
    const editor = window.__introEditor;
    return editor.getPages().length === 3 && editor.getCurrentPage().name === 'Page 3';
  });

  const jumpLesson = structuredClone(saved);
  const targetPage = first.pages[2].id;
  const targetStep = jumpLesson.animationSteps.find(step => step.id === 'green');
  targetStep.animation = 'appear';
  const laterHighlight = { ...jumpLesson.highlightRegions.find(region => region.id === firstHighlightId),
    id: 'page-three-highlight', stepId: 'page-three-highlight', pageId: targetPage, imageShapeId: 'shape:green', soundEnabled: false };
  jumpLesson.highlightRegions.push(laterHighlight);
  jumpLesson.animationSteps.push({ ...jumpLesson.animationSteps.find(step => step.id === firstHighlightId),
    id: laterHighlight.stepId, pageId: targetPage, shapeIds: ['shape:green'], cameraPosition: undefined });
  for (const step of jumpLesson.animationSteps) delete step.audio;
  jumpLesson.pageSubtitleVisible = [targetPage];
  jumpLesson.pageSubtitles = { [targetPage]: 'Page 3 subtitle' };
  jumpLesson.pageSubtitleModes = { [targetPage]: 'animate' };
  const subtitleId = `__subtitle__${targetPage}`;
  Object.assign(jumpLesson.globalAudioDurations, { [subtitleId]: 0, green: .75 });
  const pageThreeStart = computeTimedEntries({ steps: jumpLesson.animationSteps, pageIds: first.pages.map(p => p.id),
    durations: jumpLesson.globalAudioDurations, pageTopicVisible: new Set(jumpLesson.pageTopicVisible),
    pageSubtitleVisible: new Set(jumpLesson.pageSubtitleVisible), pageTopicModes: jumpLesson.pageTopicModes ?? {},
    pageSubtitleModes: jumpLesson.pageSubtitleModes }).find(entry => entry.id === subtitleId).start;
  assert.ok(pageThreeStart > 0);

  const playFromPageThree = async (lesson, expectedStart, rough = false) => {
    await page.goto(`${base}/__intro-test`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(async lesson => {
      const { mountLesson, trackNarration } = await import('/scripts/intro-test-harness.tsx');
      trackNarration((audio, time) => {
        window.__narrationStarts.push({ time, startedAt: performance.now() });
        window.__narration = audio;
      });
      mountLesson(lesson);
    }, lesson);
    await page.waitForFunction(() => window.__introEditor?.getIsReadonly());
    if (rough) {
      await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Locked').click());
      await page.click('[data-mode-btn]');
      await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === '📝 Rough').click());
      await page.waitForFunction(() => document.querySelector('[data-mode-btn]')?.textContent.includes('Rough'));
      await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Unlocked').click());
    }
    const jumpSelect = '[data-tool="pagejump"]';
    await page.waitForSelector(`${jumpSelect} option[value="${targetPage}"]`);
    await page.select(jumpSelect, targetPage);
    await page.waitForFunction(id => window.__introEditor.getCurrentPageId() === id && !document.querySelector('#page-jump-hide'), {}, targetPage);
    await page.evaluate(() => {
      const editor = window.__introEditor;
      const setPage = editor.setCurrentPage;
      window.__playbackPages = [];
      editor.setCurrentPage = function (id) { window.__playbackPages.push(id); return setPage.call(this, id); };
    });
    await page.waitForSelector('[data-tool="playback"]:not([disabled])');
    await page.click('[data-tool="playback"]');
    await page.waitForFunction(() => window.__narrationStarts.length > 0);
    assert.equal(await page.evaluate(() => window.__narrationStarts[0].time), expectedStart);
    await page.waitForSelector('[data-shape-id="shape:green"] img', { visible: true });
    if (!rough) await page.waitForSelector(`[data-region-id="${laterHighlight.id}"]`, { visible: true });
    const result = await page.evaluate(() => ({ currentPage: window.__introEditor.getCurrentPageId(),
      pages: window.__playbackPages, sheen: window.__sheenStarts, chapterSounds: window.__chapterSounds, highlightSounds: window.__highlightSounds }));
    assert.equal(result.currentPage, targetPage);
    assert.ok(result.pages.every(id => id === targetPage), 'playback must stay on the selected page');
    assert.deepEqual(result.sheen, []);
    assert.equal(result.chapterSounds, 0);
    assert.equal(result.highlightSounds, 0, 'earlier pages must stay silent');
  };
  await playFromPageThree(jumpLesson, pageThreeStart);

  const roughLesson = structuredClone(jumpLesson);
  roughLesson.includeIntro = false;
  roughLesson.pageSubtitleVisible = [];
  const cameraGroups = roughLesson.animationSteps.filter(step => step.cameraPosition && step.pageId !== introPage);
  cameraGroups.forEach((step, index) => { step.audioStartTime = step.pageId === targetPage ? 5.25 : index + 1; });
  await playFromPageThree(roughLesson, 5.25, true);
  assert.deepEqual(errors, []);
  console.log('Jump to Page 3 starts narration and animation at the selected page in Audio Sync and Rough mode.');
  console.log('Intro UI checks passed: default off, enabling, skipping, restoring, existing content, editable title, PNG registration, reopening, manual effects and Quick Play.');
} finally { await browser.close(); }

const introPage = Object.values(saved.snapshot.document.store).find(record => record.typeName === 'page' && record.meta?.introPage).id;
delete saved.audioSyncGap;
saved.excludedPages = Object.values(saved.snapshot.document.store).filter(record => record.typeName === 'page' && record.id !== introPage).map(record => record.id);
const introSteps = saved.animationSteps.filter(step => step.pageId === introPage);
const chapterStep = introSteps.find(step => step.introEffect === 'chapter');
saved.globalAudioDurations = { [chapterStep.id]: .25, [`__start_${chapterStep.id}`]: .5, ...Object.fromEntries(introSteps.filter(step => step !== chapterStep).map(step => [step.id, .3])) };
await writeFile(join(directory, 'intro-export.json'), JSON.stringify({ ...payload, lesson: saved }));
const response = await fetch(`${base}/__video-export`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, lesson: saved }) });
const submitted = await response.json();
assert.equal(response.status, 202, JSON.stringify(submitted));
console.log(`Rendering intro preview: ${submitted.id}`);
let job;
for (let i = 0; i < 480; i++) {
  job = await (await fetch(`${base}/__video-export/${submitted.id}`)).json();
  if (i % 40 === 0) console.log(`Intro export: ${job.state} ${job.framesRendered}/${job.frameCount}`);
  if (['complete', 'failed', 'cancelled'].includes(job.state)) break;
  await new Promise(resolve => setTimeout(resolve, 500));
}
if (!['complete', 'failed', 'cancelled'].includes(job.state)) await fetch(`${base}/__video-export/${submitted.id}/cancel`, { method: 'POST' });
assert.equal(job.state, 'complete', job.error || 'Intro export timed out.');
const output = join(directory, 'intro.mp4');
await writeFile(output, Buffer.from(await (await fetch(`${base}${job.downloadUrl}`)).arrayBuffer()));
function crop(at, rectangle) {
  return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(at), '-i', output, '-vf', `crop=${rectangle}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 16 * 1024 * 1024 });
}
function count(buffer, predicate) { let count = 0; for (let i = 0; i < buffer.length; i += 3) if (predicate(buffer[i], buffer[i + 1], buffer[i + 2])) count++; return count; }
const titleBox = '1300:120:300:370';
const dark = (r, g, b) => Math.max(r, g, b) < 65;
const before = count(crop(.1, titleBox), dark), during = count(crop(2.7, titleBox), dark), after = count(crop(3.3, titleBox), dark);
assert.ok(before > 100 && Math.abs(after - before) < before * .1, `chapter text must be visible from the start: ${before}, ${after}`);
const yellow = (r, g, b) => r > 180 && g > 160 && b < 120;
const markerBefore = count(crop(2.3, titleBox), yellow), markerDuring = count(crop(2.7, titleBox), yellow), markerAfter = count(crop(3.3, titleBox), yellow);
assert.ok(markerAfter > markerDuring && markerDuring > markerBefore, `chapter marker must sweep behind visible text: ${markerBefore}, ${markerDuring}, ${markerAfter}`);
const champagne = (r, g, b) => r > 140 && r > g && g > b * 1.15 && b > 65;
const active = count(crop(.35, '1600:260:200:40'), champagne), settled = count(crop(1.4, '1600:260:200:40'), champagne);
assert.ok(active > settled + 100, `electricity must appear and settle in the MP4: ${active}, ${settled}`);
const beforePng = crop(3, '2:2:400:650'), png = crop(3.6, '2:2:400:650');
assert.ok(beforePng[0] < beforePng[1] * 1.2 && png[0] > png[1] * 3, 'PNG must appear at its own timeline step');
console.log(JSON.stringify({ passed: true, output, screenshot: join(directory, 'intro-electricity.png'), titlePixels: { before, during, after }, electricityPixels: { active, settled } }));

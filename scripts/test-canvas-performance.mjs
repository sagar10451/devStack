import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';

const directory = await mkdtemp(join(tmpdir(), 'devstack-performance-test-'));
const fixture = join(directory, 'lesson.json');
execFileSync(process.execPath, ['scripts/create-video-fixture.mjs', fixture]);
const { lesson } = JSON.parse(await readFile(fixture, 'utf8'));
const narration = await readFile(join(directory, 'fixture-tone.wav'));
const { store } = lesson.snapshot.document;
const sample = store['shape:red'];
lesson.animationSteps = [];
lesson.highlightRegions = [];
lesson.subTopicLabels = [];
lesson.guideCountMap = {};
lesson.guideBordersMap = {};
lesson.globalAudioFile = 'stress.wav';
store['page:one'].meta.introPage = true;
for (const shape of Object.values(store).filter(record => record.typeName === 'shape')) delete store[shape.id];
for (let page = 0; page < 10; page++) {
  const pageId = ['page:one', 'page:two'][page] ?? `page:stress-${page}`;
  if (page > 1) {
    const pageNumber = page + 1;
    // a1 through a9 sort before aA within the store's fractional indices.
    const index = `a${pageNumber.toString(36).toUpperCase()}`;
    store[pageId] = { ...store['page:two'], id: pageId, index, name: `Page ${pageNumber}` };
  }
  for (let image = 0; image < 2; image++) {
    const id = `shape:stress-${page}-${image}`;
    store[id] = { ...sample, id, index: image ? 'a2' : 'a1', x: image * 800, parentId: pageId, props: { ...sample.props, w: 800 } };
  }
  for (let mask = 0; mask < 51; mask++) {
    const id = `mask-${page}-${mask}`;
    const imageShapeId = `shape:stress-${page}-${mask % 2}`;
    const stepId = `step-${id}`;
    const x = .12 + (Math.floor(mask / 2) % 5) * .17;
    const y = .12 + Math.floor(mask / 10) * .14;
    const path = Array.from({ length: 100 }, (_, index) => {
      const angle = index * Math.PI * 2 / 100;
      return { x: x + Math.cos(angle) * .045, y: y + Math.sin(angle) * .045 };
    });
    lesson.animationSteps.push({ id: stepId, pageId, shapeIds: [imageShapeId], animation: 'appear', duration: 100, label: 'Paint B&W' });
    lesson.highlightRegions.push({ id, stepId, imageShapeId, pageId, x: 0, y: 0, w: 1, h: 1, color: '#111111', type: 'mask', revealType: 'swipe', path });
  }
}

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required'],
  defaultViewport: { width: 1600, height: 1000 },
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  await page.setRequestInterception(true);
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname === '/__load-audio') {
      void request.respond({ status: 200, contentType: 'audio/wav', body: narration });
    } else if (request.method() !== 'GET' || pathname === '/__toolbar-preferences') {
      void request.respond({ status: 200, contentType: 'application/json', body: '{"success":true,"hiddenTools":[]}' });
    } else void request.continue();
  });
  await page.goto(`${process.env.VIDEO_TEST_URL || 'http://127.0.0.1:5173'}/__intro-test`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async fixture => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.src.startsWith('blob:')) window.__stressNarration = this;
      return play.call(this);
    };
    (await import('/scripts/intro-test-harness.tsx')).mountLesson(fixture);
  }, lesson);
  await page.waitForFunction(() => window.__introEditor?.getIsReadonly());
  await page.waitForSelector('[data-region-id="mask-0-0"]');
  const getClip = id => page.$eval(`[data-region-id="${id}"]`, element => element.style.clipPath);
  const firstClip = await getClip('mask-0-0');
  const nextClip = await getClip('mask-0-1');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(clip => {
    const mask = document.querySelector('[data-region-id="mask-0-0"]');
    return mask && mask.style.clipPath !== clip;
  }, {}, firstClip);
  assert.equal(await getClip('mask-0-1'), nextClip, 'a pending mask must retain its full polygon during the adjacent swipe');
  await page.waitForSelector('[data-region-id="mask-0-0"]', { hidden: true });

  await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Locked').click());
  await page.click('[data-tool="maintimeline"]');
  await page.waitForSelector('[data-timeline-index="51"]');
  const mainCount = (await page.$$('[data-timeline-index]')).length;
  assert.ok(mainCount < 24, `main timeline mounted ${mainCount} cards for 51 steps`);
  await page.$eval('[data-timeline-index="51"]', card => {
    const track = card.closest('.overflow-x-auto');
    track.scrollLeft = track.scrollWidth;
  });
  await page.waitForSelector('[data-timeline-index="101"]', { visible: true });
  assert.equal(await page.$('[data-timeline-index="51"]'), null);

  const strokeId = 'mask-1-24';
  const stepId = `step-${strokeId}`;
  const clickStroke = async () => {
    await page.waitForSelector(`[data-stroke-timeline-target="${strokeId}"]`);
    const { x, y } = await page.$eval('[data-shape-id="shape:stress-1-0"] img', image => {
      const rect = image.getBoundingClientRect();
      return { x: rect.left + .46 * rect.width, y: rect.top + .40 * rect.height };
    });
    await page.mouse.click(x, y);
  };
  const waitForCardInView = selector => page.waitForFunction(selector => {
    const card = document.querySelector(selector);
    if (!card) return false;
    const track = card.closest('.overflow-x-auto').getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    return bounds.left >= track.left - 1 && bounds.right <= track.right + 1;
  }, {}, selector);
  const mainSelected = `[data-timeline-step="${stepId}"][aria-current="true"]`;
  assert.equal(await page.$(`[data-timeline-step="${stepId}"]`), null);
  await clickStroke();
  await waitForCardInView(mainSelected);

  await page.click('[data-tool="audiosync"]');
  await page.waitForFunction(() => document.querySelector('.hide-tldraw-toolbar'));
  const audioSelected = `[data-audio-sync-card="${stepId}"] > button[aria-pressed="true"]`;
  assert.equal(await page.$(`[data-audio-sync-card="${stepId}"]`), null);
  await clickStroke();
  await waitForCardInView(audioSelected);
  const audioTrack = await page.$eval('input[type="checkbox"][class*="accent-purple-500"]', input => {
    const track = input.closest('.overflow-x-auto');
    return { width: track.scrollWidth, cards: track.querySelectorAll('input[type="checkbox"]').length };
  });
  assert.ok(audioTrack.width >= 510 * 184, 'Audio Sync must reserve the width of every step');
  assert.ok(audioTrack.cards < 24, `Audio Sync mounted ${audioTrack.cards} cards for 510 steps`);
  await page.$eval('input[type="checkbox"][class*="accent-purple-500"]', input => {
    const track = input.closest('.overflow-x-auto');
    track.scrollLeft = track.scrollWidth;
  });
  await page.waitForFunction(() => {
    const merge = document.querySelector('input[type="checkbox"][class*="accent-purple-500"]');
    const track = merge?.closest('.overflow-x-auto');
    return [...(track?.querySelectorAll('span') ?? [])].some(span => span.textContent === '510');
  });
  await clickStroke();
  await waitForCardInView(audioSelected);
  await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Unlocked').click());
  await page.waitForSelector('[data-tool="playback"]', { visible: true });
  await page.click('[data-tool="playback"]');
  await page.waitForFunction(() => window.__stressNarration && !window.__stressNarration.paused);
  await page.evaluate(() => {
    window.__stressNarration.pause();
    window.__stressNarration.currentTime = 1;
  });
  await page.waitForSelector('[data-region-id="mask-0-0"]', { hidden: true });
  await page.evaluate(() => { window.__stressNarration.currentTime = .35; });
  await page.waitForFunction(clip => {
    const mask = document.querySelector('[data-region-id="mask-0-0"]');
    return mask && mask.style.clipPath !== clip;
  }, {}, firstClip);
  assert.equal(await getClip('mask-0-1'), nextClip, 'a future narration cue must remain fully covered after seeking backwards');
  console.log(`Passed on 10 pages, 20 images, 510 masks: manual swipe, narration seek and rewind, Main Timeline (${mainCount} mounted cards), Audio Sync (${audioTrack.cards} mounted merge controls), and scrolling to the final steps.`);
} finally {
  await browser.close();
}

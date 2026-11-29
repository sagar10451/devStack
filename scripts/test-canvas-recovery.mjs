import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer from 'puppeteer-core';

const base = process.env.VIDEO_TEST_URL || 'http://127.0.0.1:5173';
const topicSlug = `recovery-fixture-${randomUUID()}`;
const address = { siteId: 'flowchart-notes', topicSlug, subtopicSlug: 'fixture' };
const query = new URLSearchParams(address);
const folder = await mkdtemp(join(tmpdir(), 'devstack-recovery-ui-'));
const fixture = join(folder, 'fixture.json');
const primaryUrl = `${base}/__load-canvas?${query}`;
const recoveryUrl = `${base}/__canvas-recovery?${query}`;
const revisionHeader = 'X-Canvas-Revision';
let browser;

const writePrimary = async (data, expectedRevision) => {
  const response = await fetch(`${base}/__save-canvas`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...address, data, expectedRevision }),
  });
  assert.equal(response.status, 200, await response.text());
  return response.headers.get(revisionHeader);
};
const readPosition = data => data.snapshot.document.store['shape:red'].x;
const polling = { polling: 100 };
const waitForPosition = (page, x) => page.waitForFunction(x => window.__introEditor?.getShape('shape:red')?.x === x, polling, x);
const recoveryPanel = 'aside[aria-label="Lesson recovery"]';
const action = async (page, label) => {
  await page.bringToFront();
  const button = await page.waitForFunction((selector, label) =>
    [...document.querySelectorAll(`${selector} button`)].find(button => !button.disabled && button.textContent.trim().startsWith(label)),
  polling, recoveryPanel, label);
  await button.evaluate(element => element.click());
  await button.dispose();
};

try {
  execFileSync(process.execPath, ['scripts/create-video-fixture.mjs', fixture]);
  const { lesson } = JSON.parse(await readFile(fixture, 'utf8'));
  for (const step of lesson.animationSteps) delete step.audio;
  assert.ok(await writePrimary(lesson, null));
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const open = async (x) => {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/__toolbar-preferences') {
        void request.respond({ contentType: 'application/json', body: '{"success":true,"hiddenTools":[]}' });
      } else {
        void request.continue();
      }
    });
    page.on('pageerror', error => console.error(error.message));
    page.on('dialog', decision => void decision.accept());
    await page.goto(`${base}/__intro-test`);
    await page.evaluate(async topic => (await import('/scripts/intro-test-harness.tsx')).mountRecoveryLesson(topic), topicSlug);
    await waitForPosition(page, x);
    await page.waitForFunction(() => window.__introEditor.getIsReadonly(), polling);
    return page;
  };
  const unlock = async page => {
    await page.evaluate(() => [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Locked').click());
    await page.waitForFunction(() => !window.__introEditor.getIsReadonly(), polling);
  };
  const setPosition = (page, x) => page.evaluate(x => window.__introEditor.updateShape({ id: 'shape:red', type: 'image', x }), x);
  const seed = await open(0);
  await unlock(seed);
  await setPosition(seed, 10);
  // Save once through the editor so both tabs start with its normalized intro and canvas state.
  await seed.waitForFunction(async url => (await (await fetch(url)).json()).snapshot.document.store['shape:red'].x === 10, polling, primaryUrl);
  await seed.close();
  const saved = await fetch(primaryUrl);
  const revision = saved.headers.get(revisionHeader);
  const newer = await saved.json();
  const dirty = await open(10);
  const clean = await open(10);
  await dirty.bringToFront();
  await unlock(dirty);
  newer.snapshot.document.store['shape:red'].x = 120;
  const newerRevision = await writePrimary(newer, revision);
  await setPosition(dirty, 240);
  await waitForPosition(dirty, 240);
  await dirty.waitForFunction(selector => document.querySelector(selector)?.textContent.includes('Recovery draft saved'), polling, recoveryPanel)
    .catch(async error => {
      const panel = await dirty.evaluate(selector => document.querySelector(selector)?.textContent, recoveryPanel);
      const drafts = await (await fetch(recoveryUrl)).json();
      throw new Error(`Recovery controls missing. Panel: ${panel}. Draft count: ${drafts.length}.`, { cause: error });
    });
  assert.equal(readPosition(await (await fetch(primaryUrl)).json()), 120);
  const drafts = await (await fetch(recoveryUrl)).json();
  assert.equal(drafts.length, 1);
  const draftUrl = `${recoveryUrl}&id=${drafts[0].id}`;
  assert.equal(readPosition(await (await fetch(draftUrl)).json()), 240);

  await setPosition(dirty, 280);
  await dirty.waitForFunction(async url => (await (await fetch(url)).json()).snapshot.document.store['shape:red'].x === 280, polling, draftUrl);
  const head = await fetch(primaryUrl, { method: 'HEAD' });
  assert.equal(head.headers.get(revisionHeader), newerRevision);
  const cleanLoads = [];
  clean.on('response', response => {
    if (response.url().startsWith(`${base}/__load-canvas`)) cleanLoads.push([response.request().method(), response.status()]);
  });
  await clean.bringToFront();
  await clean.evaluate(() => window.dispatchEvent(new Event('focus')));
  await waitForPosition(clean, 120).catch(async error => {
    const state = await clean.evaluate(selector => ({ x: window.__introEditor.getShape('shape:red').x,
      panel: document.querySelector(selector)?.textContent }), recoveryPanel);
    throw new Error(`Clean tab did not refresh: ${JSON.stringify({ state, cleanLoads })}`, { cause: error });
  });

  await action(dirty, 'Open saved version');
  await waitForPosition(dirty, 120);
  assert.equal(readPosition(await (await fetch(draftUrl)).json()), 280);
  await action(dirty, 'Recover draft');
  await dirty.locator(`${recoveryPanel} li button`).click();
  await waitForPosition(dirty, 280);

  newer.snapshot.document.store['shape:red'].x = 160;
  await writePrimary(newer, newerRevision);
  const restore = () => action(dirty, 'Use draft as saved version');
  await restore();
  await dirty.waitForSelector(`${recoveryPanel} [role="alert"]`);
  assert.equal(readPosition(await (await fetch(primaryUrl)).json()), 160);
  assert.equal(readPosition(await (await fetch(draftUrl)).json()), 280);
  await action(dirty, 'Open saved version');
  await waitForPosition(dirty, 160);
  await action(dirty, 'Recover draft');
  await dirty.locator(`${recoveryPanel} li button`).click();
  await waitForPosition(dirty, 280);
  await restore();
  await dirty.waitForSelector(recoveryPanel, { hidden: true });
  assert.equal(readPosition(await (await fetch(primaryUrl)).json()), 280);
  assert.equal(readPosition(JSON.parse(await readFile(join('data/canvases', address.siteId, topicSlug, 'fixture.json.previous'), 'utf8'))), 160);
  assert.deepEqual(await (await fetch(recoveryUrl)).json(), []);
  console.log('A clean tab refreshed. A conflicting editor saved a separate draft, kept editing it, reopened it, and safely promoted it after a stale restore was rejected.');
} finally {
  await browser?.close();
  await rm(join('data/canvases', address.siteId, topicSlug), { recursive: true, force: true });
  await rm(folder, { recursive: true, force: true });
}

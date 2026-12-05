// Loaded only by test-intro.mjs. Static imports let Vite use the same React
// and Router instances as the application. App writes are intercepted there.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import { Editor } from 'tldraw';
import LessonCanvas from '../src/canvas/LessonCanvas';
import type { LessonCanvasData } from '../src/canvas/types';
import { PresentationProvider, usePresentation } from '../src/data/presentationContext';
import { PortalProvider } from '../src/data/portalContext';
import LessonPage from '../src/pages/LessonPage';
import { BoundedNarration } from '../src/canvas/BoundedNarration';

export function trackNarration(onPlay: (audio: BoundedNarration, start: number) => void,
  onSeek?: (audio: BoundedNarration, time: number) => void) {
  const original = BoundedNarration.prototype.play;
  BoundedNarration.prototype.play = async function () {
    const start = this.currentTime;
    await original.call(this);
    if (!this.paused && !this.seeking) onPlay(this, start);
  };
  if (onSeek) {
    const time = Object.getOwnPropertyDescriptor(BoundedNarration.prototype, 'currentTime')!;
    Object.defineProperty(BoundedNarration.prototype, 'currentTime', { ...time, set(value: number) {
      onSeek(this, value);
      time.set!.call(this, value);
    } });
  }
}

function FixturePresentButton() {
  const { togglePresentation } = usePresentation();
  return <button hidden data-testid="fixture-present" onClick={togglePresentation}>Present</button>;
}

function fixtureRoot() {
  const original = Editor.prototype.setCurrentPage;
  Editor.prototype.setCurrentPage = function (...args: Parameters<Editor['setCurrentPage']>) {
    (window as unknown as { __introEditor: Editor }).__introEditor = this;
    return original.apply(this, args);
  };
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = document.getElementById('root'); if (root) root.style.display = 'none';
  return createRoot(host);
}

export function mountLesson(lesson: LessonCanvasData | null, showPresentButton = false) {
  fixtureRoot().render(<React.StrictMode><BrowserRouter><PresentationProvider>
    {showPresentButton && <FixturePresentButton />}
    <LessonCanvas siteId="intro-test" topicSlug="fixture" subtopicSlug="fixture" topicTitle="Fixture" subtopicTitle="The Rise of Nationalism in Europe" watermark="" backPath="/" initialData={lesson} />
  </PresentationProvider></BrowserRouter></React.StrictMode>);
}

export function mountRecoveryLesson(topicSlug: string) {
  fixtureRoot().render(<React.StrictMode><MemoryRouter initialEntries={['/chapterBreakdown/recovery-fixture']}><PortalProvider><PresentationProvider>
    <LessonPage topicSlug={topicSlug} subtopicSlug="fixture" topicTitle="Recovery" subtopicTitle="Recovery fixture" basePath="/chapterBreakdown" />
  </PresentationProvider></PortalProvider></MemoryRouter></React.StrictMode>);
}

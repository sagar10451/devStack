// Loaded only by test-intro.mjs. Static imports let Vite use the same React
// and Router instances as the application. App writes are intercepted there.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Editor } from 'tldraw';
import LessonCanvas from '../src/canvas/LessonCanvas';
import type { LessonCanvasData } from '../src/canvas/types';
import { PresentationProvider, usePresentation } from '../src/data/presentationContext';

function FixturePresentButton() {
  const { togglePresentation } = usePresentation();
  return <button hidden data-testid="fixture-present" onClick={togglePresentation}>Present</button>;
}

export function mountLesson(lesson: LessonCanvasData | null, showPresentButton = false) {
  const original = Editor.prototype.setCurrentPage;
  Editor.prototype.setCurrentPage = function (...args: Parameters<Editor['setCurrentPage']>) {
    (window as unknown as { __introEditor: Editor }).__introEditor = this;
    return original.apply(this, args);
  };
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = document.getElementById('root'); if (root) root.style.display = 'none';
  createRoot(host).render(<React.StrictMode><BrowserRouter><PresentationProvider>
    {showPresentButton && <FixturePresentButton />}
    <LessonCanvas siteId="intro-test" topicSlug="fixture" subtopicSlug="fixture" topicTitle="Fixture" subtopicTitle="The Rise of Nationalism in Europe" watermark="" backPath="/" initialData={lesson} />
  </PresentationProvider></BrowserRouter></React.StrictMode>);
}


import { useState, useEffect, useCallback } from 'react';
import { usePortalSafe } from '../data/portalContext';
import LessonCanvas from '../canvas/LessonCanvas';
import PublicMarkdownViewer from '../canvas/PublicMarkdownViewer';
import type { LessonCanvasData, PublicCanvasData } from '../canvas/types';
import { CANVAS_REVISION_HEADER, isLessonCanvasData } from '../canvas/canvasSnapshot';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { lazy, Suspense } from 'react';

const DrivePdfViewer = lazy(() => import('../components/DrivePdfViewer'));

interface LessonPageProps {
  topicSlug: string;
  subtopicSlug: string;
  topicTitle: string;
  subtopicTitle: string;
  basePath: string;
  pdfUrl?: string;
}

const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
type LocalCanvasLoad =
  | { key: string; status: 'loading' | 'error' }
  | { key: string; status: 'ready'; data: LessonCanvasData | null; revision: string | null };

export default function LessonPage({ topicSlug, subtopicSlug, topicTitle, subtopicTitle, basePath: _basePath, pdfUrl }: LessonPageProps) {
  const { site } = usePortalSafe();
  const canvasKey = JSON.stringify([site.id, topicSlug, subtopicSlug]);
  const [localCanvas, setLocalCanvas] = useState<LocalCanvasLoad | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [publicData, setPublicData] = useState<PublicCanvasData | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [publicLoadFailed, setPublicLoadFailed] = useState(false);

  // ─── Audio Notes toggle (rough mode alternate canvas) ─────────────────
  const audioNotesKey = `audioNotesMode:${site.id}:${topicSlug}:${subtopicSlug}`;
  const [audioNotesMode, setAudioNotesMode] = useState(() => {
    try { return localStorage.getItem(audioNotesKey) === 'true'; } catch { return false; }
  });

  // Load canvas data — always use main subtopicSlug (single file, no _audioNotes split)
  useEffect(() => {
    if (isLocalhost) {
      const controller = new AbortController();
      setLocalCanvas(previous => previous?.key === canvasKey && previous.status === 'ready'
        ? previous : { key: canvasKey, status: 'loading' });
      fetch(`/__load-canvas?siteId=${encodeURIComponent(site.id)}&topicSlug=${encodeURIComponent(topicSlug)}&subtopicSlug=${encodeURIComponent(subtopicSlug)}`,
        { cache: 'no-store', signal: controller.signal })
        .then(async response => {
          if (!response.ok) throw new Error('Canvas load failed.');
          const data: unknown = await response.json();
          const revision = response.headers.get(CANVAS_REVISION_HEADER);
          if ((data !== null && !isLessonCanvasData(data)) || (data === null) !== (revision === null)) {
            throw new Error('Invalid canvas response.');
          }
          if (!controller.signal.aborted) setLocalCanvas({ key: canvasKey, status: 'ready', data, revision });
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setLocalCanvas(previous => previous?.key === canvasKey && previous.status === 'ready'
              ? previous : { key: canvasKey, status: 'error' });
          }
        });
      return () => controller.abort();
    } else {
      // Production: if pdfUrl exists, skip fetching markdown
      if (pdfUrl) {
        setLoaded(true);
        return;
      }
      const jsonPath = `/notes/${site.id}/${topicSlug}/${subtopicSlug}/public-canvas.json`;
      fetch(jsonPath)
        .then(res => {
          if (!res.ok) throw new Error('Not found');
          return res.json();
        })
        .then((data: PublicCanvasData) => {
          setPublicData(data);
          setLoaded(true);
        })
        .catch(() => {
          setPublicLoadFailed(true);
          setLoaded(true);
        });
    }
  }, [site.id, topicSlug, subtopicSlug, pdfUrl, canvasKey, loadAttempt]);

  const handleToggleAudioNotes = useCallback(() => {
    setAudioNotesMode(prev => {
      const next = !prev;
      try { localStorage.setItem(audioNotesKey, String(next)); } catch {}
      return next;
    });
  }, [audioNotesKey]);

  if (isLocalhost ? localCanvas?.key !== canvasKey || localCanvas.status === 'loading' : !loaded) {
    return (
      <div className="w-full h-[calc(100vh-78px)] flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // Production: show PDF viewer or markdown viewer
  if (!isLocalhost) {
    // PDF from URL (Cloudflare R2 or any public URL) — custom renderer with fit-to-width
    if (pdfUrl) {
      return (
        <div className="w-full h-[calc(100vh-78px)] flex flex-col" style={{ background: '#0B0D0F' }}>
          {/* Header */}
          <div className="flex items-center gap-3 px-5 py-3 border-b border-white/[0.08] flex-shrink-0" style={{ background: '#0B0D0F' }}>
            <Link to={site.basePath || '/'} className="flex items-center gap-1.5 text-slate-300 hover:text-blue-400 text-sm transition-colors">
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </Link>
            <div className="w-px h-5 bg-white/[0.10]" />
            <span className="text-slate-400 text-sm">{topicTitle}</span>
            <span className="text-blue-400/70 text-sm">/</span>
            <span className="text-white text-sm font-medium">{subtopicTitle}</span>
          </div>

          {/* PDF Viewer — fit-to-width, scrollable */}
          <Suspense fallback={
            <div className="flex-1 flex items-center justify-center" style={{ background: '#0B0D0F' }}>
              <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
            </div>
          }>
            <DrivePdfViewer pdfUrl={pdfUrl} />
          </Suspense>
        </div>
      );
    }

    // Markdown viewer
    if (publicData) {
      return <PublicMarkdownViewer data={publicData} title={subtopicTitle} />;
    }
    if (publicLoadFailed) {
      return (
        <div className="w-full h-[calc(100vh-78px)] flex flex-col bg-[#0a0a14]">
          <div className="flex items-center gap-3 px-5 py-3 border-b border-white/[0.08] flex-shrink-0" style={{ background: '#0B0D0F' }}>
            <Link to={site.basePath || '/'} className="flex items-center gap-1.5 text-slate-300 hover:text-blue-400 text-sm transition-colors">
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </Link>
            <div className="w-px h-5 bg-white/[0.10]" />
            <span className="text-slate-400 text-sm">{topicTitle}</span>
            <span className="text-blue-400/70 text-sm">/</span>
            <span className="text-white text-sm font-medium">{subtopicTitle}</span>
          </div>
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <p className="text-slate-400 text-lg font-medium">Notes coming soon</p>
              <p className="text-gray-400 text-sm mt-1">{topicTitle} / {subtopicTitle}</p>
            </div>
          </div>
        </div>
      );
    }
    return null;
  }

  if (localCanvas?.status !== 'ready') {
    return (
      <div className="flex h-[calc(100vh-78px)] flex-col items-center justify-center gap-3 text-sm text-slate-200" role="alert">
        <p>Could not load this lesson.</p>
        <button type="button" className="rounded border border-slate-600 px-3 py-1.5" onClick={() => setLoadAttempt(attempt => attempt + 1)}>Retry</button>
      </div>
    );
  }

  return (
    <LessonCanvas
      key={canvasKey}
      topicSlug={topicSlug}
      subtopicSlug={subtopicSlug}
      topicTitle={topicTitle}
      subtopicTitle={subtopicTitle}
      initialData={localCanvas.data}
      initialRevision={localCanvas.revision}
      siteId={site.id}
      watermark={site.watermark}
      backPath={site.basePath || '/'}
      audioNotesMode={audioNotesMode}
      onToggleAudioNotes={handleToggleAudioNotes}
    />
  );
}

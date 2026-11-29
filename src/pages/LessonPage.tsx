
import { useState, useEffect, useCallback, useRef } from 'react';
import { usePortalSafe } from '../data/portalContext';
import { isLocalhost } from '../data/siteConfig';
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

type LocalCanvasLoad =
  | { key: string; status: 'loading' | 'error' }
  | { key: string; status: 'ready'; data: LessonCanvasData | null; revision: string | null; draftId?: string; savedRevision?: string | null };

async function loadCanvasVersion(query: string, draftId?: string, signal?: AbortSignal) {
  const url = draftId ? `/__canvas-recovery?${query}&id=${encodeURIComponent(draftId)}` : `/__load-canvas?${query}`;
  const response = await fetch(url, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('Canvas load failed.');
  const data: unknown = await response.json();
  const revision = response.headers.get(CANVAS_REVISION_HEADER);
  if ((data !== null && !isLessonCanvasData(data)) || (data === null) !== (revision === null) || (draftId && data === null)) {
    throw new Error('Invalid canvas response.');
  }
  return { data: data as LessonCanvasData | null, revision };
}

export default function LessonPage({ topicSlug, subtopicSlug, topicTitle, subtopicTitle, basePath: _basePath, pdfUrl }: LessonPageProps) {
  const { site } = usePortalSafe();
  const canvasKey = JSON.stringify([site.id, topicSlug, subtopicSlug]);
  const canvasQuery = new URLSearchParams({ siteId: site.id, topicSlug, subtopicSlug }).toString();
  const canvasKeyRef = useRef(canvasKey);
  canvasKeyRef.current = canvasKey;
  const [canvasGeneration, setCanvasGeneration] = useState(0);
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
      loadCanvasVersion(canvasQuery, undefined, controller.signal)
        .then(snapshot => {
          if (!controller.signal.aborted) setLocalCanvas({ key: canvasKey, status: 'ready', ...snapshot });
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
  }, [site.id, topicSlug, subtopicSlug, pdfUrl, canvasKey, canvasQuery, loadAttempt]);

  const openCanvasVersion = useCallback(async (draftId?: string, canOpen?: () => boolean) => {
    const [snapshot, disk] = await Promise.all([
      loadCanvasVersion(canvasQuery, draftId),
      draftId ? fetch(`/__load-canvas?${canvasQuery}`, { cache: 'no-store', method: 'HEAD' }) : undefined,
    ]);
    if (disk && !disk.ok) throw new Error('Could not check the saved version.');
    if (canvasKeyRef.current !== canvasKey || canOpen?.() === false) return false;
    setLocalCanvas({ key: canvasKey, status: 'ready', ...snapshot, draftId, savedRevision: disk?.headers.get(CANVAS_REVISION_HEADER) });
    setCanvasGeneration(generation => generation + 1);
    return true;
  }, [canvasKey, canvasQuery]);

  const handleToggleAudioNotes = useCallback(() => {
    setAudioNotesMode(prev => {
      const next = !prev;
      try { localStorage.setItem(audioNotesKey, String(next)); } catch {}
      return next;
    });
  }, [audioNotesKey]);

  if (isLocalhost ? localCanvas?.key !== canvasKey || localCanvas.status === 'loading' : !loaded) {
    return (
      <div className={`w-full ${isLocalhost ? 'h-dvh' : 'h-[calc(100vh-78px)]'} flex items-center justify-center`}>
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
      <div className="flex h-dvh flex-col items-center justify-center gap-3 text-sm text-slate-200" role="alert">
        <p>Could not load this lesson.</p>
        <button type="button" className="rounded border border-slate-600 px-3 py-1.5" onClick={() => setLoadAttempt(attempt => attempt + 1)}>Retry</button>
      </div>
    );
  }

  return (
    <LessonCanvas
      key={`${canvasKey}:${canvasGeneration}`}
      topicSlug={topicSlug}
      subtopicSlug={subtopicSlug}
      topicTitle={topicTitle}
      subtopicTitle={subtopicTitle}
      initialData={localCanvas.data}
      initialRevision={localCanvas.revision}
      initialRecoveryId={localCanvas.draftId}
      initialSavedRevision={localCanvas.savedRevision}
      onOpenCanvasVersion={openCanvasVersion}
      siteId={site.id}
      watermark={site.watermark}
      backPath={site.basePath || '/'}
      audioNotesMode={audioNotesMode}
      onToggleAudioNotes={handleToggleAudioNotes}
    />
  );
}

import PanelScrollArea from './PanelScrollArea';
import { getIntroLogoEffectId, prepareIntroPage, introStepsForPage, rebaseIntroLabels } from './intro/createIntro';
import { useIntroPlayback } from './intro/useIntroPlayback';
import { INTRO_ELECTRIC_SECONDS, INTRO_NARRATION_DELAY_SECONDS, INTRO_SHEEN_VOLUME, withoutIntroBrandingSteps } from './intro/playback';
import { useToolbarPreferences } from './useToolbarPreferences';
import { isOverlayStep, isShapeVisibleAtStep } from './stepVisibility';
import BrushStrokeInput from './BrushStrokeInput';
import BrushSizePicker from './BrushSizePicker';
import ScrollableToolbar from './ScrollableToolbar';
import { LiveBrushHighlight } from './BrushHighlight';
import { BRUSH_BW_LABEL, BRUSH_HIGHLIGHT_LABEL, BRUSH_HIGHLIGHT_SECONDS, getBrushGeometry, hasBlockingBrushOverlap, isBrushStep } from './brushMask';
import { getPendingQueueMessage, getPendingQueueRegions, matchesQueuedRegionStep, PAINT_BW_NO_BLUR_LABEL, queuedRegionStep, usesRegionQueue } from './regionQueue';
import { flushSync } from 'react-dom';
import VideoExportDialog from './video/VideoExportDialog';
import LiveSwipeMask from './LiveSwipeMask';
import { LiveFreehandGlow } from './FreehandGlow';
import { GLOW_SECONDS, GLOW_STEP_LABEL, getGlowLoopPath, isGlowStepLabel, normalizeGlowStep } from './glowRegion';
import { createRegionPlaybackClock } from './regionPlaybackClock';
import { retainPlaybackFrame } from './retainPlaybackFrame';
import { usePreloadedImages } from './usePreloadedImages';
import { getRegionSoundEnabled, getTimedRegionSound } from './regionSounds';
import { getSwipeOutline, isSwipeInViewport, SWIPE_SECONDS } from './swipeReveal';
import type { VideoPayload } from './video/timeline';
import { generateHandDrawnHighlightPath } from './video/highlightGeometry';
import { useState, useReducer, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { getSnapshot, loadSnapshot, toRichText, createShapeId } from 'tldraw';
import type { Editor, TLImageShape, TLShapeId } from 'tldraw';
import { Lock, Unlock, Maximize, Minimize, Save, ArrowLeft, ChevronLeft, ChevronRight, ChevronUp, Download, Upload, Palette, Boxes, Code2, FileText, Eye, ImageDown, RotateCcw, Trash2, PanelRight, FlipHorizontal2, Frame, Music, Undo2, Redo2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import CanvasEditor from './CanvasEditor';
import { CANVAS_REVISION_HEADER } from './canvasSnapshot';
import { createSampleOOPLesson } from './sampleLesson';
import type { AnimationStep, AnimationType, BrushStroke, StepAction, SubTopicLabel, LessonCanvasData, ShapeAnimationConfig, HighlightRegion, PointerArrow } from './types';
import SubTopicTracker from './SubTopicTracker';
import RecordingGuide from './RecordingGuide';
import { SCENE, clampGuideIndex, nextSceneOrigin, resolveSceneGuides, fitImageToScene, getSceneImageFit, isWithinSceneGuide, getSceneCamera, getSceneScale, setSceneCamera, isSameSceneGuide, type SceneCamera } from './sceneLayout';
import PagePanel from './PagePanel';
import { applyIdleAnimation } from './animationEngine';
import { applyStepAnimation, clearStepAnimations, applyBlinkAnimation, applyMoveAnimation, applyTeleportAnimation, rewindMoveRecords, applyZoomToShapes, rewindZoom } from './stepAnimations';
import type { MoveRecord } from './stepAnimations';
import { DEFAULT_DURATION, computeTimedEntries, normalizeAudioSyncGap, pageBoundaryDurationKey, pageEntryEndKey, preloadDelayKey } from './audioTimingUtils';
import { BoundedNarration, NarrationSource, type NarrationTransport } from './BoundedNarration';
import { indexNarrationCards, narrationCardAt, type NarrationCue } from './narrationSeek';
import { insertTimelineStepOnPage, isMainTimelineCard, moveTimelineCard, type TimelineCardDestination } from './timelineCardOrder';
import { audioSyncShapeIds, getAudioSyncBounds, getAudioSyncPage, getAudioSyncPageLabel } from './audioSyncCanvas';
import { parseClipboardLines } from './pasteUtils';
import { usePresentation } from '../data/presentationContext';
import LaserPointer from '../components/LaserPointer';
import LaserSyncTimeline from './LaserSyncTimeline';
import DiagramEditor from './diagram/DiagramEditor';
import DiagramToolbar from './diagram/DiagramToolbar';
import DraggableWidget from './DraggableWidget';
import NodeCatalog from './diagram/NodeCatalog';
import { EMPTY_DIAGRAM } from './diagram/diagramTypes';
import TimelineBar from './TimelineBar';
import TimelineStrokeTargets from './TimelineStrokeTargets';
import type { TimelineRevealRequest } from './useTimelineWindow';
import GlobalAudioTimeline from './GlobalAudioTimeline';
import type { DiagramData } from './diagram/diagramTypes';
import './diagram/diagramStyles.css';

// ─── Highlight color palette ──────────────────────────────────────────────
const HIGHLIGHT_COLORS = [
  { hex: '#FFE66D', label: 'Classic Highlight Yellow' },
  { hex: '#FFB7C5', label: 'Soft Rose Pink' },
  { hex: '#B5EAD7', label: 'Fresh Mint' },
  { hex: '#B8C9FF', label: 'Periwinkle Blue' },
  { hex: '#DCC6FF', label: 'Lilac Purple' },
  { hex: '#FFD6A5', label: 'Apricot Peach' },
  { hex: '#FFB5A7', label: 'Pastel Coral' },
  { hex: '#A8E6E0', label: 'Soft Turquoise' },
  { hex: '#D9F99D', label: 'Lime Sorbet' },
  { hex: '#FFE8A3', label: 'Golden Butter' },
];

/** Generate an SVG path `d` attribute for a hand-drawn marker highlight stroke.
 *  Fits a 200×50 viewBox — SVG scales it to any size.
 *  Uses seed for deterministic randomness: same seed = same shape. */

function hexToRgba(hex: string, _alpha: number): string {
  // Return full hex color — we use mix-blend-mode: multiply instead of alpha transparency
  return hex;
}

// ─── Toolbar tool IDs for hide/show toggle ────────────────────────────
const FREEHAND_OUTLINE_TOOLS = [
  { id: 'paintbwfrees', label: 'Paint B&W Blur', mode: 'swipe' },
  { id: 'paintbwnoblur', label: PAINT_BW_NO_BLUR_LABEL, mode: 'swipe-no-blur' },
  { id: 'onesecglow', label: GLOW_STEP_LABEL, mode: 'glow' },
] as const;

type FreehandTool = 'fade' | typeof FREEHAND_OUTLINE_TOOLS[number]['mode'];
const DRAWING_HISTORY_LABELS = new Set([BRUSH_HIGHLIGHT_LABEL, GLOW_STEP_LABEL, PAINT_BW_NO_BLUR_LABEL]);
const OPT_IN_TOOLBAR_TOOLS = new Set(['sceneguide', 'fitimage', 'resetzoom']);

const TOOLBAR_TOOLS = [
  { id: 'previousstep', label: 'Previous step' },
  { id: 'nextstep', label: 'Next step' },
  { id: 'pagejump', label: 'Jump to page' },
  { id: 'playback', label: 'Play / Pause / Cancel countdown' },
  { id: 'bgmusic', label: 'Background music' },
  { id: 'bgmusicloop', label: 'Background music loop' },
  { id: 'bgmusicvolume', label: 'Background music volume' },
  { id: 'save', label: 'Save' },
  { id: 'exportjson', label: 'Export JSON' },
  { id: 'exportpng', label: 'Export PNG' },
  { id: 'pdf', label: 'PDF' },
  { id: 'ppt', label: 'PPT' },
  { id: 'import', label: 'Import' },
  { id: 'undo', label: 'Reset canvas' },
  { id: 'delete', label: 'Clear all app data' },
  { id: 'lines', label: 'Lines' },
  { id: 'colors', label: 'Colors' },
  { id: 'nodes', label: 'Nodes' },
  { id: 'sidebar', label: 'Sidebar' },
  { id: 'code', label: 'Code' },
  { id: 'markdown', label: 'Markdown' },
  { id: 'glow', label: 'Glow' },
  { id: 'stickynote', label: 'Sticky Note' },
  { id: 'flip', label: 'Flip' },
  { id: 'video', label: 'Export video' },
  { id: 'scene', label: '16:9 Scene' },
  { id: 'fitimage', label: 'Fit image to guide' },
  { id: 'guide', label: 'Guide' },
  { id: 'addguide', label: 'Add guide' },
  { id: 'removeguide', label: 'Remove guide' },
  { id: 'guideheight', label: 'Guide dimensions / presets' },
  { id: 'viewguide', label: 'View guide / 75% zoom' },
  { id: 'sceneguide', label: 'Active guide selector' },
  { id: 'resetzoom', label: 'Reset Zoom' },
  { id: 'bw', label: 'B&W' },
  { id: 'mode', label: 'Mode' },
  { id: 'topic', label: 'Topic' },
  { id: 'subtitle', label: 'Subtopic' },
  { id: 'public', label: 'Public' },
  { id: 'maintimeline', label: 'Main Timeline' },
  { id: 'audiosync', label: 'Audio Sync' },
  { id: 'lasersync', label: 'Laser Sync' },
  { id: 'drawhighlight', label: 'Draw Highlight' },
  { id: 'drawhighlightr', label: 'Draw Highlight R' },
  { id: 'paintbw', label: 'Paint B&W Rect' },
  { id: 'paintbwfree', label: 'Paint B&W Free R' },
  ...FREEHAND_OUTLINE_TOOLS,
  { id: 'brushbw', label: BRUSH_BW_LABEL },
  { id: 'brushhighlight', label: BRUSH_HIGHLIGHT_LABEL },
  { id: 'highlightcolors', label: 'Highlight colour palette' },
  { id: 'pointer', label: 'Pointer' },
  { id: 'glowall', label: 'Glow All' },
  { id: 'glowone', label: 'Glow One' },
  { id: 'audionotes', label: 'Audio Notes' },
  { id: 'splitter', label: 'Canvas Splitter' },
  { id: 'pasteside', label: 'Paste target: Left / Right' },
  { id: 'chaptername', label: 'Chapter' },
  { id: 'logoglow', label: 'Logo Glow' },
];
import PublicMarkdownEditor from './PublicMarkdownEditor';
import type { PublicCanvasData } from './types';

/** Check if an ID belongs to a React Flow element (node or edge) vs a tldraw shape.
 *  Tldraw IDs contain ':' (e.g. 'shape:xxx'). RF IDs don't. */
const isRfId = (id: string) => !id.includes(':');
const isTldrawId = (id: string) => id.includes(':');
// Backdrop filters must sit below timeline widgets so they only sample the canvas.
const PAINT_MASK_LAYER = 25;
const TIMELINE_LAYER = 35;

function playTimedRegionSound(cue: NonNullable<ReturnType<typeof getTimedRegionSound>>) {
  try {
    const audio = new Audio(`/sounds/${cue.file}`);
    audio.volume = cue.volume;
    void audio.play().catch(() => {});
  } catch { /* Audio can be unavailable during playback. */ }
}

function placeQueueBadge(
  anchor: { left: number; top: number },
  viewport: { width: number; height: number },
  placed: { left: number; top: number }[],
) {
  const margin = 4;
  const maxLeft = Math.max(margin, viewport.width - 36);
  const maxTop = Math.max(margin, viewport.height - 28);
  const startLeft = Math.max(margin, Math.min(maxLeft, anchor.left));
  const startTop = Math.max(margin, Math.min(maxTop, anchor.top));
  const column = startLeft < maxLeft / 2 ? 34 : -34;
  const row = startTop < maxTop / 2 ? 26 : -26;
  let left = startLeft;
  let top = startTop;
  while (placed.some(badge => Math.abs(badge.left - left) < 34 && Math.abs(badge.top - top) < 26)) {
    if (left + column >= margin && left + column <= maxLeft) {
      left += column;
    } else if (top + row >= margin && top + row <= maxTop) {
      left = startLeft;
      top += row;
    } else {
      break;
    }
  }
  const position = { left, top };
  placed.push(position);
  return position;
}

/**
 * DropZone — only appears during drag operations from the node catalog.
 * Uses document-level dragenter/dragleave to show/hide itself,
 * so it never interferes with tldraw when not dragging.
 */
function DropZone({ onNodeDrop, editor: dropEditor }: { onNodeDrop: (pending: { item: any; position: { x: number; y: number } }) => void; editor: any }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const dragCountRef = useRef(0);

  useEffect(() => {
    // Track drag enter/leave on the document to know when a drag is active
    const handleDragEnter = () => {
      dragCountRef.current++;
      setVisible(true);
    };
    const handleDragLeave = () => {
      dragCountRef.current--;
      if (dragCountRef.current <= 0) {
        dragCountRef.current = 0;
        setVisible(false);
      }
    };
    const handleDragEnd = () => {
      dragCountRef.current = 0;
      setVisible(false);
    };
    const handleDrop = () => {
      dragCountRef.current = 0;
      setVisible(false);
    };

    document.addEventListener('dragenter', handleDragEnter);
    document.addEventListener('dragleave', handleDragLeave);
    document.addEventListener('dragend', handleDragEnd);
    document.addEventListener('drop', handleDrop);
    return () => {
      document.removeEventListener('dragenter', handleDragEnter);
      document.removeEventListener('dragleave', handleDragLeave);
      document.removeEventListener('dragend', handleDragEnd);
      document.removeEventListener('drop', handleDrop);
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    };

    const handleElDrop = (e: DragEvent) => {
      e.preventDefault();
      const raw = e.dataTransfer?.getData('application/json');
      if (!raw) return;
      try {
        const item = JSON.parse(raw);
        // Convert screen coords to canvas coords
        if (dropEditor?.screenToPage) {
          const pagePoint = dropEditor.screenToPage({ x: e.clientX, y: e.clientY });
          onNodeDrop({ item, position: { x: pagePoint.x - 60, y: pagePoint.y - 40 } });
        } else {
          const rect = el.getBoundingClientRect();
          onNodeDrop({ item, position: { x: e.clientX - rect.left - 60, y: e.clientY - rect.top - 40 } });
        }
      } catch { /* ignore */ }
    };

    el.addEventListener('dragover', handleDragOver);
    el.addEventListener('drop', handleElDrop);
    return () => {
      el.removeEventListener('dragover', handleDragOver);
      el.removeEventListener('drop', handleElDrop);
    };
  }, [onNodeDrop]);

  return <div ref={ref} className="absolute inset-0 z-[5]" style={{ pointerEvents: visible ? 'auto' : 'none' }} />;
}

interface LessonCanvasProps {
  topicSlug: string;
  subtopicSlug: string;
  topicTitle: string;
  subtopicTitle: string;
  initialData: LessonCanvasData | null;
  initialRevision?: string | null;
  initialRecoveryId?: string;
  initialSavedRevision?: string | null;
  onOpenCanvasVersion?: (draftId?: string, canOpen?: () => boolean) => Promise<boolean>;
  siteId: string;
  watermark: string;
  backPath: string;
  audioNotesMode?: boolean;
  onToggleAudioNotes?: () => void;
}

export default function LessonCanvas({
  topicSlug,
  subtopicSlug,
  topicTitle,
  subtopicTitle,
  initialData,
  initialRevision,
  initialRecoveryId,
  initialSavedRevision,
  onOpenCanvasVersion,
  siteId,
  backPath,
  audioNotesMode,
  onToggleAudioNotes,
}: LessonCanvasProps) {
  const { isPresenting, fullscreenFallback, togglePresentation, registerPresentationGuard, presentationTool } = usePresentation();
  const [isLocked, setIsLocked] = useState(true);
  const isLockedRef = useRef(true);
  isLockedRef.current = isLocked;
  // Audio Notes split canvas: left/right paste target
  const [canvasSplitEnabled, setCanvasSplitEnabled] = useState(initialData?.canvasSplitEnabled || false);
  const canvasSplitEnabledRef = useRef(false);
  canvasSplitEnabledRef.current = canvasSplitEnabled;
  const [splitPasteSide, setSplitPasteSide] = useState<'left' | 'right'>('left');
  const splitPasteSideRef = useRef<'left' | 'right'>('left');
  splitPasteSideRef.current = splitPasteSide;
  const [showPublicCanvas, setShowPublicCanvas] = useState(false);
  const [publicCanvasData, setPublicCanvasData] = useState<PublicCanvasData | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const editorRef = useRef<Editor | null>(null);
  // Existing lessons opt in; new lessons start with a fixed scene.
  const [videoExportPayload, setVideoExportPayload] = useState<VideoPayload | null>(null);
  const [sceneLayout, setSceneLayout] = useState(initialData?.sceneLayout ?? !initialData);
  const sceneLayoutRef = useRef(sceneLayout);
  sceneLayoutRef.current = sceneLayout;
  const stageHostRef = useRef<HTMLDivElement>(null);
  const [stageScale, setStageScale] = useState(1);
  const previousStageRef = useRef({ enabled: sceneLayout, scale: 1 });
  const lastTrackedPageRef = useRef<string | null>(null);
  const audioSyncViewRef = useRef<{ pageId: ReturnType<Editor['getCurrentPageId']>; camera: ReturnType<typeof getSceneCamera> } | null>(null);
  const restoreAudioSyncView = useCallback((ed: Editor) => {
    const view = audioSyncViewRef.current;
    audioSyncViewRef.current = null;
    if (!view || !ed.getPage(view.pageId)) return;
    if (ed.getCurrentPageId() !== view.pageId) {
      // Restore the exact editing camera instead of snapping to the page's guide.
      lastTrackedPageRef.current = view.pageId;
      ed.setCurrentPage(view.pageId);
    }
    setSceneCamera(ed, view.camera, { force: true });
  }, []);

  useLayoutEffect(() => {
    const host = stageHostRef.current;
    if (!host) return;
    const measure = () => {
      const scale = Math.min(host.clientWidth / SCENE.width, host.clientHeight / SCENE.height);
      if (scale > 0) setStageScale(scale);
      const ed = editorRef.current;
      if (ed) ed.updateViewportScreenBounds(ed.getContainer());
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [showPublicCanvas]);

  useLayoutEffect(() => {
    if (!editor) return;
    const previous = previousStageRef.current;
    const cam = editor.getCamera();
    const logicalZoom = cam.z / (previous.enabled ? previous.scale : 1);
    editor.updateViewportScreenBounds(editor.getContainer());
    if (previous.enabled !== sceneLayout) {
      // Entering/leaving scene mode changes framing, never shape positions.
      const pid = editor.getCurrentPageId() as string;
      const guide = getActiveGuideForPage(pid);
      setSceneCamera(editor, { x: -guide.x, y: -guide.y, z: sceneLayout ? 1 : 0.75 }, { force: true });
    } else {
      editor.setCamera({ x: cam.x, y: cam.y, z: logicalZoom * (sceneLayout ? stageScale : 1) }, { force: true });
    }
    const current = editor.getCamera();
    setTldrawCamera(previous => previous?.x === current.x && previous.y === current.y && previous.z === current.z ? previous : current);
    previousStageRef.current = { enabled: sceneLayout, scale: stageScale };
  }, [editor, sceneLayout, stageScale, showPublicCanvas]);
  const [snapshot] = useState<unknown>(initialData?.snapshot || null);
  const [animationSteps, setAnimationSteps] = useState<AnimationStep[]>(() => initialData?.animationSteps?.map(normalizeGlowStep) ?? []);
  const [regionClock] = useState(createRegionPlaybackClock);
  const stepIndexById = useMemo(() => new Map(animationSteps.map((step, index) => [step.id, index])), [animationSteps]);
  const regionStartsRef = useRef<Record<string, number>>({});
  const previousRegionStepRef = useRef(-1);
  const audioRegionFiredRef = useRef(new Set<string>());
  const [subTopicLabels, setSubTopicLabels] = useState<SubTopicLabel[]>(initialData?.subTopicLabels || []);
  const [sidebarTitle, setSidebarTitle] = useState(initialData?.sidebarTitle || 'Topics');
  const sidebarTitleRef = useRef(sidebarTitle);
  sidebarTitleRef.current = sidebarTitle;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [showPages, setShowPages] = useState(false);
  const [mainTimeline, setMainTimeline] = useState<'hidden' | 'open' | 'collapsed'>('hidden');
  const [shapeAnimations, setShapeAnimations] = useState<Record<string, ShapeAnimationConfig>>(initialData?.shapeAnimations || {});
  const [currentStep, setCurrentStep] = useState(-1);
  const currentStepRef = useRef(currentStep);
  currentStepRef.current = currentStep;
  const [revealedTopicPages, setRevealedTopicPages] = useState<Set<string>>(new Set());
  const [revealedSubtitlePages, setRevealedSubtitlePages] = useState<Set<string>>(new Set());
  const [showAnimBar, setShowAnimBar] = useState(false);
  const [showLineConfig, setShowLineConfig] = useState(false);
  const [showNodes, setShowNodes] = useState(false);
  const [showSidebar, setShowSidebar] = useState(initialData?.showSidebar !== false);
  const showSidebarRef = useRef(showSidebar);
  showSidebarRef.current = showSidebar;
  const [showGuideBorder, setShowGuideBorder] = useState(true);
  const [bwMode, setBwMode] = useState(initialData?.bwMode || false);
  const [canvasMode, setCanvasMode] = useState<'main' | 'rough' | 'reveal'>('reveal');
  const roughMode = canvasMode === 'rough';
  const roughModeRef = useRef(roughMode);
  roughModeRef.current = roughMode;
  const [showModeDropdown, setShowModeDropdown] = useState(false);
  const canvasModeRef = useRef(canvasMode);
  canvasModeRef.current = canvasMode;
  const [helperShapeIds, setHelperShapeIds] = useState<Set<string>>(new Set(initialData?.helperShapeIds || []));
  const helperShapeIdsRef = useRef(helperShapeIds);
  helperShapeIdsRef.current = helperShapeIds;
  const [imageGlowColors, setImageGlowColors] = useState<Record<string, string>>(initialData?.imageGlowColors || {});
  const imageGlowColorsRef = useRef(imageGlowColors);
  imageGlowColorsRef.current = imageGlowColors;

  const [includeIntro, setIncludeIntro] = useState(initialData?.includeIntro === true);
  const includeIntroRef = useRef(includeIntro);
  const [introPageIds, setIntroPageIds] = useState<string[]>([]);
  const introPageIdsRef = useRef<string[]>([]);
  // Manually excluded pages remain separate from the intro switch.
  const [manuallyExcludedPages, setExcludedPages] = useState<Set<string>>(new Set(initialData?.excludedPages || []));
  const manuallyExcludedPagesRef = useRef(manuallyExcludedPages);
  manuallyExcludedPagesRef.current = manuallyExcludedPages;
  const excludedPages = useMemo(() => {
    const excluded = new Set(manuallyExcludedPages);
    if (!includeIntro) for (const id of introPageIds) excluded.add(id);
    return excluded;
  }, [includeIntro, introPageIds, manuallyExcludedPages]);
  const excludedPagesRef = useRef(excludedPages);
  excludedPagesRef.current = excludedPages;

  // ─── Global Audio Timeline state ───────────────────────────────────────
  const [showGlobalTimeline, setShowGlobalTimeline] = useState(false);
  const [audioSyncCardId, setAudioSyncCardId] = useState<string | null>(null);
  const [globalAudioDurations, setGlobalAudioDurations] = useState<Record<string, number>>(initialData?.globalAudioDurations || {});
  const globalAudioDurationsRef = useRef(globalAudioDurations);
  globalAudioDurationsRef.current = globalAudioDurations;
  const [globalAudioFileName, setGlobalAudioFileName] = useState<string>(initialData?.globalAudioFile || '');
  const globalAudioFileNameRef = useRef(globalAudioFileName);
  globalAudioFileNameRef.current = globalAudioFileName;
  const [narrationSource, setNarrationSource] = useState<NarrationSource | null>(null);
  const [audioRevision, reloadNarration] = useReducer(revision => revision + 1, 0);
  const [narrationError, setNarrationError] = useState('');
  const narrationSourceRef = useRef<NarrationSource | null>(null);
  const globalAudioRef = useRef<NarrationTransport | null>(null);
  const [globalAudioPlaying, setGlobalAudioPlaying] = useState(false);
  const syncNarratedRegionsRef = useRef<((now: number, revealingPage?: boolean) => void) | null>(null);
  const narratedRegionStartsRef = useRef(new Map<string, number>());
  const isNarratedRegionDue = useCallback((id: string) => {
    const start = narratedRegionStartsRef.current.get(id);
    const audio = globalAudioRef.current;
    return start !== undefined && !!audio && audio.currentTime >= start;
  }, []);
  const outgoingPageFrameRef = useRef<{ element: HTMLElement; frame: number; timeout: number } | null>(null);
  const clearOutgoingPageFrame = useCallback(() => {
    const previous = outgoingPageFrameRef.current;
    if (!previous) return;
    outgoingPageFrameRef.current = null;
    cancelAnimationFrame(previous.frame);
    clearTimeout(previous.timeout);
    previous.element.remove();
  }, []);
  const pageNarrationWaitRef = useRef<{ frame: number; timeout: number; audio: NarrationTransport; music: HTMLAudioElement | null; revealing: boolean } | null>(null);
  const cancelPageNarrationWait = useCallback((keepOutgoingFrame = false) => {
    const pending = pageNarrationWaitRef.current;
    if (pending) {
      cancelAnimationFrame(pending.frame);
      clearTimeout(pending.timeout);
    }
    pageNarrationWaitRef.current = null;
    if (!keepOutgoingFrame) clearOutgoingPageFrame();
    return pending;
  }, [clearOutgoingPageFrame]);
  useEffect(() => () => { cancelPageNarrationWait(); }, [cancelPageNarrationWait]);
  const [globalAudioCurrentTime, setGlobalAudioCurrentTime] = useState(0);
  const updateAudioSyncTime = useCallback((time: number) => {
    // The time readout is only mounted in editing mode. Playback regions read
    // the transport directly and do not need a recurring canvas rerender.
    if (!isLockedRef.current) setGlobalAudioCurrentTime(time);
  }, []);
  const [globalAudioDuration, setGlobalAudioDuration] = useState(0);
  const [audioSyncGap, setAudioSyncGap] = useState(() => normalizeAudioSyncGap(initialData?.audioSyncGap));
  const audioSyncGapRef = useRef(audioSyncGap);
  audioSyncGapRef.current = audioSyncGap;
  const audioGapHold = useRef<{ timer: ReturnType<typeof setTimeout>; animations: Animation[] } | null>(null);
  const finishAudioGap = useCallback(() => {
    const hold = audioGapHold.current;
    if (!hold) return;
    audioGapHold.current = null;
    clearTimeout(hold.timer);
    for (const animation of hold.animations) {
      if (animation.playState === 'paused') animation.play();
    }
    setGlobalAudioPlaying(false);
  }, []);
  const isAudioDrivenRef = useRef(false);
  const [audioCountdown, setAudioCountdown] = useState<number | null>(null); // null = no countdown, number = seconds remaining
  const audioCountdownRef = useRef<ReturnType<typeof setInterval> | null>(null); // true when presentation is auto-advancing via global audio
  const narrationStartTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpedPageRef = useRef<string | null>(null);
  const narrationStartStepRef = useRef(-1);
  const lastAudioFiredStepRef = useRef(-1);
  const seekFrameRef = useRef<number | null>(null);
  const seekAnchorRef = useRef<{ cards: ReturnType<typeof indexNarrationCards>['cards']; index: number; through: number } | null>(null);
  const seekSoundCutoffRef = useRef(-1);
  const navigationRevisionRef = useRef(0);
  const introSheenAudio = useRef<HTMLAudioElement | null>(null);
  const [introSheen, setIntroSheen] = useState<{ id: string; startedAt: number } | null>(null);
  const introSheenRef = useRef(introSheen);
  const stopIntroPlayback = useCallback(() => {
    if (narrationStartTimer.current !== null) clearTimeout(narrationStartTimer.current);
    narrationStartTimer.current = null;
    introSheenAudio.current?.pause();
    introSheenAudio.current = null;
    introSheenRef.current = null;
  }, []);
  const resetIntroPlayback = useCallback(() => {
    stopIntroPlayback();
    setIntroSheen(null);
  }, [stopIntroPlayback]);
  useEffect(() => stopIntroPlayback, [stopIntroPlayback]);

  const playIntroSheen = useCallback((id: string) => {
    const sheen = { id, startedAt: performance.now() };
    introSheenRef.current = sheen;
    setIntroSheen(sheen);
    const sound = new Audio('/sounds/intro-sheen.wav');
    sound.volume = INTRO_SHEEN_VOLUME;
    introSheenAudio.current = sound;
    sound.play().catch(() => {});
  }, []);

  // ─── Laser Sync state ──────────────────────────────────────────────────
  const [showLaserTimeline, setShowLaserTimeline] = useState(false);
  const syncTimelineOpen = showGlobalTimeline || showLaserTimeline;
  const mainTimelineOpen = mainTimeline === 'open' && !syncTimelineOpen;
  const timelinePanelOpen = mainTimelineOpen || syncTimelineOpen;
  const [laserStrokes, setLaserStrokes] = useState<Record<string, import('./types').LaserStroke[]>>(initialData?.laserStrokes || {});
  const laserStrokesRef = useRef(laserStrokes);
  laserStrokesRef.current = laserStrokes;
  const [laserTimings, setLaserTimings] = useState<Record<string, number>>(initialData?.laserTimings || {});
  const laserTimingsRef = useRef(laserTimings);
  laserTimingsRef.current = laserTimings;
  // Track which pages had laser drawn during current presenting session
  const laserDrawnPagesRef = useRef<Set<string>>(new Set());
  const laserSessionStrokesRef = useRef<Record<string, import('./types').LaserStroke[]>>({});

  // ─── Highlight mode state ──────────────────────────────────────────────
  const [highlightRegions, setHighlightRegions] = useState<HighlightRegion[]>(initialData?.highlightRegions || []);
  const preloadStepIds = useMemo(() => new Set(animationSteps.filter(step => step.preload).map(step => step.id)), [animationSteps]);
  const preloadableStepIds = useMemo(() => {
    const brushHighlights = new Set(highlightRegions.filter(region => region.type === 'highlight' && region.brush).map(region => region.stepId));
    return new Set(animationSteps.filter(step => step.preload || ((step.action || 'enter') === 'enter' &&
      !step.introEffect && !step.audio && !step.exitShapeIds?.length && step.shapeIds.length &&
      (!isOverlayStep(step) || brushHighlights.has(step.id)))).map(step => step.id));
  }, [animationSteps, highlightRegions]);
  const { preloadedImagesByPage, openingImagesByPage } = useMemo(() => {
    const pages = new Map<string, Set<string>>();
    const openings = new Map<string, Set<string>>();
    const add = (page: string, id: string, opensWithPage = false) => {
      if (editor?.getShape(id as TLShapeId)?.type !== 'image') return;
      const ids = pages.get(page) ?? new Set<string>();
      ids.add(id);
      pages.set(page, ids);
      if (opensWithPage) {
        const openingIds = openings.get(page) ?? new Set<string>();
        openingIds.add(id);
        openings.set(page, openingIds);
      }
    };
    for (const step of animationSteps) if (step.preload && step.pageId && !isOverlayStep(step)) {
      for (const id of step.shapeIds) add(step.pageId, id, true);
    }
    for (const region of highlightRegions) if (preloadStepIds.has(region.stepId)) add(region.pageId, region.imageShapeId);
    return { preloadedImagesByPage: pages, openingImagesByPage: openings };
  }, [editor, animationSteps, highlightRegions, preloadStepIds]);
  const { ready: readyPreloadedImages, warmed: warmedPlaybackImages } = usePreloadedImages(editor, isLocked, preloadedImagesByPage);
  const readyPreloadedImagesRef = useRef(readyPreloadedImages);
  useLayoutEffect(() => { readyPreloadedImagesRef.current = readyPreloadedImages; }, [readyPreloadedImages]);
  const regionsByPage = useMemo(() => {
    const pages = new Map<string, HighlightRegion[]>();
    for (const region of highlightRegions) {
      const regions = pages.get(region.pageId) ?? [];
      regions.push(region);
      pages.set(region.pageId, regions);
    }
    return pages;
  }, [highlightRegions]);
  const timedRegions = useMemo(() => highlightRegions.flatMap(region => {
    if (preloadStepIds.has(region.stepId)) return [];
    if (region.brush && region.type === 'highlight') return [{ region, duration: BRUSH_HIGHLIGHT_SECONDS }];
    if ((region.path?.length ?? 0) < 3) return [];
    if (region.type === 'glow') return [{ region, duration: GLOW_SECONDS }];
    if (region.type === 'mask' && region.revealType === 'swipe') return [{ region, duration: SWIPE_SECONDS }];
    return [];
  }), [highlightRegions, preloadStepIds]);
  const highlightRegionsRef = useRef(highlightRegions);
  highlightRegionsRef.current = highlightRegions;
  const pendingRegions = useMemo(() => getPendingQueueRegions(highlightRegions, animationSteps), [highlightRegions, animationSteps]);
  const pendingRegionIds = useMemo(() => new Set(pendingRegions.map(region => region.id)), [pendingRegions]);
  const queuedRegionStepIds = useMemo(() => new Set(highlightRegions
    .filter(region => usesRegionQueue(region) && !pendingRegionIds.has(region.id)).map(region => region.stepId)), [highlightRegions, pendingRegionIds]);
  const strokeStepIds = useMemo(() => new Set(highlightRegions
    .filter(region => !pendingRegionIds.has(region.id)).map(region => region.stepId)), [highlightRegions, pendingRegionIds]);
  const [brushMode, setBrushMode] = useState<'draw' | 'draw-highlight' | 'queue' | 'edit' | null>(null);
  const [straightenHighlightStrokes, setStraightenHighlightStrokes] = useState(true);
  const [queueChoiceIds, setQueueChoiceIds] = useState<string[]>([]);
  const [queueOrder, setQueueOrder] = useState<string[]>([]);
  const [queuedStrokeHistory, setQueuedStrokeHistory] = useState<{ regionId: string; stepId: string }[]>([]);
  const latestQueuedStroke = queuedStrokeHistory.findLast(({ regionId, stepId }) =>
    queuedRegionStepIds.has(stepId) && highlightRegions.some(region => region.id === regionId && region.stepId === stepId)
  );
  const queueBadgeNumbers = useMemo(() => {
    const numbers = new Map(queueOrder.map((id, index) => [id, index + 1]));
    for (const { id } of pendingRegions) {
      if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
    }
    return numbers;
  }, [queueOrder, pendingRegions]);
  const queueUndo = useRef<string[]>([]);
  const queueRedo = useRef<HighlightRegion[]>([]);
  const [brushDiameter, setBrushDiameter] = useState(24);
  const [brushError, setBrushError] = useState('');
  const [showQueueReview, setShowQueueReview] = useState(false);
  const visiblePendingRegions = useMemo(() => includeIntro ? pendingRegions
    : pendingRegions.filter(region => !introPageIds.includes(region.pageId)), [includeIntro, pendingRegions, introPageIds]);
  const ensureRegionsQueued = useCallback(() => {
    if (!visiblePendingRegions.length) return true;
    setShowQueueReview(true);
    return false;
  }, [visiblePendingRegions]);
  useLayoutEffect(() => registerPresentationGuard(ensureRegionsQueued), [registerPresentationGuard, ensureRegionsQueued]);
  useEffect(() => {
    if (!visiblePendingRegions.length) setShowQueueReview(false);
  }, [visiblePendingRegions.length]);

  // Narration may batch several steps at one timestamp. Advance by audio time,
  // keeping only the regions that are changing on any given frame.
  useEffect(() => {
    if (!isLocked || !globalAudioPlaying || !globalAudioRef.current || !editor || !timedRegions.length) return;
    const audio = globalAudioRef.current;
    const starts = regionStartsRef.current;
    const entries = computeTimedEntries({
      steps: animationSteps, pageIds: editor.getPages().filter(page => includeIntro || !page.meta.introPage).map(page => page.id),
      durations: globalAudioDurations,
      pageTopicVisible: pageTopicVisibleRef.current, pageSubtitleVisible: pageSubtitleVisibleRef.current,
      pageTopicModes: pageTopicModesRef.current, pageSubtitleModes: pageSubtitleModesRef.current,
    });
    const times = new Map(entries.map(entry => [entry.id, entry.start]));
    const pageOpenTimes = new Map(entries.filter(entry => entry.pageEntry).map(entry => [entry.pageId, entry.start]));
    if (roughMode) {
      let groupStart = 0;
      for (const step of animationSteps) {
        if (step.cameraPosition) groupStart = step.audioStartTime ?? groupStart;
        times.set(step.id, groupStart);
      }
    }
    const cues = timedRegions.flatMap(({ region, duration }) => {
      const start = times.get(region.stepId);
      if (start === undefined || start > audio.currentTime) {
        regionClock.set(region.id, -1);
        delete starts[region.id];
        audioRegionFiredRef.current.delete(region.id);
      }
      const stepIndex = stepIndexById.get(region.stepId) ?? -1;
      const sound = stepIndex < narrationStartStepRef.current ? undefined : getTimedRegionSound(region);
      const waitsForImage = region.type === 'highlight' && !!region.brush && !roughMode && start === pageOpenTimes.get(region.pageId) &&
        preloadedImagesByPage.get(region.pageId)?.has(region.imageShapeId);
      return start === undefined ? [] : [{ id: region.id, start, renderStart: start, duration, sound,
        pageId: region.pageId, imageId: region.imageShapeId, waitsForImage }];
    }).sort((a, b) => a.start - b.start);
    narratedRegionStartsRef.current = new Map(cues.map(cue => [cue.id, cue.start]));
    const active = new Map<string, (typeof cues)[number]>();
    const waiting = new Map<string, { cue: (typeof cues)[number]; enteredPage: boolean }>();
    let cursor = 0;
    let previousTime = -1;
    let frame = 0;
    const activate = (cue: (typeof cues)[number], time: number, now: number) => {
      if (time - cue.renderStart < cue.duration) {
        active.set(cue.id, cue);
        if (cue.sound && cue.start > seekSoundCutoffRef.current && !audioRegionFiredRef.current.has(cue.id)) {
          playTimedRegionSound(cue.sound);
        }
      } else {
        regionClock.set(cue.id, cue.duration);
        starts[cue.id] = now - cue.duration * 1000;
      }
      audioRegionFiredRef.current.add(cue.id);
    };
    const sync = (now: number, revealingPage = false) => {
      if (audioGapHold.current || (pageNarrationWaitRef.current && !revealingPage)) return;
      const time = audio.currentTime;
      const pageId = editor.getCurrentPageId();
      if (time < previousTime) {
        // A backward seek can hide future cues and reactivate completed ones.
        while (cursor > 0 && cues[cursor - 1].start > time) {
          const cue = cues[--cursor];
          active.delete(cue.id);
          waiting.delete(cue.id);
          cue.renderStart = cue.start;
          delete starts[cue.id];
          regionClock.set(cue.id, -1);
          audioRegionFiredRef.current.delete(cue.id);
        }
        for (let i = 0; i < cursor; i++) {
          const cue = cues[i];
          if (!waiting.has(cue.id) && time < cue.renderStart + cue.duration) active.set(cue.id, cue);
        }
      }
      previousTime = time;
      while (cursor < cues.length && cues[cursor].start <= time) {
        const cue = cues[cursor++];
        const onPage = pageId === cue.pageId;
        if (cue.waitsForImage && cue.start > seekSoundCutoffRef.current && (onPage || time - cue.start < cue.duration) &&
            (!onPage || !readyPreloadedImagesRef.current.has(cue.imageId))) {
          waiting.set(cue.id, { cue, enteredPage: onPage });
          regionClock.set(cue.id, -1);
          continue;
        }
        activate(cue, time, now);
      }
      for (const [id, entry] of waiting) {
        const { cue } = entry;
        if (pageId === cue.pageId) {
          entry.enteredPage = true;
          if (!readyPreloadedImagesRef.current.has(cue.imageId)) continue;
          cue.renderStart = time;
        } else if (!entry.enteredPage && time - cue.start < cue.duration && cue.start > seekSoundCutoffRef.current) continue;
        waiting.delete(id);
        activate(cue, time, now);
      }
      for (const { id, renderStart, duration } of active.values()) {
        const elapsed = Math.min(time - renderStart, duration);
        regionClock.set(id, elapsed);
        starts[id] = now - elapsed * 1000;
        if (elapsed >= duration) active.delete(id);
      }
    };
    syncNarratedRegionsRef.current = sync;
    const tick = (now: number) => {
      if (audioGapHold.current) return;
      sync(now);
      frame = requestAnimationFrame(tick);
    };
    tick(performance.now());
    return () => {
      syncNarratedRegionsRef.current = null;
      cancelAnimationFrame(frame);
    };
  }, [isLocked, timedRegions, regionClock, animationSteps, globalAudioPlaying, globalAudioDurations, editor, roughMode, includeIntro, stepIndexById, preloadedImagesByPage]);

  // Manual reveals continue past the next step and restart when rewound.
  useEffect(() => {
    if (isLocked && globalAudioPlaying && globalAudioRef.current && editor) return;
    audioRegionFiredRef.current.clear();
    if (!isLocked || currentStep < 0) {
      regionStartsRef.current = {};
      previousRegionStepRef.current = -1;
      regionClock.clear();
      return;
    }
    const rewinding = currentStep < previousRegionStepRef.current;
    previousRegionStepRef.current = currentStep;
    const starts = regionStartsRef.current;
    const valid = new Set(timedRegions.map(({ region }) => region.id));
    for (const id of Object.keys(starts)) {
      if (valid.has(id)) continue;
      delete starts[id];
      regionClock.set(id, undefined);
    }
    const active = new Map<string, number>();
    for (const { region, duration } of timedRegions) {
      const index = stepIndexById.get(region.stepId) ?? -1;
      if (index < 0 || index > currentStep || rewinding && index >= currentStep) delete starts[region.id];
      if (index === currentStep && starts[region.id] === undefined) {
        starts[region.id] = performance.now();
        const sound = getTimedRegionSound(region);
        if (sound && (!jumpedPageRef.current || region.pageId === editor?.getCurrentPageId())) playTimedRegionSound(sound);
      }
      if (starts[region.id] !== undefined) active.set(region.id, duration);
      else regionClock.set(region.id, undefined);
    }
    let frame: number | undefined;
    const tick = (now: number) => {
      for (const [id, duration] of active) {
        const elapsed = Math.min(duration, Math.max(0, (now - starts[id]) / 1000));
        regionClock.set(id, elapsed);
        if (elapsed >= duration) active.delete(id);
      }
      if (active.size) frame = requestAnimationFrame(tick);
    };
    tick(performance.now());
    return () => { if (frame !== undefined) cancelAnimationFrame(frame); };
  }, [currentStep, isLocked, timedRegions, regionClock, stepIndexById, globalAudioPlaying, editor]);

  const [highlightDrawing, setHighlightDrawing] = useState(false);
  const highlightDrawingRef = useRef(false);
  highlightDrawingRef.current = highlightDrawing;
  const [cloudHighlightMode, setCloudHighlightMode] = useState(false);
  const cloudHighlightModeRef = useRef(false);
  cloudHighlightModeRef.current = cloudHighlightMode;
  const [highlightColor, setHighlightColor] = useState('#FFE66D');
  const [editingHighlightId, setEditingHighlightId] = useState<string | null>(null);
  const [maskDrawing, setMaskDrawing] = useState(false);
  const maskDrawingRef = useRef(false);
  maskDrawingRef.current = maskDrawing;
  const [freehandMaskDrawing, setFreehandMaskDrawing] = useState<FreehandTool | false>(false);
  const outlineDrawing = !isLocked && canvasMode === 'reveal' && !!freehandMaskDrawing && freehandMaskDrawing !== 'fade';
  const brushDrawing = !isLocked && canvasMode === 'reveal' && (brushMode === 'draw' || brushMode === 'draw-highlight');
  const drawingSwipeMask = outlineDrawing || brushDrawing;
  const timelineTemporarilyHidden = drawingSwipeMask || (canvasMode === 'reveal' && highlightDrawing);
  const audioSyncVisible = showGlobalTimeline && !isLocked && !isPresenting && !showPublicCanvas && !timelineTemporarilyHidden;
  const audioSyncDocked = sceneLayout && audioSyncVisible;
  const managingStrokes = !isLocked && (brushMode === 'queue' || brushMode === 'edit');
  const hideCanvasEditingToolbar = drawingSwipeMask || managingStrokes || (mainTimelineOpen && !timelineTemporarilyHidden);
  const freehandMaskDrawingRef = useRef<FreehandTool | false>(false);
  freehandMaskDrawingRef.current = freehandMaskDrawing;
  const [pointerArrows, setPointerArrows] = useState<PointerArrow[]>(initialData?.pointerArrows || []);
  const pointerArrowsRef = useRef(pointerArrows);
  pointerArrowsRef.current = pointerArrows;
  const [pointerPlacing, setPointerPlacing] = useState(false);
  const [editingArrowId, setEditingArrowId] = useState<string | null>(null);
  const [showToolsDropdown, setShowToolsDropdown] = useState(false);
  const [showGuideZoomPicker, setShowGuideZoomPicker] = useState(false);
  const [highlightedStepId, setHighlightedStepId] = useState<string | null>(null);
  const [strokeRevealRequest, setStrokeRevealRequest] = useState<(TimelineRevealRequest & { timeline: 'main' | 'audio' }) | null>(null);
  const { hiddenTools, setPreference: setToolbarPreference, ready: toolbarPreferencesReady, error: toolbarPreferencesError } = useToolbarPreferences();
  // Opt-in controls use a separate preference key so existing hidden-tool lists still default to off.
  const toolbarToolEnabled = (id: string) => OPT_IN_TOOLBAR_TOOLS.has(id) ? hiddenTools.has(`show-${id}`) : !hiddenTools.has(id);
  const pendingHighlightsRef = useRef<{ region: HighlightRegion; step: AnimationStep }[]>([]);
  const quickPlay = true;
  const [showGlowOnePicker, setShowGlowOnePicker] = useState(false);
  const globalAudioPlayingRef = useRef(globalAudioPlaying);
  globalAudioPlayingRef.current = globalAudioPlaying;
  const revealedTopicPagesRef = useRef(revealedTopicPages);
  revealedTopicPagesRef.current = revealedTopicPages;
  const revealedSubtitlePagesRef = useRef(revealedSubtitlePages);
  revealedSubtitlePagesRef.current = revealedSubtitlePages;

  // ─── Reconcile highlight regions with timeline steps on mount ─────────
  useEffect(() => {
    if (highlightRegions.length === 0) return;
    const steps = animationStepsRef.current;
    const existingStepIds = new Set(steps.map(s => s.id));
    const missing = highlightRegions.filter(r => !usesRegionQueue(r) && !existingStepIds.has(r.stepId));
    if (missing.length === 0) return;
    // Deduplicate — don't add steps that would create duplicate IDs
    const newStepIds = new Set<string>();
    const newSteps: AnimationStep[] = [];
    for (const r of missing) {
      if (newStepIds.has(r.stepId)) continue;
      newStepIds.add(r.stepId);
      newSteps.push({
        id: r.stepId,
        shapeIds: [r.imageShapeId],
        animation: 'appear' as AnimationType,
        duration: r.type === 'glow' ? GLOW_SECONDS * 1000 : 800,
        label: r.type === 'glow' ? GLOW_STEP_LABEL : 'Highlight',
        action: 'enter' as StepAction,
        pageId: r.pageId,
      });
    }
    if (newSteps.length > 0) {
      setAnimationSteps(prev => {
        // Final safety: filter out any IDs already in prev
        const prevIds = new Set(prev.map(s => s.id));
        const safeNew = newSteps.filter(s => !prevIds.has(s.id));
        return safeNew.length > 0 ? [...prev, ...safeNew] : prev;
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ─── Background music state ─────────────────────────────────────────────
  const bgMusicRef = useRef<HTMLAudioElement | null>(null);
  const [bgMusicEnabled, setBgMusicEnabled] = useState(false);
  const [bgMusicLoop, setBgMusicLoop] = useState(true);
  const [bgMusicVolume, setBgMusicVolume] = useState(0.3);
  const [bgMusicLoaded, setBgMusicLoaded] = useState(false);

  // Per-page topic/subtitle data (keyed by pageId)
  const [pageTopics, setPageTopics] = useState<Record<string, string>>(initialData?.pageTopics || {});
  const [pageSubtitles, setPageSubtitles] = useState<Record<string, string>>(initialData?.pageSubtitles || {});
  const [pageTopicColors, setPageTopicColors] = useState<Record<string, string>>(initialData?.pageTopicColors || {});
  const [pageSubtitleColors, setPageSubtitleColors] = useState<Record<string, string>>(initialData?.pageSubtitleColors || {});
  const [pageTopicBorderColors, setPageTopicBorderColors] = useState<Record<string, string>>(initialData?.pageTopicBorderColors || {});
  const [pageSubtitleBorderColors, setPageSubtitleBorderColors] = useState<Record<string, string>>(initialData?.pageSubtitleBorderColors || {});
  const [pageTopicAnimations, setPageTopicAnimations] = useState<Record<string, string>>(initialData?.pageTopicAnimations || {});
  const [pageSubtitleAnimations, setPageSubtitleAnimations] = useState<Record<string, string>>(initialData?.pageSubtitleAnimations || {});
  // 'preload' = visible immediately, 'animate' = needs right-arrow to appear
  const [pageTopicModes, setPageTopicModes] = useState<Record<string, 'preload' | 'animate'>>(initialData?.pageTopicModes || {});
  const [pageSubtitleModes, setPageSubtitleModes] = useState<Record<string, 'preload' | 'animate'>>(initialData?.pageSubtitleModes || {});
  const [topicColorPickerOpen, setTopicColorPickerOpen] = useState(false);
  const [subtitleColorPickerOpen, setSubtitleColorPickerOpen] = useState(false);
  // Track which pages have topic/subtitle visible (toggled by toolbar buttons)
  const [pageTopicVisible, setPageTopicVisible] = useState<Set<string>>(() => new Set(initialData?.pageTopicVisible || Object.keys(initialData?.pageTopics || {})));
  const [pageSubtitleVisible, setPageSubtitleVisible] = useState<Set<string>>(() => new Set(initialData?.pageSubtitleVisible || Object.keys(initialData?.pageSubtitles || {})));
  const [guideResizeTick, setGuideResizeTick] = useState(0);
  // Multiple guide borders — per-page positions, shared count
  // guideBordersMap: { [pageId]: [{x,y}, ...] }
  // guideCountMap: per-page guide count (default 1)
  const [guideBordersMap, setGuideBordersMap] = useState<Record<string, { x: number; y: number }[]>>(
    initialData?.guideBordersMap || (initialData?.guideBorders ? { '_default': initialData.guideBorders } : {})
  );
  const [guideCountMap, setGuideCountMap] = useState<Record<string, number>>(
    initialData?.guideCountMap || (initialData?.guideCount ? { '_default': initialData.guideCount } : {})
  );
  const [activeGuideMap, setActiveGuideMap] = useState<Record<string, number>>(initialData?.activeGuideMap || {});
  const activeGuideMapRef = useRef(activeGuideMap);
  activeGuideMapRef.current = activeGuideMap;
  const [guidePageId, setGuidePageId] = useState('');
  // Guide height presets (width is always auto = screen width at 75%)
  type GuidePreset = { name: string; h: number };
  const [guidePresets, setGuidePresets] = useState<GuidePreset[]>([]);
  const [guideCustomH, setGuideCustomH] = useState<number | null>(initialData?.guideCustomH || null); // null = auto
  const [showGuidePanel, setShowGuidePanel] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetH, setNewPresetH] = useState('');
  const [showAddPreset, setShowAddPreset] = useState(false);

  // Load guide presets on mount
  useEffect(() => {
    fetch('/__load-guide-presets').then(r => r.json()).then((data: GuidePreset[]) => {
      if (Array.isArray(data)) setGuidePresets(data);
    }).catch(() => {});
  }, []);

  const saveGuidePresets = (presets: GuidePreset[]) => {
    setGuidePresets(presets);
    fetch('/__save-guide-presets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(presets) }).catch(() => {});
  };

  // Auto guide height in page coordinates (no strip subtraction — strip varies per page)
  const getAutoGuidePageH = () => {
    const fullscreenTotalH = window.innerHeight + 78;
    const toolbarHeight = 47;
    const screenH = fullscreenTotalH - toolbarHeight - 47;
    return Math.round(screenH / 0.75);
  };
  const autoGuidePageH = getAutoGuidePageH();
  const guideBordersMapRef = useRef(guideBordersMap);
  guideBordersMapRef.current = guideBordersMap;
  const guideCountMapRef = useRef(guideCountMap);
  guideCountMapRef.current = guideCountMap;
  const guideCustomHRef = useRef(guideCustomH);
  guideCustomHRef.current = guideCustomH;

  // Helper: get guide count for a specific page (default 1)
  const getGuideCountForPage = useCallback((pageId: string): number => {
    return guideCountMapRef.current[pageId] ?? guideCountMapRef.current['_default'] ?? 1;
  }, []);

  // Helper: get guide borders for the current page, falling back to defaults
  const getGuideBordersForPage = useCallback((pageId: string): { x: number; y: number }[] => {
    const count = getGuideCountForPage(pageId);
    const existing = guideBordersMapRef.current[pageId];
    if (existing && existing.length === count) return existing;
    // Generate defaults or pad/trim to match count
    const base = existing || guideBordersMapRef.current['_default'] || [];
    if (sceneLayoutRef.current) return resolveSceneGuides(count, base);
    const result: { x: number; y: number }[] = [];
    for (let i = 0; i < count; i++) {
      result.push(base[i] || { x: i * 50, y: 0 });
    }
    return result;
  }, [getGuideCountForPage]);
  const getActiveGuideIndex = (pageId: string) => clampGuideIndex(
    activeGuideMapRef.current[pageId] ?? 0, getGuideCountForPage(pageId)
  );
  const getActiveGuideForPage = (pageId: string) => getGuideBordersForPage(pageId)[
    sceneLayoutRef.current ? getActiveGuideIndex(pageId) : 0
  ] || { x: 0, y: 0 };
  const currentGuidePageId = guidePageId || (editor?.getCurrentPageId() as string) || '';
  const activeGuideIndex = getActiveGuideIndex(currentGuidePageId);
  const guideDragRef = useRef<{ idx: number; startX: number; startY: number; origOffX: number; origOffY: number } | null>(null);
  useEffect(() => {
    const onResize = () => setGuideResizeTick(t => t + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // ─── Load background music from /public/sounds/bgmusic.mp3 (global) ─────
  useEffect(() => {
    const audio = new Audio('/sounds/bgmusic.mp3');
    audio.preload = 'auto';
    audio.loop = true;
    audio.volume = 0.3;
    const handleCanPlay = () => {
      bgMusicRef.current = audio;
      setBgMusicLoaded(true);
    };
    const handleError = () => {
      setBgMusicLoaded(false);
    };
    audio.addEventListener('canplaythrough', handleCanPlay);
    audio.addEventListener('error', handleError);
    return () => {
      audio.removeEventListener('canplaythrough', handleCanPlay);
      audio.removeEventListener('error', handleError);
      audio.pause();
      audio.src = '';
      bgMusicRef.current = null;
      setBgMusicLoaded(false);
    };
  }, []);

  // Sync bg music loop + volume
  useEffect(() => {
    if (!bgMusicRef.current) return;
    bgMusicRef.current.loop = bgMusicLoop;
    bgMusicRef.current.volume = bgMusicVolume;
  }, [bgMusicLoop, bgMusicVolume]);

  const [pendingNode, setPendingNode] = useState<{ item: any; position: { x: number; y: number } } | null>(null);
  const [pickingDestinationForStep, setPickingDestinationForStep] = useState<string | null>(null);
  const [pickOriginalPosition, setPickOriginalPosition] = useState<{ x: number; y: number } | null>(null);
  const [isSaved, setIsSaved] = useState(true);
  const isDirtyRef = useRef(false);
  // Helper: mark canvas as dirty (unsaved changes) — used by all change handlers
  const markDirty = useCallback(() => {
    if (isDirtyRef.current) return; // already dirty, skip state update to avoid re-render
    isDirtyRef.current = true;
    setIsSaved(false);
  }, []);

  const setCanvasTool = useCallback((tool: 'highlight' | 'cloud' | 'rect' | FreehandTool | 'pointer' | NonNullable<typeof brushMode> | null) => {
    const freehandTool = tool === 'fade' ? tool : FREEHAND_OUTLINE_TOOLS.find(option => option.mode === tool)?.mode ?? false;
    setBrushMode(tool === 'draw' || tool === 'draw-highlight' || tool === 'queue' || tool === 'edit' ? tool : null);
    setQueueChoiceIds([]);
    if (tool === 'queue') {
      setQueueOrder(getPendingQueueRegions(highlightRegionsRef.current, animationStepsRef.current).map(region => region.id));
    }
    setBrushError('');
    setHighlightDrawing(tool === 'highlight' || tool === 'cloud');
    setCloudHighlightMode(tool === 'cloud');
    setMaskDrawing(tool === 'rect');
    setFreehandMaskDrawing(freehandTool);
    setPointerPlacing(tool === 'pointer');
    setEditingHighlightId(null);
    setEditingArrowId(null);
    const ed = editorRef.current;
    if (ed && !isLockedRef.current) {
      ed.selectNone();
      ed.updateInstanceState({ isReadonly: tool === 'highlight' || tool === 'cloud' || tool === 'rect' || !!freehandTool });
    }
  }, []);
  const leaveCanvasTool = useCallback(() => {
    if (brushMode || highlightDrawing || maskDrawing || freehandMaskDrawing || pointerPlacing) setCanvasTool(null);
  }, [brushMode, highlightDrawing, maskDrawing, freehandMaskDrawing, pointerPlacing, setCanvasTool]);

  const findQueueDraftHistory = useCallback((redo: boolean, drawingToolsOnly: boolean) => {
    const ed = editorRef.current;
    if (!ed || isLockedRef.current) return;
    const steps = new Set(animationStepsRef.current.map(step => step.id));
    const isEligible = (region: HighlightRegion | undefined): region is HighlightRegion =>
      !!region && !steps.has(region.stepId) && (!drawingToolsOnly || DRAWING_HISTORY_LABELS.has(queuedRegionStep(region).label));
    if (redo) {
      const index = queueRedo.current.findLastIndex(region => isEligible(region) && !!ed.getShape(region.imageShapeId as TLShapeId));
      if (index >= 0) return { index, region: queueRedo.current[index] };
      return;
    }
    const regionsById = new Map(highlightRegionsRef.current.map(region => [region.id, region]));
    const index = queueUndo.current.findLastIndex(id => isEligible(regionsById.get(id)));
    const region = index >= 0 ? regionsById.get(queueUndo.current[index]) : undefined;
    if (region) return { index, region };
  }, []);

  const applyQueueDraftHistory = useCallback((redo: boolean, drawingToolsOnly = false) => {
    const entry = findQueueDraftHistory(redo, drawingToolsOnly);
    if (!entry) return false;
    const { index, region } = entry;
    const regions = highlightRegionsRef.current;
    if (redo) {
      if (region.brush && hasBlockingBrushOverlap(region.brush, regions.filter(other => other.pageId === region.pageId && other.imageShapeId === region.imageShapeId))) {
        setBrushError('Stroke could not be restored because it overlaps too much or overlaps Free S.');
        return true;
      }
      queueRedo.current.splice(index, 1);
      queueUndo.current.push(region.id);
      highlightRegionsRef.current = [...regions, region];
    } else {
      queueUndo.current.splice(index, 1);
      queueRedo.current.push(region);
      highlightRegionsRef.current = regions.filter(candidate => candidate.id !== region.id);
    }
    setBrushError('');
    setHighlightRegions(highlightRegionsRef.current);
    markDirty();
    return true;
  }, [findQueueDraftHistory, markDirty]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || (!event.metaKey && !event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (applyQueueDraftHistory(key === 'y' || event.shiftKey)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [applyQueueDraftHistory]);

  const rememberActiveGuide = (pageId: string, index: number) => {
    const next = { ...activeGuideMapRef.current, [pageId]: clampGuideIndex(index, getGuideCountForPage(pageId)) };
    activeGuideMapRef.current = next;
    setActiveGuideMap(next);
    markDirty();
  };

  const selectSceneGuide = (index: number, frame = true) => {
    if (!editor) return;
    const pageId = editor.getCurrentPageId() as string;
    rememberActiveGuide(pageId, index);
    if (!isLocked) setShowGuideBorder(true);
    if (frame) {
      const origin = getActiveGuideForPage(pageId);
      setSceneCamera(editor, { x: -origin.x, y: -origin.y, z: 1 }, { force: true });
    }
  };

  const fitSelectedImage = () => {
    if (!editor || isLocked || !sceneLayout || brushMode === 'queue') return;
    const [image, ...otherShapes] = editor.getSelectedShapes();
    if (image?.type !== 'image' || otherShapes.length > 0) return;
    const pageId = editor.getCurrentPageId();
    const guide = getActiveGuideForPage(pageId);
    const fitted = getSceneImageFit(editor, image, guide);
    if (!fitted) return;
    editor.markHistoryStoppingPoint('fit image to guide');
    editor.run(() => {
      editor.reparentShapes([image.id], pageId);
      editor.updateShape(fitted);
    });
    selectSceneGuide(getActiveGuideIndex(pageId));
  };

  const addGuide = () => {
    if (!editor) return;
    const pageId = editor.getCurrentPageId() as string;
    const origins = getGuideBordersForPage(pageId);
    const origin = sceneLayout ? nextSceneOrigin(origins) : { x: origins.length * 50, y: 0 };
    const borders = { ...guideBordersMapRef.current, [pageId]: [...origins, origin] };
    const counts = { ...guideCountMapRef.current, [pageId]: origins.length + 1 };
    guideBordersMapRef.current = borders;
    guideCountMapRef.current = counts;
    setGuideBordersMap(borders);
    setGuideCountMap(counts);
    if (sceneLayout) selectSceneGuide(origins.length);
    markDirty();
  };

  const removeLastGuide = () => {
    if (!editor) return;
    const pageId = editor.getCurrentPageId() as string;
    const origins = getGuideBordersForPage(pageId);
    if (origins.length <= 1) return;
    const wasRemoved = getActiveGuideIndex(pageId) === origins.length - 1;
    const borders = { ...guideBordersMapRef.current, [pageId]: origins.slice(0, -1) };
    const counts = { ...guideCountMapRef.current, [pageId]: origins.length - 1 };
    guideBordersMapRef.current = borders;
    guideCountMapRef.current = counts;
    setGuideBordersMap(borders);
    setGuideCountMap(counts);
    // Removing a guide never deletes the images or other content on the page.
    rememberActiveGuide(pageId, getActiveGuideIndex(pageId));
    if (sceneLayout && wasRemoved) selectSceneGuide(getActiveGuideIndex(pageId));
    markDirty();
  };

  const fitInsertedImages = (ed: Editor, pageId: string, images: TLImageShape[]) => {
    const cameras = new Map<string, NonNullable<AnimationStep['cameraPosition']>>();
    if (!sceneLayoutRef.current || !images.length || ed.getCurrentPage().meta.introPage) return cameras;

    const origins = [...getGuideBordersForPage(pageId)];
    const newIds = new Set(images.map(image => image.id));
    const existing = ed.getCurrentPageShapes()
      .filter(shape => shape.type === 'image' && !newIds.has(shape.id))
      .flatMap(shape => ed.getShapePageBounds(shape) ?? []);
    const occupied = (origin: { x: number; y: number }) => existing.some(box =>
      box.x < origin.x + SCENE.width && box.maxX > origin.x &&
      box.y < origin.y + SCENE.height && box.maxY > origin.y,
    );
    let index = getActiveGuideIndex(pageId);
    let lastIndex = index;
    ed.run(() => {
      for (const image of images) {
        const asset = image.props.assetId ? ed.getAsset(image.props.assetId) : undefined;
        const width = asset?.type === 'image' ? asset.props.w : image.props.w;
        const height = asset?.type === 'image' ? asset.props.h : image.props.h;
        const needsGuide = cameras.size > 0 || occupied(origins[index]);
        const origin = needsGuide ? nextSceneOrigin(origins) : origins[index];
        const fit = fitImageToScene(width, height, origin);
        if (!fit) continue;
        if (needsGuide) {
          index = origins.length;
          origins.push(origin);
        }
        ed.reparentShapes([image.id], ed.getCurrentPageId());
        ed.updateShape({ id: image.id, type: 'image', x: fit.x, y: fit.y, rotation: 0,
          props: { w: fit.w, h: fit.h, crop: null } });
        cameras.set(image.id, { x: -origin.x, y: -origin.y, z: 1 });
        lastIndex = index;
      }
    });
    if (!cameras.size) return cameras;
    const borders = { ...guideBordersMapRef.current, [pageId]: origins };
    const counts = { ...guideCountMapRef.current, [pageId]: origins.length };
    guideBordersMapRef.current = borders;
    guideCountMapRef.current = counts;
    setGuideBordersMap(borders);
    setGuideCountMap(counts);
    rememberActiveGuide(pageId, lastIndex);
    const origin = origins[lastIndex];
    setSceneCamera(ed, { x: -origin.x, y: -origin.y, z: 1 }, { force: true });
    return cameras;
  };

  // ─── Warn before leaving with unsaved changes ───────────────────────────
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current || saveInFlightRef.current) {
        e.preventDefault();
        e.returnValue = 'You have unsaved changes. Are you sure you want to leave?';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  const [canvasReady, setCanvasReady] = useState(false);
  const [snapshotLoadFailed, setSnapshotLoadFailed] = useState(false);
  const canvasReadyRef = useRef(false);
  const handleSnapshotLoadError = useCallback((error: Error) => {
    console.error('[canvas] Could not open the saved snapshot.', error);
    canvasReadyRef.current = false;
    setSnapshotLoadFailed(true);
  }, []);
  const [hideLockButton, setHideLockButton] = useState(false);
  const [tldrawCamera, setTldrawCamera] = useState<{ x: number; y: number; z: number } | null>(null);
  const tldrawCameraRef = useRef<{ x: number; y: number; z: number } | null>(null);

  // ─── Diagram (React Flow) state ──────────────────────────────────────────
  const [diagramData, setDiagramData] = useState<DiagramData>(
    (initialData?.diagramData as DiagramData) || { ...EMPTY_DIAGRAM }
  );
  const [rfEdgeType, setRfEdgeType] = useState(diagramData.edgeType);
  const [rfPathType, setRfPathType] = useState(diagramData.pathType);
  const [rfArrowType, setRfArrowType] = useState(diagramData.arrowType);
  const [rfColor, setRfColor] = useState(diagramData.color);
  const [rfSelectedNodeIds, setRfSelectedNodeIds] = useState<string[]>([]);
  const [rfSelectedEdgeIds, setRfSelectedEdgeIds] = useState<string[]>([]);
  const diagramWrapperRef = useRef<HTMLDivElement>(null);
  const moveOriginalPositionsRef = useRef<Record<string, MoveRecord[]>>({});
  const getLessonDocument = useCallback((ed: Editor) => {
    const document = getSnapshot(ed.store).document;
    const moves = Object.values(moveOriginalPositionsRef.current);
    if (!moves.length) return document;
    const store = { ...document.store };
    for (const records of moves.reverse()) for (const record of records) {
      if (record.cloneId) delete store[record.cloneId as TLShapeId];
      const originalId = record.originalId as TLShapeId;
      const original = store[originalId];
      if (original?.typeName === 'shape') store[originalId] = { ...original, opacity: record.originalOpacity };
    }
    return { ...document, store };
  }, []);
  // Track pending camera-first step: first arrow moves camera, second arrow plays animation
  const pendingCameraStepRef = useRef<{ nextStep: number; step: any } | null>(null);
  const zoomSavedCamerasRef = useRef<Record<string, { x: number; y: number; z: number }>>({});
  const presentationStartCameraRef = useRef<{ x: number; y: number; z: number } | null>(null);
  const editingCameraRef = useRef<{ x: number; y: number; z: number } | null>(null);
  const editingPageIdRef = useRef<string | null>(null);
  const stepAudioRef = useRef<HTMLAudioElement | null>(null);
  const stepAudioTimerRef = useRef<number | null>(null);

  const handleRfSelectionChange = useCallback((nodeIds: string[], edgeIds: string[]) => {
    setRfSelectedNodeIds(nodeIds);
    setRfSelectedEdgeIds(edgeIds);
  }, []);

  const handleDiagramChange = useCallback((data: DiagramData) => {
    setDiagramData(data);
    markDirty();
  }, []);

  const handleRfFlip = useCallback(() => {
    const wrapper = diagramWrapperRef.current?.querySelector('.rf-diagram-wrapper') as HTMLElement & { __flipEdges?: () => void } | null;
    if (wrapper?.__flipEdges) wrapper.__flipEdges();
  }, []);

  // ─── Load public canvas data from localStorage ────────────────────────────
  // ─── Load public canvas data from disk ────────────────────────────────────
  useEffect(() => {
    fetch(`/__load-public-canvas?siteId=${encodeURIComponent(siteId)}&topicSlug=${encodeURIComponent(topicSlug)}&subtopicSlug=${encodeURIComponent(subtopicSlug)}`)
      .then(res => res.json())
      .then((data) => {
        if (data && data.version) setPublicCanvasData(data);
      })
      .catch(() => { /* no public canvas data */ });
  }, [siteId, topicSlug, subtopicSlug]);

  const trackIntroPages = useCallback((ed: Editor) => {
    const ids = ed.getPages().filter(page => page.meta.introPage === true).map(page => page.id);
    introPageIdsRef.current = ids;
    setIntroPageIds(ids);
  }, []);

  const prepareCanvasIntro = useCallback((ed: Editor) => {
    const originalPages = ed.getPages().map(page => page.id);
    const originalSteps = animationStepsRef.current;
    const result = prepareIntroPage(ed, originalSteps, subtopicTitle);
    if (!result) return null;
    trackIntroPages(ed);
    if (result.created) {
      setGuideBordersMap(previous => ({ ...previous, [result.pageId]: [{ x: 0, y: 0 }] }));
      setGuideCountMap(previous => ({ ...previous, [result.pageId]: 1 }));
    }
    if (result.steps !== originalSteps) {
      animationStepsRef.current = result.steps;
      setAnimationSteps(result.steps);
      const pageIds = ed.getPages().map(page => page.id);
      setSubTopicLabels(labels => rebaseIntroLabels(labels, originalPages, pageIds, originalSteps, result.steps));
    }
    return result.pageId;
  }, [subtopicTitle, trackIntroPages]);

  // ─── tldraw callbacks ────────────────────────────────────────────────────
  const handleEditorReady = useCallback((ed: Editor) => {
    let introPageId: ReturnType<Editor['getCurrentPageId']> | null = null;
    ed.run(() => {
      if (!initialData && topicSlug === 'java' && subtopicSlug === 'oop-concepts') {
        animationStepsRef.current = createSampleOOPLesson(ed);
      }
      if (includeIntroRef.current) introPageId = prepareCanvasIntro(ed);
      else trackIntroPages(ed);
      const contentPages = ed.getPages().filter(page => !page.meta.introPage);
      if (initialData?.snapshot && sceneLayoutRef.current && !initialRecoveryId) {
        for (const page of contentPages) {
          if (getGuideCountForPage(page.id) !== 1) continue;
          const images = [...ed.getPageShapeIds(page.id)].map(id => ed.getShape(id)).filter(shape => shape?.type === 'image');
          const [image] = images;
          if (images.length !== 1 || !image || image.parentId !== page.id || image.isLocked) continue;
          const guide = getGuideBordersForPage(page.id)[0];
          const bounds = ed.getShapePageBounds(image);
          if (!guide || !bounds || isWithinSceneGuide(bounds, guide)) continue;
          const fitted = getSceneImageFit(ed, image, guide);
          if (fitted) ed.updateShape(fitted);
        }
      }
      const savedPage = ed.getPages().find(page => page.id === initialData?.editingPageId && (includeIntroRef.current || !page.meta.introPage));
      const contentPage = savedPage ?? contentPages.find(page => ed.getPageShapeIds(page.id).size > 0) ?? contentPages[0];
      editingPageIdRef.current = contentPage?.id ?? null;
      if (savedPage && initialData?.camera) editingCameraRef.current = initialData.camera;
      const firstContentPage = contentPages.find(page => !manuallyExcludedPagesRef.current.has(page.id));
      const initialPageId = introPageId && !manuallyExcludedPagesRef.current.has(introPageId)
        ? introPageId : firstContentPage?.id ?? contentPage?.id;
      if (initialPageId) ed.setCurrentPage(initialPageId);
    }, { history: 'ignore' });
    setEditor(ed);
    editorRef.current = ed;
    // Inject blanket hide-all style to prevent flash of unstyled shapes
    const blanketStyle = document.createElement('style');
    blanketStyle.id = 'editor-ready-hide';
    blanketStyle.textContent = '[data-shape-id] { visibility: hidden !important; opacity: 0 !important; }';
    document.head.appendChild(blanketStyle);
    setTimeout(() => {
      // Restore saved camera position
      if (introPageId && ed.getCurrentPageId() === introPageId) {
        const origin = getGuideBordersForPage(introPageId)[0];
        setSceneCamera(ed, { x: -origin.x, y: -origin.y, z: 1 }, { force: true });
      } else if (sceneLayoutRef.current) {
        const origin = getActiveGuideForPage(ed.getCurrentPageId() as string);
        setSceneCamera(ed, { x: -origin.x, y: -origin.y, z: 1 }, { force: true });
      } else if (initialData?.camera && ed.getCurrentPageId() === initialData.editingPageId) {
        setSceneCamera(ed, initialData.camera, { force: true });
      }
      applyAnimationState(ed, animationStepsRef.current, -1);
      ed.updateInstanceState({ isReadonly: true });
      setCanvasReady(true);
      canvasReadyRef.current = true;
      // Clear any false dirty flag from initial loadSnapshot triggering store listener
      isDirtyRef.current = false;
    }, 50);
    // Retry at 300ms — only if still locked
    setTimeout(() => {
      if (editorRef.current !== ed || !isLockedRef.current || currentStepRef.current !== -1) return;
      applyAnimationState(ed, animationStepsRef.current, -1);
    }, 300);
    // Retry at 1500ms and remove blanket style — only apply animation state if still locked
    setTimeout(() => {
      if (editorRef.current === ed && isLockedRef.current && currentStepRef.current === -1) {
        applyAnimationState(ed, animationStepsRef.current, -1);
      }
      blanketStyle.remove();
    }, 1500);
    // Image recovery — re-inject base64 src for any broken/missing images
    // Runs multiple times to handle slow loading of large base64 images
    const recoverImages = (attempt: number) => {
      if (attempt > 5) return;
      // If unlocked, just ensure all image shapes are visible
      if (!isLockedRef.current) {
        ed.getCurrentPageShapes().forEach(shape => {
          if ((shape as any).type !== 'image') return;
          const shapeEl = document.querySelector(`[data-shape-id="${shape.id}"]`) as HTMLElement | null;
          if (shapeEl && shapeEl.style.visibility === 'hidden') {
            shapeEl.style.visibility = '';
            shapeEl.style.opacity = '';
          }
        });
      }
      const shapes = ed.getCurrentPageShapes();
      let anyBroken = false;
      shapes.forEach(shape => {
        if ((shape as any).type !== 'image') return;
        const assetId = (shape as any).props?.assetId;
        if (!assetId) return;
        const asset = ed.getAsset(assetId as any) as any;
        if (!asset?.props?.src) return;
        const shapeEl = document.querySelector(`[data-shape-id="${shape.id}"]`) as HTMLElement | null;
        if (!shapeEl) { anyBroken = true; return; }
        // Also clear parent visibility if hidden (leftover from applyAnimationState)
        if (!isLockedRef.current && shapeEl.style.visibility === 'hidden') {
          shapeEl.style.visibility = '';
          shapeEl.style.opacity = '';
        }
        const imgEl = shapeEl.querySelector('img') as HTMLImageElement | null;
        if (!imgEl) { anyBroken = true; return; }
        if (!imgEl.src || imgEl.naturalWidth === 0 || imgEl.complete === false) {
          imgEl.src = asset.props.src;
          anyBroken = true;
        }
      });
      if (anyBroken) setTimeout(() => recoverImages(attempt + 1), 1000);
    };
    setTimeout(() => recoverImages(0), 2000);
  }, [initialData, initialRecoveryId, topicSlug, subtopicSlug, prepareCanvasIntro, trackIntroPages, getGuideCountForPage, getGuideBordersForPage]);

  // Re-apply animation state for RF elements after they mount (initial page load)
  // Track tldraw camera for RF viewport sync + auto-snap guide 1 on page switch
  useEffect(() => {
    if (!editor) return;
    let throttleTimer: ReturnType<typeof setTimeout> | null = null;
    const updateCamera = () => {
      const cam = editor.getCamera();
      const val = { x: cam.x, y: cam.y, z: cam.z };
      tldrawCameraRef.current = val; // always fresh for non-render reads

      // Scene pages always start with the same framing on every screen.
      // A step's saved camera, when present, is applied after the page switch.
      const currentPid = editor.getCurrentPageId() as string;
      setGuidePageId(currentPid);
      const previousPid = lastTrackedPageRef.current;
      lastTrackedPageRef.current = currentPid;
      const pageChanged = previousPid !== currentPid;
      if ((!isLocked || sceneLayoutRef.current) && previousPid && currentPid !== previousPid) {
        const guide = getActiveGuideForPage(currentPid);
        setSceneCamera(editor, { x: -guide.x, y: -guide.y, z: sceneLayoutRef.current ? 1 : 0.75 }, { force: true });
        tldrawCameraRef.current = { x: -guide.x, y: -guide.y, z: (sceneLayoutRef.current ? 1 : 0.75) * getSceneScale(editor) };
      }

      // Keep image masks aligned during playback, brush zoom and page switches.
      if (isLocked || brushDrawing || audioSyncVisible || pageChanged) {
        if (throttleTimer) { clearTimeout(throttleTimer); throttleTimer = null; }
        const next = tldrawCameraRef.current;
        setTldrawCamera(prev => prev && next && prev.x === next.x && prev.y === next.y && prev.z === next.z ? prev : next);
        return;
      }

      if (!throttleTimer) {
        throttleTimer = setTimeout(() => {
          throttleTimer = null;
          const next = tldrawCameraRef.current;
          setTldrawCamera(prev => {
            if (prev && next && prev.x === next.x && prev.y === next.y && prev.z === next.z) return prev;
            return next;
          });
        }, 100);
      }
    };
    updateCamera();
    setTldrawCamera(tldrawCameraRef.current); // initial sync
    const unsub = editor.store.listen(updateCamera, { scope: 'session' });
    return () => {
      unsub();
      if (throttleTimer) clearTimeout(throttleTimer);
    };
  }, [editor, isLocked, brushDrawing, audioSyncVisible]);

  // Track selected shape IDs for timeline highlighting
  const [selectedShapeIds, setSelectedShapeIds] = useState<string[]>([]);

  // ─── Glow Notes line highlighting during presentation ───────────────────
  // ─── Inject persistent dim CSS for glow-notes lines (once when locked) ─────
  useEffect(() => {
    if (!isLocked) {
      const el = document.getElementById('glow-notes-dim-style');
      if (el) el.remove();
      return;
    }
    const styleId = 'glow-notes-dim-style';
    let existing = document.getElementById(styleId);
    if (!existing) {
      existing = document.createElement('style');
      existing.id = styleId;
      document.head.appendChild(existing);
    }
    // Collect all glow-notes shapes that have line steps
    const glowShapeIds = new Set<string>();
    for (const step of animationSteps) {
      for (const sid of step.shapeIds) {
        if (sid.includes(':line:')) {
          glowShapeIds.add(sid.split(':line:')[0]);
        }
      }
    }
    let css = '';
    for (const shapeId of glowShapeIds) {
      css += `[data-shape-id="${shapeId}"] [data-glow-line]:not(.glow-swipe):not(.glow-done) { opacity: 0.3 !important; }\n`;
    }
    existing.textContent = css;
    return () => {
      const el = document.getElementById(styleId);
      if (el) el.remove();
    };
  }, [isLocked, animationSteps]);

  // ─── Glow Notes line class toggling during presentation ─────────────────
  useEffect(() => {
    if (!isLocked || !editor) return;
    // Find all glow-notes line steps up to currentStep
    const activeLineIds = new Set<string>(); // "shapeId:line:N" format
    const completedLineIds = new Set<string>();
    let latestLineId: string | null = null;

    for (let i = 0; i <= currentStep && i < animationSteps.length; i++) {
      const step = animationSteps[i];
      for (const sid of step.shapeIds) {
        if (sid.includes(':line:')) {
          activeLineIds.add(sid);
          latestLineId = sid;
        }
      }
    }
    // All active except the latest are "completed"
    if (latestLineId) {
      for (const sid of activeLineIds) {
        if (sid !== latestLineId) completedLineIds.add(sid);
      }
    }

    // Track total line count per shape for border completion
    const glowShapeLineSteps = new Map<string, Set<string>>();
    for (const step of animationSteps) {
      for (const sid of step.shapeIds) {
        if (sid.includes(':line:')) {
          const baseId = sid.split(':line:')[0];
          if (!glowShapeLineSteps.has(baseId)) glowShapeLineSteps.set(baseId, new Set());
          glowShapeLineSteps.get(baseId)!.add(sid);
        }
      }
    }

    // Sync classes on all glow-line elements — add/remove without clearing all first
    document.querySelectorAll('[data-glow-line]').forEach(el => {
      const lineEl = el as HTMLElement;
      const shapeEl = lineEl.closest('[data-shape-id]');
      if (!shapeEl) return;
      const shapeId = shapeEl.getAttribute('data-shape-id') || '';
      const lineIdx = lineEl.getAttribute('data-glow-line') || '';
      const lineId = `${shapeId}:line:${lineIdx}`;

      if (completedLineIds.has(lineId)) {
        lineEl.classList.add('glow-done');
        lineEl.classList.remove('glow-swipe');
      } else if (lineId === latestLineId) {
        lineEl.classList.add('glow-swipe');
        lineEl.classList.remove('glow-done');
      } else {
        lineEl.classList.remove('glow-swipe', 'glow-done');
      }
    });

    // Border completion — remove from all first, then add where needed
    document.querySelectorAll('.glow-notes-box.glow-border-complete').forEach(el => {
      el.classList.remove('glow-border-complete');
    });
    // Check if all lines of any glow box are completed — trigger border animation
    for (const [shapeId, allLineIds] of glowShapeLineSteps) {
      const allDone = [...allLineIds].every(sid => activeLineIds.has(sid));
      if (allDone && allLineIds.size > 0) {
        const latestInThisBox = latestLineId && latestLineId.startsWith(shapeId + ':line:');
        const allButLatestCompleted = [...allLineIds].filter(sid => sid !== latestLineId).every(sid => completedLineIds.has(sid));
        if (!latestInThisBox || (latestInThisBox && allButLatestCompleted)) {
          const boxEl = document.querySelector(`[data-shape-id="${shapeId}"] .glow-notes-box`);
          if (boxEl && !boxEl.classList.contains('glow-border-complete')) {
            boxEl.classList.add('glow-border-complete');
          }
        }
      }
    }

    // Trigger flicker animation on glow-notes boxes that just appeared
    // Skip if there's a pending camera step (first press just moved camera, second press will animate)
    const hasPendingCamera = pendingCameraStepRef.current !== null;
    if (!hasPendingCamera) {
    for (let i = 0; i <= currentStep && i < animationSteps.length; i++) {
      const step = animationSteps[i];
      for (const sid of step.shapeIds) {
        if (!sid.includes(':line:')) {
          const shape = editor.getShape(sid as any) as any;
          if (shape?.type === 'glow-notes') {
            const el = document.querySelector(`[data-shape-id="${sid}"] .glow-notes-box`) as HTMLElement;
            if (el) {
              if (i === currentStep && !glowFlickeredRef.current.has(sid)) {
                // First time this box appears — trigger flicker + sound
                glowFlickeredRef.current.add(sid);
                el.classList.remove('glow-flicker-in');
                void el.offsetWidth;
                el.classList.add('glow-flicker-in');
                try {
                  const audio = new Audio('/sounds/border_animation.mp3');
                  audio.volume = 1.0;
                  audio.play().catch(() => {});
                } catch { /* ignore */ }
              }
            }
          }
        }
      }
    }
    } // end if (!hasPendingCamera)

    return () => {
      document.querySelectorAll('[data-glow-line].glow-swipe, [data-glow-line].glow-done').forEach(e => {
        e.classList.remove('glow-swipe', 'glow-done');
      });
      document.querySelectorAll('.glow-notes-box.glow-border-complete').forEach(e => {
        e.classList.remove('glow-border-complete');
      });
    };
  }, [isLocked, currentStep, animationSteps, editor]);

  // ─── Image glow — add drop-shadow to visible image shapes during presentation ─
  useEffect(() => {
    const glowClasses = ['glow-image-blue', 'glow-image-cyan', 'glow-image-purple', 'glow-image-pink', 'glow-image-emerald', 'glow-image-amber'];
    const removeAllGlow = () => {
      glowClasses.forEach(cls => document.querySelectorAll(`[data-shape-id].${cls}`).forEach(e => e.classList.remove(cls)));
    };

    if (!isLocked || !editor) {
      removeAllGlow();
      return;
    }

    // Find all image shape IDs that are visible (revealed up to currentStep)
    const visibleImageIds = new Set<string>();
    for (let i = 0; i <= currentStep && i < animationSteps.length; i++) {
      const step = animationSteps[i];
      const action = step.action || 'enter';
      if (action === 'exit') {
        step.shapeIds.forEach(id => visibleImageIds.delete(id));
      } else if (action !== 'none') {
        for (const sid of step.shapeIds) {
          if (sid.includes(':line:')) continue;
          const shape = editor.getShape(sid as any) as any;
          if (shape?.type === 'image') {
            visibleImageIds.add(sid);
          }
        }
      }
    }

    removeAllGlow();
    for (const sid of visibleImageIds) {
      const color = imageGlowColors[sid];
      if (!color || color === 'none') continue;
      const el = document.querySelector(`[data-shape-id="${sid}"]`);
      if (el) el.classList.add(`glow-image-${color}`);
    }

    return () => { removeAllGlow(); };
  }, [isLocked, currentStep, animationSteps, editor, imageGlowColors]);

  // ─── Hide helper shapes when in Main mode ───────────────────────────────

  // ─── Hide cursor + laser in fullscreen when audio is auto-playing or countdown active ─
  const prevIsPresentingRef = useRef(isPresenting);
  useEffect(() => {
    const wasPresenting = prevIsPresentingRef.current;
    prevIsPresentingRef.current = isPresenting;

    // Hide cursor in fullscreen — but when Quick Play is OFF, keep cursor visible during countdown
    const shouldHideCursor = isPresenting && (
      globalAudioPlaying || narrationStartTimer.current !== null || (audioCountdown !== null && quickPlay)
    );
    if (shouldHideCursor) {
      document.body.classList.add('audio-playing-fullscreen');
    } else {
      document.body.classList.remove('audio-playing-fullscreen');
      // Only stop audio when EXITING fullscreen (was presenting → not presenting)
      if (wasPresenting && !isPresenting && (globalAudioPlaying || narrationStartTimer.current !== null || audioCountdown !== null)) {
        cancelPageNarrationWait();
        finishAudioGap();
        resetIntroPlayback();
        if (audioCountdownRef.current) {
          clearInterval(audioCountdownRef.current);
          audioCountdownRef.current = null;
        }
        setAudioCountdown(null);
        if (globalAudioRef.current) {
          globalAudioRef.current.pause();
        }
        setGlobalAudioPlaying(false);
        isAudioDrivenRef.current = false;
        if (bgMusicRef.current) bgMusicRef.current.pause();
      }
      // Save laser strokes recorded during this presenting session (rough mode only)
      if (wasPresenting && !isPresenting) {
        if (roughModeRef.current) {
        const drawnPages = laserDrawnPagesRef.current;
        const sessionStrokes = laserSessionStrokesRef.current;
        if (drawnPages.size > 0) {
          setLaserStrokes(prev => {
            const updated = { ...prev };
            for (const pid of drawnPages) {
              // Overwrite only pages where laser was actually drawn
              if (sessionStrokes[pid] && sessionStrokes[pid].length > 0) {
                updated[pid] = sessionStrokes[pid];
              }
            }
            return updated;
          });
          markDirty();
          // Force immediate auto-save to prevent data loss from HMR
          // Re-mark dirty after a delay so the next auto-save tick picks it up
          setTimeout(() => { markDirty(); }, 100);
          setTimeout(() => { markDirty(); }, 1000);
          setTimeout(() => { markDirty(); }, 3000);
        }
        // Reset session tracking
        laserDrawnPagesRef.current = new Set();
        laserSessionStrokesRef.current = {};
        }
      }
    }
    return () => { document.body.classList.remove('audio-playing-fullscreen'); };
  }, [isPresenting, globalAudioPlaying, audioCountdown, resetIntroPlayback, finishAudioGap, cancelPageNarrationWait]);

  // ─── Laser stroke playback during audio auto-play ───────────────────────
  // Helper: compute camera group index from a step index
  // Camera group = steps sharing the same cameraPosition anchor
  const getCameraGroupIdx = useCallback((stepIdx: number, steps: AnimationStep[]): number => {
    if (stepIdx < 0 || steps.length === 0) return -1;
    let groupIdx = 0;
    for (let i = 0; i <= Math.min(stepIdx, steps.length - 1); i++) {
      if (i > 0 && steps[i].cameraPosition) groupIdx++;
    }
    return groupIdx;
  }, []);

  // Track camera group transitions during audio playback
  const prevLaserGroupRef = useRef(-1);

  // ─── Laser stroke playback — 60fps rAF loop reading audio.currentTime directly ──
  // ─── Laser stroke playback — persistent rAF loop, self-terminating ──────
  const laserRafRef = useRef<number>(0);
  const laserRafRunningRef = useRef(false);

  useEffect(() => {
    if (globalAudioPlaying && roughMode && isLocked && editor) {
      if (laserRafRunningRef.current) return;
      laserRafRunningRef.current = true;

      const canvas = document.querySelector('.laser-preview-canvas') as HTMLCanvasElement;
      if (!canvas) { laserRafRunningRef.current = false; return; }
      const ctx = canvas.getContext('2d');
      if (!ctx) { laserRafRunningRef.current = false; return; }
      const parent = canvas.parentElement;
      if (parent) { canvas.width = parent.clientWidth; canvas.height = parent.clientHeight; }
      if (!globalAudioRef.current) { laserRafRunningRef.current = false; return; }

      const draw = () => {
        const audioEl = globalAudioRef.current;
        if (!audioEl || audioEl.paused || !editorRef.current) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          laserRafRunningRef.current = false;
          return;
        }

        const currentTime = audioEl.currentTime;
        const ed = editorRef.current;
        const pid = ed.getCurrentPageId() as string;
        const pageStrokes = laserStrokesRef.current[pid] || [];
        const cam = ed.getCamera();

        let curGroupIdx = getCameraGroupIdx(currentStepRef.current, animationStepsRef.current);
        if (curGroupIdx < 0) curGroupIdx = 0;

        if (curGroupIdx !== prevLaserGroupRef.current) {
          prevLaserGroupRef.current = curGroupIdx;
        }

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Filter strokes to current camera group
        const groupStrokes = pageStrokes.filter(s => s.cameraGroupIdx === curGroupIdx);
        const fallbackStrokes = curGroupIdx === 0 ? pageStrokes.filter(s => s.cameraGroupIdx == null) : [];
        const strokesToDraw = [...groupStrokes, ...fallbackStrokes];

        for (const stroke of strokesToDraw) {
          // Timing is absolute audio time — read directly from laserTimings
          const absoluteStartTime = laserTimingsRef.current[stroke.id] ?? 0;

          const hasTimestamps = stroke.path.length > 1 && stroke.path[stroke.path.length - 1].t > 0;
          const recordedDuration = hasTimestamps
            ? stroke.path[stroke.path.length - 1].t / 1000
            : (stroke.path.length * 50) / 1000;
          const strokeEnd = absoluteStartTime + recordedDuration;

          if (currentTime < absoluteStartTime) continue;

          const elapsed = currentTime - absoluteStartTime;
          const elapsedMs = elapsed * 1000;

          let pointCount: number;
          if (currentTime >= strokeEnd) {
            pointCount = stroke.path.length;
          } else if (hasTimestamps) {
            pointCount = 0;
            for (let i = 0; i < stroke.path.length; i++) {
              if (stroke.path[i].t <= elapsedMs) pointCount = i + 1;
              else break;
            }
          } else {
            const progress = Math.min(1, elapsedMs / (recordedDuration * 1000));
            pointCount = Math.floor(progress * stroke.path.length);
          }

          if (pointCount > 1) {
            const toScreen = (px: number, py: number) => ({
              x: (px + cam.x) * cam.z,
              y: (py + cam.y) * cam.z,
            });
            const p0 = toScreen(stroke.path[0].x, stroke.path[0].y);

            ctx.save();
            ctx.shadowColor = 'rgba(255, 0, 0, 0.8)';
            ctx.shadowBlur = 12;
            ctx.strokeStyle = 'rgba(255, 0, 0, 0.9)';
            ctx.lineWidth = 4;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            for (let i = 1; i < pointCount; i++) {
              const prev = toScreen(stroke.path[i - 1].x, stroke.path[i - 1].y);
              const curr = toScreen(stroke.path[i].x, stroke.path[i].y);
              ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + curr.x) / 2, (prev.y + curr.y) / 2);
            }
            ctx.stroke();

            ctx.shadowColor = 'transparent';
            ctx.shadowBlur = 0;
            ctx.strokeStyle = 'rgba(255, 100, 100, 0.7)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            for (let i = 1; i < pointCount; i++) {
              const prev = toScreen(stroke.path[i - 1].x, stroke.path[i - 1].y);
              const curr = toScreen(stroke.path[i].x, stroke.path[i].y);
              ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + curr.x) / 2, (prev.y + curr.y) / 2);
            }
            ctx.stroke();
            ctx.restore();
          }
        }

        laserRafRef.current = requestAnimationFrame(draw);
      };

      laserRafRef.current = requestAnimationFrame(draw);
    }

    return () => {
      cancelAnimationFrame(laserRafRef.current);
      laserRafRunningRef.current = false;
    };
  }, [globalAudioPlaying, roughMode, isLocked, editor, getCameraGroupIdx]);

  useEffect(() => {
    if (!editor) return;

    const applyHelperStyles = () => {
      const pid = editor.getCurrentPageId() as string;
      for (const shapeId of helperShapeIds) {
        const el = document.querySelector(`[data-shape-id="${shapeId}"]`) as HTMLElement | null;
        if (el) {
          if (roughMode) {
            if (isLocked) {
              // Locked Rough mode — follow the same topic/subtitle gate as regular elements
              const tMode = pageTopicModes[pid] || 'preload';
              const sMode = pageSubtitleModes[pid] || 'preload';
              const topicOk = tMode === 'preload' || revealedTopicPages.has(pid) || !pageTopicVisible.has(pid);
              const subtitleOk = sMode === 'preload' || revealedSubtitlePages.has(pid) || !pageSubtitleVisible.has(pid);
              // Sticky notes should appear with canvas elements, not with topic/subtitle
              // Check that currentStep is at or past the first real step on this page
              let firstStepOnPage = -1;
              for (let si = 0; si < animationSteps.length; si++) {
                if ((animationSteps[si].pageId || 'page:page') === pid) {
                  firstStepOnPage = si;
                  break;
                }
              }
              const contentLoaded = firstStepOnPage >= 0 && currentStep >= firstStepOnPage;
              const gateOpen = currentStep >= 0 && topicOk && subtitleOk && contentLoaded;
              if (gateOpen) {
                el.style.visibility = '';
                el.style.opacity = '';
              } else {
                el.style.visibility = 'hidden';
                el.style.opacity = '0';
              }
            } else {
              // Unlocked Rough mode — always show (editing)
              el.style.visibility = '';
              el.style.opacity = '';
            }
          } else {
            // Main mode — always hide helpers
            el.style.visibility = 'hidden';
            el.style.opacity = '0';
          }
        }
      }
    };

    // Apply immediately
    applyHelperStyles();
    // Re-apply after delays to catch applyAnimationState overwriting styles on lock/unlock
    const t1 = setTimeout(applyHelperStyles, 200);
    const t2 = setTimeout(applyHelperStyles, 500);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [editor, roughMode, helperShapeIds, isLocked, currentStep, revealedTopicPages, revealedSubtitlePages, pageTopicModes, pageSubtitleModes, pageTopicVisible, pageSubtitleVisible, animationSteps]);

  // ─── Notify tldraw when layout changes (strip visibility) ───────────────
  useEffect(() => {
    if (!editor) return;
    // tldraw caches viewport bounds — recalculate when strip height changes
    requestAnimationFrame(() => {
      try { editor.updateViewportScreenBounds(editor.getContainer()); } catch { /* ignore if method doesn't exist */ }
    });
  }, [editor, pageTopicVisible, pageSubtitleVisible]);

  useEffect(() => {
    if (!editor || isLocked) return;
    const updateSelection = () => {
      const tldrawIds = editor.getSelectedShapeIds() as string[];
      // Merge tldraw + RF selections so timeline cards highlight for both
      const merged = [...tldrawIds, ...rfSelectedNodeIds, ...rfSelectedEdgeIds];
      setSelectedShapeIds(prev => {
        const prevKey = prev.join(',');
        const newKey = merged.join(',');
        return prevKey === newKey ? prev : merged;
      });
    };
    updateSelection();
    const unsub = editor.store.listen(updateSelection, { scope: 'session' });
    return () => unsub();
  }, [editor, isLocked, rfSelectedNodeIds, rfSelectedEdgeIds]);

  const applyAnimationState = useCallback((_ed: Editor, steps: AnimationStep[], upToStep: number, seeking = false) => {
    if (steps.length === 0) return;
    const isRevealMode = false;

    const visibilitySteps = steps.filter(s => (s.action || 'enter') !== 'none');

    // ─── Collect shape IDs that are ONLY used by Highlight steps ─────
    // These shapes (images) should never be hidden/shown by applyAnimationState
    // because their visibility is managed by the highlight overlay divs.
    const highlightOnlyIds = new Set<string>();
    const nonHighlightIds = new Set<string>();
    for (const s of steps) {
      const isHighlightOrMask = isOverlayStep(s);
      for (const sid of s.shapeIds) {
        if (isHighlightOrMask) highlightOnlyIds.add(sid);
        else nonHighlightIds.add(sid);
      }
    }
    // If a shape is used by both highlight and non-highlight steps, it's NOT highlight-only
    for (const sid of nonHighlightIds) {
      highlightOnlyIds.delete(sid);
    }

    // ─── DOM query cache — avoid repeated querySelector calls ─────────
    const elCache = new Map<string, HTMLElement | null>();
    const getEl = (shapeId: string): HTMLElement | null => {
      if (elCache.has(shapeId)) return elCache.get(shapeId)!;
      const el = isTldrawId(shapeId)
        ? document.querySelector(`[data-shape-id="${shapeId}"]`) as HTMLElement | null
        : document.querySelector(`[data-id="${shapeId}"]`) as HTMLElement | null;
      elCache.set(shapeId, el);
      return el;
    };

    // Collect shape IDs from "none" animation steps — these are preloaded, never hidden
    // But if the page's topic/subtitle needs animate and hasn't been revealed yet, hold them back
    const preloadedIds = new Set(
      steps.filter(s => {
        if ((s.action || 'enter') !== 'enter') return false;
        if (s.preload && !isOverlayStep(s)) return true;
        if (s.animation !== 'none') return false;
        const pid = s.pageId || 'page:page';
        const tMode = pageTopicModesRef.current[pid] || 'preload';
        const sMode = pageSubtitleModesRef.current[pid] || 'preload';
        const topicGateBlocking = tMode === 'animate' && pageTopicVisibleRef.current.has(pid) && !revealedTopicPagesRef.current.has(pid);
        const subtitleGateBlocking = sMode === 'animate' && pageSubtitleVisibleRef.current.has(pid) && !revealedSubtitlePagesRef.current.has(pid);
        if (topicGateBlocking || subtitleGateBlocking) return false;
        return true;
      }).flatMap(s => s.shapeIds)
    );

    // Hide/dim all tldraw animated shapes via CSS (except preloaded ones and highlight-only ones)
    const allAnimatedIds = new Set(visibilitySteps.flatMap(s => s.shapeIds).filter(isTldrawId));
    allAnimatedIds.forEach(shapeId => {
      if (preloadedIds.has(shapeId)) return;
      if (highlightOnlyIds.has(shapeId)) return; // Image shapes used only by highlights stay visible
      const el = getEl(shapeId);
      if (el) {
        if (isRevealMode) {
          el.style.visibility = 'visible';
          el.style.opacity = '1';
          el.classList.remove('reveal-shown', 'reveal-glow');
          el.classList.add('reveal-dimmed');
        } else {
          el.style.visibility = 'hidden';
          el.style.opacity = '0';
        }
      }
    });

    // Hide/dim all RF animated elements via class (except preloaded ones)
    const allRfIds = new Set(visibilitySteps.flatMap(s => s.shapeIds).filter(isRfId));
    allRfIds.forEach(rfId => {
      if (preloadedIds.has(rfId)) return;
      const el = getEl(rfId);
      if (el) {
        if (isRevealMode) {
          el.classList.remove('rf-anim-hidden', 'reveal-shown', 'reveal-glow');
          el.classList.add('rf-anim-visible', 'reveal-dimmed');
          el.style.opacity = '1';
        } else {
          el.classList.add('rf-anim-hidden');
          el.classList.remove('rf-anim-visible');
        }
      }
    });

    // Also hide/dim exit shape IDs from swap steps
    const allExitIds = new Set(steps.flatMap(s => s.exitShapeIds || []).filter(isTldrawId));
    allExitIds.forEach(shapeId => {
      const el = getEl(shapeId);
      if (el) {
        if (isRevealMode) {
          el.style.visibility = 'visible';
          el.style.opacity = '1';
          el.classList.remove('reveal-shown', 'reveal-glow');
          el.classList.add('reveal-dimmed');
        } else {
          el.style.visibility = 'hidden';
          el.style.opacity = '0';
        }
      }
    });
    const allRfExitIds = new Set(steps.flatMap(s => s.exitShapeIds || []).filter(isRfId));
    allRfExitIds.forEach(rfId => {
      const el = getEl(rfId);
      if (el) { el.classList.add('rf-anim-hidden'); el.classList.remove('rf-anim-visible'); }
    });

    const visibleOnEntry = seeking ? preloadedIds : new Set(steps.filter(step => step.preload && !isOverlayStep(step)).flatMap(step => step.shapeIds));
    for (const id of visibleOnEntry) {
      const el = getEl(id);
      if (!el) continue;
      el.style.visibility = 'visible';
      el.style.opacity = '1';
      el.classList.remove('rf-anim-hidden');
    }

    // Collect which shape IDs should be visible after processing steps
    const shouldBeVisible = new Set<string>();
    const shouldBeHidden = new Set<string>();

    // Show/hide up to the given step
    for (let i = 0; i <= upToStep && i < steps.length; i++) {
      if (steps[i].preload) continue;
      const stepAction = steps[i].action || 'enter';
      if (stepAction === 'none') continue;

      if (stepAction === 'exit') {
        steps[i].shapeIds.filter(isTldrawId).forEach(shapeId => {
          shouldBeHidden.add(shapeId);
          shouldBeVisible.delete(shapeId);
          const el = getEl(shapeId);
          if (el) {
            if (isRevealMode) {
              el.classList.remove('reveal-shown', 'reveal-glow');
              el.classList.add('reveal-dimmed');
            } else {
              el.style.visibility = 'hidden'; el.style.opacity = '0';
            }
          }
        });
        steps[i].shapeIds.filter(isRfId).forEach(rfId => {
          const el = getEl(rfId);
          if (el) {
            if (isRevealMode) {
              el.classList.remove('reveal-shown', 'reveal-glow');
              el.classList.add('reveal-dimmed');
            } else {
              el.classList.add('rf-anim-hidden'); el.classList.remove('rf-anim-visible');
            }
          }
        });
      } else if (stepAction === 'swap') {
        steps[i].shapeIds.filter(isTldrawId).forEach(shapeId => {
          shouldBeVisible.add(shapeId);
          shouldBeHidden.delete(shapeId);
          const el = getEl(shapeId);
          if (el) {
            if (isRevealMode) {
              el.classList.remove('reveal-dimmed');
              el.classList.add('reveal-shown', 'reveal-glow');
            } else {
              el.style.visibility = 'visible'; el.style.opacity = '1';
            }
          }
        });
        steps[i].shapeIds.filter(isRfId).forEach(rfId => {
          const el = getEl(rfId);
          if (el) {
            if (isRevealMode) {
              el.classList.remove('reveal-dimmed');
              el.classList.add('reveal-shown', 'reveal-glow');
            } else {
              el.classList.remove('rf-anim-hidden'); el.classList.add('rf-anim-visible');
            }
            el.style.opacity = '1';
          }
        });
        (steps[i].exitShapeIds || []).filter(isTldrawId).forEach(shapeId => {
          shouldBeHidden.add(shapeId);
          shouldBeVisible.delete(shapeId);
          const el = getEl(shapeId);
          if (el) {
            if (isRevealMode) {
              el.classList.remove('reveal-shown', 'reveal-glow');
              el.classList.add('reveal-dimmed');
            } else {
              el.style.visibility = 'hidden'; el.style.opacity = '0';
            }
          }
        });
        (steps[i].exitShapeIds || []).filter(isRfId).forEach(rfId => {
          const el = getEl(rfId);
          if (el) {
            if (isRevealMode) {
              el.classList.remove('reveal-shown', 'reveal-glow');
              el.classList.add('reveal-dimmed');
            } else {
              el.classList.add('rf-anim-hidden'); el.classList.remove('rf-anim-visible');
            }
          }
        });
      } else {
        steps[i].shapeIds.filter(isTldrawId).forEach(shapeId => {
          shouldBeVisible.add(shapeId);
          shouldBeHidden.delete(shapeId);
          const el = getEl(shapeId);
          if (el) {
            if (isRevealMode) {
              el.classList.remove('reveal-dimmed');
              el.classList.add('reveal-shown', 'reveal-glow');
            } else {
              el.style.visibility = 'visible'; el.style.opacity = '1';
            }
          }
        });
        steps[i].shapeIds.filter(isRfId).forEach(rfId => {
          const el = getEl(rfId);
          if (el) {
            if (isRevealMode) {
              el.classList.remove('reveal-dimmed');
              el.classList.add('reveal-shown', 'reveal-glow');
            } else {
              el.classList.remove('rf-anim-hidden'); el.classList.add('rf-anim-visible');
            }
            el.style.opacity = '1';
          }
        });
      }
    }

    for (const records of Object.values(moveOriginalPositionsRef.current)) {
      for (const { originalId, cloneId } of records) {
        if (!cloneId) continue;
        const clone = getEl(cloneId);
        if (!clone) continue;
        const hidden = shouldBeHidden.has(originalId);
        clone.style.visibility = hidden ? 'hidden' : '';
        clone.style.opacity = hidden ? '0' : '';
      }
    }

    // Retry: check if any shapes that should be visible weren't found in DOM
    // This handles the race condition where tldraw hasn't rendered shapes yet
    const missingVisible = [...shouldBeVisible].filter(id => 
      isTldrawId(id) && !document.querySelector(`[data-shape-id="${id}"]`)
    );
    if (missingVisible.length > 0) {
      const revision = navigationRevisionRef.current;
      const page = _ed.getCurrentPageId();
      const retryApply = (attempt: number) => {
        if (attempt > 5) return; // give up after 5 retries (~500ms total)
        requestAnimationFrame(() => {
          if (revision !== navigationRevisionRef.current || _ed.getCurrentPageId() !== page) return;
          let stillMissing = false;
          for (const shapeId of missingVisible) {
            const el = document.querySelector(`[data-shape-id="${shapeId}"]`) as HTMLElement | null;
            if (el) {
              if (isRevealMode) {
                el.classList.remove('reveal-dimmed');
                el.classList.add('reveal-shown');
              } else {
                el.style.visibility = 'visible';
                el.style.opacity = '1';
              }
            } else {
              stillMissing = true;
            }
          }
          // Also ensure hidden shapes stay hidden/dimmed (tldraw may re-render them)
          for (const shapeId of shouldBeHidden) {
            if (!isTldrawId(shapeId)) continue;
            const el = document.querySelector(`[data-shape-id="${shapeId}"]`) as HTMLElement | null;
            if (el) {
              if (isRevealMode) {
                el.classList.remove('reveal-shown', 'reveal-glow');
                el.classList.add('reveal-dimmed');
              } else {
                el.style.visibility = 'hidden';
                el.style.opacity = '0';
              }
            }
          }
          if (stillMissing) {
            setTimeout(() => retryApply(attempt + 1), 100);
          }
        });
      };
      retryApply(0);
    }

    // ─── Ensure highlight-only image shapes are always visible ─────────
    // These images are excluded from hide/show logic, but the blanket style
    // or other code may have hidden them. Force them visible.
    highlightOnlyIds.forEach(shapeId => {
      if (!isTldrawId(shapeId)) return;
      const el = getEl(shapeId);
      if (el) {
        el.style.visibility = 'visible';
        el.style.opacity = '1';
      }
    });

  }, []);

  // Called when DiagramEditor's React Flow is initialized — RF nodes are now in DOM
  const handleDiagramReady = useCallback(() => {
    if (!editor || !isLocked || animationSteps.length === 0) return;
    setTimeout(() => {
      applyAnimationState(editor, animationSteps, currentStep);
    }, 50);
  }, [editor, isLocked, animationSteps, currentStep, applyAnimationState]);

  const handleRegionsRepoint = useCallback((removedStepIds: string[], survivingStepId: string) => {
    const removedSet = new Set(removedStepIds);
    setHighlightRegions(prev => {
      let changed = false;
      const updated = prev.map(r => {
        if (removedSet.has(r.stepId)) {
          changed = true;
          return { ...r, stepId: survivingStepId };
        }
        return r;
      });
      return changed ? updated : prev;
    });
  }, []);

  const handleStepsChange = useCallback((newSteps: AnimationStep[]) => {
    newSteps = newSteps.map(step => step.preload && ((step.action || 'enter') !== 'enter' || step.audio)
      ? { ...step, preload: undefined } : step);
    const previousSteps = new Map(animationStepsRef.current.map(step => [step.id, step]));
    animationStepsRef.current = newSteps;
    setAnimationSteps(newSteps);
    const newStepIds = new Set(newSteps.map(s => s.id));
    // Delete orphaned highlight regions whose step was deleted
    setHighlightRegions(prev => {
      const filtered = prev.filter(r => newStepIds.has(r.stepId) ||
        (usesRegionQueue(r) && !matchesQueuedRegionStep(r, previousSteps.get(r.stepId))));
      highlightRegionsRef.current = filtered;
      return filtered.length !== prev.length ? filtered : prev;
    });
    // Remove orphaned pointer arrows whose step was deleted
    setPointerArrows(prev => {
      const filtered = prev.filter(a => newStepIds.has(a.stepId));
      return filtered.length !== prev.length ? filtered : prev;
    });
    // When unlocked, ensure all shapes remain visible (clear any leftover hidden styles)
    if (!isLocked) {
      requestAnimationFrame(() => {
        document.querySelectorAll('[data-shape-id]').forEach(el => {
          const htmlEl = el as HTMLElement;
          if (htmlEl.style.visibility === 'hidden') {
            htmlEl.style.visibility = '';
            htmlEl.style.opacity = '';
          }
        });
      });
    }
    markDirty();
  }, [isLocked]);

  const toggleTimelinePreload = useCallback((id: string) => {
    if (!preloadableStepIds.has(id)) return;
    const steps = animationStepsRef.current.map(step => step.id === id ? { ...step, preload: step.preload ? undefined : true as const } : step);
    animationStepsRef.current = steps;
    setAnimationSteps(steps);
    markDirty();
  }, [preloadableStepIds, markDirty]);

  const clearRemovedStrokeCard = useCallback((id: string) => {
    setEditingHighlightId(null);
    setHighlightedStepId(current => current === id ? null : current);
    setAudioSyncCardId(current => current === id ? null : current);
    setStrokeRevealRequest(current => current?.stepId === id ? null : current);
    setGlobalAudioDurations(previous => {
      const keys = [id, `__start_${id}`, `__merge_${id}`, preloadDelayKey(id), pageBoundaryDurationKey(id), pageEntryEndKey(id)];
      if (!keys.some(key => Object.hasOwn(previous, key))) return previous;
      const next = { ...previous };
      for (const key of keys) delete next[key];
      return next;
    });
  }, []);

  const deleteTimelineStroke = useCallback((id: string) => {
    const steps = animationStepsRef.current;
    const step = steps.find(candidate => candidate.id === id);
    if (isLockedRef.current || !step || !isOverlayStep(step) || !strokeStepIds.has(id)) return false;
    if (!window.confirm(`Delete this ${step.label} stroke from the canvas and both timelines?`)) return false;
    handleStepsChange(steps.filter(candidate => candidate.id !== id));
    clearRemovedStrokeCard(id);
    return true;
  }, [strokeStepIds, handleStepsChange, clearRemovedStrokeCard]);

  const handleMoveTimelineCard = useCallback((id: string, destination: TimelineCardDestination) => {
    if (isLockedRef.current) return;
    const reordered = moveTimelineCard(animationStepsRef.current, id, destination, roughModeRef.current ? undefined : helperShapeIdsRef.current);
    if (!reordered) return;
    animationStepsRef.current = reordered;
    setAnimationSteps(reordered);
    markDirty();
  }, [markDirty]);

  // Delete RF nodes/edges from diagram data when removed from timeline
  const handleDeleteRfElements = useCallback((ids: string[]) => {
    setDiagramData(prev => ({
      ...prev,
      nodes: (prev.nodes as any[]).filter((n: any) => !ids.includes(n.id)),
      edges: (prev.edges as any[]).filter((e: any) => !ids.includes(e.id)),
    }));
    markDirty();
  }, []);

  // Watch for deleted shapes and clean up animation steps + sub-topic ranges
  useEffect(() => {
    if (!editor || isLocked) return;

    const cleanup = () => {
      // Skip during highlight/mask drawing to prevent re-renders that cause flash
      if (highlightDrawingRef.current || maskDrawingRef.current || freehandMaskDrawingRef.current) return;
      const currentPageId = editor.getCurrentPageId() as string;
      const existingShapeIds = new Set(
        editor.getCurrentPageShapeIds() as Set<string>
      );
      setHighlightRegions(previous => {
        const remaining = previous.filter(region => !usesRegionQueue(region) || region.pageId !== currentPageId || existingShapeIds.has(region.imageShapeId));
        return remaining.length === previous.length ? previous : remaining;
      });

      const rfNodeIds = new Set(diagramData.nodes.map((n: any) => n.id as string));
      const rfEdgeIds = new Set(diagramData.edges.map((e: any) => e.id as string));

      const currentSteps = animationStepsRef.current;
      const cleanedSteps = currentSteps
        .map(step => {
          // Only clean steps belonging to the current page
          if ((step.pageId || '') !== currentPageId) return step;
          return {
            ...step,
            shapeIds: step.shapeIds.filter(id => {
              if (pasteFrameIdsRef.current.has(id)) return true; // don't clean frame shapes
              if (id.includes(':line:')) {
                // Keep glow-notes line refs only if the parent box still exists
                const parentId = id.split(':line:')[0];
                return existingShapeIds.has(parentId);
              }
              if (isRfId(id)) return rfNodeIds.has(id) || rfEdgeIds.has(id);
              return existingShapeIds.has(id);
            }),
          };
        })
        .filter(step => step.shapeIds.length > 0 || ((step.action === 'topicRollCall' || step.action === 'topicGlowOne') && subTopicLabels.length > 0) || step.action === 'logoGlow');

      if (cleanedSteps.length !== currentSteps.length) {
        setAnimationSteps(cleanedSteps);

        const maxStepIndex = cleanedSteps.length - 1;
        const adjustedLabels = subTopicLabels.map(label => ({
          ...label,
          startStep: Math.min(label.startStep, Math.max(0, maxStepIndex)),
          endStep: Math.min(label.endStep, Math.max(0, maxStepIndex)),
        }));
        setSubTopicLabels(adjustedLabels);

        const cleanedAnims: Record<string, ShapeAnimationConfig> = {};
        for (const [id, config] of Object.entries(shapeAnimations)) {
          if (existingShapeIds.has(id) || rfNodeIds.has(id) || rfEdgeIds.has(id)) {
            cleanedAnims[id] = config;
          }
        }
        setShapeAnimations(cleanedAnims);

        // Clean up helperShapeIds for deleted shapes
        setHelperShapeIds(prev => {
          const next = new Set(prev);
          let changed = false;
          for (const id of prev) {
            if (!existingShapeIds.has(id)) {
              next.delete(id);
              changed = true;
            }
          }
          return changed ? next : prev;
        });

        markDirty();
      }
    };

    const unsub = editor.store.listen(({ changes }) => {
      const removedImages = new Set(Object.values(changes.removed)
        .filter(record => record.typeName === 'shape' && record.type === 'image')
        .map(record => record.id as string));
      if (removedImages.size) {
        const removedSteps = new Set(highlightRegionsRef.current
          .filter(region => usesRegionQueue(region) && removedImages.has(region.imageShapeId))
          .map(region => region.stepId));
        if (removedSteps.size) {
          setHighlightRegions(prev => prev.filter(region => !removedSteps.has(region.stepId)));
          const remaining = animationStepsRef.current.filter(step => !removedSteps.has(step.id));
          animationStepsRef.current = remaining;
          setAnimationSteps(remaining);
          markDirty();
        }
      }
      cleanup();
    }, { scope: 'document' });
    // Also run cleanup once on mount to remove orphaned glow steps from saved data
    setTimeout(cleanup, 200);
    return () => unsub();
  }, [editor, isLocked, subTopicLabels, shapeAnimations, diagramData]);

  // ─── Auto-add new shapes to timeline ─────────────────────────────────────
  const knownShapeIdsRef = useRef<Set<string>>(new Set());
  const multiLinePasteRef = useRef(false);
  const processedPasteShapesRef = useRef<Set<string>>(new Set());
  const pasteCheckTimerRef = useRef<number>(0);
  // Capture clipboard HTML/plain before tldraw intercepts the paste event
  const clipboardCaptureRef = useRef<{ plain: string; html: string } | null>(null);
  // Track groups of text shapes pasted together for auto-reflow
  const pasteGroupsRef = useRef<Map<string, string[]>>(new Map()); // groupId → [shapeId, ...]
  const shapeHeightsRef = useRef<Map<string, number>>(new Map()); // shapeId → last known height
  const pasteFrameRef = useRef<Map<string, { frameId: string; baseX: number; textWidth: number }>>(new Map()); // groupId → frame info
  const pasteFrameIdsRef = useRef<Set<string>>(new Set()); // all frame shape IDs to exclude from timeline
  const animationStepsRef = useRef(animationSteps);
  animationStepsRef.current = animationSteps;

  useEffect(() => {
    if (!editor || isLocked) return;

    // Initialize known shapes for the current page
    const allShapes = editor.getCurrentPageShapes();
    knownShapeIdsRef.current = new Set(allShapes.map(s => s.id as string));

    const detectNewShapes: Parameters<typeof editor.store.listen>[0] = ({ changes }) => {
      // Skip during highlight/mask drawing to prevent re-renders that cause flash
      if (highlightDrawingRef.current || maskDrawingRef.current || freehandMaskDrawingRef.current) return;
      const currentShapes = editor.getCurrentPageShapes();
      const currentIds = new Set(currentShapes.map(s => s.id as string));
      const newIds: string[] = [];

      for (const id of currentIds) {
        if (!knownShapeIdsRef.current.has(id)) {
          newIds.push(id);
        }
      }

      // Update known set
      knownShapeIdsRef.current = currentIds;

      if (newIds.length === 0) return;

      // Auto-flag any new sticky-note shapes as helpers (before filtering them out of timeline)
      const newStickyIds = newIds.filter(id => {
        const shape = editor.getShape(id as any) as any;
        return shape?.type === 'sticky-note';
      });
      if (newStickyIds.length > 0) {
        setHelperShapeIds(prev => {
          const next = new Set(prev);
          newStickyIds.forEach(id => next.add(id));
          return next;
        });
        markDirty();
      }

      // Use ref for fresh steps (avoids stale closure)
      const currentSteps = animationStepsRef.current;
      const existingStepShapeIds = new Set(currentSteps.flatMap(s => s.shapeIds));
      const trulyNew = newIds.filter(id => {
        if (existingStepShapeIds.has(id)) return false;
        if (pasteFrameIdsRef.current.has(id)) return false;
        // Exclude boundary frames by meta
        const shape = editor.getShape(id as any) as any;
        if (shape?.meta?.isPasteBoundary) return false;
        // Exclude sticky notes — they are static helpers, not timeline steps
        if (shape?.type === 'sticky-note' || shape?.type === 'intro-scene') return false;
        return true;
      });
      if (trulyNew.length === 0) return;

      const pageId = editor.getCurrentPageId() as string;

      // Skip if this page was recently duplicated
      if (recentlyDuplicatedPagesRef.current.has(pageId)) return;

      // Skip if this page is new (not in knownPageIds) — it's a page duplication
      if (!knownPageIdsRef.current.has(pageId)) {
        recentlyDuplicatedPagesRef.current.add(pageId);
        return;
      }

      // If many shapes appeared at once, likely a duplication that slipped through
      // But not if they were from a multi-line paste or image drop (tracked via ref)
      // Allow up to 20 shapes at once (images can add many)
      if (trulyNew.length > 20 && !multiLinePasteRef.current) return;
      multiLinePasteRef.current = false;

      const insertedImages = trulyNew.flatMap(id => {
        const shape = editor.getShape(id as TLShapeId);
        return changes.added[id as TLShapeId] && shape?.type === 'image' ? [shape as TLImageShape] : [];
      });
      const imageCameras = fitInsertedImages(editor, pageId, insertedImages);
      const newSteps: AnimationStep[] = [];
      trulyNew.forEach((id, i) => {
        const shape = editor.getShape(id as any) as any;
        // For glow-notes shapes, add the box step + one step per line
        if (shape?.type === 'glow-notes') {
          // Box step
          newSteps.push({
            id: `step-${Date.now()}-${i}-box`,
            shapeIds: [id],
            animation: 'appear' as AnimationType,
            duration: 800,
            label: 'Step',
            action: 'enter' as StepAction,
            pageId,
          });
          // Line steps
          try {
            const lines: string[] = JSON.parse(shape.props?.lines || '[]');
            lines.forEach((_line: string, li: number) => {
              newSteps.push({
                id: `step-${Date.now()}-${i}-line-${li}`,
                shapeIds: [`${id}:line:${li}`],
                animation: 'appear' as AnimationType,
                duration: 800,
                label: 'Step',
                action: 'enter' as StepAction,
                pageId,
              });
            });
          } catch { /* no lines */ }
        } else {
          newSteps.push({
            id: `step-${Date.now()}-${i}`,
            shapeIds: [id],
            animation: 'appear' as AnimationType,
            duration: 800,
            label: shape?.type === 'image' && editor.getPage(pageId as any)?.meta.introPage ? `Intro PNG: ${editor.getAsset(shape.props.assetId)?.props.name || 'Image'}` : 'Step',
            cameraPosition: imageCameras.get(id),
            action: 'enter' as StepAction,
            pageId,
          });
        }
      });

      // Insert at end of current page's section
      setAnimationSteps(prev => {
        const lastPageIndex = prev.map(s => s.pageId).lastIndexOf(pageId);
        if (lastPageIndex === -1) {
          const pages = editor.getPages();
          const pageOrder = pages.map(p => p.id as string);
          const currentPageIdx = pageOrder.indexOf(pageId);
          let insertAt = 0;
          for (let i = prev.length - 1; i >= 0; i--) {
            const stepPageIdx = pageOrder.indexOf(prev[i].pageId || pageOrder[0]);
            if (stepPageIdx < currentPageIdx) {
              insertAt = i + 1;
              break;
            }
          }
          const result = [...prev];
          result.splice(insertAt, 0, ...newSteps);
          return result;
        }
        const result = [...prev];
        result.splice(lastPageIndex + 1, 0, ...newSteps);
        return result;
      });
      markDirty();
    };

    // Also re-initialize known shapes when the current page changes
    let trackedPage = editor.getCurrentPageId();
    const handlePageSwitch = () => {
      const page = editor.getCurrentPageId();
      if (trackedPage === page) return;
      trackedPage = page;
      const shapes = editor.getCurrentPageShapes();
      knownShapeIdsRef.current = new Set(shapes.map(s => s.id as string));
    };

    const unsub = editor.store.listen(detectNewShapes, { scope: 'document' });

    // Also listen for page switches
    const unsubSession = editor.store.listen(handlePageSwitch, { scope: 'session' });

    return () => { unsub(); unsubSession(); };
  }, [editor, isLocked]);

  // ─── Sync glow-notes line steps when box content changes ────────────────
  const glowLinesCountRef = useRef<Record<string, number>>({}); // shapeId → line count
  const glowFlickeredRef = useRef<Set<string>>(new Set()); // track which boxes already flickered
  useEffect(() => {
    if (!editor || isLocked) return;

    const syncGlowLines = () => {
      const currentSteps = animationStepsRef.current;
      // Find all glow-notes shapes that have a box step in the timeline
      const allBoxCandidates = currentSteps.filter(s =>
        s.shapeIds.length === 1 &&
        !s.shapeIds[0].includes(':line:')
      );
      const glowBoxSteps = allBoxCandidates.filter(s => {
        const shape = editor.getShape(s.shapeIds[0] as any) as any;
        return shape?.type === 'glow-notes';
      });

      if (glowBoxSteps.length === 0) return;

      let changed = false;

      for (const boxStep of glowBoxSteps) {
        const shapeId = boxStep.shapeIds[0];
        const shape = editor.getShape(shapeId as any) as any;
        if (!shape) continue;

        let lines: string[] = [];
        try { lines = JSON.parse(shape.props?.lines || '[]'); } catch { continue; }

        const prevCount = glowLinesCountRef.current[shapeId] ?? -1;
        if (lines.length === prevCount) continue; // No change
        glowLinesCountRef.current[shapeId] = lines.length;
        changed = true;
      }

      if (!changed) return;

      // Use functional update to avoid stale ref race with auto-add
      setAnimationSteps(prev => {
        let result = [...prev];

        for (const boxStep of glowBoxSteps) {
          const shapeId = boxStep.shapeIds[0];
          const shape = editor.getShape(shapeId as any) as any;
          if (!shape) continue;

          let lines: string[] = [];
          try { lines = JSON.parse(shape.props?.lines || '[]'); } catch { continue; }

          // Remove old line steps for this shape
          result = result.filter(s =>
            !(s.shapeIds.length === 1 && s.shapeIds[0].startsWith(`${shapeId}:line:`))
          );

          if (lines.length === 0) continue;

          // Create new line steps
          const newLineSteps = lines.map((_, li) => ({
            id: `step-${Date.now()}-glow-${shapeId}-${li}`,
            shapeIds: [`${shapeId}:line:${li}`],
            animation: 'appear' as any,
            duration: 800,
            label: 'Step',
            action: 'enter' as any,
            pageId: boxStep.pageId,
          }));

          // Insert line steps right after the box step
          const boxIdx = result.findIndex(s => s.id === boxStep.id);
          if (boxIdx >= 0) {
            result.splice(boxIdx + 1, 0, ...newLineSteps);
          } else {
            result.push(...newLineSteps);
          }
        }

        return result;
      });
      markDirty();
    };

    const unsub = editor.store.listen(syncGlowLines, { scope: 'document' });
    return () => unsub();
  }, [editor, isLocked]);

  // ─── Auto-add new RF nodes/edges to timeline ──────────────────────────────
  const knownRfIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (isLocked) return;

    // Get current RF node and edge IDs
    const currentRfIds = new Set([
      ...(diagramData.nodes as any[]).map((n: any) => n.id as string),
      ...(diagramData.edges as any[]).map((e: any) => e.id as string),
    ]);

    // Find new IDs
    const newRfIds: string[] = [];
    for (const id of currentRfIds) {
      if (!knownRfIdsRef.current.has(id)) {
        newRfIds.push(id);
      }
    }

    // Update known set
    knownRfIdsRef.current = currentRfIds;

    if (newRfIds.length === 0) return;

    // Check if already in a step (use ref for fresh data)
    const currentSteps = animationStepsRef.current;
    const existingStepShapeIds = new Set(currentSteps.flatMap(s => s.shapeIds));
    const trulyNew = newRfIds.filter(id => !existingStepShapeIds.has(id));
    if (trulyNew.length === 0) return;

    // RF elements belong to the current page (RF overlay is per-page)
    const pageId = editor ? editor.getCurrentPageId() as string : 'page:page';

    // Auto-add each new RF element as a step
    const newSteps: AnimationStep[] = trulyNew.map((id, i) => ({
      id: `step-${Date.now()}-rf-${i}`,
      shapeIds: [id],
      animation: 'appear' as AnimationType,
      duration: 800,
      label: `Step`,
      action: 'enter' as StepAction,
      pageId,
    }));

    // Insert at end of current page's section
    setAnimationSteps(prev => {
      const lastPageIndex = prev.map(s => s.pageId).lastIndexOf(pageId);
      if (lastPageIndex === -1) {
        return [...prev, ...newSteps];
      }
      const result = [...prev];
      result.splice(lastPageIndex + 1, 0, ...newSteps);
      return result;
    });
    markDirty();
  }, [diagramData, isLocked, editor]);

  // ─── Page copy/delete listeners ───────────────────────────────────────────
  const knownPageIdsRef = useRef<Set<string>>(new Set());
  // Track recently duplicated page IDs so auto-add skips them
  const recentlyDuplicatedPagesRef = useRef<Set<string>>(new Set());
  const pageCheckIntervalRef = useRef<number | null>(null);

  // Restore the intro's stable step identities when its document transaction is
  // undone/redone, and keep existing labels anchored to their original pages.
  useEffect(() => {
    if (!editor) return;
    let previousPages = editor.getPages();
    return editor.store.listen(() => {
      const pages = editor.getPages();
      const oldIntro = previousPages.filter(page => page.meta.introPage);
      const intro = pages.filter(page => page.meta.introPage);
      const removed = oldIntro.filter(page => !pages.some(next => next.id === page.id));
      const added = intro.filter(page => !previousPages.some(old => old.id === page.id));
      const before = previousPages;
      previousPages = pages;
      if (!removed.length && !added.length) return;
      // The toolbar transaction already restores the steps and labels for an inserted intro.
      if (intro.length === introPageIdsRef.current.length && intro.every(page => introPageIdsRef.current.includes(page.id))) return;
      trackIntroPages(editor);
      const oldSteps = animationStepsRef.current;
      const restored = added.flatMap(page => introStepsForPage(editor, page.id));
      const ids = new Set(restored.map(step => step.id));
      const steps = [...restored, ...oldSteps.filter(step => !ids.has(step.id) && !removed.some(page => page.id === step.pageId))]
        .sort((a, b) => pages.findIndex(page => page.id === a.pageId) - pages.findIndex(page => page.id === b.pageId));
      animationStepsRef.current = steps;
      setAnimationSteps(steps);
      setSubTopicLabels(labels => rebaseIntroLabels(labels, before.map(page => page.id), pages.map(page => page.id), oldSteps, steps));
      knownPageIdsRef.current = new Set(pages.map(page => page.id));
      for (const page of added) recentlyDuplicatedPagesRef.current.delete(page.id);
      markDirty();
    }, { scope: 'document' });
  }, [editor, markDirty, trackIntroPages]);

  // Backfill pageId on existing steps that don't have one (runs once on mount)
  useEffect(() => {
    if (!editor) return;
    const pages = editor.getPages();
    const firstPageId = (pages.find(page => !page.meta.introPage) ?? pages[0])?.id;
    if (!firstPageId) return;
    setAnimationSteps(prev => {
      const needsFix = prev.some(s => !s.pageId);
      if (!needsFix) return prev;
      return prev.map(s => s.pageId ? s : { ...s, pageId: firstPageId });
    });
    knownPageIdsRef.current = new Set(pages.map(p => p.id as string));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // Poll for page changes (every 500ms) — simpler and more reliable than store listener
  useEffect(() => {
    if (!editor) return;

    pageCheckIntervalRef.current = window.setInterval(() => {
      const currentPages = editor.getPages();
      const currentPageIds = new Set(currentPages.map(p => p.id as string));

      // Skip if nothing changed
      if (currentPageIds.size === knownPageIdsRef.current.size) {
        let same = true;
        for (const id of currentPageIds) {
          if (!knownPageIdsRef.current.has(id)) { same = false; break; }
        }
        if (same) return;
      }

      // Detect new pages
      const newPageIds: string[] = [];
      for (const id of currentPageIds) {
        if (!knownPageIdsRef.current.has(id)) {
          newPageIds.push(id);
        }
      }

      // Detect deleted pages
      const deletedPageIds: string[] = [];
      for (const id of knownPageIdsRef.current) {
        if (!currentPageIds.has(id)) {
          deletedPageIds.push(id);
        }
      }

      knownPageIdsRef.current = currentPageIds;

      // Handle page deletion
      if (deletedPageIds.length > 0) {
        setAnimationSteps(prev => prev.filter(s => !deletedPageIds.includes(s.pageId || '')));
        setHighlightRegions(prev => prev.filter(region => !usesRegionQueue(region) || !deletedPageIds.includes(region.pageId)));
        markDirty();
      }

      // Handle page duplication
      if (newPageIds.length > 0) {
        for (const newPageId of newPageIds) {
          const newPageShapeIds = new Set(
            [...editor.getPageShapeIds(newPageId as any)].map(id => id as string)
          );
          if (newPageShapeIds.size === 0) continue;

          // Delete any boundary frames that got copied from the source page
          const boundaryShapesToDelete: string[] = [];
          for (const shapeId of newPageShapeIds) {
            const shape = editor.getShape(shapeId as any) as any;
            if (shape?.meta?.isPasteBoundary) {
              boundaryShapesToDelete.push(shapeId);
            }
          }
          if (boundaryShapesToDelete.length > 0) {
            editor.deleteShapes(boundaryShapesToDelete as any);
          }

          // Mark as recently duplicated so auto-add skips it
          recentlyDuplicatedPagesRef.current.add(newPageId);
          setTimeout(() => recentlyDuplicatedPagesRef.current.delete(newPageId), 3000);

          const allPages = editor.getPages();
          const newPageIndex = allPages.findIndex(p => (p.id as string) === newPageId);
          let sourcePageId: string | null = null;
          if (newPageIndex > 0) {
            sourcePageId = allPages[newPageIndex - 1].id as string;
          }

          if (sourcePageId) {
            const borders = { ...guideBordersMapRef.current, [newPageId]: getGuideBordersForPage(sourcePageId).map(origin => ({ ...origin })) };
            const counts = { ...guideCountMapRef.current, [newPageId]: getGuideCountForPage(sourcePageId) };
            const selected = { ...activeGuideMapRef.current, [newPageId]: getActiveGuideIndex(sourcePageId) };
            guideBordersMapRef.current = borders;
            guideCountMapRef.current = counts;
            activeGuideMapRef.current = selected;
            setGuideBordersMap(borders);
            setGuideCountMap(counts);
            setActiveGuideMap(selected);
            if (sceneLayoutRef.current && editor.getCurrentPageId() === newPageId) {
              const origin = getActiveGuideForPage(newPageId);
              setSceneCamera(editor, { x: -origin.x, y: -origin.y, z: 1 }, { force: true });
            }
            const sourceQueueRegions = highlightRegionsRef.current.filter(region => usesRegionQueue(region) && region.pageId === sourcePageId);
            const hasSourceSteps = animationStepsRef.current.some(step => step.pageId === sourcePageId);
            if (hasSourceSteps || sourceQueueRegions.length) {
              // Map source shape IDs → new shape IDs by type+position matching
              const sourceShapes = [...editor.getPageShapeIds(sourcePageId as any)]
                .map(id => editor.getShape(id))
                .filter((s: any) => s && !s.meta?.isPasteBoundary) as any[];
              const newShapes = [...editor.getPageShapeIds(newPageId as any)]
                .map(id => editor.getShape(id))
                .filter((s: any) => s && !s.meta?.isPasteBoundary) as any[];

              const idMapping = new Map<string, string>();
              const usedNewIds = new Set<string>();
              for (const srcShape of sourceShapes) {
                const match = newShapes.find((ns: any) =>
                  ns.type === srcShape.type &&
                  Math.abs(ns.x - srcShape.x) < 1 &&
                  Math.abs(ns.y - srcShape.y) < 1 &&
                  !usedNewIds.has(ns.id as string)
                );
                if (match) {
                  idMapping.set(srcShape.id as string, match.id as string);
                  usedNewIds.add(match.id as string);
                }
              }

              const sourceQueueStepIds = new Set(sourceQueueRegions.map(region => region.stepId));
              const duplicatedQueueStepIds = new Map<string, string>();
              const duplicatedRegions = sourceQueueRegions.flatMap(region => {
                const imageShapeId = idMapping.get(region.imageShapeId);
                if (!imageShapeId) return [];
                const id = crypto.randomUUID();
                const stepId = `step-${id}`;
                duplicatedQueueStepIds.set(region.stepId, stepId);
                return [{ ...region, id, stepId, imageShapeId, pageId: newPageId }];
              });
              if (duplicatedRegions.length) setHighlightRegions(prev => [...prev, ...duplicatedRegions]);
              const duplicationId = crypto.randomUUID();
              setAnimationSteps(prev => {
                const duplicatedSteps = prev.filter(step => step.pageId === sourcePageId).flatMap((step, index) => {
                  const id = sourceQueueStepIds.has(step.id) || isBrushStep(step)
                    ? duplicatedQueueStepIds.get(step.id) : `step-${duplicationId}-${index}`;
                  if (!id) return [];
                  return [{
                    ...step, id, pageId: newPageId,
                    shapeIds: step.shapeIds.map(sid => idMapping.get(sid) || sid),
                    audio: step.audio ? { ...step.audio, data: '' } : undefined,
                  }];
                });
                if (!duplicatedSteps.length) return prev;
                const index = prev.findLastIndex(step => step.pageId === sourcePageId) + 1;
                return [...prev.slice(0, index), ...duplicatedSteps, ...prev.slice(index)];
              });
            }
            markDirty();
          }
        }
      }
    }, 500);

    return () => {
      if (pageCheckIntervalRef.current) {
        clearInterval(pageCheckIntervalRef.current);
      }
    };
  }, [editor]);

  const handleLabelsChange = useCallback((newLabels: SubTopicLabel[]) => {
    setSubTopicLabels(newLabels);
    markDirty();
  }, []);

  // ─── Auto-sync SubTopicLabels from pageSubtitles ────────────────────────
  useEffect(() => {
    if (!editor) return;
    const pages = editor.getPages();
    const newAutoLabels: SubTopicLabel[] = [];
    pages.forEach((page, idx) => {
      const pid = page.id as string;
      if (pageSubtitleVisible.has(pid) && pageSubtitles[pid]) {
        newAutoLabels.push({
          id: `auto-${pid}`,
          title: pageSubtitles[pid],
          startStep: 0,
          endStep: 0,
          startPage: idx,
          endPage: idx,
        });
      }
    });
    // Preserve manually added labels (those without 'auto-' prefix)
    const manualLabels = subTopicLabels.filter(l => !l.id.startsWith('auto-'));
    const merged = [...newAutoLabels, ...manualLabels];
    // Only update if labels actually changed (avoid infinite loop)
    const currentIds = subTopicLabels.map(l => l.id + ':' + l.title).join(',');
    const newIds = merged.map(l => l.id + ':' + l.title).join(',');
    if (currentIds !== newIds) {
      setSubTopicLabels(merged);
      markDirty();
    }
  }, [editor, pageSubtitles, pageSubtitleVisible]);

  // ─── Step audio helpers (Web Audio API for reliable volume control) ──────
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioGainRef = useRef<GainNode | null>(null);
  const audioSourceRef = useRef<MediaElementAudioSourceNode | null>(null);

  const stopStepAudio = useCallback(() => {
    if (stepAudioTimerRef.current) {
      cancelAnimationFrame(stepAudioTimerRef.current);
      stepAudioTimerRef.current = null;
    }
    if (stepAudioRef.current) {
      stepAudioRef.current.pause();
      stepAudioRef.current.currentTime = 0;
      stepAudioRef.current = null;
    }
    audioSourceRef.current = null;
    audioGainRef.current = null;
  }, []);

  const finishNarration = useCallback((audio: NarrationTransport) => {
    if (globalAudioRef.current !== audio) return;
    const seconds = audioSyncGapRef.current;
    if (seconds === 0 || !isLockedRef.current) {
      setGlobalAudioPlaying(false);
      return;
    }
    finishAudioGap();
    editorRef.current?.stopCameraAnimation();
    bgMusicRef.current?.pause();
    stopStepAudio();
    const animations = document.getElementById('canvas-export-area')
      ?.getAnimations({ subtree: true }).filter(animation => animation.playState === 'running') ?? [];
    for (const animation of animations) animation.pause();
    // Keep the playback view and its audio clock in place until the silent hold ends.
    const timer = setTimeout(finishAudioGap, seconds * 1000);
    audioGapHold.current = { timer, animations };
  }, [finishAudioGap, stopStepAudio]);

  const createNarration = useCallback((source: NarrationSource, cuts: number[] = []) => {
    const audio = new BoundedNarration(source, cuts, updateAudioSyncTime, () => finishNarration(audio));
    return audio;
  }, [finishNarration, updateAudioSyncTime]);

  const reportNarrationError = useCallback(() => {
    setGlobalAudioPlaying(false);
    setNarrationError('Audio playback failed. Reattach the narration audio to try again.');
  }, []);

  // Load and decode each revision once. A failed decode must not switch back to
  // an approximate MP3 seek for only one of the playback modes.
  useEffect(() => {
    setNarrationSource(null);
    setNarrationError('');
    setGlobalAudioPlaying(false);
    setGlobalAudioDuration(0);
    setGlobalAudioCurrentTime(0);
    if (!globalAudioFileName || !siteId || !topicSlug) return;
    const abort = new AbortController();
    let source: NarrationSource | undefined;
    const params = new URLSearchParams({ siteId, topicSlug, fileName: globalAudioFileName });
    void fetch(`/__load-audio?${params}`, { cache: 'no-store', signal: abort.signal })
      .then(response => {
        if (!response.ok) throw new Error('Could not load narration');
        return response.blob();
      })
      .then(async blob => {
        if (abort.signal.aborted) return;
        source = new NarrationSource(blob);
        await source.decoded;
        if (abort.signal.aborted) return;
        narrationSourceRef.current = source;
        globalAudioRef.current = createNarration(source);
        setGlobalAudioDuration(source.duration);
        setNarrationSource(source);
      })
      .catch(() => { if (!abort.signal.aborted) reportNarrationError(); });
    return () => {
      abort.abort();
      cancelPageNarrationWait();
      finishAudioGap();
      globalAudioRef.current?.pause();
      globalAudioRef.current = null;
      narrationSourceRef.current = null;
      source?.dispose();
    };
  }, [globalAudioFileName, audioRevision, siteId, topicSlug, createNarration, cancelPageNarrationWait, finishAudioGap, reportNarrationError]);

  // ─── Global Audio control callbacks ──────────────────────────────────────
  const handleGlobalAudioPlayPause = useCallback(() => {
    const audio = globalAudioRef.current;
    if (!audio) return;
    if (audio.paused && !pageNarrationWaitRef.current) {
      if (!ensureRegionsQueued()) return;
      void audio.play().then(() => {
        if (audio === globalAudioRef.current && !audio.paused) setGlobalAudioPlaying(true);
      }).catch(reportNarrationError);
    } else {
      cancelPageNarrationWait();
      audio.pause();
      setGlobalAudioPlaying(false);
    }
  }, [ensureRegionsQueued, cancelPageNarrationWait, reportNarrationError]);

  const pauseEditingNarration = useCallback(() => {
    globalAudioRef.current?.pause();
    setGlobalAudioPlaying(false);
  }, []);

  const handleGlobalAudioSeek = useCallback((time: number) => {
    const audio = globalAudioRef.current;
    if (!audio) return;
    audio.currentTime = time;
    setGlobalAudioCurrentTime(time);
  }, []);

  const handleGlobalAudioFileChange = useCallback(async (file: File | null) => {
    if (!file) {
      // Remove audio
      resetIntroPlayback();
      setGlobalAudioFileName('');
      setNarrationSource(null);
      setGlobalAudioDuration(0);
      setGlobalAudioCurrentTime(0);
      setGlobalAudioPlaying(false);
      globalAudioRef.current?.pause();
      setGlobalAudioDurations({});
      markDirty();
      return;
    }
    // Upload audio file to disk
    try {
      const resp = await fetch(
        `/__save-audio?siteId=${encodeURIComponent(siteId)}&topicSlug=${encodeURIComponent(topicSlug)}&subtopicSlug=${encodeURIComponent(subtopicSlug)}&fileName=${encodeURIComponent(file.name)}`,
        { method: 'POST', body: file }
      );
      const result = await resp.json();
      if (result.success && result.fileName) {
        setGlobalAudioFileName(result.fileName);
        reloadNarration();
        markDirty();
      }
    } catch (err) {
      console.error('Failed to upload audio:', err);
    }
  }, [siteId, topicSlug, subtopicSlug, markDirty, resetIntroPlayback]);

  const getOpeningImages = useCallback((ed: Editor, pageId: string, camera: SceneCamera, index: number) => {
    const ids = openingImagesByPage.get(pageId);
    if (!ids?.size) return [];
    const viewport = ed.getViewportScreenBounds();
    const zoom = camera.z * getSceneScale(ed);
    return [...ids].filter(id => {
      const bounds = ed.getShapePageBounds(id as TLShapeId);
      return !!bounds && !!ed.getShape(id as TLShapeId)?.opacity &&
        (bounds.x + camera.x) * zoom < viewport.width && (bounds.x + bounds.w + camera.x) * zoom > 0 &&
        (bounds.y + camera.y) * zoom < viewport.height && (bounds.y + bounds.h + camera.y) * zoom > 0 &&
        isShapeVisibleAtStep(animationStepsRef.current, id, index);
    });
  }, [openingImagesByPage]);

  const openingImagesVisible = useCallback((pageId: string, ids: string[]) => {
    if (!ids.length) return true;
    if (editorRef.current?.getCurrentPageId() !== pageId) return false;
    const stage = document.getElementById('canvas-export-area');
    return ids.every(id => {
      if (!readyPreloadedImagesRef.current.has(id)) return false;
      const image = stage?.querySelector<HTMLImageElement>(`[data-shape-id="${CSS.escape(id)}"] img`);
      return !!image?.naturalWidth && getComputedStyle(image).visibility === 'visible' && image.getClientRects().length > 0;
    });
  }, []);

  const coverPageOpening = useCallback((ed: Editor, pageId: string, ids: readonly string[]) => {
    if (!ids.length || ed.getCurrentPageId() === pageId) return;
    const stage = document.getElementById('canvas-export-area');
    if (!stage) return;
    const previous = outgoingPageFrameRef.current;
    if (previous) {
      cancelAnimationFrame(previous.frame);
      clearTimeout(previous.timeout);
    }
    const cover = { element: previous?.element ?? retainPlaybackFrame(stage), frame: 0, timeout: 0 };
    outgoingPageFrameRef.current = cover;
    const finish = () => {
      if (outgoingPageFrameRef.current === cover && !pageNarrationWaitRef.current) clearOutgoingPageFrame();
    };
    const check = () => {
      if (outgoingPageFrameRef.current !== cover) return;
      const visible = ed.getCurrentPageId() === pageId && ids.every(id => {
        const image = stage.querySelector<HTMLImageElement>(`[data-shape-id="${CSS.escape(id)}"] img`);
        const shape = image?.closest<HTMLElement>('[data-shape-id]');
        return image?.complete && !!image.naturalWidth && getComputedStyle(image).visibility === 'visible' &&
          !!shape && Number(getComputedStyle(shape).opacity) > 0 && image.getClientRects().length > 0;
      });
      if (visible) finish();
      else cover.frame = requestAnimationFrame(check);
    };
    cover.frame = requestAnimationFrame(check);
    cover.timeout = window.setTimeout(finish, 2000);
  }, [clearOutgoingPageFrame]);

  const resumePageNarration = useCallback((audio: NarrationTransport, music: HTMLAudioElement | null) => {
    void audio.play().then(() => {
      if (audio === globalAudioRef.current && !audio.paused && music === bgMusicRef.current) void music?.play().catch(() => {});
    }).catch(() => {
      if (audio === globalAudioRef.current && !pageNarrationWaitRef.current) {
        isAudioDrivenRef.current = false;
        setGlobalAudioPlaying(false);
      }
    });
  }, []);

  const revealNarratedPage = useCallback(() => {
    // Commit the first stroke before revealing the incoming page.
    const sync = syncNarratedRegionsRef.current;
    if (sync) flushSync(() => sync(performance.now(), true));
    clearOutgoingPageFrame();
  }, [clearOutgoingPageFrame]);

  const waitForOpeningImages = useCallback((audio: NarrationTransport, pageId: string, ids: string[], time: number,
      resume = resumePageNarration) => {
    const previous = cancelPageNarrationWait(true);
    const bgMusic = bgMusicRef.current;
    const music = previous?.music ?? (bgMusic && !bgMusic.paused ? bgMusic : null);
    audio.pause();
    music?.pause();
    if (audio.currentTime !== time) audio.currentTime = time;
    setGlobalAudioCurrentTime(time);
    const ed = editorRef.current;
    if (ed) coverPageOpening(ed, pageId, ids);

    // A missing asset must not leave the lesson permanently paused.
    const deadline = performance.now() + 2000;
    const wait = { frame: 0, timeout: 0, audio, music, revealing: false };
    pageNarrationWaitRef.current = wait;
    const resumeAfterPaint = () => {
      if (pageNarrationWaitRef.current !== wait) return;
      cancelPageNarrationWait();
      if (audio === globalAudioRef.current && isLockedRef.current) resume(audio, music);
    };
    const finish = () => {
      if (pageNarrationWaitRef.current !== wait || wait.revealing || seekFrameRef.current !== null) return;
      wait.revealing = true;
      cancelAnimationFrame(wait.frame);
      clearTimeout(wait.timeout);
      revealNarratedPage();
      if (document.hidden) resumeAfterPaint();
      else wait.frame = requestAnimationFrame(() => {
        wait.frame = requestAnimationFrame(resumeAfterPaint);
      });
    };
    const check = (now: number) => {
      if (pageNarrationWaitRef.current !== wait) return;
      if (audio !== globalAudioRef.current || !isLockedRef.current) { cancelPageNarrationWait(); return; }
      if (seekFrameRef.current !== null || ((!openingImagesVisible(pageId, ids) || audio.seeking) && now < deadline)) {
        wait.frame = requestAnimationFrame(check);
        return;
      }
      finish();
    };
    wait.frame = requestAnimationFrame(check);
    wait.timeout = window.setTimeout(finish, 2000);
    return () => {
      if (!audio.seeking && openingImagesVisible(pageId, ids)) finish();
    };
  }, [cancelPageNarrationWait, coverPageOpening, openingImagesVisible, resumePageNarration, revealNarratedPage]);

  const getNarrationCues = useCallback(() => {
    const steps = animationStepsRef.current;
    if (!steps.length) return [];
    const pageIds = editorRef.current?.getPages().filter(page => includeIntroRef.current || !page.meta.introPage)
      .map(page => page.id as string) ?? [];
    const pageTopicVisible = pageTopicVisibleRef.current;
    const pageSubtitleVisible = pageSubtitleVisibleRef.current;
    const pageTopicModes = pageTopicModesRef.current;
    const pageSubtitleModes = pageSubtitleModesRef.current;
    if (!roughModeRef.current) return computeTimedEntries({
      steps, pageIds, durations: globalAudioDurationsRef.current,
      pageTopicVisible, pageSubtitleVisible, pageTopicModes, pageSubtitleModes,
    }).filter(cue => !cue.preload || cue.pageEntry);

    // Rough mode uses the saved narration time of each camera group.
    const cues: NarrationCue[] = [];
    let start = 0;
    for (const [index, pageId] of pageIds.entries()) {
      const groups = steps.filter(step => (step.pageId || 'page:page') === pageId && step.cameraPosition);
      for (const [groupIndex, group] of groups.entries()) {
        start = group.audioStartTime ?? start;
        if (groupIndex === 0) {
          if (index === 0 && pageTopicVisible.has(pageId) && pageTopicModes[pageId] === 'animate') cues.push({ id: `__topic__${pageId}`, pageId, start });
          if (pageSubtitleVisible.has(pageId) && pageSubtitleModes[pageId] === 'animate') cues.push({ id: `__subtitle__${pageId}`, pageId, start });
        }
        cues.push({ id: group.id, pageId, start });
      }
    }
    return cues.sort((a, b) => a.start - b.start);
  }, []);

  const prepareNarration = useCallback(() => {
    const source = narrationSourceRef.current;
    if (!source) return null;
    const cuts = getNarrationCues().filter(cue => cue.pageEntry && cue.start > 0 && !excludedPagesRef.current.has(cue.pageId))
      .map(cue => cue.start);
    globalAudioRef.current?.pause();
    source.unlock();
    const audio = createNarration(source, cuts);
    globalAudioRef.current = audio;
    return audio;
  }, [getNarrationCues, createNarration]);

  const resetNarrationPlayback = useCallback((audio: NarrationTransport) => {
    cancelPageNarrationWait();
    finishAudioGap();
    resetIntroPlayback();
    audio.pause();
    seekSoundCutoffRef.current = -1;
    seekAnchorRef.current = null;
    const ed = editorRef.current;
    const steps = animationStepsRef.current;
    const jumpedPage = jumpedPageRef.current;
    jumpedPageRef.current = null;
    const useJump = ed && jumpedPage === ed.getCurrentPageId() && !ed.getCurrentPage().meta.introPage && !excludedPagesRef.current.has(jumpedPage);
    const cues = useJump ? getNarrationCues() : [];
    const cueIndex = cues.findIndex(cue => cue.pageId === jumpedPage && Number.isFinite(cue.start) && cue.start >= 0 &&
      (!Number.isFinite(audio.duration) || cue.start < audio.duration));
    const jumpStepIndex = cueIndex >= 0 ? steps.findIndex(step => step.pageId === jumpedPage) : -1;
    const start = jumpStepIndex >= 0 ? cues[cueIndex].start : 0;
    audio.currentTime = start;
    setGlobalAudioCurrentTime(start);
    setGlobalAudioPlaying(false);
    stopStepAudio();
    setRevealedTopicPages(new Set());
    setRevealedSubtitlePages(new Set());
    pendingCameraStepRef.current = null;
    narrationStartStepRef.current = jumpStepIndex;
    const stepBeforeStart = jumpStepIndex >= 0 ? jumpStepIndex - 1 : -1;
    setCurrentStep(stepBeforeStart);
    const first = jumpStepIndex >= 0 ? steps[jumpStepIndex] : steps.find(step => !excludedPagesRef.current.has(step.pageId || ''));
    const firstPage = ed?.getPages().find(page => !excludedPagesRef.current.has(page.id));
    const pageId = jumpStepIndex >= 0 ? first?.pageId : firstPage?.meta.introPage === true ? firstPage.id : first?.pageId ?? firstPage?.id;
    if (ed && pageId) {
      ed.setCurrentPage(pageId as ReturnType<Editor['getCurrentPageId']>);
      const guide = getGuideBordersForPage(pageId)[0] || { x: 0, y: 0 };
      const cameraStep = jumpStepIndex >= 0 ? steps.find(step => step.pageId === pageId && step.cameraPosition) : first;
      setSceneCamera(ed, (cameraStep?.pageId === pageId && cameraStep.cameraPosition) || { x: -guide.x, y: -guide.y, z: 1 }, { force: true });
      applyAnimationState(ed, steps, stepBeforeStart);
    }
    return { stepBeforeStart, cueIndex: jumpStepIndex >= 0 ? cueIndex : 0 };
  }, [resetIntroPlayback, stopStepAudio, getGuideBordersForPage, applyAnimationState, finishAudioGap, getNarrationCues, cancelPageNarrationWait]);

  const startNarrationAfterIntro = useCallback((audio: NarrationTransport, cueIndex: number, fallbackDelay: number, withMusic: boolean) => {
    const ed = editorRef.current;
    const page = ed?.getCurrentPage();
    const logoId = ed && page?.meta.introPage === true && !excludedPagesRef.current.has(page.id) ? getIntroLogoEffectId(ed) : undefined;
    if (logoId) playIntroSheen(logoId);
    narrationStartTimer.current = setTimeout(() => {
      narrationStartTimer.current = null;
      if (audio !== globalAudioRef.current || !isLockedRef.current) return;
      const play = () => void audio.play().then(() => {
        if (audio !== globalAudioRef.current || audio.paused || !isLockedRef.current) return;
        lastAudioFiredStepRef.current = cueIndex - 1;
        isAudioDrivenRef.current = true;
        setGlobalAudioPlaying(true);
        if (withMusic && bgMusicRef.current) {
          bgMusicRef.current.currentTime = 0;
          bgMusicRef.current.play().catch(() => {});
        }
      }).catch(() => {
        if (audio === globalAudioRef.current && !pageNarrationWaitRef.current) {
          isAudioDrivenRef.current = false;
          reportNarrationError();
        }
      });
      const current = editorRef.current;
      const pageId = current?.getCurrentPageId();
      const images = current && pageId ? getOpeningImages(current, pageId, getSceneCamera(current), currentStepRef.current) : [];
      if (pageId && !openingImagesVisible(pageId, images)) {
        isAudioDrivenRef.current = true;
        setGlobalAudioPlaying(true);
        waitForOpeningImages(audio, pageId, images, audio.currentTime, play);
      } else play();
    }, logoId ? INTRO_NARRATION_DELAY_SECONDS * 1000 : includeIntroRef.current ? fallbackDelay : 0);
  }, [playIntroSheen, getOpeningImages, openingImagesVisible, waitForOpeningImages, reportNarrationError]);

  // ─── Audio Play with 10-sec countdown (for locked/presentation mode) ────
  const startAudioWithCountdown = useCallback(() => {
    if (!ensureRegionsQueued()) return;
    const audio = prepareNarration();
    if (!audio || !globalAudioFileName) return;
    const { stepBeforeStart, cueIndex } = resetNarrationPlayback(audio);

    // Force-preload all images by briefly making all shapes visible
    // This triggers tldraw to load image data for shapes that are currently hidden
    document.querySelectorAll('[data-shape-id]').forEach(el => {
      const htmlEl = el as HTMLElement;
      if (htmlEl.style.visibility === 'hidden') {
        htmlEl.style.visibility = 'visible';
        htmlEl.style.opacity = '0.001'; // near-invisible but triggers image load
      }
    });
    // Re-hide after a frame (images start loading)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (editorRef.current) {
          applyAnimationState(editorRef.current, animationStepsRef.current, stepBeforeStart);
        }
      });
    });

    // Start 10-second countdown
    let remaining = 40;
    setAudioCountdown(remaining);
    if (audioCountdownRef.current) clearInterval(audioCountdownRef.current);
    audioCountdownRef.current = setInterval(() => {
      remaining--;
      if (remaining > 0) { setAudioCountdown(remaining); return; }
      clearInterval(audioCountdownRef.current!);
      audioCountdownRef.current = null;
      setAudioCountdown(null);
      startNarrationAfterIntro(audio, cueIndex, 0, bgMusicEnabled);
    }, 1000);
  }, [globalAudioFileName, prepareNarration, ensureRegionsQueued, resetNarrationPlayback, startNarrationAfterIntro, applyAnimationState, bgMusicEnabled]);

  const startQuickPlay = useCallback(() => {
    if (!ensureRegionsQueued()) return;
    const audio = prepareNarration();
    if (!audio || !globalAudioFileName) return;
    const { cueIndex } = resetNarrationPlayback(audio);
    togglePresentation();
    startNarrationAfterIntro(audio, cueIndex, narrationStartStepRef.current >= 0 ? 0 : 1000, false);
  }, [globalAudioFileName, prepareNarration, togglePresentation, ensureRegionsQueued, resetNarrationPlayback, startNarrationAfterIntro]);

  const pauseGlobalAudio = useCallback(() => {
    cancelPageNarrationWait();
    finishAudioGap();
    resetIntroPlayback();
    if (audioCountdownRef.current) {
      clearInterval(audioCountdownRef.current);
      audioCountdownRef.current = null;
      setAudioCountdown(null);
    }
    if (globalAudioRef.current) {
      globalAudioRef.current.pause();
      setGlobalAudioPlaying(false);
      isAudioDrivenRef.current = false;
    }
    if (bgMusicRef.current) bgMusicRef.current.pause();
  }, [resetIntroPlayback, finishAudioGap, cancelPageNarrationWait]);

  // ─── Build save data helper ──────────────────────────────────────────────
  const buildSaveData = useCallback((): LessonCanvasData => {
    const doc = editor ? getLessonDocument(editor) : (snapshot as any)?.document;
    const view = audioSyncViewRef.current;
    const cam = editor && !isLockedRef.current ? view?.camera ?? getSceneCamera(editor) : editingCameraRef.current;
    const editPage = editor && !isLockedRef.current ? view?.pageId ?? editor.getCurrentPageId() : editingPageIdRef.current;
    return {
      version: 2,
      meta: {
        topicSlug, subtopicSlug, title: subtopicTitle,
        createdAt: initialData?.meta.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      snapshot: doc ? { document: doc } : snapshot,
      camera: cam ? { x: cam.x, y: cam.y, z: cam.z } : undefined,
      editingPageId: editPage ?? undefined,
      animationSteps,
      subTopicLabels,
      sidebarTitle,
      shapeAnimations,
      diagramData,
      pageTopics,
      pageSubtitles,
      pageTopicColors,
      pageSubtitleColors,
      pageTopicBorderColors,
      pageSubtitleBorderColors,
      pageTopicAnimations,
      pageSubtitleAnimations,
      pageTopicModes,
      pageSubtitleModes,
      bwMode,
      sceneLayout: sceneLayoutRef.current,
      activeGuideMap: activeGuideMapRef.current,
      guideBordersMap,
      guideCountMap,
      guideCustomH: guideCustomH || undefined,
      imageGlowColors,
      roughMode: roughMode || undefined,
      canvasMode: canvasMode !== 'main' ? canvasMode : undefined,
      helperShapeIds: helperShapeIds.size > 0 ? [...helperShapeIds] : undefined,
      excludedPages: manuallyExcludedPages.size > 0 ? [...manuallyExcludedPages] : undefined,
      includeIntro,
      globalAudioFile: globalAudioFileName || undefined,
      audioSyncGap: audioSyncGap || undefined,
      globalAudioDurations: Object.keys(globalAudioDurations).length > 0 ? globalAudioDurations : undefined,
      laserStrokes: Object.keys(laserStrokes).length > 0 ? laserStrokes : undefined,
      laserTimings: Object.keys(laserTimings).length > 0 ? laserTimings : undefined,
      showSidebar: showSidebar ? undefined : false,
      canvasSplitEnabled: canvasSplitEnabled || undefined,
      pageTopicVisible: [...pageTopicVisible],
      pageSubtitleVisible: [...pageSubtitleVisible],
      highlightRegions: highlightRegions.length > 0 ? highlightRegions : undefined,
      pointerArrows: pointerArrows.length > 0 ? pointerArrows : undefined,
    };
  }, [editor, getLessonDocument, snapshot, topicSlug, subtopicSlug, subtopicTitle, animationSteps, subTopicLabels, sidebarTitle, shapeAnimations, diagramData, initialData, pageTopics, pageSubtitles, pageTopicColors, pageSubtitleColors, pageTopicBorderColors, pageSubtitleBorderColors, pageTopicAnimations, pageSubtitleAnimations, pageTopicModes, pageSubtitleModes, bwMode, roughMode, canvasMode, helperShapeIds, guideBordersMap, guideCountMap, guideCustomH, imageGlowColors, manuallyExcludedPages, includeIntro, globalAudioFileName, audioSyncGap, globalAudioDurations, laserStrokes, laserTimings, showSidebar, pageTopicVisible, pageSubtitleVisible, canvasSplitEnabled, highlightRegions, pointerArrows]);


  // Auto-save to disk via Vite plugin — interval-based for reliability
  const autoSaveTimerRef = useRef<number | null>(null);
  const saveInFlightRef = useRef<Promise<boolean> | null>(null);
  const savedRevisionRef = useRef(initialRevision ?? null);
  const recoveryIdRef = useRef(initialRecoveryId);
  const [recoveryId, setRecoveryId] = useState(initialRecoveryId);
  const savedBaseRevisionRef = useRef(initialSavedRevision ?? null);
  const recoveryReadGeneration = useRef(0);
  const [recoveryDrafts, setRecoveryDrafts] = useState<{ id: string; updatedAt: number }[]>([]);
  const [showRecoveryDrafts, setShowRecoveryDrafts] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');
  const [switchingRecovery, setSwitchingRecovery] = useState(false);
  const switchingRecoveryRef = useRef(false);
  const canvasSaveChannel = useRef<BroadcastChannel | null>(null);
  const recoveryQuery = new URLSearchParams({ siteId, topicSlug, subtopicSlug }).toString();
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [autoSaveHealthy, setAutoSaveHealthy] = useState(true);
  const subTopicLabelsRef = useRef(subTopicLabels);
  subTopicLabelsRef.current = subTopicLabels;
  const shapeAnimationsRef = useRef(shapeAnimations);
  shapeAnimationsRef.current = shapeAnimations;
  const diagramDataRef = useRef(diagramData);
  diagramDataRef.current = diagramData;
  const canvasTopicRef = useRef(pageTopics);
  canvasTopicRef.current = pageTopics;
  const canvasSubtitlesRef = useRef(pageSubtitles);
  canvasSubtitlesRef.current = pageSubtitles;
  const pageTopicColorsRef = useRef(pageTopicColors);
  pageTopicColorsRef.current = pageTopicColors;
  const pageSubtitleColorsRef = useRef(pageSubtitleColors);
  pageSubtitleColorsRef.current = pageSubtitleColors;
  const pageTopicBorderColorsRef = useRef(pageTopicBorderColors);
  pageTopicBorderColorsRef.current = pageTopicBorderColors;
  const pageSubtitleBorderColorsRef = useRef(pageSubtitleBorderColors);
  pageSubtitleBorderColorsRef.current = pageSubtitleBorderColors;
  const pageTopicAnimationsRef = useRef(pageTopicAnimations);
  pageTopicAnimationsRef.current = pageTopicAnimations;
  const pageSubtitleAnimationsRef = useRef(pageSubtitleAnimations);
  pageSubtitleAnimationsRef.current = pageSubtitleAnimations;
  const pageTopicModesRef = useRef(pageTopicModes);
  pageTopicModesRef.current = pageTopicModes;
  const pageSubtitleModesRef = useRef(pageSubtitleModes);
  pageSubtitleModesRef.current = pageSubtitleModes;
  const pageTopicVisibleRef = useRef(pageTopicVisible);
  pageTopicVisibleRef.current = pageTopicVisible;
  const pageSubtitleVisibleRef = useRef(pageSubtitleVisible);
  pageSubtitleVisibleRef.current = pageSubtitleVisible;

  const buildDiskSaveData = useCallback((ed: Editor, keepStepAudio = false): LessonCanvasData => {
    const doc = getLessonDocument(ed);
    const view = audioSyncViewRef.current;
    const cam = isLockedRef.current ? editingCameraRef.current : view?.camera ?? getSceneCamera(ed);
    const editPage = isLockedRef.current ? editingPageIdRef.current : view?.pageId ?? ed.getCurrentPageId();
    const data: LessonCanvasData = {
      version: 2,
      meta: {
        topicSlug, subtopicSlug, title: subtopicTitle,
        createdAt: initialData?.meta.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      snapshot: { document: doc },
      camera: cam ? { x: cam.x, y: cam.y, z: cam.z } : undefined,
      editingPageId: editPage ?? undefined,
      animationSteps: animationStepsRef.current,
      subTopicLabels: subTopicLabelsRef.current,
      sidebarTitle: sidebarTitleRef.current,
      shapeAnimations: shapeAnimationsRef.current,
      diagramData: diagramDataRef.current,
      pageTopics: canvasTopicRef.current,
      pageSubtitles: canvasSubtitlesRef.current,
      pageTopicColors: pageTopicColorsRef.current,
      pageSubtitleColors: pageSubtitleColorsRef.current,
      pageTopicBorderColors: pageTopicBorderColorsRef.current,
      pageSubtitleBorderColors: pageSubtitleBorderColorsRef.current,
      pageTopicAnimations: pageTopicAnimationsRef.current,
      pageSubtitleAnimations: pageSubtitleAnimationsRef.current,
      pageTopicModes: pageTopicModesRef.current,
      pageSubtitleModes: pageSubtitleModesRef.current,
      bwMode,
      sceneLayout: sceneLayoutRef.current,
      activeGuideMap: activeGuideMapRef.current,
      guideBordersMap: guideBordersMapRef.current,
      guideCountMap: guideCountMapRef.current,
      guideCustomH: guideCustomHRef.current || undefined,
      imageGlowColors: imageGlowColorsRef.current,
      roughMode: roughModeRef.current || undefined,
      canvasMode: canvasModeRef.current !== 'main' ? canvasModeRef.current : undefined,
      helperShapeIds: helperShapeIdsRef.current.size > 0 ? [...helperShapeIdsRef.current] : undefined,
      excludedPages: manuallyExcludedPagesRef.current.size > 0 ? [...manuallyExcludedPagesRef.current] : undefined,
      includeIntro: includeIntroRef.current,
      globalAudioFile: globalAudioFileNameRef.current || undefined,
      audioSyncGap: audioSyncGapRef.current || undefined,
      globalAudioDurations: Object.keys(globalAudioDurationsRef.current).length > 0 ? globalAudioDurationsRef.current : undefined,
      laserStrokes: Object.keys(laserStrokesRef.current).length > 0 ? laserStrokesRef.current : undefined,
      laserTimings: Object.keys(laserTimingsRef.current).length > 0 ? laserTimingsRef.current : undefined,
      showSidebar: showSidebarRef.current ? undefined : false,
      canvasSplitEnabled: canvasSplitEnabledRef.current || undefined,
      pageTopicVisible: [...pageTopicVisibleRef.current],
      pageSubtitleVisible: [...pageSubtitleVisibleRef.current],
      highlightRegions: highlightRegionsRef.current.length > 0 ? highlightRegionsRef.current : undefined,
      pointerArrows: pointerArrowsRef.current.length > 0 ? pointerArrowsRef.current : undefined,
    };

    // Strip audio base64 data
    if (!keepStepAudio) {
      data.animationSteps = data.animationSteps.map((s: any) => {
        if (s.audio?.data) return { ...s, audio: { ...s.audio, data: '' } };
        return s;
      });
    }

    return data;
  }, [siteId, topicSlug, subtopicSlug, subtopicTitle, initialData, bwMode, getLessonDocument]);

  const refreshRecoveryDrafts = useCallback(async () => {
    const generation = ++recoveryReadGeneration.current;
    try {
      const response = await fetch(`/__canvas-recovery?${recoveryQuery}`, { cache: 'no-store' });
      if (!response.ok) return;
      const drafts = await response.json();
      if (generation === recoveryReadGeneration.current && Array.isArray(drafts)) setRecoveryDrafts(drafts);
    } catch { /* The current editor can still save if the draft list is unavailable. */ }
  }, [recoveryQuery]);

  const saveCanvas = useCallback(async (force = false): Promise<boolean> => {
    while (saveInFlightRef.current) {
      if (!await saveInFlightRef.current) return false;
      force = false;
    }
    const ed = editorRef.current;
    if (!ed || !canvasReadyRef.current) return false;
    if (!force && !isDirtyRef.current) return true;
    const hadEdits = isDirtyRef.current;
    const draftId = recoveryIdRef.current;
    const data = buildDiskSaveData(ed, !!draftId);
    const recoveryAudio = !draftId && hadEdits ? animationStepsRef.current.flatMap(step =>
      step.audio?.data ? [[step.id, step.audio.data]] : []) : undefined;
    isDirtyRef.current = false;
    const save = fetch('/__save-canvas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ siteId, topicSlug, subtopicSlug, data, expectedRevision: savedRevisionRef.current,
        draftId, conflictDraftId: hadEdits ? crypto.randomUUID() : undefined, recoveryAudio }),
    }).then(async response => {
      let revision = response.headers.get(CANVAS_REVISION_HEADER);
      if (response.status === 409) {
        const conflict = await response.json();
        if (hadEdits && typeof conflict.recoveryId === 'string' && typeof conflict.draftRevision === 'string') {
          recoveryIdRef.current = conflict.recoveryId;
          setRecoveryId(conflict.recoveryId);
          savedBaseRevisionRef.current = conflict.savedRevision ?? null;
          revision = conflict.draftRevision;
          void refreshRecoveryDrafts();
          canvasSaveChannel.current?.postMessage('recovery');
        } else if (!hadEdits && onOpenCanvasVersion) {
          return onOpenCanvasVersion(draftId, () => !isDirtyRef.current);
        } else {
          throw new Error('Could not save a recovery draft.');
        }
      } else if (!response.ok) {
        throw new Error('Canvas save failed.');
      }
      if (initialRevision !== undefined && !revision) throw new Error('The save response has no revision.');
      savedRevisionRef.current = revision ?? savedRevisionRef.current;
      setLastSavedAt(new Date());
      setAutoSaveHealthy(true);
      setRecoveryError('');
      if (!isDirtyRef.current) setIsSaved(true);
      if (!recoveryIdRef.current && revision) canvasSaveChannel.current?.postMessage('saved');
      return true;
    }).catch(() => {
      setAutoSaveHealthy(false);
      if (hadEdits || isDirtyRef.current) markDirty();
      return false;
    }).finally(() => {
      saveInFlightRef.current = null;
    });
    saveInFlightRef.current = save;
    return save;
  }, [siteId, topicSlug, subtopicSlug, initialRevision, buildDiskSaveData, markDirty, onOpenCanvasVersion, refreshRecoveryDrafts]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (isDirtyRef.current && !saveInFlightRef.current && !switchingRecoveryRef.current) void saveCanvas();
    }, 2000);
    autoSaveTimerRef.current = interval;
    return () => clearInterval(interval);
  }, [saveCanvas]);

  const canRefreshSavedCanvas = useRef(false);
  canRefreshSavedCanvas.current = isLocked && !isPresenting && !globalAudioPlaying && currentStep < 0 &&
    !animationSteps.some(step => step.audio?.data);
  useEffect(() => {
    if (!onOpenCanvasVersion) return;
    let checking = false;
    let active = true;
    const canOpen = () => active && canvasReadyRef.current && canRefreshSavedCanvas.current && !isDirtyRef.current &&
      !saveInFlightRef.current && !recoveryIdRef.current && !switchingRecoveryRef.current && narrationStartTimer.current === null;
    const checkSavedVersion = async () => {
      if (!canOpen() || checking) return;
      const previousRevision = savedRevisionRef.current;
      const canReload = () => canOpen() && savedRevisionRef.current === previousRevision;
      checking = true;
      try {
        const response = await fetch(`/__load-canvas?${recoveryQuery}`, { method: 'HEAD', cache: 'no-store' });
        if (response.ok && response.headers.get(CANVAS_REVISION_HEADER) !== previousRevision && canReload()) {
          await onOpenCanvasVersion(undefined, canReload);
        }
      } catch { /* Leave the current canvas open when the disk cannot be read. */ }
      finally { checking = false; }
    };
    const onFocus = () => { void refreshRecoveryDrafts(); void checkSavedVersion(); };
    void refreshRecoveryDrafts();
    window.addEventListener('focus', onFocus);
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(`lesson-canvas:${recoveryQuery}`) : null;
    canvasSaveChannel.current = channel;
    if (channel) channel.onmessage = event => {
      if (event.data === 'recovery') void refreshRecoveryDrafts();
      if (event.data === 'saved') void checkSavedVersion();
    };
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
      channel?.close();
      canvasSaveChannel.current = null;
    };
  }, [onOpenCanvasVersion, recoveryQuery, refreshRecoveryDrafts]);

  const changeRecoveryVersion = async (target: string) => {
    if (!onOpenCanvasVersion || switchingRecoveryRef.current) return;
    if (target === 'restore' && !window.confirm('Use this draft as the saved lesson? The current saved lesson will be kept as its previous version.')) return;
    switchingRecoveryRef.current = true;
    setSwitchingRecovery(true);
    setRecoveryError('');
    try {
      if (!await saveCanvas() || isDirtyRef.current) throw new Error('Wait for your current changes to save, then try again.');
      if (target === 'restore') {
        const draftId = recoveryIdRef.current;
        if (!draftId) return;
        const response = await fetch(`/__canvas-recovery?${recoveryQuery}&id=${encodeURIComponent(draftId)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expectedRevision: savedBaseRevisionRef.current, expectedDraftRevision: savedRevisionRef.current }),
        });
        if (response.status === 409) throw new Error('A newer version was saved. Open the saved version to review it before restoring the draft.');
        const revision = response.headers.get(CANVAS_REVISION_HEADER);
        if (!response.ok || !revision) throw new Error('Could not restore the draft. Both copies are still available.');
        savedRevisionRef.current = revision;
        recoveryIdRef.current = undefined;
        setRecoveryId(undefined);
        setShowRecoveryDrafts(false);
        setRecoveryDrafts(previous => previous.filter(draft => draft.id !== draftId));
        void refreshRecoveryDrafts();
        canvasSaveChannel.current?.postMessage('saved');
        canvasSaveChannel.current?.postMessage('recovery');
      } else if (!await onOpenCanvasVersion(target === 'saved' ? undefined : target, () => !isDirtyRef.current)) {
        throw new Error('Wait for your current changes to save, then try again.');
      }
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : 'Could not open the requested version.');
    } finally {
      switchingRecoveryRef.current = false;
      setSwitchingRecovery(false);
    }
  };

  // ─── Step audio helpers ───────────────────────────────────────────────────
  const playStepAudio = useCallback((step: { audio?: { data: string; startTime: number; endTime: number; loop: boolean; volume: number } }) => {
    stopStepAudio();
    if (!step.audio || !step.audio.data) return;
    const { data, startTime, endTime, loop, volume } = step.audio;

    // Create AudioContext on first use (must be after user gesture)
    if (!audioContextRef.current) {
      audioContextRef.current = new AudioContext();
    }
    const ctx = audioContextRef.current;

    const audio = new Audio(data);
    audio.currentTime = startTime;
    stepAudioRef.current = audio;

    // Connect: Audio Element → GainNode → Speakers
    const source = ctx.createMediaElementSource(audio);
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, volume));
    source.connect(gain);
    gain.connect(ctx.destination);
    audioSourceRef.current = source;
    audioGainRef.current = gain;

    audio.play().catch(() => { /* autoplay blocked */ });

    const handleTimeUpdate = () => {
      if (audio.currentTime >= endTime) {
        if (loop) {
          audio.currentTime = startTime;
        } else {
          audio.pause();
          stepAudioRef.current = null;
          audioSourceRef.current = null;
          audioGainRef.current = null;
        }
      }
    };

    const handleEnded = () => {
      if (loop) {
        audio.currentTime = startTime;
        audio.play().catch(() => {});
      } else {
        stepAudioRef.current = null;
        audioSourceRef.current = null;
        audioGainRef.current = null;
      }
    };

    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('ended', handleEnded);
  }, [stopStepAudio]);

  // ─── Page countdown sounds (Web Audio API) + glow state ─────────────────
  const countdownAudioCtxRef = useRef<AudioContext | null>(null);
  const [pageGlow, setPageGlow] = useState<{ pageId: string; type: 'orange' | 'green' } | null>(null);

  const playBeep = useCallback((frequency: number, duration: number, volume = 0.15) => {
    try {
      if (!countdownAudioCtxRef.current) countdownAudioCtxRef.current = new AudioContext();
      const ctx = countdownAudioCtxRef.current;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(volume, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration / 1000);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + duration / 1000);
    } catch { /* ignore audio errors */ }
  }, []);

  const playCountdownBeep = useCallback(() => {
    playBeep(520, 150, 0.02);
  }, [playBeep]);

  const playCompletionChime = useCallback(() => {
    playBeep(523, 150, 0.05);
    setTimeout(() => playBeep(659, 150, 0.05), 120);
    setTimeout(() => playBeep(784, 250, 0.06), 240);
  }, [playBeep]);

  // ─── Glow Notes sound effects ───────────────────────────────────────────
  // Box appears: handled by border_animation.mp3 in flicker effect

  // Box-to-box transition: rising swoosh (frequency sweep)
  const playGlowTransitionSound = useCallback(() => {
    try {
      if (!countdownAudioCtxRef.current) countdownAudioCtxRef.current = new AudioContext();
      const ctx = countdownAudioCtxRef.current;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(300, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(600, ctx.currentTime + 0.2);
      gain.gain.setValueAtTime(0.025, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.25);
    } catch { /* ignore */ }
  }, []);

  // Helper: get the last step index on a given page
  const getLastStepIndexOnPage = useCallback((pageId: string): number => {
    let last = -1;
    for (let i = 0; i < animationSteps.length; i++) {
      if ((animationSteps[i].pageId || 'page:page') === pageId) last = i;
    }
    return last;
  }, [animationSteps]);

  // Helper: play glow-notes sound based on step content
  const playGlowSound = useCallback((stepIndex: number) => {
    if (stepIndex < 0 || stepIndex >= animationSteps.length) return;
    const step = animationSteps[stepIndex];
    const sid = step.shapeIds[0] || '';

    if (sid.includes(':line:')) {
      // Line highlight — no sound
    } else if (editor) {
      const shape = editor.getShape(sid as any) as any;
      if (shape?.type === 'glow-notes') {
        // Check if previous step was also a glow-notes box — transition sound
        if (stepIndex > 0) {
          const prevStep = animationSteps[stepIndex - 1];
          const prevSid = prevStep.shapeIds[0] || '';
          const prevIsGlowLine = prevSid.includes(':line:');
          const prevIsGlowBox = !prevIsGlowLine && (() => {
            const prevShape = editor.getShape(prevSid as any) as any;
            return prevShape?.type === 'glow-notes';
          })();
          if (prevIsGlowLine || prevIsGlowBox) {
            // Transitioning from one glow-notes content to another box — swoosh
            playGlowTransitionSound();
            return;
          }
        }
        // Box appear sound handled by border_animation.mp3 in flicker effect
      }
    }
  }, [animationSteps, editor, playGlowTransitionSound]);

  // Helper: check position relative to page end and play sounds
  const playPageCountdownSound = useCallback((stepIndex: number) => {
    if (!editor) return;
    const pid = editor.getCurrentPageId() as string;
    const lastOnPage = getLastStepIndexOnPage(pid);
    if (lastOnPage < 0) return;
    if (stepIndex === lastOnPage) {
      setPageGlow({ pageId: pid, type: 'green' });
      setTimeout(() => setPageGlow(null), 1500);
    } else if (stepIndex === lastOnPage - 1) {
      // DISABLED: countdown beep + orange glow on second-last element
      // playCountdownBeep();
      // setPageGlow({ pageId: pid, type: 'orange' });
      // setTimeout(() => setPageGlow(null), 1500);
    }
  }, [editor, getLastStepIndexOnPage, playCountdownBeep, playCompletionChime]);

  // Lock / Unlock
  const toggleLock = useCallback(() => {
    if (!editor || !canvasReadyRef.current) return;
    jumpedPageRef.current = null;
    finishAudioGap();
    if (isLocked) {
      cancelPageNarrationWait();
      resetIntroPlayback();
      document.querySelectorAll('style#editor-ready-hide, style#page-switch-hide, style#page-jump-hide').forEach(style => style.remove());
      editor.stopCameraAnimation();
      editor.setCameraOptions({ isLocked: false });
      editor.updateInstanceState({ isReadonly: false });
      editor.getCurrentPageShapes().forEach(shape => {
        if (shape.opacity < 1) editor.updateShape({ id: shape.id, type: shape.type, opacity: 1 });
      });
      // Remove animation visibility classes from all RF elements
      document.querySelectorAll('.rf-anim-hidden, .rf-anim-visible').forEach(el => {
        el.classList.remove('rf-anim-hidden', 'rf-anim-visible');
      });
      // Remove CSS visibility overrides from all tldraw shapes
      document.querySelectorAll('[data-shape-id]').forEach(el => {
        (el as HTMLElement).style.visibility = '';
        (el as HTMLElement).style.opacity = '';
      });
      // Delete any move/teleport clones and restore originals
      for (const records of Object.values(moveOriginalPositionsRef.current).reverse()) {
        rewindMoveRecords(records, editor);
      }
      moveOriginalPositionsRef.current = {};
      zoomSavedCamerasRef.current = {};
      // Stop any playing audio
      stopStepAudio();
      const pages = editor.getPages();
      const editingPage = pages.find(page => page.id === editingPageIdRef.current);
      const fallbackPage = pages.find(page => !page.meta.introPage && editor.getPageShapeIds(page.id).size > 0)
        ?? pages.find(page => !page.meta.introPage);
      const targetPage = editingPage ?? fallbackPage;
      if (targetPage && targetPage.id !== editor.getCurrentPageId()) editor.setCurrentPage(targetPage.id);
      const guide = getActiveGuideForPage(editor.getCurrentPageId());
      const camera = (editingPage && editingCameraRef.current)
        || { x: -guide.x, y: -guide.y, z: sceneLayoutRef.current ? 1 : 0.75 };
      setSceneCamera(editor, camera, { force: true });
      isLockedRef.current = false;
      setIsLocked(false);
      // Clean up reveal CSS classes
      document.querySelectorAll('.reveal-shown, .reveal-dimmed').forEach(el => {
        el.classList.remove('reveal-shown', 'reveal-dimmed');
      });
      // Reset audio to start
      globalAudioRef.current?.pause();
      const source = narrationSourceRef.current;
      globalAudioRef.current = source ? createNarration(source) : null;
      if (globalAudioRef.current) {
        globalAudioRef.current.currentTime = 0;
        setGlobalAudioCurrentTime(0);
      }
      // Stop global audio + bg music + clear countdown
      if (globalAudioRef.current) {
        globalAudioRef.current.pause();
        setGlobalAudioPlaying(false);
        isAudioDrivenRef.current = false;
      }
      if (bgMusicRef.current) bgMusicRef.current.pause();
      if (audioCountdownRef.current) {
        clearInterval(audioCountdownRef.current);
        audioCountdownRef.current = null;
        setAudioCountdown(null);
      }
    } else {
      restoreAudioSyncView(editor);
      editor.updateInstanceState({ isReadonly: false });
      // Restore all saved move/teleport positions before locking
      for (const records of Object.values(moveOriginalPositionsRef.current).reverse()) {
        rewindMoveRecords(records, editor);
      }
      moveOriginalPositionsRef.current = {};
      zoomSavedCamerasRef.current = {};
      // Save exact editing camera — restored on unlock and used as presentation start
      const cam = getSceneCamera(editor);
      editingCameraRef.current = { x: cam.x, y: cam.y, z: cam.z };
      editingPageIdRef.current = editor.getCurrentPageId() as string;
      presentationStartCameraRef.current = { x: cam.x, y: cam.y, z: cam.z };

      // Sort animation steps by tldraw's page order (tab order)
      // Steps within each page keep their relative order
      const pageOrder = editor.getPages().map(p => p.id as string);
      const pageIndexMap = new Map(pageOrder.map((pid, idx) => [pid, idx]));
      const sortedSteps = [...animationSteps].sort((a, b) => {
        const aPage = pageIndexMap.get(a.pageId || 'page:page') ?? 0;
        const bPage = pageIndexMap.get(b.pageId || 'page:page') ?? 0;
        if (aPage !== bPage) return aPage - bPage;
        // Same page — preserve original order
        return animationSteps.indexOf(a) - animationSteps.indexOf(b);
      });
      // Update steps if order changed
      if (sortedSteps.some((s, i) => s.id !== animationSteps[i].id)) {
        setAnimationSteps(sortedSteps);
        animationStepsRef.current = sortedSteps;
      }

      // Switch to the first step's page so presentation starts from the beginning
      const stepsToUse = sortedSteps.filter(step => !excludedPagesRef.current.has(step.pageId || ''));
      if (stepsToUse.length > 0 && stepsToUse[0].pageId) {
        const firstStepPageId = stepsToUse[0].pageId;
        if ((editor.getCurrentPageId() as string) !== firstStepPageId) {
          editor.setCurrentPage(firstStepPageId as any);
        }
        // Set camera to first preloaded step's position immediately
        const firstPreloaded = stepsToUse.find(s => s.pageId === firstStepPageId && s.animation === 'none' && s.cameraPosition);
        if (firstPreloaded?.cameraPosition) {
          setSceneCamera(editor, firstPreloaded.cameraPosition, { force: true });
        }
      }

      setCurrentStep(-1);
      setRevealedTopicPages(new Set());
      setRevealedSubtitlePages(new Set());
      glowFlickeredRef.current.clear();
      pendingCameraStepRef.current = null;
      applyAnimationState(editor, sortedSteps, -1);
      // Re-apply after increasing delays to catch elements that might not be in DOM yet
      const refreshLockedPage = () => {
        if (editorRef.current === editor && isLockedRef.current && currentStepRef.current === -1) {
          applyAnimationState(editor, animationStepsRef.current, -1);
        }
      };
      setTimeout(refreshLockedPage, 100);
      setTimeout(refreshLockedPage, 300);
      editor.updateInstanceState({ isReadonly: true });
      // Lock tldraw camera to prevent any internal shifts during presentation
      editor.setCameraOptions({ isLocked: true });
      isLockedRef.current = true;
      setIsLocked(true);
      setShowAnimBar(false);
      setShowNodes(false);
      setShowGlobalTimeline(false);
      // Do NOT auto-play audio — user clicks Play button manually
    }
  }, [createNarration, isLocked, editor, animationSteps, applyAnimationState, stopStepAudio, resetIntroPlayback, restoreAudioSyncView, finishAudioGap, cancelPageNarrationWait]);

  // Camera nudge — only for completely off-screen elements
  const ensureShapesVisible = useCallback((shapeIds: string[]) => {
    if (!editor) return;

    // Collect page-space bounding box of all shapes
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    for (const shapeId of shapeIds.filter(isTldrawId)) {
      const bounds = editor.getShapePageBounds(shapeId as any);
      if (bounds) {
        minX = Math.min(minX, bounds.x); minY = Math.min(minY, bounds.y);
        maxX = Math.max(maxX, bounds.x + bounds.w); maxY = Math.max(maxY, bounds.y + bounds.h);
      }
    }

    for (const rfId of shapeIds.filter(isRfId)) {
      const el = document.querySelector(`[data-id="${rfId}"]`) as HTMLElement | null;
      if (el) {
        const rect = el.getBoundingClientRect();
        const topLeft = editor.screenToPage({ x: rect.left, y: rect.top });
        const bottomRight = editor.screenToPage({ x: rect.right, y: rect.bottom });
        minX = Math.min(minX, topLeft.x); minY = Math.min(minY, topLeft.y);
        maxX = Math.max(maxX, bottomRight.x); maxY = Math.max(maxY, bottomRight.y);
      }
    }

    if (minX === Infinity) return;

    // Use tldraw's viewport page bounds (accounts for actual canvas area, not sidebar)
    const vp = editor.getViewportPageBounds();

    // Check if shape overlaps with viewport in page space
    const isVisible =
      maxX > vp.x &&
      minX < vp.x + vp.w &&
      maxY > vp.y &&
      minY < vp.y + vp.h;

    if (isVisible) return;

    // Completely off-screen — center on shape, offset left to account for sidebar
    const pageCenterX = (minX + maxX) / 2;
    const pageCenterY = (minY + maxY) / 2;
    editor.centerOnPoint({ x: pageCenterX, y: pageCenterY }, { force: true, animation: { duration: 300 } });
  }, [editor]);

  const goNext = useCallback((pageEntryId?: string) => {
    if (!editor || !isLocked || !ensureRegionsQueued()) return;
    if (narrationStartTimer.current !== null || audioGapHold.current) return;
    if (currentStep === -1 && !globalAudioPlayingRef.current && editor.getCurrentPage().meta.introPage === true &&
        !excludedPagesRef.current.has(editor.getCurrentPageId())) {
      const logoId = getIntroLogoEffectId(editor);
      if (logoId && !introSheenRef.current) {
        playIntroSheen(logoId);
        return;
      }
      const sheen = introSheenRef.current;
      if (sheen && performance.now() - sheen.startedAt < INTRO_ELECTRIC_SECONDS * 1000) return;
    }
    const pid = editor.getCurrentPageId() as string;
    const tMode = pageTopicModesRef.current[pid];
    const sMode = pageSubtitleModesRef.current[pid];
    const hasTopic = pageTopicVisibleRef.current.has(pid);
    const hasSubtitle = pageSubtitleVisibleRef.current.has(pid);
    const topicNeedsStep = hasTopic && tMode === 'animate';
    const subtitleNeedsStep = hasSubtitle && sMode === 'animate';

    // Handle virtual topic step
    if (!pageEntryId && topicNeedsStep && !revealedTopicPages.has(pid)) {
      setRevealedTopicPages(prev => new Set(prev).add(pid));
      if (!subtitleNeedsStep) {
        revealedTopicPagesRef.current = new Set([...revealedTopicPages, pid]);
        applyAnimationState(editor, animationSteps, currentStep);
        if (currentStep < 0 && animationSteps.length > 0) {
          const firstStep = animationSteps[0];
          applyAnimationState(editor, animationSteps, 0);
          if (firstStep.animation !== 'none') applyStepAnimation(firstStep.shapeIds, firstStep.animation, firstStep.duration);
          setCurrentStep(0);
        }
      }
      try { const a = new Audio('/sounds/border_animation.mp3'); a.volume = 1.0; a.play().catch(() => {}); } catch {}
      return;
    }
    // Handle virtual subtitle step
    if (!pageEntryId && subtitleNeedsStep && !revealedSubtitlePages.has(pid)) {
      setRevealedSubtitlePages(prev => new Set(prev).add(pid));
      revealedSubtitlePagesRef.current = new Set([...revealedSubtitlePages, pid]);
      applyAnimationState(editor, animationSteps, currentStep);
      if (currentStep < 0 && animationSteps.length > 0) {
        const firstStep = animationSteps[0];
        applyAnimationState(editor, animationSteps, 0);
        if (firstStep.animation !== 'none') applyStepAnimation(firstStep.shapeIds, firstStep.animation, firstStep.duration);
        setCurrentStep(0);
      }
      try { const a = new Audio('/sounds/short_reveal.mp3'); a.volume = 0.7; a.play().catch(() => {}); } catch {}
      return;
    }

    // Handle pending camera step — second press plays the animation
    if (pendingCameraStepRef.current) {
      const pending = pendingCameraStepRef.current;
      pendingCameraStepRef.current = null;
      const pendingStep = pending.step;
      const pendingAction = pendingStep.action || 'enter';

      // Run the step action now
      switch (pendingAction) {
        case 'none': break;
        case 'enter': {
          applyAnimationState(editor!, animationSteps, pending.nextStep);
          if (pendingStep.animation !== 'none' && !isGlowStepLabel(pendingStep.label) && pendingStep.label !== PAINT_BW_NO_BLUR_LABEL) {
            applyStepAnimation(pendingStep.shapeIds, pendingStep.animation, pendingStep.duration);
          }
          pendingStep.shapeIds.forEach((shapeId: string) => {
            const config = shapeAnimations[shapeId];
            if (config?.idle && config.idle !== 'none') {
              applyIdleAnimation(shapeId, config.idle);
            }
          });
          break;
        }
        case 'exit': {
          applyAnimationState(editor!, animationSteps, pending.nextStep);
          break;
        }
        case 'blink': {
          applyBlinkAnimation(pendingStep.shapeIds, pendingStep.duration);
          break;
        }
        default: {
          applyAnimationState(editor!, animationSteps, pending.nextStep);
          applyStepAnimation(pendingStep.shapeIds, pendingStep.animation, pendingStep.duration);
          break;
        }
      }
      playStepAudio(pendingStep);
      playPageCountdownSound(pending.nextStep);
      // Trigger glow box flicker + sound if this step reveals a glow-notes box
      for (const sid of pendingStep.shapeIds) {
        if (!sid.includes(':line:')) {
          const shape = editor!.getShape(sid as any) as any;
          if (shape?.type === 'glow-notes' && !glowFlickeredRef.current.has(sid)) {
            glowFlickeredRef.current.add(sid);
            const el = document.querySelector(`[data-shape-id="${sid}"] .glow-notes-box`) as HTMLElement;
            if (el) {
              el.classList.remove('glow-flicker-in');
              void el.offsetWidth;
              el.classList.add('glow-flicker-in');
            }
            try {
              const audio = new Audio('/sounds/border_animation.mp3');
              audio.volume = 0.3;
              audio.play().catch(() => {});
            } catch { /* ignore */ }
          }
        }
      }
      return;
    }

    // Normal step processing
    if (!pageEntryId && currentStep >= animationSteps.length - 1) return;
    editor.stopCameraAnimation();
    let nextStep = pageEntryId ? stepIndexById.get(pageEntryId) ?? -1 : currentStep + 1;
    if (nextStep < 0) return;

    // Skip steps on excluded pages
    const excl = excludedPagesRef.current;
    while (nextStep < animationSteps.length && excl.has(animationSteps[nextStep].pageId || '')) {
      nextStep++;
    }
    if (nextStep >= animationSteps.length) return;

    // ─── Rough mode: batch advance to next camera group ───────────────
    if (roughModeRef.current) {
      // Skip preloaded steps first
      while (nextStep < animationSteps.length &&
             animationSteps[nextStep].animation === 'none' &&
             (animationSteps[nextStep].action || 'enter') === 'enter') {
        nextStep++;
      }
      if (nextStep >= animationSteps.length) {
        setCurrentStep(animationSteps.length - 1);
        return;
      }

      const nextStepData = animationSteps[nextStep];

      // Handle page switch if needed
      let pageSwitched = false;
      if (nextStepData.pageId && (editor.getCurrentPageId() as string) !== nextStepData.pageId) {
        pageSwitched = true;
        editor.setCameraOptions({ isLocked: false });
        editor.setCurrentPage(nextStepData.pageId as any);
        // Auto-reveal topic/subtitle on new page + play sounds
        const targetPid = nextStepData.pageId;
        if (pageTopicVisibleRef.current.has(targetPid)) {
          setRevealedTopicPages(prev => new Set(prev).add(targetPid));
          try { const a = new Audio('/sounds/border_animation.mp3'); a.volume = 1.0; a.play().catch(() => {}); } catch {}
        }
        if (pageSubtitleVisibleRef.current.has(targetPid)) {
          setRevealedSubtitlePages(prev => new Set(prev).add(targetPid));
          try { const a = new Audio('/sounds/topic_reveal.mp3'); a.volume = 1.0; a.play().catch(() => {}); } catch {}
        }
      }

      // Find the end of this camera group:
      // A group = all steps from the current step until the next step that has a different camera position
      let groupEnd = nextStep;
      for (let i = nextStep + 1; i < animationSteps.length; i++) {
        const s = animationSteps[i];
        // If this step has a camera position set, it starts a new group
        if (s.cameraPosition) {
          break;
        }
        // If this step is on a different page, it starts a new group
        if (s.pageId && s.pageId !== nextStepData.pageId) {
          break;
        }
        groupEnd = i;
      }

      // Apply animation state showing all steps up to groupEnd
      applyAnimationState(editor, animationSteps, groupEnd);

      // Set camera to the first step in this group's camera position
      const groupStep = animationSteps[nextStep];
      if (groupStep.cameraPosition) {
        editor.setCameraOptions({ isLocked: false });
        if (currentStep < 0 || pageSwitched) {
          // First group or page switch — set camera instantly, no fly-in
          setSceneCamera(editor, groupStep.cameraPosition, { force: true });
          editor.setCameraOptions({ isLocked: true });
        } else {
          setSceneCamera(editor, groupStep.cameraPosition, { force: true, animation: { duration: 800 } });
          setTimeout(() => editor.setCameraOptions({ isLocked: true }), 850);
        }
      }

      // Trigger glow flicker for any glow-notes boxes in this group
      for (let i = nextStep; i <= groupEnd; i++) {
        const s = animationSteps[i];
        for (const sid of s.shapeIds) {
          if (!sid.includes(':line:')) {
            const shape = editor.getShape(sid as any) as any;
            if (shape?.type === 'glow-notes' && !glowFlickeredRef.current.has(sid)) {
              glowFlickeredRef.current.add(sid);
              const el = document.querySelector(`[data-shape-id="${sid}"] .glow-notes-box`) as HTMLElement;
              if (el) {
                el.classList.remove('glow-flicker-in');
                void el.offsetWidth;
                el.classList.add('glow-flicker-in');
              }
              try {
                const audio = new Audio('/sounds/border_animation.mp3');
                audio.volume = 0.7;
                audio.play().catch(() => {});
              } catch { /* ignore */ }
            }
          }
        }
      }

      setCurrentStep(groupEnd);
      return;
    }
    // ─── End Rough mode batch advance ─────────────────────────────────

    // Auto-skip consecutive "none" animation steps (preloaded — already visible)
    // When audio-driven, also skip steps with 0-second audio duration (instant preload)
    while (nextStep < animationSteps.length) {
      const candidate = animationSteps[nextStep];
      if (excl.has(candidate.pageId || '')) { nextStep++; continue; }
      if (candidate.preload) {
        // A leading preload can carry the page-open cue. On the open page,
        // its content is already showing and takes no arrow press or audio cue.
        if (candidate.pageId && candidate.pageId !== pid) {
          if (isAudioDrivenRef.current && candidate.id !== pageEntryId) return;
          break;
        }
        nextStep++;
        continue;
      }
      if (!((candidate.animation === 'none' && (candidate.action || 'enter') === 'enter') ||
          (isAudioDrivenRef.current && (globalAudioDurationsRef.current[candidate.id] ?? DEFAULT_DURATION) <= 0))) break;
      // For audio-driven 0-duration steps, make them visible immediately
      if (isAudioDrivenRef.current && animationSteps[nextStep].animation !== 'none') {
        applyAnimationState(editor!, animationSteps, nextStep);
      }
      nextStep++;
    }
    // If we skipped past the end, stay at the last step
    if (nextStep >= animationSteps.length) {
      setCurrentStep(animationSteps.length - 1);
      return;
    }

    // Skip over merged steps — advance to the last consecutive merged step
    // so applyAnimationState shows all merged elements in one pass
    for (let index = nextStep + 1; !animationSteps[nextStep].preload && index < animationSteps.length &&
        (!isAudioDrivenRef.current || animationSteps[index].pageId === animationSteps[nextStep].pageId) &&
        globalAudioDurationsRef.current[`__merge_${animationSteps[index].id}`] === 1; index++) {
      if (!animationSteps[index].preload) nextStep = index;
    }

    const step = animationSteps[nextStep];
    const action = step.action || 'enter';

    // Switch page if the next step belongs to a different page
    if (step.pageId && (editor.getCurrentPageId() as string) !== step.pageId) {
      const navigationRevision = navigationRevisionRef.current;
      // Check if the target page has virtual animate steps that need to play first
      const targetPid = step.pageId;
      if (!pageNarrationWaitRef.current && !outgoingPageFrameRef.current) {
        const images = step.shapeIds.filter(id => editor.getShape(id as TLShapeId)?.type === 'image');
        coverPageOpening(editor, targetPid, images);
      }
      const targetHasTopic = pageTopicVisibleRef.current.has(targetPid);
      const targetHasSubtitle = pageSubtitleVisibleRef.current.has(targetPid);
      const targetTopicNeedsStep = targetHasTopic && pageTopicModesRef.current[targetPid] === 'animate';
      const targetSubtitleNeedsStep = targetHasSubtitle && pageSubtitleModesRef.current[targetPid] === 'animate';

      // Pre-hide all shapes that will be on the new page by preparing CSS
      // Get all steps for the target page and hide their shapes BEFORE switching
      const targetPageSteps = animationSteps.filter(s => s.pageId === step.pageId);
      const allTargetShapeIds = targetPageSteps.flatMap(s => s.shapeIds);
      
      // Preloaded shapes (animation === 'none') should NOT be hidden during page switch
      const preloadedOnTarget = new Set(
        targetPageSteps
          .filter(s => (s.preload && !isOverlayStep(s) || s.animation === 'none') && (s.action || 'enter') === 'enter')
          .flatMap(s => s.shapeIds)
      );
      
      // Create a style element that hides non-preloaded target page shapes
      const hideStyle = document.createElement('style');
      hideStyle.id = 'page-switch-hide';
      hideStyle.textContent = allTargetShapeIds
        .filter(id => !preloadedOnTarget.has(id))
        .map(id => id.includes(':') 
          ? `[data-shape-id="${id}"], [data-mask-image="${id}"] { visibility: hidden !important; opacity: 0 !important; }`
          : `[data-id="${id}"] { visibility: hidden !important; opacity: 0 !important; }`)
        .join('\n');
      document.head.appendChild(hideStyle);

      const guide = sceneLayoutRef.current ? getActiveGuideForPage(targetPid) : undefined;
      const entryCamera = step.cameraPosition ?? (guide && { x: -guide.x, y: -guide.y, z: 1 });
      // This transition supplies its own camera. The session listener should
      // keep it instead of snapping to the editing guide after the page change.
      lastTrackedPageRef.current = targetPid;
      const openTargetPage = () => editor.run(() => {
        editor.setCameraOptions({ isLocked: false });
        editor.setCurrentPage(targetPid as ReturnType<Editor['getCurrentPageId']>);
        if (entryCamera) setSceneCamera(editor, entryCamera, { force: true });
      });
      if (isAudioDrivenRef.current && step.preload && !targetTopicNeedsStep && !targetSubtitleNeedsStep) {
        flushSync(() => {
          openTargetPage();
          setCurrentStep(nextStep);
        });
        applyAnimationState(editor, targetPageSteps, targetPageSteps.indexOf(step));
        editor.setCameraOptions({ isLocked: true });
        hideStyle.remove();
        return;
      }
      openTargetPage();

      // Now apply proper animation state and remove the blanket hide
      requestAnimationFrame(() => {
        if (navigationRevision !== navigationRevisionRef.current || !isLockedRef.current || editorRef.current !== editor || editor.getCurrentPageId() !== step.pageId) {
          hideStyle.remove();
          return;
        }
        applyAnimationState(editor, animationSteps, nextStep - 1);
        if (targetTopicNeedsStep || targetSubtitleNeedsStep) {
          hideStyle.remove();
          // Target page has virtual steps — auto-reveal the first one during page switch
          editor.setCameraOptions({ isLocked: true });
          // Auto-reveal topic if it needs animate, otherwise auto-reveal subtitle
          if (targetTopicNeedsStep) {
            setRevealedTopicPages(prev => new Set(prev).add(targetPid));
            try { const a = new Audio('/sounds/border_animation.mp3'); a.volume = 1.0; a.play().catch(() => {}); } catch {}
          } else if (targetSubtitleNeedsStep) {
            setRevealedSubtitlePages(prev => new Set(prev).add(targetPid));
            try { const a = new Audio('/sounds/topic_reveal.mp3'); a.volume = 1.0; a.play().catch(() => {}); } catch {}
          }
          setCurrentStep(nextStep - 1);
        } else {
          requestAnimationFrame(() => {
            if (navigationRevision !== navigationRevisionRef.current || !isLockedRef.current || editorRef.current !== editor || editor.getCurrentPageId() !== step.pageId) {
              hideStyle.remove();
              return;
            }
            editor.setCameraOptions({ isLocked: true });
            // Mount the image's glass in the same commit, then prime both
            // entrance animations before either can be painted on the page.
            flushSync(() => setCurrentStep(nextStep));
            runStepAction();
            if (!step.preload) {
              playStepAudio(step);
              playPageCountdownSound(nextStep);
              playGlowSound(nextStep);
            }
            requestAnimationFrame(() => hideStyle.remove());
          });
        }
      });
      return;
    }

    // Check if camera will move — if so, delay the step animation
    const currentCam = getSceneCamera(editor);
    // The camera recorded while drawing an overlay can differ slightly from
    // the image's playback framing. Only use it to switch to a different guide.
    const stepCam = sceneLayoutRef.current && step.cameraPosition && isOverlayStep(step) &&
      isSameSceneGuide(currentCam, step.cameraPosition, getGuideBordersForPage(editor.getCurrentPageId()))
      ? undefined : step.cameraPosition;
    const cameraWillMove = stepCam && (
      Math.abs(currentCam.x - stepCam.x) > 1 ||
      Math.abs(currentCam.y - stepCam.y) > 1 ||
      Math.abs(currentCam.z - stepCam.z) > 0.01
    );

    if (cameraWillMove && !isAudioDrivenRef.current) {
      // First press: move camera only, store step for second press
      handleCamera();
      setCurrentStep(nextStep);
      pendingCameraStepRef.current = { nextStep, step };
    } else if (cameraWillMove && isAudioDrivenRef.current) {
      // Audio-driven: move camera + run step together (no 2-press delay)
      runStepAction();
      handleCamera();
      playPageCountdownSound(nextStep);
      playGlowSound(nextStep);
      setCurrentStep(nextStep);
    } else {
      runStepAction();
      handleCamera();
      playStepAudio(step);
      playPageCountdownSound(nextStep);
      playGlowSound(nextStep);
      setCurrentStep(nextStep);
    }

    function runStepAction() {
      if (step.preload) return;
      switch (action) {
        case 'none': break;
        case 'enter': {
          applyAnimationState(editor!, animationSteps, nextStep);
          // Skip CSS animation for Highlight/Mask steps — their visibility is managed by overlay divs
          const isHighlightStep = isOverlayStep(step);
          // Play sound for Paint B&W reveal (skip for swipe — swipe plays its own sound)
          if (step.label === 'Paint B&W' || step.label === 'Mask') {
            const isSwipeStep = highlightRegions.some(r => r.stepId === step.id && r.type === 'mask' && r.revealType === 'swipe' && r.path && r.path.length > 2);
            if (!isSwipeStep) {
              try { const a = new Audio('/sounds/border_animation.mp3'); a.volume = 0.7; a.play().catch(() => {}); } catch {}
            }
          }
          // Play sound for Highlight reveal
          if (step.label === 'Highlight') {
            playTimedRegionSound({ file: 'highlight_line.mp3', volume: .2 });
          }
          // When audio-driven, respect audio duration for animation speed
          if (isAudioDrivenRef.current) {
            const audioDur = globalAudioDurationsRef.current[step.id] ?? DEFAULT_DURATION;
            if (audioDur <= 0) {
              // Duration 0 → instant preload, no animation
            } else {
              // Animation duration = min(audio duration in ms, default animation duration)
              const animDuration = Math.min(audioDur * 1000, step.duration);
              if (step.animation !== 'none' && !isHighlightStep) {
                applyStepAnimation(step.shapeIds, step.animation, animDuration);
              }
            }
          } else {
            // Normal mode — use step's animation as-is
            if (step.animation !== 'none' && !isHighlightStep) {
              applyStepAnimation(step.shapeIds, step.animation, step.duration);
            }
          }
          step.shapeIds.forEach(shapeId => {
            const config = shapeAnimations[shapeId];
            if (config?.idle && config.idle !== 'none') {
              applyIdleAnimation(shapeId, config.idle);
            }
            // Chapter Name flicker effect — apply subtitle-flicker-in when its step plays
            if (editor) {
              const shape = editor.getShape(shapeId as any) as any;
              if (shape?.type === 'chapter-name' && shape.props?.mode === 'animate') {
                const el = document.querySelector(`[data-shape-id="${shapeId}"]`) as HTMLElement;
                if (el) {
                  el.classList.remove('subtitle-flicker-in');
                  void el.offsetWidth;
                  el.classList.add('subtitle-flicker-in');
                }
                try { const a = new Audio('/sounds/swipe2.mp3'); a.volume = 0.7; a.play().catch(() => {}); } catch {}
              }
            }
          });
          break;
        }
        case 'exit': {
          // Instant erase — no fade animation, just hide immediately
          applyAnimationState(editor!, animationSteps, nextStep);
          break;
        }
        case 'blink': {
          applyBlinkAnimation(step.shapeIds, step.duration);
          break;
        }
        case 'topicRollCall': {
          const topicItems = document.querySelectorAll('.sub-topic-sidebar [class*="rounded-lg"]');
          topicItems.forEach(el => { el.classList.remove('topic-roll-call-active'); void (el as HTMLElement).offsetWidth; el.classList.add('topic-roll-call-active'); });
          // Also highlight the Topics header
          const headerEl = document.querySelector('.sub-topic-sidebar > div:first-child > div:first-child');
          if (headerEl) { headerEl.classList.remove('topic-header-glow-active'); void (headerEl as HTMLElement).offsetWidth; headerEl.classList.add('topic-header-glow-active'); }
          // Play short reveal sound
          try { const a = new Audio('/sounds/short_reveal.mp3'); a.volume = 0.7; a.play().catch(() => {}); } catch {}
          setTimeout(() => {
            topicItems.forEach(el => el.classList.remove('topic-roll-call-active'));
            if (headerEl) headerEl.classList.remove('topic-header-glow-active');
          }, 2200);
          break;
        }
        case 'topicGlowOne': {
          const targetId = step.topicGlowTargetId;
          try { const a = new Audio('/sounds/short_reveal.mp3'); a.volume = 0.7; a.play().catch(() => {}); } catch {}
          if (targetId) {
            const allItems = document.querySelectorAll('.sub-topic-sidebar [class*="rounded-lg"]');
            const labelIdx = subTopicLabels.findIndex(l => l.id === targetId);
            if (labelIdx >= 0 && allItems[labelIdx]) { const el = allItems[labelIdx]; el.classList.remove('topic-roll-call-active'); void (el as HTMLElement).offsetWidth; el.classList.add('topic-roll-call-active'); setTimeout(() => el.classList.remove('topic-roll-call-active'), 2200); }
          }
          break;
        }
        case 'logoGlow': {
          // Find the logo text in the header and apply glow animation
          const logoEl = document.querySelector('header .group span, header .group h2, header a.group') as HTMLElement;
          if (logoEl) {
            logoEl.classList.remove('logo-glow-active');
            void logoEl.offsetWidth;
            logoEl.classList.add('logo-glow-active');
            setTimeout(() => logoEl.classList.remove('logo-glow-active'), 2500);
          }
          try { const a = new Audio('/sounds/activate2.mp3'); a.volume = 0.8; a.play().catch(() => {}); } catch {}
          break;
        }
        case 'move': {
          if (step.targetPosition) {
            const records = applyMoveAnimation(step.shapeIds, step.targetPosition, step.duration, editor!);
            moveOriginalPositionsRef.current[step.id] = records;
          }
          break;
        }
        case 'teleport': {
          if (step.targetPosition) {
            const records = applyTeleportAnimation(step.shapeIds, step.targetPosition, step.duration, editor!);
            moveOriginalPositionsRef.current[step.id] = records;
          }
          break;
        }
        case 'swap': {
          applyAnimationState(editor!, animationSteps, nextStep);
          applyStepAnimation(step.shapeIds, step.animation, step.duration);
          break;
        }
        default: {
          applyAnimationState(editor!, animationSteps, nextStep);
          applyStepAnimation(step.shapeIds, step.animation, step.duration);
          break;
        }
      }
    }

    function handleCamera() {
      // Camera movement — skip if already at the captured position
      if (stepCam) {
        const savedCam = applyZoomToShapes(step.shapeIds, step.duration, editor!, stepCam);
        if (savedCam) {
          zoomSavedCamerasRef.current[step.id] = savedCam;
        }
      }
    }

  }, [editor, isLocked, currentStep, animationSteps, shapeAnimations, ensureShapesVisible, applyAnimationState, playStepAudio, playPageCountdownSound, playGlowSound, revealedTopicPages, revealedSubtitlePages, ensureRegionsQueued, playIntroSheen, stepIndexById, coverPageOpening]);

  const goPrevious = useCallback(() => {
    if (!editor || !isLocked || !ensureRegionsQueued()) return;
    if (narrationStartTimer.current !== null || audioGapHold.current) return;

    const pid = editor.getCurrentPageId() as string;
    const tMode = pageTopicModesRef.current[pid];
    const sMode = pageSubtitleModesRef.current[pid];
    const hasTopic = pid in (canvasTopicRef.current || {});
    const hasSubtitle = pid in (canvasSubtitlesRef.current || {});
    const subtitleNeedsStep = hasSubtitle && sMode === 'animate';
    const topicNeedsStep = hasTopic && tMode === 'animate';

    // If we're at step -1 or step 0 and virtual steps are revealed, reverse them
    if (currentStep <= 0) {
      // First un-reveal subtitle, then topic (reverse order)
      if (subtitleNeedsStep && revealedSubtitlePages.has(pid)) {
        setRevealedSubtitlePages(prev => { const next = new Set(prev); next.delete(pid); return next; });
        if (currentStep === 0) {
          // Also need to revert step 0
          // But actually if currentStep is 0, that means real steps have started
          // We should go back to step -1 first, then virtual steps
        }
        return;
      }
      if (topicNeedsStep && revealedTopicPages.has(pid)) {
        setRevealedTopicPages(prev => { const next = new Set(prev); next.delete(pid); return next; });
        return;
      }
    }

    if (currentStep < 0) return;
    // Stop any in-progress camera animation to prevent overlap
    editor.stopCameraAnimation();
    // Stop any playing audio
    stopStepAudio();

    // ─── Rough mode: batch rewind to previous camera group ────────────
    if (roughModeRef.current) {
      const excl = excludedPagesRef.current;
      // Find the start of the current camera group
      let currentGroupStart = currentStep;
      for (let i = currentStep; i >= 0; i--) {
        if (animationSteps[i].cameraPosition) {
          currentGroupStart = i;
          break;
        }
        if (i === 0) currentGroupStart = 0;
      }

      // Find the previous camera group, skipping excluded pages
      let prevGroupEnd = currentGroupStart - 1;
      while (prevGroupEnd >= 0 && excl.has(animationSteps[prevGroupEnd].pageId || '')) {
        prevGroupEnd--;
      }

      if (prevGroupEnd < 0) {
        // No previous non-excluded group — go to step -1
        applyAnimationState(editor, animationSteps, -1);
        if (presentationStartCameraRef.current) {
          editor.setCameraOptions({ isLocked: false });
          setSceneCamera(editor, presentationStartCameraRef.current, { force: true });
          editor.setCameraOptions({ isLocked: true });
        }
        setCurrentStep(-1);
        glowFlickeredRef.current.clear();
        return;
      }

      let prevGroupStart = 0;
      for (let i = prevGroupEnd; i >= 0; i--) {
        if (animationSteps[i].cameraPosition) {
          prevGroupStart = i;
          break;
        }
      }

      // Page switch if needed
      const targetStep = animationSteps[prevGroupStart];
      if (targetStep.pageId && (editor.getCurrentPageId() as string) !== targetStep.pageId) {
        editor.setCameraOptions({ isLocked: false });
        editor.setCurrentPage(targetStep.pageId as any);
        editor.setCameraOptions({ isLocked: true });
      }

      // Apply animation state showing all steps up to prevGroupEnd
      applyAnimationState(editor, animationSteps, prevGroupEnd);

      // Set camera to the previous group's camera position
      if (targetStep.cameraPosition) {
        editor.setCameraOptions({ isLocked: false });
        setSceneCamera(editor, targetStep.cameraPosition, { force: true, animation: { duration: 800 } });
        setTimeout(() => editor.setCameraOptions({ isLocked: true }), 850);
      }

      setCurrentStep(prevGroupEnd);
      return;
    }
    // ─── End Rough mode batch rewind ──────────────────────────────────

    const step = animationSteps[currentStep];
    const action = step.action || 'enter';
    let prevStep = currentStep - 1;
    const excluded = excludedPagesRef.current;
    while (prevStep >= 0) {
      const candidate = animationSteps[prevStep];
      const pageEntry = prevStep === 0 || animationSteps[prevStep - 1].pageId !== candidate.pageId;
      if (!excluded.has(candidate.pageId || '') && (!candidate.preload || pageEntry)) break;
      prevStep--;
    }

    // Switch page if going back to a step on a different page
    const targetPageId = animationSteps[Math.max(0, prevStep)]?.pageId || step.pageId;
    if (targetPageId && (editor.getCurrentPageId() as string) !== targetPageId) {
      editor.setCameraOptions({ isLocked: false });
      editor.setCurrentPage(targetPageId as any);
      editor.setCameraOptions({ isLocked: true });
    }

    // Rewind move/teleport clones for this step
    if ((action === 'move' || action === 'teleport') && moveOriginalPositionsRef.current[step.id]) {
      rewindMoveRecords(moveOriginalPositionsRef.current[step.id], editor);
      delete moveOriginalPositionsRef.current[step.id];
    }

    // Rewind camera: restore saved camera if this step had a captured view
    if (step.cameraPosition && zoomSavedCamerasRef.current[step.id]) {
      rewindZoom(zoomSavedCamerasRef.current[step.id], editor);
      delete zoomSavedCamerasRef.current[step.id];
    }

    clearStepAnimations(step.shapeIds);

    if (prevStep < 0) {
      applyAnimationState(editor, animationSteps, -1);
      // Restore exact presentation start camera to prevent drift from accumulated nudges
      if (presentationStartCameraRef.current) {
        setSceneCamera(editor, presentationStartCameraRef.current, { force: true });
      }
      setCurrentStep(-1);
      glowFlickeredRef.current.clear();
    } else {
      applyAnimationState(editor, animationSteps, prevStep);
      setCurrentStep(prevStep);
    }
  }, [editor, isLocked, currentStep, animationSteps, applyAnimationState, stopStepAudio, revealedTopicPages, revealedSubtitlePages, ensureRegionsQueued]);

  // Jump to the first step of a specific page (for testing)
  const jumpToPage = useCallback((pageId: string) => {
    if (!editor || !isLocked || audioGapHold.current) return;
    stopStepAudio();

    // Find the first step of this page
    const targetStepIndex = animationSteps.findIndex(s => s.pageId === pageId);
    if (targetStepIndex === -1) return;
    jumpedPageRef.current = pageId;

    // Pre-hide all shapes on the target page (same technique as page switch during presentation)
    const targetPageSteps = animationSteps.filter(s => s.pageId === pageId);
    const allTargetShapeIds = targetPageSteps.flatMap(s => s.shapeIds);
    const preloadedOnTarget = new Set(
      targetPageSteps
        .filter(s => s.animation === 'none' && (s.action || 'enter') === 'enter')
        .flatMap(s => s.shapeIds)
    );

    const hideStyle = document.createElement('style');
    hideStyle.id = 'page-jump-hide';
    hideStyle.textContent = allTargetShapeIds
      .filter(id => !preloadedOnTarget.has(id))
      .map(id => id.includes(':')
        ? `[data-shape-id="${id}"] { visibility: hidden !important; opacity: 0 !important; }`
        : `[data-id="${id}"] { visibility: hidden !important; opacity: 0 !important; }`)
      .join('\n');
    document.head.appendChild(hideStyle);

    // Switch to page
    editor.setCameraOptions({ isLocked: false });
    editor.setCurrentPage(pageId as any);

    // Set camera
    const pageStep = animationSteps.find(s => s.pageId === pageId && s.cameraPosition);
    if (pageStep?.cameraPosition) {
      setSceneCamera(editor, pageStep.cameraPosition, { force: true });
    }

    requestAnimationFrame(() => {
      hideStyle.remove();
      if (!isLockedRef.current || editorRef.current !== editor || editor.getCurrentPageId() !== pageId) return;
      // Apply animation state showing only preloaded elements on this page
      // Use targetStepIndex - 1 but this only affects visible DOM (current page)
      applyAnimationState(editor, animationSteps, targetStepIndex - 1);
      editor.setCameraOptions({ isLocked: true });
      setCurrentStep(targetStepIndex - 1);
    });
  }, [editor, isLocked, animationSteps, applyAnimationState, stopStepAudio]);

  const narrationSeekIndex = useMemo(() => indexNarrationCards(getNarrationCues(), animationSteps, excludedPages, roughMode),
    [editor, animationSteps, excludedPages, roughMode, globalAudioDurations, pageTopicVisible, pageSubtitleVisible, pageTopicModes, pageSubtitleModes, getNarrationCues]);

  useEffect(() => {
    if (!globalAudioPlaying) seekAnchorRef.current = null;
    return () => {
      if (seekFrameRef.current !== null) cancelAnimationFrame(seekFrameRef.current);
      seekFrameRef.current = null;
    };
  }, [globalAudioPlaying, narrationSeekIndex]);

  const seekNarrationByCards = useCallback((direction: -1 | 1) => {
    const audio = globalAudioRef.current;
    const ed = editorRef.current;
    if (!audio || !ed || (audio.paused && pageNarrationWaitRef.current?.audio !== audio) || audioGapHold.current) return;

    const { cards, pages, timesByStep } = narrationSeekIndex;
    const last = narrationCardAt(cards, Number.isFinite(audio.duration) ? audio.duration : Infinity, false);
    if (last < 0) return;
    const clockIndex = Math.min(last, narrationCardAt(cards, audio.currentTime));
    const anchor = seekAnchorRef.current;
    const current = anchor?.cards === cards && (audio.seeking || seekFrameRef.current !== null || clockIndex <= anchor.through)
      ? anchor.index : clockIndex;
    if (current < 0 && direction < 0) return;
    const index = Math.max(0, Math.min(last, current + direction * 5));
    if (index === current) return;
    const through = Math.min(last, narrationCardAt(cards, cards[index].start));
    seekAnchorRef.current = { cards, index, through };
    if (seekFrameRef.current !== null) return;

    // Accumulate key repeats against the requested card and commit once per frame.
    const revision = ++navigationRevisionRef.current;
    seekFrameRef.current = requestAnimationFrame(() => {
      seekFrameRef.current = null;
      const request = seekAnchorRef.current;
      if (request?.cards !== cards || !isLockedRef.current || !globalAudioPlayingRef.current ||
          audio !== globalAudioRef.current || ed !== editorRef.current || (audio.paused && pageNarrationWaitRef.current?.audio !== audio)) return;

      const target = cards[request.through];
      const pageSteps = pages.get(target.pageId) ?? [];
      const changedPage = ed.getCurrentPageId() !== target.pageId;
      seekSoundCutoffRef.current = target.start;
      lastAudioFiredStepRef.current = target.cueIndex;
      narrationStartStepRef.current = -1;
      pendingCameraStepRef.current = null;
      zoomSavedCamerasRef.current = {};
      stopStepAudio();
      ed.stopCameraAnimation();
      document.querySelectorAll('style#page-switch-hide, style#page-jump-hide').forEach(style => style.remove());
      const oldShapes = ed.getCurrentPageShapes().map(shape => shape.id);
      clearStepAnimations(oldShapes);

      const topics = new Set<string>();
      const subtitles = new Set<string>();
      for (let i = 0; i <= request.through; i++) {
        const card = cards[i];
        if (card.id === `__topic__${card.pageId}`) topics.add(card.pageId);
        if (card.id === `__subtitle__${card.pageId}`) subtitles.add(card.pageId);
      }

      const moves = new Map<string, { x: number; y: number; stepId: string }>();
      const guides = getGuideBordersForPage(target.pageId);
      const origin = guides[0] || { x: 0, y: 0 };
      let camera = { x: -origin.x, y: -origin.y, z: 1 };
      for (let i = 0; i <= target.pageStepIndex; i++) {
        const step = pageSteps[i];
        if (step.cameraPosition && (i === 0 || roughModeRef.current || !sceneLayoutRef.current || !isOverlayStep(step) ||
            !isSameSceneGuide(camera, step.cameraPosition, guides))) camera = step.cameraPosition;
        if (step.action === 'exit') step.shapeIds.forEach(id => moves.delete(id));
        step.exitShapeIds?.forEach(id => moves.delete(id));
        const position = step.targetPosition;
        if ((step.action === 'move' || step.action === 'teleport') && position) {
          step.shapeIds.forEach(id => moves.set(id, { ...position, stepId: step.id }));
        }
      }

      const images = getOpeningImages(ed, target.pageId, camera, target.stepIndex);
      const needsImages = !openingImagesVisible(target.pageId, images);
      const interrupted = needsImages ? null : cancelPageNarrationWait();
      if (needsImages) waitForOpeningImages(audio, target.pageId, images, target.start);
      else audio.currentTime = target.start;
      const now = performance.now();
      for (const { region, duration } of timedRegions) {
        const start = timesByStep.get(region.stepId);
        if (region.pageId !== target.pageId || start === undefined) continue;
        const elapsed = target.start < start ? -1 : Math.min(duration, target.start - start);
        regionClock.set(region.id, elapsed);
        if (elapsed < 0) delete regionStartsRef.current[region.id];
        else regionStartsRef.current[region.id] = now - elapsed * 1000;
      }
      flushSync(() => {
        ed.run(() => {
          for (const records of Object.values(moveOriginalPositionsRef.current).reverse()) rewindMoveRecords(records, ed);
          moveOriginalPositionsRef.current = {};
          if (changedPage) ed.setCurrentPage(target.pageId as ReturnType<Editor['getCurrentPageId']>);
          for (const [id, { x, y, stepId }] of moves) {
            const records = applyMoveAnimation([id], { x, y }, 0, ed);
            (moveOriginalPositionsRef.current[stepId] ??= []).push(...records);
          }
          setSceneCamera(ed, camera, { force: true });
          ed.setCameraOptions({ isLocked: true });
        }, { history: 'ignore' });
        currentStepRef.current = target.stepIndex;
        setCurrentStep(target.stepIndex);
        setTldrawCamera(ed.getCamera());
        setGlobalAudioCurrentTime(target.start);
        setRevealedTopicPages(topics);
        setRevealedSubtitlePages(subtitles);
        resetIntroPlayback();
      });
      applyAnimationState(ed, pageSteps, target.pageStepIndex, true);
      if (interrupted) resumePageNarration(audio, interrupted.music);
      if (changedPage) requestAnimationFrame(() => {
        if (revision === navigationRevisionRef.current && isLockedRef.current && ed === editorRef.current &&
            ed.getCurrentPageId() === target.pageId && currentStepRef.current === target.stepIndex) {
          applyAnimationState(ed, pageSteps, target.pageStepIndex, true);
        }
      });
    });
  }, [narrationSeekIndex, timedRegions, regionClock, stopStepAudio, getGuideBordersForPage, resetIntroPlayback, applyAnimationState,
    getOpeningImages, openingImagesVisible, cancelPageNarrationWait, waitForOpeningImages, resumePageNarration]);

  // Keyboard
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); handleSave(); return; }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'l') { e.preventDefault(); setHideLockButton(h => !h); return; }
      // Zoom shortcuts (work when unlocked too)
      if (e.shiftKey && e.key === '!') { e.preventDefault(); editor?.zoomToSelection({ force: true, animation: { duration: 300 } }); return; }
      if (e.shiftKey && e.key === '@') {
        e.preventDefault();
        if (editor) {
          // Toggle: if not at 100%, reset to 100%; otherwise zoom to fit all
          const zoom = editor.getZoomLevel();
          if (Math.abs(zoom - 1) > 0.05) {
            editor.resetZoom(undefined, { force: true, animation: { duration: 300 } });
          } else {
            editor.zoomToFit({ force: true, animation: { duration: 300 } });
          }
        }
        return;
      }
      if (e.shiftKey && e.key === ')') { e.preventDefault(); editor?.resetZoom(undefined, { force: true, animation: { duration: 300 } }); return; }
      // Flip selected shapes horizontally (Shift+H)
      if (!isLocked && e.shiftKey && e.key === 'H') {
        e.preventDefault();
        const ids = editor?.getSelectedShapeIds();
        if (ids && ids.length > 0) editor?.flipShapes(ids, 'horizontal');
        return;
      }
      if (isLocked) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        if (globalAudioPlayingRef.current) seekNarrationByCards(e.key === 'ArrowRight' ? 1 : -1);
        else if (e.key === 'ArrowRight') goNext();
        else goPrevious();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLocked, goNext, goPrevious, seekNarrationByCards]);

  // ─── Global audio auto-advance — fire steps at marker timestamps ────────
  useEffect(() => {
    if (!isLocked || !globalAudioPlaying || !globalAudioRef.current) {
      lastAudioFiredStepRef.current = -1;
      return;
    }

    const cues = getNarrationCues();
    if (!cues.length) return;
    const hasPreloadedPageEntries = cues.some(cue => cue.pageEntry);
    const runDueCues = () => {
      const audio = globalAudioRef.current;
      const lastFired = lastAudioFiredStepRef.current;
      if (!globalAudioPlayingRef.current || !audio || audio.paused || audio.seeking || seekFrameRef.current !== null || pageNarrationWaitRef.current ||
          hasPreloadedPageEntries && document.getElementById('page-switch-hide')) return;

      let targetCallIdx = lastFired;
      while (targetCallIdx + 1 < cues.length && audio.currentTime >= cues[targetCallIdx + 1].start) {
        targetCallIdx++;
      }
      if (targetCallIdx === lastFired) return;

      let pageEntryIndex = -1;
      if (hasPreloadedPageEntries) for (let index = lastFired + 1; index <= targetCallIdx; index++) {
        if (cues[index].pageEntry) { pageEntryIndex = index; break; }
      }
      if (pageEntryIndex === lastFired + 1) {
        // A page made entirely of Preload items can share its opening with
        // another page. Commit the last included opening before releasing audio.
        const openingTime = cues[pageEntryIndex].start;
        for (let i = pageEntryIndex + 1; i <= targetCallIdx && cues[i].start === openingTime; i++) {
          if (cues[i].pageEntry && !excludedPagesRef.current.has(cues[i].pageId)) pageEntryIndex = i;
        }
        const cue = cues[pageEntryIndex];
        lastAudioFiredStepRef.current = pageEntryIndex;
        if (excludedPagesRef.current.has(cue.pageId)) return;
        const ed = editorRef.current;
        const index = stepIndexById.get(cue.id) ?? -1;
        if (ed && ed.getCurrentPageId() !== cue.pageId) {
          const guides = getGuideBordersForPage(cue.pageId);
          const guide = guides[clampGuideIndex(activeGuideMapRef.current[cue.pageId] ?? 0, guides.length)] ?? { x: 0, y: 0 };
          const camera = animationStepsRef.current[index]?.cameraPosition ?? { x: -guide.x, y: -guide.y, z: 1 };
          const images = getOpeningImages(ed, cue.pageId, camera, index);
          const checkImages = images.length || audio instanceof BoundedNarration
            ? waitForOpeningImages(audio, cue.pageId, images, cue.start) : undefined;
          goNext(cue.id);
          checkImages?.();
        } else {
          if (index > currentStepRef.current) setCurrentStep(index);
        }
        return;
      }
      if (pageEntryIndex > lastFired) targetCallIdx = pageEntryIndex - 1;

      // When starting directly on a page, let a title or subtitle reveal commit
      // before advancing another cue due at the same time.
      const startStep = narrationStartStepRef.current;
      const pageId = animationStepsRef.current[startStep]?.pageId;
      if (pageId && currentStepRef.current === startStep - 1) {
        // Preloaded shapes are already visible. Wait for a cue that actually
        // advances the page, especially if the entire selected page is preloaded.
        const dueCues = cues.slice(lastFired + 1, targetCallIdx + 1);
        if (dueCues.every(cue => 'preloaded' in cue && cue.preloaded)) {
          lastAudioFiredStepRef.current = targetCallIdx;
          return;
        }
        if ((pageTopicModesRef.current[pageId] === 'animate' && pageTopicVisibleRef.current.has(pageId) && !revealedTopicPagesRef.current.has(pageId)) ||
            (pageSubtitleModesRef.current[pageId] === 'animate' && pageSubtitleVisibleRef.current.has(pageId) && !revealedSubtitlePagesRef.current.has(pageId))) {
          targetCallIdx = lastFired + 1;
        }
      }
      for (let i = lastFired + 1; i <= targetCallIdx; i++) {
        // goNext consumes consecutive merged cards in one pass.
        if (!roughModeRef.current && i > lastFired + 1 && cues[i].pageId === cues[i - 1].pageId &&
          globalAudioDurationsRef.current[`__merge_${cues[i].id}`] === 1) continue;
        goNext();
      }
      lastAudioFiredStepRef.current = targetCallIdx;
    };

    const interval = setInterval(() => { if (document.hidden) runDueCues(); }, 100);
    let frame = 0;
    const checkCues = () => {
      runDueCues();
      frame = requestAnimationFrame(checkCues);
    };
    frame = requestAnimationFrame(checkCues);
    return () => { clearInterval(interval); cancelAnimationFrame(frame); };
  }, [isLocked, globalAudioPlaying, goNext, getNarrationCues, stepIndexById, getGuideBordersForPage,
    getOpeningImages, waitForOpeningImages]);

  // ─── Capture clipboard data before tldraw intercepts paste ────────────────
  useEffect(() => {
    const handleCapture = (e: ClipboardEvent) => {
      const plain = e.clipboardData?.getData('text/plain') || '';
      const html = e.clipboardData?.getData('text/html') || '';
      if (plain) {
        clipboardCaptureRef.current = { plain, html };
        // Auto-clear after 2s so stale captures don't affect later store changes
        setTimeout(() => { clipboardCaptureRef.current = null; }, 2000);
      }
    };
    // Capture phase fires before tldraw's handler
    window.addEventListener('paste', handleCapture, true);
    return () => window.removeEventListener('paste', handleCapture, true);
  }, []);

  // ─── Multi-line paste splitter ──────────────────────────────────────────
  // tldraw v5 intercepts paste events. We detect multi-line text shapes
  // after tldraw creates them and split them into individual shapes.
  useEffect(() => {
    if (!editor || isLocked) return;

    const handleNewShapes = () => {
      const allShapeIds = [...editor.getCurrentPageShapeIds()];
      const allShapes = allShapeIds.map(id => editor.getShape(id as any)).filter(Boolean) as any[];
      const textShapes = allShapes.filter(s => s.type === 'text');

      for (const shape of textShapes) {
        const shapeId = shape.id as string;
        if (processedPasteShapesRef.current.has(shapeId)) continue;

        // Try richText (tldraw v5 format)
        const richText = shape.props?.richText;
        // Also try plain text prop
        const plainTextProp = shape.props?.text;

        let plainText = '';

        // Extract from richText
        if (richText) {
          try {
            if (richText.type === 'doc' && Array.isArray(richText.content)) {
              plainText = richText.content
                .map((block: any) => {
                  if (Array.isArray(block.content)) {
                    return block.content.map((inline: any) => inline.text || '').join('');
                  }
                  return block.text || '';
                })
                .join('\n');
            } else if (typeof richText === 'string') {
              plainText = richText;
            }
          } catch (_e) { /* extraction failed, try fallbacks */ }
        }

        // Fallback to plain text prop
        if (!plainText && plainTextProp) {
          plainText = plainTextProp;
        }

        // Fallback: read text from the DOM (tldraw may not have written to store yet)
        if (!plainText) {
          const el = document.querySelector(`[data-shape-id="${shapeId}"]`) as HTMLElement | null;
          if (el) {
            plainText = el.innerText || el.textContent || '';
          }
        }

        // If still empty, tldraw hasn't populated it yet — skip, will retry on next store change
        if (!plainText.trim()) continue;

        const lines = plainText.split('\n').filter((l: string) => l.trim().length > 0);

        processedPasteShapesRef.current.add(shapeId);
        if (lines.length <= 1) continue;

        // Found multi-line — split it
        // Position shapes inside the guide area, not at the original shape position
        const pid = editor.getCurrentPageId() as string;
        const guide = getActiveGuideForPage(pid);

        // ── LOCK camera to prevent tldraw auto-zoom during split ──
        const savedCamera = { ...editor.getCamera() };
        editor.setCameraOptions({ isLocked: true });

        editor.deleteShapes([shape.id]);

        multiLinePasteRef.current = true;

        const sidebarFraction = showSidebarRef.current ? 0.85 : 1;
        const screenW = window.innerWidth * sidebarFraction - 6;
        const guideW = sceneLayoutRef.current ? SCENE.width : screenW / 0.75;

        // Audio Notes split: each half is its own canvas area
        const PASTE_PADDING = 45;
        const SPLIT_GAP = 30; // gap around the center divider
        let effectiveW: number;
        let startX: number;
        if (audioNotesMode && canvasSplitEnabledRef.current) {
          const halfW = guideW / 2;
          effectiveW = halfW - PASTE_PADDING - SPLIT_GAP / 2;
          if (splitPasteSideRef.current === 'left') {
            startX = guide.x + PASTE_PADDING;
          } else {
            startX = guide.x + halfW + SPLIT_GAP / 2;
          }
        } else {
          effectiveW = guideW * 0.7;
          startX = guide.x + PASTE_PADDING;
        }
        const startY = guide.y + PASTE_PADDING;
        const TEXT_WIDTH = Math.max(300, effectiveW);
        const INDENT_WIDTH = 30;

        // Use captured clipboard HTML for rich formatting (bullets, numbered lists, nesting)
        // Fall back to basic plain-text indent parsing if capture is stale
        const captured = clipboardCaptureRef.current;
        clipboardCaptureRef.current = null;
        const parsed = captured ? parseClipboardLines(captured.plain, captured.html) : null;
        const finalLines = parsed || lines.map((l: string) => {
          const match = l.match(/^(\s*)/);
          const leadingSpaces = match ? match[1].length : 0;
          const tabCount = (match?.[1] || '').split('\t').length - 1;
          const spaceIndent = Math.floor((leadingSpaces - tabCount) / 2);
          return { text: l.trimEnd(), indent: Math.min(tabCount + spaceIndent, 4) };
        });

        const PASTE_PALETTES = [
          ['white', 'light-blue'],
          ['white', 'light-violet'],
          ['light-blue', 'light-green'],
        ] as const;
        const palette = PASTE_PALETTES[Math.floor(Math.random() * PASTE_PALETTES.length)];

        const newShapeIds: string[] = [];
        let colorIdx = 0;
        finalLines.forEach((line, i) => {
          // Nested lines (indent > 0) inherit parent's color; top-level lines alternate
          if (line.indent === 0) colorIdx = i === 0 ? 0 : colorIdx;
          const color = line.indent > 0
            ? palette[colorIdx % palette.length]
            : palette[(colorIdx++) % palette.length];
          const id = createShapeId();
          editor.createShape({
            id,
            type: 'text',
            x: startX + (line.indent * INDENT_WIDTH),
            y: startY + i * 40,
            props: {
              richText: toRichText(line.text),
              color: color,
              font: 'serif',
              size: 'm',
              autoSize: false,
              w: TEXT_WIDTH - (line.indent * INDENT_WIDTH),
            },
          });
          newShapeIds.push(id as string);
          processedPasteShapesRef.current.add(id as string);
        });

        // Register paste group for Boundary feature
        const groupId = `paste-${Date.now()}`;
        pasteGroupsRef.current.set(groupId, [...newShapeIds]);
        pasteFrameRef.current.set(groupId, { frameId: '', baseX: startX, textWidth: TEXT_WIDTH });

        setTimeout(() => {
          const GAP = 10;
          let currentY = startY;
          for (const sid of newShapeIds) {
            const s = editor.getShape(sid as any) as any;
            const bounds = editor.getShapePageBounds(sid as any);
            if (!s || !bounds) continue;
            if (s.y !== currentY) editor.updateShape({ id: s.id, type: s.type, y: currentY });
            currentY += bounds.h + GAP;
          }
          editor.selectNone();

          // ── UNLOCK camera and restore original position ──
          editor.setCameraOptions({ isLocked: false });
          editor.setCamera(savedCamera, { force: true });

          // Explicitly add each new shape as a timeline step
          const pageId = editor.getCurrentPageId() as string;
          const newSteps: AnimationStep[] = newShapeIds.map((sid, i) => ({
            id: `step-${Date.now()}-paste-${i}`,
            shapeIds: [sid],
            animation: 'appear' as AnimationType,
            duration: 100,
            label: 'Step',
            action: 'enter' as StepAction,
            pageId,
          }));
          if (audioNotesMode && canvasSplitEnabledRef.current && splitPasteSideRef.current === 'right') {
            // Right-side steps go after all existing steps (left comes first)
            setAnimationSteps((prev: AnimationStep[]) => [...prev, ...newSteps]);
          } else if (audioNotesMode && canvasSplitEnabledRef.current && splitPasteSideRef.current === 'left') {
            // Left-side steps: insert before any right-side steps on this page
            const guideForSort = getActiveGuideForPage(pageId);
            const sidebarFrac = showSidebarRef.current ? 0.85 : 1;
            const gW = sceneLayoutRef.current ? SCENE.width : (window.innerWidth * sidebarFrac - 6) / 0.75;
            const midX = guideForSort.x + gW / 2;
            setAnimationSteps((prev: AnimationStep[]) => {
              // Find the first right-side step on this page
              const insertIdx = prev.findIndex(s => {
                if (s.pageId !== pageId) return false;
                const shape = editor.getShape(s.shapeIds[0] as any) as any;
                return shape && shape.x >= midX;
              });
              if (insertIdx === -1) return [...prev, ...newSteps];
              return [...prev.slice(0, insertIdx), ...newSteps, ...prev.slice(insertIdx)];
            });
          } else {
            setAnimationSteps((prev: AnimationStep[]) => [...prev, ...newSteps]);
          }
          markDirty();
          
          setTimeout(() => { multiLinePasteRef.current = false; }, 500);
        }, 200);

        break;
      }
    };

    const unsub = editor.store.listen(() => {
      clearTimeout(pasteCheckTimerRef.current);
      pasteCheckTimerRef.current = window.setTimeout(handleNewShapes, 300);
    }, { scope: 'document' });

    return () => {
      unsub();
      clearTimeout(pasteCheckTimerRef.current);
    };
  }, [editor, isLocked]);

  // ─── Auto-reflow paste groups when text shapes resize ───────────────────
  useEffect(() => {
    if (!editor || isLocked) return;
    const GAP = 10;

    const handleReflow = () => {
      // Don't reflow while user is dragging/resizing
      if (editor.getInstanceState().isChangingStyle) return;
      const selectedIds = new Set(editor.getSelectedShapeIds().map(id => id as string));

      for (const [groupId, shapeIds] of pasteGroupsRef.current.entries()) {
        // Check if any shape in this group still exists
        const existingIds = shapeIds.filter(sid => editor.getShape(sid as any));
        if (existingIds.length === 0) {
          pasteGroupsRef.current.delete(groupId);
          continue;
        }

        // Skip if any shape in this group is currently selected (being dragged)
        if (existingIds.some(sid => selectedIds.has(sid))) continue;

        // Get shapes in their ORIGINAL paste order (not sorted by y — user may have moved them)
        const shapesWithBounds = existingIds
          .map(sid => {
            const shape = editor.getShape(sid as any) as any;
            const bounds = editor.getShapePageBounds(sid as any);
            return shape && bounds ? { id: sid, shape, bounds } : null;
          })
          .filter(Boolean) as { id: string; shape: any; bounds: any }[];

        if (shapesWithBounds.length < 2) continue;

        // Only reflow if a shape's HEIGHT changed (not position)
        let needsReflow = false;
        for (const { id, bounds } of shapesWithBounds) {
          const prevHeight = shapeHeightsRef.current.get(id);
          if (prevHeight !== undefined && Math.abs(prevHeight - bounds.h) > 1) {
            needsReflow = true;
          }
          shapeHeightsRef.current.set(id, bounds.h);
        }

        if (!needsReflow) continue;

        // Reflow: position each shape below the previous one with consistent gap
        for (let i = 1; i < shapesWithBounds.length; i++) {
          const prev = shapesWithBounds[i - 1];
          const curr = shapesWithBounds[i];
          const expectedY = prev.bounds.y + prev.bounds.h + GAP;
          if (Math.abs(curr.shape.y - expectedY) > 1) {
            editor.updateShape({
              id: curr.shape.id,
              type: curr.shape.type,
              y: expectedY,
            });
          }
        }
      }
    };

    const unsub = editor.store.listen(handleReflow, { scope: 'document' });
    return () => unsub();
  }, [editor, isLocked]);

  // ─── Paste group width sync — resize all text shapes when one is resized ──
  useEffect(() => {
    if (!editor || isLocked) return;

    const handleWidthSync = () => {
      // Check if any selected shape belongs to a paste group
      const selectedIds = new Set(editor.getSelectedShapeIds().map(id => id as string));
      if (selectedIds.size !== 1) return;

      const selectedId = [...selectedIds][0];
      let groupId: string | null = null;
      let groupShapeIds: string[] = [];

      for (const [gid, sids] of pasteGroupsRef.current.entries()) {
        if (sids.includes(selectedId)) {
          groupId = gid;
          groupShapeIds = sids;
          break;
        }
      }
      if (!groupId || groupShapeIds.length < 2) return;

      // Get the resized shape's current width
      const selectedShape = editor.getShape(selectedId as any) as any;
      if (!selectedShape || selectedShape.type !== 'text') return;
      const newWidth = selectedShape.props?.w;
      if (!newWidth) return;

      // Find this shape's indent level by comparing x positions
      const firstShape = editor.getShape(groupShapeIds[0] as any) as any;
      if (!firstShape) return;
      const baseX = firstShape.x;
      const selectedIndent = Math.round((selectedShape.x - baseX) / 30);

      // Apply the same effective width to all shapes in the group (adjusting for indent)
      const baseWidth = newWidth + selectedIndent * 30;
      for (const sid of groupShapeIds) {
        if (sid === selectedId) continue;
        const shape = editor.getShape(sid as any) as any;
        if (!shape || shape.type !== 'text') continue;
        const indent = Math.round((shape.x - baseX) / 30);
        const targetW = baseWidth - indent * 30;
        if (targetW > 50 && Math.abs((shape.props?.w || 0) - targetW) > 5) {
          editor.updateShape({
            id: shape.id,
            type: shape.type,
            props: { ...shape.props, w: targetW },
          });
        }
      }
    };

    const unsub = editor.store.listen(handleWidthSync, { scope: 'document' });
    return () => unsub();
  }, [editor, isLocked]);

  // ─── Auto-resize paste groups on sidebar toggle ──────────────────────────
  useEffect(() => {
    if (!editor || isLocked || sceneLayoutRef.current) return;
    const INDENT_WIDTH = 30;
    const GAP = 10;

    // Compute current guide width and text width (matching paste padding)
    const sidebarFraction = showSidebarRef.current ? 0.85 : 1;
    const screenW = window.innerWidth * sidebarFraction - 6;
    const guideW = sceneLayoutRef.current ? SCENE.width : screenW / 0.75;

    const PASTE_PADDING = 45;
    const SPLIT_GAP = 30;

    // Resize all autoSize:false text shapes on every page (paste-created shapes)
    const allPageIds = editor.getPages().map(p => p.id as string);
    for (const pid of allPageIds) {
      const guide = getGuideBordersForPage(pid)[0] || { x: 0, y: 0 };
      const midX = guide.x + guideW / 2;

      const shapeIds = [...editor.getPageShapeIds(pid as any)];
      const textShapes = shapeIds
        .map(id => editor.getShape(id as any) as any)
        .filter(s => s && s.type === 'text' && s.props?.autoSize === false);

      if (textShapes.length === 0) continue;

      for (const shape of textShapes) {
        let baseX: number;
        let targetW: number;

        if (audioNotesMode && canvasSplitEnabled) {
          const halfW = guideW / 2;
          const effectiveW = halfW - PASTE_PADDING - SPLIT_GAP / 2;
          const isRight = shape.x >= midX;
          baseX = isRight ? midX + SPLIT_GAP / 2 : guide.x + PASTE_PADDING;
          targetW = Math.max(300, effectiveW);
        } else {
          baseX = guide.x + PASTE_PADDING;
          targetW = Math.max(400, guideW * 0.7);
        }

        const indent = Math.max(0, Math.round((shape.x - baseX) / INDENT_WIDTH));
        const shapeW = targetW - indent * INDENT_WIDTH;
        if (shapeW > 50 && Math.abs((shape.props?.w || 0) - shapeW) > 2) {
          editor.updateShape({
            id: shape.id,
            type: shape.type,
            props: { ...shape.props, w: shapeW },
          });
        }
      }

      // Update stored textWidth for any tracked groups on this page
      const newTextWidth = (audioNotesMode && canvasSplitEnabled) ? Math.max(300, guideW / 2 - PASTE_PADDING - SPLIT_GAP / 2) : Math.max(400, guideW * 0.7);
      for (const [, frameInfo] of pasteFrameRef.current.entries()) {
        frameInfo.textWidth = newTextWidth;
      }
    }

    // Reflow all autoSize:false text shapes vertically after width changes
    setTimeout(() => {
      const allPids = editor.getPages().map(p => p.id as string);
      for (const pid of allPids) {
        const guide = getGuideBordersForPage(pid)[0] || { x: 0, y: 0 };
        const midX = guide.x + guideW / 2;

        const sids = [...editor.getPageShapeIds(pid as any)];
        const texts = sids
          .map(id => editor.getShape(id as any) as any)
          .filter(s => s && s.type === 'text' && s.props?.autoSize === false);

        if (texts.length === 0) continue;

        if (audioNotesMode && canvasSplitEnabled) {
          // Reflow left and right sides independently
          const leftShapes = texts.filter(s => s.x < midX).sort((a: any, b: any) => a.y - b.y);
          const rightShapes = texts.filter(s => s.x >= midX).sort((a: any, b: any) => a.y - b.y);
          for (const group of [leftShapes, rightShapes]) {
            if (group.length === 0) continue;
            let currentY = group[0].y;
            for (const shape of group) {
              const bounds = editor.getShapePageBounds(shape.id as any);
              if (!bounds) continue;
              if (Math.abs(shape.y - currentY) > 1) {
                editor.updateShape({ id: shape.id, type: shape.type, y: currentY });
              }
              currentY += bounds.h + GAP;
            }
          }
        } else {
          // Single column reflow
          const sorted = texts.sort((a: any, b: any) => a.y - b.y);
          let currentY = sorted[0].y;
          for (const shape of sorted) {
            const bounds = editor.getShapePageBounds(shape.id as any);
            if (!bounds) continue;
            if (Math.abs(shape.y - currentY) > 1) {
              editor.updateShape({ id: shape.id, type: shape.type, y: currentY });
            }
            currentY += bounds.h + GAP;
          }
        }
      }
    }, 150);
  }, [editor, isLocked, showSidebar, canvasSplitEnabled, sceneLayout]);

  // Warn before refresh if audio files are loaded in memory
  useEffect(() => {
    const hasAudioLoaded = animationSteps.some(s => s.audio?.data);
    if (!hasAudioLoaded) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [animationSteps]);

  const handleSave = useCallback(() => { void saveCanvas(true); }, [saveCanvas]);

  // Reset current topic's canvas (delete from disk + reload)
  const handleResetCanvas = useCallback(() => {
    if (!window.confirm(`Reset canvas for "${subtopicTitle}"?\n\nThis will delete all shapes, timeline, sub-topics, and saved data for this topic. This cannot be undone.`)) return;
    // Stop auto-save
    if (autoSaveTimerRef.current) {
      clearInterval(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    isDirtyRef.current = false;
    // Delete synchronously via XMLHttpRequest (ensures completion before reload)
    const xhr = new XMLHttpRequest();
    xhr.open('DELETE', '/__delete-canvas', false); // synchronous
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.send(JSON.stringify({ siteId, topicSlug, subtopicSlug }));
    console.log('[reset] response:', xhr.status, xhr.responseText);
    window.location.reload();
  }, [siteId, topicSlug, subtopicSlug, subtopicTitle]);

  // Clear all devStack app data (delete all canvas files from disk)
  const handleClearAllAppData = useCallback(() => {
    if (!window.confirm('Clear ALL devStack app data?\n\nThis will delete saved canvases for EVERY topic across all portals. This cannot be undone.')) return;
    // Stop auto-save
    if (autoSaveTimerRef.current) {
      clearInterval(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    isDirtyRef.current = false;
    // Delete synchronously
    const xhr = new XMLHttpRequest();
    xhr.open('DELETE', '/__delete-all-canvases', false);
    xhr.send();
    console.log('[clear-all] response:', xhr.status, xhr.responseText);
    window.location.reload();
  }, []);

  const downloadCanvas = useCallback(() => {
    if (!editor) return;
    const data = buildSaveData();
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = window.document.createElement('a');
    a.href = url;
    a.download = `lesson-${topicSlug}-${subtopicSlug}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [editor, topicSlug, subtopicSlug, buildSaveData]);
  const handleExport = useCallback(() => {
    if (ensureRegionsQueued()) downloadCanvas();
  }, [downloadCanvas, ensureRegionsQueued]);

  const handleExportPng = useCallback(async () => {
    if (!ensureRegionsQueued()) return;
    const canvasArea = document.getElementById('canvas-export-area');
    if (!canvasArea) return;
    try {
      const { toPng } = await import('html-to-image');
      const dataUrl = await toPng(canvasArea, {
        backgroundColor: '#f0ede8',
        pixelRatio: 2,
        // Exclude UI overlays like timeline, sidebar, drop zones from the screenshot
        filter: (node: HTMLElement) => {
          if (!(node instanceof HTMLElement)) return true;
          const cl = node.classList;
          // Keep tldraw canvas and RF overlay; skip floating UI widgets
          if (cl?.contains('timeline-bar-widget')) return false;
          if (cl?.contains('sub-topic-sidebar')) return false;
          if (node.getAttribute('data-drag-handle') !== null && node.closest?.('.timeline-bar-widget')) return false;
          return true;
        },
      });
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `canvas-${topicSlug}-${subtopicSlug}.png`;
      a.click();
    } catch (err) {
      console.error('PNG export failed:', err);
    }
  }, [topicSlug, subtopicSlug, ensureRegionsQueued]);

  const [isExportingPdf, setIsExportingPdf] = useState(false);

  // Helper: convert PNG data URL to JPEG for smaller file size
  const pngToJpeg = async (pngDataUrl: string, bgColor: string): Promise<string> => {
    const img = new Image();
    await new Promise<void>((resolve) => { img.onload = () => resolve(); img.src = pngDataUrl; });
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    return c.toDataURL('image/jpeg', 0.98);
  };

  const handleExportPdf = useCallback(async () => {
    if (!editor || isExportingPdf || !ensureRegionsQueued()) return;
    setIsExportingPdf(true);
    let savedGuideBorder = false;

    try {
      // Enter fullscreen for full canvas capture
      const wasFullscreen = !!document.fullscreenElement;
      if (!wasFullscreen) {
        try { await document.documentElement.requestFullscreen(); } catch { /* ignore */ }
        await new Promise(r => setTimeout(r, 600)); // wait for fullscreen transition
      }

      const { toPng } = await import('html-to-image');
      const { jsPDF } = await import('jspdf');
      const canvasArea = document.getElementById('canvas-export-area');
      if (!canvasArea) { setIsExportingPdf(false); return; }

      // Temporarily hide guide borders and cursor during capture
      savedGuideBorder = showGuideBorder;
      setShowGuideBorder(false);
      document.body.style.cursor = 'none';
      await new Promise(r => setTimeout(r, 100));

      const pages = editor.getPages();
      const originalPageId = editor.getCurrentPageId() as string;
      const originalCam = editor.getCamera();

      const imageFilter = (node: HTMLElement) => {
        if (!(node instanceof HTMLElement)) return true;
        const cl = node.classList;
        if (cl?.contains('timeline-bar-widget')) return false;
        if (cl?.contains('sub-topic-sidebar')) return false;
        if (node.getAttribute('data-drag-handle') !== null && node.closest?.('.timeline-bar-widget')) return false;
        if (cl?.contains('tl-navigation-panel')) return false;
        if (cl?.contains('tl-zoom-menu')) return false;
        if (cl?.contains('tl-toolbar')) return false;
        if (cl?.contains('tl-style-panel')) return false;
        if (cl?.contains('tlui-navigation-panel')) return false;
        if (cl?.contains('tlui-menu-zone')) return false;
        if (node.className && typeof node.className === 'string' && (node.className.includes('tlui-navigation') || node.className.includes('tlui-toolbar') || node.className.includes('tlui-style-panel'))) return false;
        // Hide guide border overlays
        if (node.getAttribute('key')?.startsWith('guide-')) return false;
        if (node.style?.borderTop?.includes('rgba(34, 211, 238') || node.style?.borderBottom?.includes('rgba(34, 211, 238') || node.style?.borderLeft?.includes('rgba(34, 211, 238') || node.style?.borderRight?.includes('rgba(34, 211, 238')) return false;
        if (node.textContent?.startsWith('#') && node.style?.color?.includes('rgba(34, 211, 238')) return false;
        // Hide sticky note delete button
        if (node.getAttribute('title') === 'Remove sticky note') return false;
        // Hide cursor elements
        if (cl?.contains('tl-cursor') || cl?.contains('tl-collaborator-cursor')) return false;
        if (node.style?.cursor === 'none' || cl?.contains('tl-cursor-hint')) return false;
        return true;
      };

      // Calculate guide dimensions (page coordinates at 75% zoom)
      const screenW = window.innerWidth * 0.85 - 6;
      const fullscreenTotalH = window.innerHeight + 78;
      const toolbarHeight = 47;
      const guideW = screenW / 0.75;

      // Capture each page, per guide boundary
      const slideImages: string[] = [];

      for (const page of pages) {
        const pageId = page.id as string;

        // Skip excluded (hidden) pages
        if (excludedPagesRef.current.has(pageId)) continue;

        // Switch to page
        if (pageId !== (editor.getCurrentPageId() as string)) {
          editor.setCurrentPage(pageId as any);
        }

        // Make all shapes visible
        document.querySelectorAll('[data-shape-id]').forEach(el => {
          (el as HTMLElement).style.visibility = '';
          (el as HTMLElement).style.opacity = '';
        });
        document.querySelectorAll('.rf-anim-hidden').forEach(el => {
          el.classList.remove('rf-anim-hidden');
        });

        // Get guide borders for this page
        const pageBorders = getGuideBordersForPage(pageId);

        // Calculate strip height for this page
        const hasTopic = pageTopicVisible.has(pageId);
        const hasSubtitle = pageSubtitleVisible.has(pageId);
        const topicLineH = 32;
        const subtitleLineH = 28;
        const stripContainerPy = 8;
        const stripGap = 8;
        let stripHeight = 0;
        if (hasTopic && hasSubtitle) stripHeight = stripContainerPy + topicLineH + stripGap + subtitleLineH + 30;
        else if (hasTopic) stripHeight = stripContainerPy + topicLineH + 10;
        else if (hasSubtitle) stripHeight = stripContainerPy + subtitleLineH + 10;
        const screenH = fullscreenTotalH - toolbarHeight - stripHeight - 47;
        const guideH = screenH / 0.75;

        // Check which guides have shapes inside them
        const allShapeIds = [...editor.getCurrentPageShapeIds()];
        const guidesWithContent: number[] = [];
        for (let gi = 0; gi < pageBorders.length; gi++) {
          const guide = pageBorders[gi];
          const guideRect = { x: guide.x, y: guide.y, w: guideW, h: guideH };
          const hasContent = allShapeIds.some(sid => {
            const bounds = editor.getShapePageBounds(sid);
            if (!bounds) return false;
            // Check overlap
            return bounds.x < guideRect.x + guideRect.w &&
                   bounds.x + bounds.w > guideRect.x &&
                   bounds.y < guideRect.y + guideRect.h &&
                   bounds.y + bounds.h > guideRect.y;
          });
          if (hasContent) guidesWithContent.push(gi);
        }

        if (guidesWithContent.length === 0) {
          // Page has no guides with content — capture entire page as-is (fallback)
          const firstStep = animationStepsRef.current.find(s => s.pageId === pageId && s.cameraPosition);
          if (firstStep?.cameraPosition) {
            editor.setCamera(firstStep.cameraPosition, { force: true });
          }
          await new Promise(r => setTimeout(r, 400));
          const dataUrl = await toPng(canvasArea, { backgroundColor: '#0B0D0F', pixelRatio: 3, filter: imageFilter });
          const jpegUrl = await pngToJpeg(dataUrl, '#0B0D0F');
          slideImages.push(jpegUrl);
          continue;
        }

        // Capture each guide with content
        for (const gi of guidesWithContent) {
          const guide = pageBorders[gi];

          // Set camera to frame this guide at 75% zoom
          editor.setCamera({ x: -guide.x, y: -guide.y, z: 0.75 }, { force: true });
          await new Promise(r => setTimeout(r, 400));

          // For guide #1 (first on page), capture with topic/subtitle strip visible
          // For subsequent guides, hide the strip during capture
          const stripEl = canvasArea.querySelector('.flex-shrink-0[style]') as HTMLElement | null;
          const isFirstGuide = gi === guidesWithContent[0];

          if (!isFirstGuide && stripEl) {
            stripEl.style.display = 'none';
          }

          const dataUrl = await toPng(canvasArea, { backgroundColor: '#0B0D0F', pixelRatio: 3, filter: imageFilter });
          const jpegUrl = await pngToJpeg(dataUrl, '#0B0D0F');
          slideImages.push(jpegUrl);

          // Restore strip
          if (!isFirstGuide && stripEl) {
            stripEl.style.display = '';
          }
        }
      }

      // Restore original page and camera
      if ((editor.getCurrentPageId() as string) !== originalPageId) {
        editor.setCurrentPage(originalPageId as any);
      }
      editor.setCamera(originalCam, { force: true });

      // Build PDF — use actual image dimensions for correct aspect ratio
      if (slideImages.length > 0) {
        // Load first image to get actual pixel dimensions
        const getImageDims = (dataUrl: string): Promise<{ w: number; h: number }> => {
          return new Promise(resolve => {
            const img = new Image();
            img.onload = () => resolve({ w: img.width, h: img.height });
            img.src = dataUrl;
          });
        };

        const firstDims = await getImageDims(slideImages[0]);
        // Use image aspect ratio for PDF pages (in points, 72 DPI)
        const pdfW = firstDims.w / 3; // scale down from 3x capture to PDF points
        const pdfH = firstDims.h / 3;

        const pdf = new jsPDF({
          orientation: pdfW > pdfH ? 'landscape' : 'portrait',
          unit: 'px',
          format: [pdfW, pdfH],
        });

        for (let i = 0; i < slideImages.length; i++) {
          const dims = i === 0 ? firstDims : await getImageDims(slideImages[i]);
          const pageW = dims.w / 3;
          const pageH = dims.h / 3;

          if (i > 0) pdf.addPage([pageW, pageH], pageW > pageH ? 'landscape' : 'portrait');

          // Fit image to page maintaining aspect ratio
          const currentPageW = i === 0 ? pdfW : pageW;
          const currentPageH = i === 0 ? pdfH : pageH;
          const imgAspect = dims.w / dims.h;
          const pageAspect = currentPageW / currentPageH;

          let drawW = currentPageW;
          let drawH = currentPageH;
          let drawX = 0;
          let drawY = 0;

          if (imgAspect > pageAspect) {
            // Image wider — fit to width, center vertically
            drawW = currentPageW;
            drawH = currentPageW / imgAspect;
            drawY = (currentPageH - drawH) / 2;
          } else {
            // Image taller — fit to height, center horizontally
            drawH = currentPageH;
            drawW = currentPageH * imgAspect;
            drawX = (currentPageW - drawW) / 2;
          }

          pdf.addImage(slideImages[i], 'JPEG', drawX, drawY, drawW, drawH);
        }

        pdf.save(`canvas-${topicSlug}-${subtopicSlug}.pdf`);
      }

      // Restore guide borders and cursor
      setShowGuideBorder(savedGuideBorder);
      document.body.style.cursor = '';

      // Exit fullscreen if we entered it
      if (!wasFullscreen && document.fullscreenElement) {
        try { await document.exitFullscreen(); } catch { /* ignore */ }
      }
    } catch (err) {
      console.error('PDF export failed:', err);
      setShowGuideBorder(savedGuideBorder || false);
      document.body.style.cursor = '';
      if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch { /* */ } }
    } finally {
      setIsExportingPdf(false);
    }
  }, [editor, isExportingPdf, topicSlug, subtopicSlug, getGuideBordersForPage, guideCountMap, pageTopicVisible, pageSubtitleVisible, showGuideBorder, ensureRegionsQueued]);

  const [isExportingPpt, setIsExportingPpt] = useState(false);

  const handleExportPpt = useCallback(async () => {
    if (!editor || isExportingPpt || !ensureRegionsQueued()) return;
    setIsExportingPpt(true);

    try {
      // Enter fullscreen for full canvas capture
      const wasFullscreen = !!document.fullscreenElement;
      if (!wasFullscreen) {
        try { await document.documentElement.requestFullscreen(); } catch { /* ignore */ }
        await new Promise(r => setTimeout(r, 600));
      }

      const { toPng } = await import('html-to-image');
      const PptxGenJS = (await import('pptxgenjs')).default;
      const canvasArea = document.getElementById('canvas-export-area');
      if (!canvasArea) { setIsExportingPpt(false); return; }

      const pages = editor.getPages();
      const originalPageId = editor.getCurrentPageId() as string;
      const originalCam = editor.getCamera();

      const imageFilter = (node: HTMLElement) => {
        if (!(node instanceof HTMLElement)) return true;
        const cl = node.classList;
        if (cl?.contains('timeline-bar-widget')) return false;
        if (cl?.contains('sub-topic-sidebar')) return false;
        if (node.getAttribute('data-drag-handle') !== null && node.closest?.('.timeline-bar-widget')) return false;
        if (cl?.contains('tl-navigation-panel')) return false;
        if (cl?.contains('tl-zoom-menu')) return false;
        if (cl?.contains('tl-toolbar')) return false;
        if (cl?.contains('tl-style-panel')) return false;
        if (cl?.contains('tlui-navigation-panel')) return false;
        if (cl?.contains('tlui-menu-zone')) return false;
        if (node.className && typeof node.className === 'string' && (node.className.includes('tlui-navigation') || node.className.includes('tlui-toolbar') || node.className.includes('tlui-style-panel'))) return false;
        // Hide guide border overlays
        if (node.getAttribute('key')?.startsWith('guide-')) return false;
        if (node.style?.borderTop?.includes('rgba(34, 211, 238') || node.style?.borderBottom?.includes('rgba(34, 211, 238') || node.style?.borderLeft?.includes('rgba(34, 211, 238') || node.style?.borderRight?.includes('rgba(34, 211, 238')) return false;
        if (node.textContent?.startsWith('#') && node.style?.color?.includes('rgba(34, 211, 238')) return false;
        // Hide sticky note delete button
        if (node.getAttribute('title') === 'Remove sticky note') return false;
        // Hide cursor elements
        if (cl?.contains('tl-cursor') || cl?.contains('tl-collaborator-cursor')) return false;
        if (node.style?.cursor === 'none' || cl?.contains('tl-cursor-hint')) return false;
        return true;
      };

      // Calculate guide dimensions (page coordinates at 75% zoom)
      const screenW = window.innerWidth * 0.85 - 6;
      const fullscreenTotalH = window.innerHeight + 78;
      const toolbarHeight = 47;
      const guideW = screenW / 0.75;

      // Capture each page, per guide boundary
      const slideImages: string[] = [];

      for (const page of pages) {
        const pageId = page.id as string;

        if (pageId !== (editor.getCurrentPageId() as string)) {
          editor.setCurrentPage(pageId as any);
        }

        // Make all shapes visible
        document.querySelectorAll('[data-shape-id]').forEach(el => {
          (el as HTMLElement).style.visibility = '';
          (el as HTMLElement).style.opacity = '';
        });
        document.querySelectorAll('.rf-anim-hidden').forEach(el => {
          el.classList.remove('rf-anim-hidden');
        });

        // Get guide borders for this page
        const pageBorders = getGuideBordersForPage(pageId);

        // Calculate strip height for this page
        const hasTopic = pageTopicVisible.has(pageId);
        const hasSubtitle = pageSubtitleVisible.has(pageId);
        const topicLineH = 32;
        const subtitleLineH = 28;
        const stripContainerPy = 8;
        const stripGap = 8;
        let stripHeight = 0;
        if (hasTopic && hasSubtitle) stripHeight = stripContainerPy + topicLineH + stripGap + subtitleLineH + 30;
        else if (hasTopic) stripHeight = stripContainerPy + topicLineH + 10;
        else if (hasSubtitle) stripHeight = stripContainerPy + subtitleLineH + 10;
        const screenH = fullscreenTotalH - toolbarHeight - stripHeight - 47;
        const guideH = screenH / 0.75;

        // Check which guides have shapes inside them
        const allShapeIds = [...editor.getCurrentPageShapeIds()];
        const guidesWithContent: number[] = [];
        for (let gi = 0; gi < pageBorders.length; gi++) {
          const guide = pageBorders[gi];
          const guideRect = { x: guide.x, y: guide.y, w: guideW, h: guideH };
          const hasContent = allShapeIds.some(sid => {
            const bounds = editor.getShapePageBounds(sid);
            if (!bounds) return false;
            return bounds.x < guideRect.x + guideRect.w &&
                   bounds.x + bounds.w > guideRect.x &&
                   bounds.y < guideRect.y + guideRect.h &&
                   bounds.y + bounds.h > guideRect.y;
          });
          if (hasContent) guidesWithContent.push(gi);
        }

        if (guidesWithContent.length === 0) {
          // Fallback — capture entire page
          const firstStep = animationStepsRef.current.find(s => s.pageId === pageId && s.cameraPosition);
          if (firstStep?.cameraPosition) {
            editor.setCamera(firstStep.cameraPosition, { force: true });
          }
          await new Promise(r => setTimeout(r, 400));
          const dataUrl = await toPng(canvasArea, { backgroundColor: '#0B0D0F', pixelRatio: 3, filter: imageFilter });
          const jpegUrl = await pngToJpeg(dataUrl, '#0B0D0F');
          slideImages.push(jpegUrl);
          continue;
        }

        for (const gi of guidesWithContent) {
          const guide = pageBorders[gi];
          editor.setCamera({ x: -guide.x, y: -guide.y, z: 0.75 }, { force: true });
          await new Promise(r => setTimeout(r, 400));

          const stripEl = canvasArea.querySelector('.flex-shrink-0[style]') as HTMLElement | null;
          const isFirstGuide = gi === guidesWithContent[0];

          if (!isFirstGuide && stripEl) {
            stripEl.style.display = 'none';
          }

          const dataUrl = await toPng(canvasArea, { backgroundColor: '#0B0D0F', pixelRatio: 3, filter: imageFilter });
          const jpegUrl = await pngToJpeg(dataUrl, '#0B0D0F');
          slideImages.push(jpegUrl);

          if (!isFirstGuide && stripEl) {
            stripEl.style.display = '';
          }
        }
      }

      // Restore original page and camera
      if ((editor.getCurrentPageId() as string) !== originalPageId) {
        editor.setCurrentPage(originalPageId as any);
      }
      editor.setCamera(originalCam, { force: true });

      // Build PPTX
      if (slideImages.length > 0) {
        const canvasRect = canvasArea.getBoundingClientRect();
        const aspectRatio = canvasRect.width / canvasRect.height;
        const slideW = 10; // inches
        const slideH = slideW / aspectRatio;

        const pptx = new PptxGenJS();
        pptx.defineLayout({ name: 'CUSTOM', width: slideW, height: slideH });
        pptx.layout = 'CUSTOM';

        for (const imgData of slideImages) {
          const slide = pptx.addSlide();
          slide.addImage({
            data: imgData,
            x: 0,
            y: 0,
            w: slideW,
            h: slideH,
          });
        }

        await pptx.writeFile({ fileName: `canvas-${topicSlug}-${subtopicSlug}.pptx` });
      }

      // Exit fullscreen if we entered it
      if (!wasFullscreen && document.fullscreenElement) {
        try { await document.exitFullscreen(); } catch { /* ignore */ }
      }
    } catch (err) {
      console.error('PPT export failed:', err);
      if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch { /* */ } }
    } finally {
      setIsExportingPpt(false);
    }
  }, [editor, isExportingPpt, topicSlug, subtopicSlug, getGuideBordersForPage, guideCountMap, pageTopicVisible, pageSubtitleVisible, ensureRegionsQueued]);

  const handleImport = useCallback(() => {
    const input = window.document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const data = JSON.parse(ev.target?.result as string) as LessonCanvasData;
          setAudioSyncGap(normalizeAudioSyncGap(data.audioSyncGap));
          includeIntroRef.current = data.includeIntro === true;
          setIncludeIntro(includeIntroRef.current);
          if (data.snapshot && editor) {
            loadSnapshot(editor.store, data.snapshot as Parameters<typeof loadSnapshot>[1]);
            knownPageIdsRef.current = new Set(editor.getPages().map(page => page.id));
            trackIntroPages(editor);
            if (!includeIntroRef.current && editor.getCurrentPage().meta.introPage) {
              const content = editor.getPages().find(page => !page.meta.introPage);
              if (content) editor.setCurrentPage(content.id);
            }
          }
          setSceneLayout(data.sceneLayout ?? false);
          setActiveGuideMap(data.activeGuideMap || {});
          setGuideBordersMap(data.guideBordersMap || (data.guideBorders ? { '_default': data.guideBorders } : {}));
          setGuideCountMap(data.guideCountMap || (data.guideCount ? { '_default': data.guideCount } : {}));
          const importedSteps = data.animationSteps?.map(normalizeGlowStep);
          const steps = importedSteps && withoutIntroBrandingSteps(importedSteps);
          if (steps) setAnimationSteps(steps);
          setHighlightRegions(data.highlightRegions ?? []);
          setBrushMode(null);
          setQueuedStrokeHistory([]);
          queueUndo.current = [];
          queueRedo.current = [];
          setShowQueueReview(false);
          setBrushError('');
          if (data.subTopicLabels) {
            const pageIds = editor?.getPages().map(page => page.id) ?? [];
            setSubTopicLabels(steps && importedSteps && steps !== importedSteps
              ? rebaseIntroLabels(data.subTopicLabels, pageIds, pageIds, importedSteps, steps)
              : data.subTopicLabels);
          }
          if (data.shapeAnimations) setShapeAnimations(data.shapeAnimations);
          if (data.diagramData) {
            setDiagramData(data.diagramData as DiagramData);
            setRfEdgeType((data.diagramData as DiagramData).edgeType);
            setRfPathType((data.diagramData as DiagramData).pathType);
            setRfArrowType((data.diagramData as DiagramData).arrowType);
            setRfColor((data.diagramData as DiagramData).color);
          }
          markDirty();
        } catch (err) {
          console.error('Failed to import lesson:', err);
          alert('Invalid lesson file');
        }
      };
      reader.readAsText(file);
    };
    input.click();
  }, [editor, trackIntroPages]);

  const getIntroAudioStarts = useCallback(() => {
    const entries = computeTimedEntries({ steps: animationSteps, pageIds: editor?.getPages().filter(page => includeIntro || !page.meta.introPage).map(page => page.id) ?? [], durations: globalAudioDurations,
      pageTopicVisible, pageSubtitleVisible, pageTopicModes, pageSubtitleModes });
    const times = new Map(entries.map(entry => [entry.id, entry.start]));
    if (roughMode) {
      let start = 0;
      for (const step of animationSteps) { if (step.cameraPosition) start = step.audioStartTime ?? start; times.set(step.id, start); }
    }
    return times;
  }, [editor, animationSteps, globalAudioDurations, pageTopicVisible, pageSubtitleVisible, pageTopicModes, pageSubtitleModes, roughMode, includeIntro]);
  const canPlayIntroSound = useCallback((step: AnimationStep, audioStart?: number) =>
    step.pageId === editorRef.current?.getCurrentPageId() && (audioStart === undefined || audioStart > seekSoundCutoffRef.current), []);
  const introPlayback = useIntroPlayback({
    locked: isLocked && includeIntro, steps: animationSteps, currentStep, audioPlaying: globalAudioPlaying,
    audioRef: globalAudioRef, getAudioStarts: getIntroAudioStarts, sheen: introSheen, excludedPages, canPlaySound: canPlayIntroSound,
  });
  const addQueueDraft = (region: HighlightRegion) => {
    setBrushError('');
    queueUndo.current.push(region.id);
    queueRedo.current = [];
    highlightRegionsRef.current = [...highlightRegionsRef.current, region];
    setHighlightRegions(highlightRegionsRef.current);
    markDirty();
  };

  const addBrushStroke = (pageId: string, imageShapeId: string, brush: BrushStroke) => {
    const { path } = getBrushGeometry(brush);
    if (!path.length) return;
    const imageRegions = highlightRegionsRef.current.filter(region => region.pageId === pageId && region.imageShapeId === imageShapeId);
    if (hasBlockingBrushOverlap(brush, imageRegions)) {
      setBrushError('Stroke discarded because it overlaps too much or overlaps Free S.');
      return;
    }
    const id = crypto.randomUUID();
    const region: HighlightRegion = {
      id, pageId, imageShapeId, brush, path, stepId: `brush-${id}`,
      x: 0, y: 0, w: 1, h: 1,
      ...(brushMode === 'draw-highlight'
        ? { type: 'highlight', color: highlightColor }
        : { type: 'mask', color: '#1a1a1a', revealType: 'swipe' }),
    };
    addQueueDraft(region);
  };

  const queueRegion = (region: HighlightRegion) => {
    if (!editor || isLocked || !editor.getShape(region.imageShapeId as TLShapeId)) return;
    const currentRegion = highlightRegionsRef.current.find(candidate => candidate.id === region.id);
    if (!currentRegion || !usesRegionQueue(currentRegion)) return;
    const steps = animationStepsRef.current;
    const existingStep = steps.find(step => step.id === currentRegion.stepId);
    if (matchesQueuedRegionStep(currentRegion, existingStep)) return;
    const stepId = existingStep ? `step-${crypto.randomUUID()}` : currentRegion.stepId;
    const step: AnimationStep = {
      id: stepId, pageId: currentRegion.pageId, shapeIds: [currentRegion.imageShapeId],
      ...queuedRegionStep(currentRegion), action: 'enter', animation: 'appear',
      cameraPosition: getSceneCamera(editor),
    };
    const updated = insertTimelineStepOnPage(steps, step, editor.getPages().map(page => page.id));
    if (existingStep) {
      highlightRegionsRef.current = highlightRegionsRef.current.map(candidate => candidate.id === currentRegion.id ? { ...candidate, stepId } : candidate);
      setHighlightRegions(highlightRegionsRef.current);
    }
    animationStepsRef.current = updated;
    setAnimationSteps(updated);
    setQueuedStrokeHistory(history => [...history, { regionId: currentRegion.id, stepId }]);
    setQueueChoiceIds([]);
    markDirty();
  };

  const undoQueuedStroke = () => {
    if (isLocked || !latestQueuedStroke) return;
    const { stepId, regionId } = latestQueuedStroke;
    const region = highlightRegionsRef.current.find(candidate => candidate.id === regionId);
    const steps = animationStepsRef.current;
    if (!region || region.stepId !== stepId || !matchesQueuedRegionStep(region, steps.find(step => step.id === stepId))) return;
    // The shared card is removed while the existing region becomes pending again.
    const updated = steps.filter(step => step.id !== stepId);
    animationStepsRef.current = updated;
    setAnimationSteps(updated);
    setQueuedStrokeHistory(history => history.filter(entry => entry.stepId !== stepId));
    setQueueChoiceIds([]);
    clearRemovedStrokeCard(stepId);
    markDirty();
  };

  const queueChoices = !isLocked && brushMode === 'queue' && queueChoiceIds.length
    ? visiblePendingRegions.filter(region => region.pageId === editor?.getCurrentPageId() && queueChoiceIds.includes(region.id))
    : [];
  const showDrawingHistory = !isLocked && (brushMode === 'draw-highlight' || freehandMaskDrawing === 'glow' || freehandMaskDrawing === 'swipe-no-blur');
  const pagesInOverlay = sceneLayout || !showSidebar;
  const pagesPanel = (
    <PagePanel
      editor={editor}
      includeIntro={includeIntro}
      onPageCreated={pageId => knownPageIdsRef.current.add(pageId)}
      isLocked={isLocked}
      onShowTopics={pagesInOverlay ? undefined : () => setSidebarCollapsed(false)}
      excludedPages={excludedPages}
      onToggleExclude={pageId => {
        setExcludedPages(previous => {
          const next = new Set(previous);
          if (next.has(pageId)) next.delete(pageId);
          else next.add(pageId);
          return next;
        });
        markDirty();
      }}
    />
  );

  const highlightPalette = (
    <div data-tool="highlightcolors" className="flex items-center gap-0.5 px-1">
      {HIGHLIGHT_COLORS.map(c => (
        <button key={c.hex} type="button" onClick={() => setHighlightColor(c.hex)}
          className="rounded-full transition-all hover:scale-125 flex-shrink-0"
          style={{
            width: highlightColor === c.hex ? 16 : 12,
            height: highlightColor === c.hex ? 16 : 12,
            background: c.hex,
            boxShadow: highlightColor === c.hex ? `0 0 8px ${c.hex}80, inset 0 0 0 1.5px rgba(255,255,255,0.5)` : 'none',
            opacity: highlightColor === c.hex ? 1 : 0.6,
          }}
          title={c.label}
        />
      ))}
    </div>
  );

  const brushControlsLabel = brushMode === 'draw-highlight' ? 'Brush Highlight controls'
    : brushMode === 'queue' ? 'Queue Strokes controls' : undefined;
  const canFitSelectedImage = brushMode !== 'queue' && selectedShapeIds.length === 1
    && editor?.getShape(selectedShapeIds[0] as TLShapeId)?.type === 'image';
  const strokeHistoryControls = (
    <div role="group" aria-label="Stroke history" className="flex shrink-0 items-center gap-1">
      <button type="button" aria-label="Undo stroke" title="Undo stroke"
        disabled={!findQueueDraftHistory(false, true)} onClick={() => applyQueueDraftHistory(false, true)}
        className="grid h-7 w-7 place-items-center rounded-lg border border-blue-500/20 bg-[#101214] text-blue-300 enabled:hover:bg-blue-500/15 disabled:opacity-40">
        <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      <button type="button" aria-label="Redo stroke" title="Redo stroke"
        disabled={!findQueueDraftHistory(true, true)} onClick={() => applyQueueDraftHistory(true, true)}
        className="grid h-7 w-7 place-items-center rounded-lg border border-blue-500/20 bg-[#101214] text-blue-300 enabled:hover:bg-blue-500/15 disabled:opacity-40">
        <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
  const strokeQueueControls = (
    <>
      {(visiblePendingRegions.length > 0 || brushMode === 'queue' || latestQueuedStroke) && (
        <button type="button" aria-pressed={brushMode === 'queue'} data-tool="queuebrush"
          onClick={() => setCanvasTool(brushMode === 'queue' ? null : 'queue')}
          className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${brushMode === 'queue' ? 'bg-amber-500/20 border-amber-400 text-amber-100' : 'bg-[#101214] border-amber-500/30 text-amber-200'}`}>
          Queue strokes ({visiblePendingRegions.length})
        </button>
      )}
      {brushMode === 'queue' && (
        <button type="button" aria-label="Undo queued stroke" title="Return the last added stroke to the queue"
          disabled={!latestQueuedStroke} onClick={undoQueuedStroke}
          className="flex shrink-0 items-center gap-1 rounded-lg border border-amber-500/30 bg-[#101214] px-2 py-1.5 text-xs text-amber-200 disabled:opacity-40">
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          Undo
        </button>
      )}
      {(highlightRegions.some(region => getRegionSoundEnabled(region) !== undefined)
        || !visiblePendingRegions.length && queuedRegionStepIds.size > 0) && (
        <button type="button" data-tool="editbrush" aria-pressed={brushMode === 'edit'}
          onClick={() => setCanvasTool(brushMode === 'edit' ? null : 'edit')}
          className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${brushMode === 'edit' ? 'bg-red-500/20 border-red-400 text-red-100' : 'bg-[#101214] border-blue-500/20 text-blue-300'}`}>
          Edit strokes
        </button>
      )}
    </>
  );

  const audioSyncStep = audioSyncVisible && audioSyncCardId ? animationSteps[stepIndexById.get(audioSyncCardId) ?? -1] : undefined;
  const audioSyncPageId = editor && audioSyncStep ? getAudioSyncPage(editor, audioSyncStep, highlightRegions, pointerArrows) : undefined;
  const previewPageId = editor?.getCurrentPageId();
  const canSelectTimelineStroke = !isLocked && !isPresenting && !showLaserTimeline && (canvasMode === 'reveal' || audioSyncVisible) &&
    !brushMode && !highlightDrawing && !maskDrawing && !freehandMaskDrawing && !pointerPlacing && !pickingDestinationForStep;
  const selectableTimelineStrokes = canSelectTimelineStroke && previewPageId
    ? (regionsByPage.get(previewPageId) ?? []).filter(region => {
      const step = animationSteps[stepIndexById.get(region.stepId) ?? -1];
      return !!step && !pendingRegionIds.has(region.id) && (audioSyncVisible || isMainTimelineCard(step, roughMode ? undefined : helperShapeIds));
    }) : [];
  const revealStrokeInTimeline = (stepId: string) => {
    if (audioSyncVisible) {
      setAudioSyncCardId(stepId);
      setStrokeRevealRequest({ stepId, timeline: 'audio' });
      return;
    }
    const step = animationSteps[stepIndexById.get(stepId) ?? -1];
    if (!step || !editor) return;
    const pageId = step.pageId || 'page:page';
    const page = editor.getPages().find(page => page.id === pageId);
    if (page && page.id !== editor.getCurrentPageId()) editor.setCurrentPage(page.id);
    setMainTimeline('open');
    setHighlightedStepId(stepId);
    setStrokeRevealRequest({ stepId, timeline: 'main' });
  };
  const audioSyncPages = audioSyncVisible ? editor?.getPages().filter(page => includeIntro || !page.meta.introPage) : undefined;
  const audioSyncOtherPage = audioSyncPages && audioSyncPageId && audioSyncPageId !== previewPageId
    ? audioSyncPages.find(page => page.id === audioSyncPageId) : undefined;
  const audioSyncBounds = editor && previewPageId && audioSyncStep && !audioSyncOtherPage
    ? getAudioSyncBounds(editor, audioSyncStep, highlightRegions, pointerArrows) : [];
  const audioSyncDiagramIds = audioSyncStep && !audioSyncOtherPage ? audioSyncShapeIds(audioSyncStep).filter(isRfId) : [];
  const focusedBounds = audioSyncBounds[0];
  const previewGuide = audioSyncDocked && previewPageId && (
    (focusedBounds && getGuideBordersForPage(previewPageId).find(guide => {
      const x = focusedBounds.x + focusedBounds.w / 2 - guide.x;
      const y = focusedBounds.y + focusedBounds.h / 2 - guide.y;
      return x >= 0 && x < SCENE.width && y >= 0 && y < SCENE.height;
    })) || getActiveGuideForPage(previewPageId)
  );
  const previewGuideX = previewGuide ? previewGuide.x : 0;
  const previewGuideY = previewGuide ? previewGuide.y : 0;
  const toggleIntro = () => {
    if (!editor || isLocked || !canvasReady) return;
    const next = !includeIntro;
    leaveCanvasTool();
    restoreAudioSyncView(editor);
    let targetPageId: ReturnType<Editor['getCurrentPageId']> | null = null;
    if (next) {
      editor.run(() => {
        targetPageId = prepareCanvasIntro(editor);
        knownPageIdsRef.current = new Set(editor.getPages().map(page => page.id));
      }, { history: 'ignore' });
      if (!targetPageId) return;
    } else if (editor.getCurrentPage().meta.introPage) {
      targetPageId = editor.getPages().find(page => !page.meta.introPage)?.id ?? null;
    }
    includeIntroRef.current = next;
    setIncludeIntro(next);
    setAudioSyncCardId(null);
    setStrokeRevealRequest(null);
    if (targetPageId) {
      editor.setCurrentPage(targetPageId);
      const guide = getActiveGuideForPage(targetPageId);
      setSceneCamera(editor, { x: -guide.x, y: -guide.y, z: sceneLayout ? 1 : 0.75 }, { force: true });
    }
    markDirty();
  };
  const resetCanvasZoom = () => {
    if (!editor || globalAudioPlaying || audioCountdown !== null) return;
    const guide = previewGuide || getActiveGuideForPage(editor.getCurrentPageId());
    setSceneCamera(editor, { x: -guide.x, y: -guide.y, z: sceneLayout ? 1 : 0.75 }, { force: true });
  };
  useLayoutEffect(() => {
    if (!editor || !previewPageId) return;
    if (!audioSyncDocked && !audioSyncViewRef.current) return;
    editor.updateViewportScreenBounds(editor.getContainer());
    if (audioSyncDocked) {
      audioSyncViewRef.current ??= { pageId: previewPageId, camera: getSceneCamera(editor) };
      setSceneCamera(editor, { x: -previewGuideX, y: -previewGuideY, z: 1 }, { force: true });
    } else {
      restoreAudioSyncView(editor);
    }
    const current = editor.getCamera();
    setTldrawCamera(previous => previous?.x === current.x && previous.y === current.y && previous.z === current.z ? previous : current);
  }, [audioSyncDocked, editor, previewPageId, previewGuideX, previewGuideY, restoreAudioSyncView, includeIntro]);

  const audioSyncTimeline = audioSyncVisible && (
    <GlobalAudioTimeline
      steps={animationSteps}
      preloadableStepIds={preloadableStepIds}
      onTogglePreload={toggleTimelinePreload}
      onMoveCard={handleMoveTimelineCard}
      strokeStepIds={strokeStepIds}
      onDeleteStroke={deleteTimelineStroke}
      hiddenShapeIds={roughMode ? undefined : helperShapeIds}
      audioDurations={globalAudioDurations}
      onDurationsChange={durations => { setGlobalAudioDurations(durations); markDirty(); }}
      gap={audioSyncGap}
      onGapChange={seconds => { setAudioSyncGap(normalizeAudioSyncGap(seconds)); markDirty(); }}
      audioSource={narrationSource}
      onPauseNarration={pauseEditingNarration}
      onPlaybackError={reportNarrationError}
      onAudioFileChange={handleGlobalAudioFileChange}
      isPlaying={globalAudioPlaying}
      onPlayPause={handleGlobalAudioPlayPause}
      currentTime={globalAudioCurrentTime}
      duration={globalAudioDuration}
      onSeek={handleGlobalAudioSeek}
      editor={editor}
      includeIntro={includeIntro}
      diagramData={diagramData}
      selectedShapeIds={selectedShapeIds}
      selectedCardId={audioSyncCardId}
      strokeRevealRequest={strokeRevealRequest?.timeline === 'audio' ? strokeRevealRequest : null}
      onSelectCard={id => { setStrokeRevealRequest(null); setAudioSyncCardId(id); }}
      targetPage={audioSyncOtherPage && audioSyncPages ? {
        name: getAudioSyncPageLabel(audioSyncPages, audioSyncOtherPage.id) ?? audioSyncOtherPage.name,
        current: previewPageId && getAudioSyncPageLabel(audioSyncPages, previewPageId),
        goTo: () => editor?.setCurrentPage(audioSyncOtherPage.id),
      } : undefined}
      docked={audioSyncDocked}
      pageTopicVisible={pageTopicVisible}
      pageSubtitleVisible={pageSubtitleVisible}
      pageTopics={pageTopics}
      pageSubtitles={pageSubtitles}
      pageTopicModes={pageTopicModes}
      pageSubtitleModes={pageSubtitleModes}
    />
  );

  if (snapshotLoadFailed) {
    return <div className="flex h-dvh flex-col items-center justify-center gap-3 text-sm text-slate-200" role="alert">
      <p>Could not open the saved lesson.</p>
      <button type="button" className="rounded border border-slate-600 px-3 py-1.5" onClick={() => window.location.reload()}>Retry</button>
    </div>;
  }

  return (
    <div className={`relative flex h-dvh w-full flex-col overflow-hidden ${bwMode ? 'bw-theme' : ''}`}
      style={sceneLayout && isPresenting ? { position: 'fixed', inset: 0, zIndex: 60, height: '100dvh', background: '#08090B' } : undefined}>
      {isPresenting && fullscreenFallback && (
        <button type="button" onClick={togglePresentation}
          className="absolute right-2 top-2 z-[100000] flex items-center gap-2 rounded-lg border border-blue-500/30 bg-[#101214] px-3 py-2 text-xs text-blue-200 hover:bg-[#182231]">
          <Minimize className="h-4 w-4" aria-hidden="true" />Exit presentation
        </button>
      )}
      {videoExportPayload && <VideoExportDialog payload={videoExportPayload} onClose={() => setVideoExportPayload(null)} />}
      {!isPresenting && onOpenCanvasVersion && (recoveryId || recoveryDrafts.length > 0 || recoveryError) && (
        <aside aria-label="Lesson recovery" className="absolute right-3 top-16 z-[70] max-w-[calc(100%-1.5rem)] rounded-lg border border-amber-400/30 bg-[#17141b]/95 px-2.5 py-1.5 text-xs text-amber-100 shadow-lg">
          {recoveryId ? (
            <div className="flex flex-wrap items-center gap-2">
              <span role="status">{switchingRecovery ? 'Checking versions…' : isSaved ? 'Recovery draft saved' : 'Editing recovery draft'}</span>
              <button type="button" disabled={switchingRecovery} onClick={() => void changeRecoveryVersion('saved')} className="rounded border border-white/20 px-2 py-1 disabled:opacity-50">Open saved version</button>
              <button type="button" disabled={switchingRecovery} onClick={() => void changeRecoveryVersion('restore')} className="rounded border border-amber-400/40 px-2 py-1 disabled:opacity-50">Use draft as saved version</button>
            </div>
          ) : (
            <button type="button" aria-expanded={showRecoveryDrafts} onClick={() => { setShowRecoveryDrafts(show => !show); void refreshRecoveryDrafts(); }} className="flex items-center gap-1 px-1 py-0.5">
              Recover draft <ChevronLeft aria-hidden="true" className={`h-3 w-3 ${showRecoveryDrafts ? '-rotate-90' : ''}`} />
            </button>
          )}
          {showRecoveryDrafts && !recoveryId && (
            <ul className="mt-1 max-h-44 space-y-1 overflow-auto">
              {recoveryDrafts.map(draft => (
                <li key={draft.id}>
                  <button type="button" disabled={switchingRecovery} onClick={() => void changeRecoveryVersion(draft.id)} className="w-full rounded px-1.5 py-1 text-left hover:bg-white/10 disabled:opacity-50">
                    Review draft from {new Date(draft.updatedAt).toLocaleString()}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {recoveryError && <p role="alert" className="mt-1 max-w-xs text-amber-100">{recoveryError}</p>}
        </aside>
      )}
      {/* Dynamic style to hide toggled-off toolbar buttons */}
      {hiddenTools.size > 0 && (
        <style>{[...hiddenTools].filter(id => !OPT_IN_TOOLBAR_TOOLS.has(id)).map(id => `[data-tool="${id}"] { display: none !important; }`).join('\n')}</style>
      )}
      {/* 16:9 Recording Guide — visible only in presenting mode before first step */}
      <RecordingGuide visible={!sceneLayout && isPresenting && isLocked && currentStep === -1 && revealedTopicPages.size === 0 && !(roughMode && audioNotesMode && canvasSplitEnabled) && !quickPlay} />
      {/* ─── Main Toolbar ─────────────────────────────────────────────── */}
      {!isPresenting && (
      <div className="flex min-w-0 shrink-0 items-center border-b border-white/[0.12] px-2 py-3 sm:px-4" style={{ background: '#0B0D0F', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.04)' }}>
        {/* Fixed left: Back + title (title hidden when unlocked for more button space) */}
        <div className={`mr-2 flex items-center gap-3 sm:mr-3 ${isLocked ? 'min-w-0 max-w-[45%]' : 'shrink-0'}`}>
          <Link to={backPath} className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm text-slate-300 transition-colors hover:text-blue-400" onClick={(e) => {
            if (isDirtyRef.current || saveInFlightRef.current) {
              e.preventDefault();
              if (window.confirm('You have unsaved changes. Save before leaving?')) {
                void saveCanvas().then(saved => { if (saved) window.location.href = backPath; });
              } else {
                window.location.href = backPath;
              }
            }
          }}>
            <ArrowLeft className="w-3.5 h-3.5" />Back
          </Link>
          {isLocked && (
            <>
              <div className="hidden h-5 w-px shrink-0 bg-white/[0.10] sm:block" />
              <div className="hidden min-w-0 items-center gap-1 overflow-hidden sm:flex">
                <span className="text-slate-400 text-sm truncate">{topicTitle}</span>
                <span className="text-blue-400/70 text-sm flex-shrink-0">/</span>
                <span className="text-slate-200 text-sm font-medium truncate">{subtopicTitle}</span>
              </div>
            </>
          )}
        </div>

        <ScrollableToolbar className={isLocked ? 'ml-auto' : 'flex-1'}
          revealSelector={brushControlsLabel ? `[aria-label="${brushControlsLabel}"]` : undefined}>
          {!isLocked && !showPublicCanvas && (
            <button type="button" role="switch" aria-checked={includeIntro}
              disabled={!canvasReady} onClick={toggleIntro}
              className={`flex shrink-0 touch-manipulation items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40 ${includeIntro ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200' : 'border-blue-500/20 bg-[#101214] text-slate-300'}`}>
              Include Intro
              <span aria-hidden="true" className={`relative h-3 w-6 rounded-full ${includeIntro ? 'bg-cyan-600' : 'bg-slate-700'}`}>
                <span className={`absolute top-0.5 h-2 w-2 rounded-full bg-white transition-transform ${includeIntro ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
              </span>
            </button>
          )}
          {/* Step counter (locked) — hidden when audio auto-play in fullscreen */}
          {isLocked && animationSteps.length > 0 && !(isPresenting && (globalAudioPlaying || audioCountdown !== null)) && (
            <div className={`flex items-center gap-1.5 flex-shrink-0 ${!hideLockButton ? 'mr-2' : ''}`}>
              <button data-tool="previousstep" onClick={goPrevious} disabled={currentStep < 0} className="p-1 rounded bg-[#101214] border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_6px_rgba(59,130,246,0.2)] disabled:opacity-30 disabled:cursor-not-allowed transition-all">
                <ChevronLeft className="w-3.5 h-3.5 text-blue-300" />
              </button>
              <span className="text-slate-300 text-xs font-medium min-w-[40px] text-center" style={{ display: isPresenting ? 'none' : undefined }}>
                {currentStep + 1} / {animationSteps.length}
              </span>
              <button data-tool="nextstep" onClick={() => goNext()} disabled={currentStep >= animationSteps.length - 1} className="p-1 rounded bg-[#101214] border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_6px_rgba(59,130,246,0.2)] disabled:opacity-30 disabled:cursor-not-allowed transition-all">
                <ChevronRight className="w-3.5 h-3.5 text-blue-300" />
              </button>
              {/* Page jump — hidden in fullscreen presenting */}
              {!isPresenting && editor && editor.getPages().length > 1 && (
                <select
                  value={currentStep >= 0 ? (animationSteps[currentStep]?.pageId || '') : ''}
                  onChange={(e) => { if (e.target.value) jumpToPage(e.target.value); }}
                  className="ml-1 text-[9px] bg-[#101214] text-blue-300 border border-blue-500/20 rounded px-1 py-1 outline-none cursor-pointer hover:border-blue-400/40"
                  data-tool="pagejump" title="Jump to page"
                >
                  <option value="" disabled>Jump to...</option>
                  {editor.getPages()
                    .filter((p) => !excludedPages.has(p.id as string))
                    .map((p, i) => (
                    <option key={p.id as string} value={p.id as string}>
                      {p.name || `Page ${i + 1}`}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {narrationError && <span role="status" className="text-xs text-red-300">{narrationError}</span>}
          {/* Audio Sync Play/Pause — visible when locked + not presenting + audio file exists */}
          {isLocked && !isPresenting && globalAudioFileName && (
            <div className="flex items-center gap-1.5 flex-shrink-0">
              {audioCountdown !== null ? (
                /* Countdown running */
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-bold text-yellow-300 min-w-[20px] text-center animate-pulse">{audioCountdown}</span>
                  <button
                    data-tool="playback" onClick={pauseGlobalAudio}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium text-red-400 border border-red-500/20 hover:bg-red-500/10 transition-all"
                  >
                    Cancel
                  </button>
                </div>
              ) : globalAudioPlaying ? (
                /* Audio playing */
                <button
                  data-tool="playback" onClick={pauseGlobalAudio}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-500/15 text-blue-300 border border-blue-500/30 hover:bg-blue-500/25 transition-all"
                >
                  ⏸ Pause
                </button>
              ) : (
                <button
                  data-tool="playback" disabled={!narrationSource} onClick={quickPlay ? startQuickPlay : startAudioWithCountdown}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 hover:shadow-[0_0_8px_rgba(16,185,129,0.2)] transition-all"
                >
                  ▶ Play
                </button>
              )}
            </div>
          )}

          {/* Background music controls — visible when locked + not presenting + bg music loaded */}
          {isLocked && !isPresenting && bgMusicLoaded && (
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                data-tool="bgmusic" onClick={() => setBgMusicEnabled(v => !v)}
                className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium transition-all ${
                  bgMusicEnabled
                    ? 'text-purple-300 bg-purple-500/15 border border-purple-500/30'
                    : 'text-slate-500 border border-[#191C20] hover:text-purple-300 hover:border-purple-500/30'
                }`}
                title={bgMusicEnabled ? 'Disable background music' : 'Enable background music'}
              >
                🎵 {bgMusicEnabled ? 'ON' : 'OFF'}
              </button>
              {bgMusicEnabled && (
                <>
                  <button
                    data-tool="bgmusicloop" onClick={() => setBgMusicLoop(v => !v)}
                    className={`px-1.5 py-1 rounded text-[9px] transition-all ${
                      bgMusicLoop
                        ? 'text-blue-300 bg-blue-500/10 border border-blue-500/20'
                        : 'text-slate-500 border border-[#191C20] hover:text-blue-300'
                    }`}
                    title={bgMusicLoop ? 'Loop ON' : 'Loop OFF'}
                  >
                    🔁
                  </button>
                  <input
                    data-tool="bgmusicvolume" type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(bgMusicVolume * 100)}
                    onChange={(e) => setBgMusicVolume(Number(e.target.value) / 100)}
                    className="w-14 h-1"
                    style={{ accentColor: '#a78bfa' }}
                    title={`Volume: ${Math.round(bgMusicVolume * 100)}%`}
                  />
                  <span data-tool="bgmusicvolume" className="text-[8px] text-slate-500 w-6">{Math.round(bgMusicVolume * 100)}%</span>
                </>
              )}
            </div>
          )}

          {/* Lock/Unlock button removed from scrollable area — placed below as fixed */}

          {/* Toolbar visibility settings — editing only */}
          {!isLocked && (
            <div className="relative flex-shrink-0">
              <button
                onClick={() => setShowToolsDropdown(v => !v)}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all ${showToolsDropdown ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30' : 'bg-[#101214] text-slate-400 border border-white/[0.08] hover:text-blue-300 hover:border-blue-400/40'}`}
                title="Show/hide toolbar buttons"
              >
                ⚙️
              </button>
              {showToolsDropdown && (
                <div className="fixed z-[9999] bg-[#101214] border border-[#2a2a4e] rounded-lg shadow-xl p-1.5 min-w-[160px]" style={{ top: 'auto', marginTop: 4 }} ref={(el) => { if (el) { const btn = el.parentElement?.querySelector('button'); if (btn) { const rect = btn.getBoundingClientRect(); el.style.top = (rect.bottom + 4) + 'px'; el.style.left = rect.left + 'px'; } } }} onClick={(e) => e.stopPropagation()}>
                  <PanelScrollArea label="Scroll Toolbar Settings" className="min-w-0 flex-1 max-h-[338px] overflow-y-auto">
                    <div className="text-[8px] text-slate-500 uppercase tracking-wider px-2 py-1 mb-0.5">Toggle tools</div>
                    {!toolbarPreferencesReady && !toolbarPreferencesError && <p className="text-[10px] text-slate-400 px-2 py-1">Loading saved choices…</p>}
                    {toolbarPreferencesError && <p role="alert" className="text-[10px] text-amber-300 px-2 py-1 max-w-[240px]">{toolbarPreferencesError}</p>}
                    {TOOLBAR_TOOLS.map(tool => (
                      <label key={tool.id} className="flex items-center gap-2 px-2 py-1 hover:bg-white/[0.04] rounded cursor-pointer">
                        <input type="checkbox" value={tool.id} disabled={!toolbarPreferencesReady} checked={toolbarToolEnabled(tool.id)} onChange={event => {
                          const { checked } = event.currentTarget;
                          if (OPT_IN_TOOLBAR_TOOLS.has(tool.id)) setToolbarPreference(`show-${tool.id}`, checked);
                          else setToolbarPreference(tool.id, !checked);
                        }} className="w-2.5 h-2.5 accent-blue-500 cursor-pointer" />
                        <span className={`text-[10px] ${toolbarToolEnabled(tool.id) ? 'text-slate-300' : 'text-slate-600 line-through'}`}>{tool.label}</span>
                      </label>
                    ))}
                  </PanelScrollArea>
                </div>
              )}
            </div>
          )}
          {/* Save + auto-save indicator */}
          {!isLocked && (
            <>
            <button data-tool="save" onClick={handleSave} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${isSaved ? 'bg-[#101214] text-blue-400/60 border border-blue-500/10' : 'bg-blue-500/15 text-blue-300 border border-blue-500/30 hover:border-blue-400/50 hover:shadow-[0_0_8px_rgba(59,130,246,0.2)]'}`}>
              <Save className="w-3.5 h-3.5" />{isSaved ? 'Saved' : 'Save'}
            </button>
            {(lastSavedAt !== null || !autoSaveHealthy) && (
              <span
                className={`w-2 h-2 rounded-full flex-shrink-0 ${autoSaveHealthy ? 'bg-emerald-400 animate-pulse' : 'bg-red-500'}`}
                title={autoSaveHealthy ? 'Auto-save active' : 'Auto-save failed — save manually'}
              />
            )}
            </>
          )}

          {/* Export / Import */}
          {!isLocked && (
            <>
              <button data-tool="exportjson" onClick={handleExport} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)] transition-all flex-shrink-0" title="Export as JSON">
                <Download className="w-3.5 h-3.5" />
              </button>
              <button data-tool="exportpng" onClick={handleExportPng} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)] transition-all flex-shrink-0" title="Export as PNG">
                <ImageDown className="w-3.5 h-3.5" />
              </button>
              <button data-tool="pdf" onClick={handleExportPdf} disabled={isExportingPdf} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${isExportingPdf ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30 cursor-wait' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`} title="Export as PDF (all pages)">
                <FileText className="w-3.5 h-3.5" />{isExportingPdf ? '...' : 'PDF'}
              </button>
              <button data-tool="ppt" onClick={handleExportPpt} disabled={isExportingPpt} className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${isExportingPpt ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30 cursor-wait' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`} title="Export as PowerPoint (all pages)">
                <Boxes className="w-3.5 h-3.5" />{isExportingPpt ? '...' : 'PPT'}
              </button>
              <button data-tool="import" onClick={handleImport} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)] transition-all flex-shrink-0" title="Import JSON">
                <Upload className="w-3.5 h-3.5" />
              </button>
              <button data-tool="undo" onClick={handleResetCanvas} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-red-500/10 text-red-400 border border-red-500/20 hover:border-red-400/40 hover:shadow-[0_0_8px_rgba(239,68,68,0.15)] transition-all flex-shrink-0" title="Reset this canvas">
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button data-tool="delete" onClick={handleClearAllAppData} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-red-500/10 text-red-300 border border-red-500/15 hover:border-red-400/30 hover:shadow-[0_0_8px_rgba(239,68,68,0.1)] transition-all flex-shrink-0" title="Clear all app data">
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {/* Panel toggle buttons (unlocked) */}
          {!isLocked && (
            <>
              <button data-tool="lines" onClick={() => setShowLineConfig(!showLineConfig)} className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${showLineConfig ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 shadow-[0_0_10px_rgba(6,182,212,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}>
                Lines
              </button>
              <button data-tool="colors" onClick={() => setShowAnimBar(!showAnimBar)} className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${showAnimBar ? 'bg-purple-500/15 text-purple-300 border border-purple-500/30 shadow-[0_0_10px_rgba(168,85,247,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}>
                <Palette className="w-3 h-3" />
                Colors
              </button>
              <button data-tool="nodes" onClick={() => setShowNodes(!showNodes)} className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${showNodes ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shadow-[0_0_10px_rgba(16,185,129,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}>
                <Boxes className="w-3 h-3" />
                Nodes
              </button>
              <button data-tool="sidebar" disabled={sceneLayout} onClick={() => { setShowSidebar(s => !s); markDirty(); }} className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${showSidebar ? 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]' : 'bg-slate-500/10 text-slate-400 border border-slate-500/20 hover:border-slate-400/40'}`} title={sceneLayout ? 'The progress panel is hidden in full-frame scenes' : showSidebar ? 'Hide sidebar' : 'Show sidebar'}>
                <PanelRight className="w-3 h-3" />
              </button>
              <button
                data-tool="code" onClick={() => {
                  if (!editor) return;
                  const { x, y } = editor.getViewportScreenCenter();
                  const point = editor.screenToPage({ x, y });
                  editor.createShape({ type: 'code-block' as any, x: point.x - 250, y: point.y - 150 });
                }}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)] transition-all flex-shrink-0"
              >
                <Code2 className="w-3 h-3" />
                Code
              </button>
              <button
                data-tool="markdown" onClick={() => {
                  if (!editor) return;
                  const { x, y } = editor.getViewportScreenCenter();
                  const point = editor.screenToPage({ x, y });
                  editor.createShape({ type: 'md-block' as any, x: point.x - 250, y: point.y - 175 });
                }}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)] transition-all flex-shrink-0"
              >
                <FileText className="w-3 h-3" />
                Markdown
              </button>
              {/* Glow Notes Box */}
              <button
                data-tool="glow" onClick={() => {
                  if (!editor) return;
                  const { x, y } = editor.getViewportScreenCenter();
                  const point = editor.screenToPage({ x, y });
                  editor.createShape({ type: 'glow-notes' as any, x: point.x - 225, y: point.y - 175 });
                }}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)] transition-all flex-shrink-0"
              >
                ✨ Glow
              </button>
              {/* Sticky Note (helper) */}
              <button
                data-tool="stickynote" onClick={() => {
                  if (!editor) return;
                  const { x, y } = editor.getViewportScreenCenter();
                  const point = editor.screenToPage({ x, y });
                  const shapeId = createShapeId();
                  editor.createShape({ id: shapeId, type: 'sticky-note' as any, x: point.x - 130, y: point.y - 130 });
                  (editor as any).sendToFront([shapeId]);
                }}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-yellow-500/15 text-yellow-300 border border-yellow-500/30 hover:border-yellow-400/50 hover:shadow-[0_0_8px_rgba(234,179,8,0.25)] transition-all flex-shrink-0"
                title="Add sticky note (helper — visible only in Rough mode)"
              >
                📌 Sticky Note
              </button>
              {/* Chapter Name */}
              <button
                data-tool="chaptername" onClick={() => {
                  if (!editor) return;
                  const { x, y } = editor.getViewportScreenCenter();
                  const point = editor.screenToPage({ x, y });
                  editor.createShape({ type: 'chapter-name' as any, x: point.x - 250, y: point.y - 40 });
                }}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-500/15 text-blue-300 border border-blue-500/30 hover:border-blue-400/50 hover:shadow-[0_0_8px_rgba(59,130,246,0.25)] transition-all flex-shrink-0"
                title="Add a chapter name text box (editable, movable, with animate/preload mode)"
              >
                🏷️ Chapter
              </button>
              {/* Flip selected shapes horizontally */}
              <button
                onClick={() => {
                  if (!editor) return;
                  const ids = editor.getSelectedShapeIds();
                  if (ids.length > 0) {
                    editor.markHistoryStoppingPoint('flip horizontal');
                    editor.flipShapes(ids, 'horizontal');
                  }
                }}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)] transition-all flex-shrink-0"
                data-tool="flip" title="Flip selected shapes horizontally"
              >
                <FlipHorizontal2 className="w-3 h-3" />
                Flip
              </button>
              {/* Guide border toggle + add/remove + dimension panel */}
              <div className="relative flex-shrink-0">
                <button
                  onClick={() => setShowGuideBorder(v => !v)}
                  className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${showGuideBorder ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 shadow-[0_0_10px_rgba(6,182,212,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
                  data-tool="guide" title="Show/hide presentation guide borders (visible area at 75% zoom)"
                >
                  <Frame className="w-3 h-3" />
                  Guide {(() => { const c = getGuideCountForPage(editor?.getCurrentPageId() as string || ''); return c > 1 ? `(${c})` : ''; })()}
                </button>
              </div>
              {showGuideBorder && (
                <>
                  <button
                    data-tool="addguide" onClick={addGuide}
                    className="px-2 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-cyan-300 border border-cyan-500/20 hover:border-cyan-400/40 hover:shadow-[0_0_8px_rgba(6,182,212,0.15)] transition-all flex-shrink-0"
                    title="Add guide border"
                  >+</button>
                  {getGuideCountForPage(editor?.getCurrentPageId() as string || '') > 1 && (
                    <button
                      data-tool="removeguide" onClick={removeLastGuide}
                      className="px-2 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-red-400 border border-red-500/20 hover:border-red-400/40 hover:shadow-[0_0_8px_rgba(239,68,68,0.15)] transition-all flex-shrink-0"
                      title="Remove last guide border"
                    >−</button>
                  )}
                  {/* Height settings button */}
                  <button
                    disabled={sceneLayout}
                    onClick={() => setShowGuidePanel(v => !v)}
                    className={`px-2 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${showGuidePanel ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30' : 'bg-[#101214] text-slate-400 border border-[#191C20] hover:text-cyan-300 hover:border-cyan-500/30'}`}
                    data-tool="guideheight" title="Guide height presets"
                  >
                    {sceneLayout ? '1600 × 900' : `H:${guideCustomH || autoGuidePageH}`}

                  </button>
                  {/* Height panel dropdown */}
                  {showGuidePanel && (
                    <>
                      <div className="fixed inset-0 z-[99]" onClick={() => { setShowGuidePanel(false); setShowAddPreset(false); }} />
                      <div className="fixed z-[100] bg-[#101214] border border-[#191C20] rounded-xl shadow-2xl p-3 min-w-[240px]"
                        ref={(el) => {
                          if (!el) return;
                          const btn = el.parentElement?.querySelector('[title="Guide height presets"]');
                          if (btn) { const r = btn.getBoundingClientRect(); el.style.top = `${r.bottom + 6}px`; el.style.left = `${r.left}px`; }
                        }}
                      >
                        <div className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider mb-2">Guide Height</div>

                        {/* Error if topic/subtitle present */}
                        {(() => {
                          const pid = editor?.getCurrentPageId() as string;
                          const hasStrip = pid && (pageTopicVisible.has(pid) || pageSubtitleVisible.has(pid));
                          return hasStrip ? (
                            <div className="text-[9px] text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-2 mb-2">
                              ⚠ Remove topic/subtitle first to change guide height
                            </div>
                          ) : null;
                        })()}

                        {/* Current Screen (auto) */}
                        <div className="space-y-1 mb-2">
                          <button
                            onClick={() => { setGuideCustomH(null); markDirty(); }}
                            className={`w-full text-left text-[10px] px-2.5 py-2 rounded-lg transition-colors flex items-center justify-between ${
                              !guideCustomH
                                ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                                : 'text-slate-300 hover:bg-white/[0.04] border border-transparent hover:border-[#191C20]'
                            }`}
                          >
                            <span className="font-medium">Current Screen</span>
                            <span className="text-slate-500">{autoGuidePageH}</span>
                          </button>
                        </div>

                        {/* Saved presets */}
                        {guidePresets.length > 0 && (
                          <div className="space-y-1 mb-2">
                            {guidePresets.map((p, pi) => {
                              const pid = editor?.getCurrentPageId() as string;
                              const hasStrip = pid && (pageTopicVisible.has(pid) || pageSubtitleVisible.has(pid));
                              return (
                              <div key={pi} className="flex items-center gap-1 group">
                                <button
                                  onClick={() => {
                                    if (hasStrip) return; // blocked — show error above
                                    setGuideCustomH(p.h); markDirty();
                                  }}
                                  className={`flex-1 text-left text-[10px] px-2.5 py-2 rounded-lg transition-colors flex items-center justify-between ${
                                    guideCustomH === p.h
                                      ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                                      : hasStrip
                                      ? 'text-slate-600 border border-transparent cursor-not-allowed'
                                      : 'text-slate-300 hover:bg-white/[0.04] border border-transparent hover:border-[#191C20]'
                                  }`}
                                >
                                  <span className="font-medium">{p.name}</span>
                                  <span className="text-slate-500">{p.h}</span>
                                </button>
                                <button
                                  onClick={() => {
                                    saveGuidePresets(guidePresets.filter((_, i) => i !== pi));
                                    if (guideCustomH === p.h) setGuideCustomH(null);
                                  }}
                                  className="text-[9px] text-red-400/50 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity px-1"
                                >✕</button>
                              </div>
                              );
                            })}
                          </div>
                        )}

                        <div className="border-t border-[#191C20] my-2" />

                        {/* Add new preset */}
                        {(() => {
                          const pid = editor?.getCurrentPageId() as string;
                          const hasStrip = pid && (pageTopicVisible.has(pid) || pageSubtitleVisible.has(pid));
                          if (hasStrip && !showAddPreset) return (
                            <div className="text-[9px] text-slate-600 text-center py-1">Remove topic/subtitle to add preset</div>
                          );
                          return !showAddPreset ? (
                          <button
                            onClick={() => { setShowAddPreset(true); setNewPresetH(String(guideCustomH || autoGuidePageH)); }}
                            className="w-full text-[10px] font-medium text-cyan-400 hover:text-cyan-300 bg-cyan-500/5 hover:bg-cyan-500/10 border border-cyan-500/15 rounded-lg px-2.5 py-1.5 transition-colors text-center"
                          >
                            + Add Preset
                          </button>
                        ) : (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={newPresetName}
                              onChange={(e) => setNewPresetName(e.target.value)}
                              placeholder="Name (e.g. MacBook Pro)"
                              className="w-full text-[10px] bg-[#08090B] border border-[#191C20] rounded-lg px-2.5 py-1.5 text-white outline-none focus:border-cyan-500/40"
                              onKeyDown={(e) => e.stopPropagation()}
                              autoFocus
                            />
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] text-slate-500">Height:</span>
                              <input
                                type="number"
                                value={newPresetH}
                                onChange={(e) => setNewPresetH(e.target.value)}
                                placeholder="Height"
                                className="w-24 text-[10px] bg-[#08090B] border border-[#191C20] rounded-lg px-2 py-1.5 text-white outline-none focus:border-cyan-500/40"
                                onKeyDown={(e) => e.stopPropagation()}
                              />
                              <span className="text-[9px] text-slate-600">page units</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => {
                                  const h = Number(newPresetH);
                                  if (!newPresetName.trim() || h <= 0) return;
                                  saveGuidePresets([...guidePresets, { name: newPresetName.trim(), h }]);
                                  setGuideCustomH(h); markDirty();
                                  setNewPresetName(''); setNewPresetH('');
                                  setShowAddPreset(false);
                                }}
                                className="flex-1 text-[9px] font-semibold text-cyan-300 bg-cyan-500/10 border border-cyan-500/20 rounded-lg px-2 py-1.5 hover:bg-cyan-500/20 transition-colors text-center"
                              >
                                Save & Apply
                              </button>
                              <button
                                onClick={() => { setShowAddPreset(false); setNewPresetName(''); setNewPresetH(''); }}
                                className="text-[9px] text-slate-500 hover:text-slate-300 px-2 py-1.5"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        );
                        })()}
                      </div>
                    </>
                  )}
                </>
              )}
              {/* 75% zoom button */}
              <div className="relative flex-shrink-0">
              <button
                onClick={() => {
                  if (!editor) return;
                  const pid = editor.getCurrentPageId() as string;
                  const pageBorders = getGuideBordersForPage(pid);
                  if (sceneLayout) {
                    selectSceneGuide(getActiveGuideIndex(pid));
                    return;
                  }
                  if (pageBorders.length <= 1) {
                    const guide = pageBorders[0] || { x: 0, y: 0 };
                    setSceneCamera(editor, { x: -guide.x, y: -guide.y, z: sceneLayoutRef.current ? 1 : 0.75 }, { force: true, animation: { duration: 300 } });
                  } else {
                    setShowGuideZoomPicker(v => !v);
                  }
                }}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)] transition-all"
                data-tool="viewguide" title={sceneLayout ? `Frame Guide ${activeGuideIndex + 1} in the preview` : "Set zoom to 75% and frame guide"}
              >
                {sceneLayout ? `View Guide ${activeGuideIndex + 1}` : '75%'}
              </button>
              {showGuideZoomPicker && getGuideCountForPage(editor?.getCurrentPageId() as string || '') > 1 && (
                <div className="fixed z-[9999] bg-[#101214] border border-[#2a2a4e] rounded-lg shadow-xl p-1 min-w-[120px]" ref={(el) => { if (el) { const btn = el.parentElement?.querySelector('button'); if (btn) { const rect = btn.getBoundingClientRect(); el.style.top = (rect.bottom + 4) + 'px'; el.style.left = rect.left + 'px'; } } }} onClick={(e) => e.stopPropagation()}>
                  {Array.from({ length: getGuideCountForPage(editor?.getCurrentPageId() as string || '') }, (_, i) => (
                    <button
                      key={i}
                      onClick={() => {
                        if (!editor) return;
                        const pid = editor.getCurrentPageId() as string;
                        const pageBorders = getGuideBordersForPage(pid);
                        const guide = pageBorders[i] || { x: 0, y: 0 };
                        setSceneCamera(editor, { x: -guide.x, y: -guide.y, z: sceneLayoutRef.current ? 1 : 0.75 }, { force: true, animation: { duration: 300 } });
                        setShowGuideZoomPicker(false);
                      }}
                      className="w-full text-left px-3 py-1.5 text-[10px] font-medium text-slate-300 hover:text-blue-300 hover:bg-white/[0.04] rounded transition-colors"
                    >
                      Guide {i + 1}
                    </button>
                  ))}
                </div>
              )}
              </div>
              {/* B&W theme toggle */}
              <button
                data-tool="bw" onClick={() => { setBwMode(v => !v); markDirty(); }}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${bwMode ? 'bg-slate-500/15 text-slate-200 border border-slate-400/30 shadow-[0_0_10px_rgba(148,163,184,0.15)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
                title="Toggle black & white theme"
              >
                B&W
              </button>
              {/* Modes dropdown */}
              <div className="relative flex-shrink-0">
                <button
                  data-mode-btn
                  data-tool="mode" onClick={() => setShowModeDropdown(v => !v)}
                  className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                    canvasMode === 'rough' ? 'bg-yellow-500/15 text-yellow-300 border border-yellow-500/30 shadow-[0_0_10px_rgba(234,179,8,0.2)]' :
                    canvasMode === 'reveal' ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shadow-[0_0_10px_rgba(16,185,129,0.2)]' :
                    'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'
                  }`}
                >
                  {canvasMode === 'rough' ? '📝 Rough' : canvasMode === 'reveal' ? '🖍 Highlight' : '🎯 Main'}
                  <svg className={`w-3 h-3 transition-transform ${showModeDropdown ? 'rotate-180' : ''}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 5l3 3 3-3" /></svg>
                </button>
                {showModeDropdown && (
                  <>
                    <div className="fixed inset-0 z-[99]" onClick={() => setShowModeDropdown(false)} />
                    <div
                      className="fixed z-[100] bg-[#101214] border border-[#191C20] rounded-lg shadow-xl py-1 min-w-[110px]"
                      ref={(el) => {
                        if (!el) return;
                        const btn = document.querySelector('[data-mode-btn]');
                        if (btn) {
                          const r = btn.getBoundingClientRect();
                          el.style.top = `${r.bottom + 4}px`;
                          el.style.left = `${r.left}px`;
                        }
                      }}
                    >
                      {[
                        { id: 'main' as const, label: '🎯 Main', color: 'text-blue-300' },
                        { id: 'rough' as const, label: '📝 Rough', color: 'text-yellow-300' },
                        { id: 'reveal' as const, label: '🖍 Highlight', color: 'text-emerald-300' },
                      ].map(mode => (
                        <button
                          key={mode.id}
                          onClick={() => { setCanvasTool(null); setCanvasMode(mode.id); setShowModeDropdown(false); markDirty(); if (mode.id === 'rough') setShowGlobalTimeline(false); else setShowLaserTimeline(false); }}
                          className={`w-full text-left px-3 py-1.5 text-xs font-medium transition-colors ${
                            canvasMode === mode.id
                              ? `${mode.color} bg-white/5`
                              : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]'
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              {/* Topic / Subtitle strip toggles */}
              <button
                onClick={() => {
                  if (!editor) return;
                  const pid = editor.getCurrentPageId() as string;
                  if (pageTopicVisible.has(pid)) {
                    setPageTopicVisible(prev => { const next = new Set(prev); next.delete(pid); return next; });
                  } else {
                    // Initialize data if never added before
                    if (!(pid in pageTopics)) setPageTopics(prev => ({ ...prev, [pid]: '' }));
                    setPageTopicVisible(prev => new Set(prev).add(pid));
                  }
                  markDirty();
                }}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${editor && pageTopicVisible.has(editor.getCurrentPageId() as string) ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30 shadow-[0_0_10px_rgba(244,63,94,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
                data-tool="topic" title="Show/hide topic for this page"
              >
                Topic
              </button>
              <button
                onClick={() => {
                  if (!editor) return;
                  const pid = editor.getCurrentPageId() as string;
                  if (pageSubtitleVisible.has(pid)) {
                    setPageSubtitleVisible(prev => { const next = new Set(prev); next.delete(pid); return next; });
                  } else {
                    if (!(pid in pageSubtitles)) setPageSubtitles(prev => ({ ...prev, [pid]: '' }));
                    setPageSubtitleVisible(prev => new Set(prev).add(pid));
                  }
                  markDirty();
                }}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${editor && pageSubtitleVisible.has(editor.getCurrentPageId() as string) ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30 shadow-[0_0_10px_rgba(20,184,166,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
                data-tool="subtitle" title="Show/hide subtopic for this page"
              >
                Subtopic
              </button>
            </>
          )}
          {/* Public canvas toggle — editing only */}
          {!isPresenting && !isLocked && (
            <button data-tool="public" onClick={() => setShowPublicCanvas(!showPublicCanvas)} className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${showPublicCanvas ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shadow-[0_0_10px_rgba(16,185,129,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}>
              <Eye className="w-3 h-3" />
              Public
            </button>
          )}
          {/* Timeline toggles */}
          {!isPresenting && !isLocked && (
            <>
            {!showPublicCanvas && (
              <button
                type="button"
                data-tool="maintimeline"
                aria-pressed={mainTimelineOpen}
                onClick={() => {
                  setMainTimeline(mainTimelineOpen ? 'hidden' : 'open');
                  setShowGlobalTimeline(false);
                  setShowLaserTimeline(false);
                }}
                className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${mainTimelineOpen ? 'bg-blue-500/20 text-blue-200 border border-blue-400/50' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
              >
                Main Timeline
              </button>
            )}
            {/* Audio Sync — main mode only */}
            {!roughMode && (
            <button data-tool="audiosync" aria-pressed={showGlobalTimeline} onClick={() => {
              if (!showGlobalTimeline) setCanvasTool(null);
              setAudioSyncCardId(null);
              setStrokeRevealRequest(null);
              setShowGlobalTimeline(v => !v);
              setShowLaserTimeline(false);
            }} className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${showGlobalTimeline ? 'bg-orange-500/15 text-orange-300 border border-orange-500/30 shadow-[0_0_10px_rgba(249,115,22,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}>
              <Music className="w-3 h-3" />
              Audio Sync
            </button>
            )}
            {/* Laser Sync — rough mode only */}
            {roughMode && (
            <button data-tool="lasersync" onClick={() => { setShowLaserTimeline(v => !v); setShowGlobalTimeline(false); }} className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${showLaserTimeline ? 'bg-red-500/15 text-red-300 border border-red-500/30 shadow-[0_0_10px_rgba(239,68,68,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}>
              🔴 Laser Sync
            </button>
            )}
            {/* Draw Highlight — highlight mode only */}
            {canvasMode === 'reveal' && !isLocked && (
            <div className="flex items-center gap-1 flex-shrink-0">
            <button
              onClick={() => setCanvasTool(highlightDrawing && !cloudHighlightMode ? null : 'highlight')}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${highlightDrawing && !cloudHighlightMode ? 'bg-yellow-500/15 text-yellow-300 border border-yellow-500/30 shadow-[0_0_10px_rgba(250,204,21,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
              data-tool="drawhighlight" title="Draw highlight regions on images"
            >
              🖍 Draw Highlight
            </button>
            {/* Draw Highlight R — cloud-shaped highlight */}
            <button
              onClick={() => setCanvasTool(highlightDrawing && cloudHighlightMode ? null : 'cloud')}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${highlightDrawing && cloudHighlightMode ? 'bg-pink-500/15 text-pink-300 border border-pink-500/30 shadow-[0_0_10px_rgba(236,72,153,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
              data-tool="drawhighlightr" title="Draw cloud-shaped highlight regions on images"
            >
              ☁️ Draw Highlight R
            </button>
            {highlightDrawing && highlightPalette}
            </div>
            )}
            {/* Glow All Topics */}
            {/* Paint B&W — highlight mode only */}
            {canvasMode === 'reveal' && !isLocked && (
            <button
              onClick={() => setCanvasTool(maskDrawing ? null : 'rect')}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${maskDrawing ? 'bg-slate-500/15 text-slate-300 border border-slate-500/30 shadow-[0_0_10px_rgba(148,163,184,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
              data-tool="paintbw" title="Paint B&W Rect — covered in grayscale, revealed during playback"
            >
              🔲 Paint B&W Rect
            </button>
            )}
            {/* Paint B&W Free — freehand mode */}
            {canvasMode === 'reveal' && !isLocked && (
            <button
              onClick={() => setCanvasTool(freehandMaskDrawing === 'fade' ? null : 'fade')}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${freehandMaskDrawing === 'fade' ? 'bg-slate-500/15 text-slate-300 border border-slate-500/30 shadow-[0_0_10px_rgba(148,163,184,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
              data-tool="paintbwfree" title="Freehand Paint B&W — draw freehand shape, fade reveal during playback"
            >
              ✏️ Paint B&W Free R
            </button>
            )}
            {canvasMode === 'reveal' && !isLocked && FREEHAND_OUTLINE_TOOLS.map(({ id, label, mode }) => {
              const active = freehandMaskDrawing === mode;
              return (
                <button
                  key={id}
                  onClick={() => setCanvasTool(active ? null : mode)}
                  aria-pressed={active}
                  className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${active ? 'bg-blue-600 text-white border border-blue-400 shadow-[0_0_10px_rgba(59,130,246,0.45)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
                  data-tool={id} title={mode === 'glow' ? 'Draw a closed loop for a half-second light sweep during playback' : 'Freehand Paint B&W — draw freehand shape, swipe reveal during playback'}
                >
                  ✏️ {label}
                </button>
              );
            })}
            {canvasMode === 'reveal' && !showPublicCanvas && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  data-tool="brushbw"
                  aria-pressed={brushMode === 'draw'}
                  onClick={() => setCanvasTool(brushMode === 'draw' ? null : 'draw')}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${brushMode === 'draw' ? 'bg-blue-600 text-white border-blue-400' : 'bg-[#101214] text-blue-300 border-blue-500/20'}`}
                >{BRUSH_BW_LABEL}</button>
                <button
                  type="button" data-tool="brushhighlight"
                  aria-pressed={brushMode === 'draw-highlight'}
                  onClick={() => setCanvasTool(brushMode === 'draw-highlight' ? null : 'draw-highlight')}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${brushMode === 'draw-highlight' ? 'bg-blue-600 text-white border-blue-400' : 'bg-[#101214] text-blue-300 border-blue-500/20'}`}
                >{BRUSH_HIGHLIGHT_LABEL}</button>
                <div role={brushControlsLabel ? 'group' : undefined} aria-label={brushControlsLabel} className="flex shrink-0 items-center gap-1.5">
                  {showDrawingHistory && strokeHistoryControls}
                  {brushDrawing && <BrushSizePicker size={brushDiameter} onChange={setBrushDiameter} />}
                  {brushMode === 'draw-highlight' && <>
                    {highlightPalette}
                    <button type="button" aria-pressed={straightenHighlightStrokes}
                      onClick={() => setStraightenHighlightStrokes(value => !value)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${straightenHighlightStrokes ? 'bg-blue-600 text-white border-blue-400' : 'bg-[#101214] text-blue-300 border-blue-500/20'}`}>
                      Straighten strokes
                    </button>
                  </>}
                  {strokeQueueControls}
                </div>
              </div>
            )}
            {/* Pointer Arrow — highlight mode only */}
            {canvasMode === 'reveal' && !isLocked && (
            <button
              onClick={() => setCanvasTool(pointerPlacing ? null : 'pointer')}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${pointerPlacing ? 'bg-red-500/15 text-red-300 border border-red-500/30 shadow-[0_0_10px_rgba(239,68,68,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
              data-tool="pointer" title="Place a pointer arrow on the canvas"
            >
              📌 Pointer
            </button>
            )}
            {/* Glow All Topics — original */}
            {!roughMode && subTopicLabels.length > 0 && !isLocked && (
            <button
              onClick={() => {
                if (!editor) return;
                const pid = editor.getCurrentPageId() as string;
                const newStep: AnimationStep = { id: `step-${Date.now()}-glowAll`, shapeIds: [], animation: 'appear' as AnimationType, duration: 800, label: '🎯 Glow All', action: 'topicRollCall' as StepAction, pageId: pid };
                setAnimationSteps(prev => [...prev, newStep]);
                markDirty();
              }}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-amber-400/40 hover:shadow-[0_0_8px_rgba(245,158,11,0.15)] transition-all flex-shrink-0"
              data-tool="glowall" title="Glow all sidebar topics"
            >
              🎯 Glow All
            </button>
            )}
            {/* Glow One Topic */}
            {!roughMode && subTopicLabels.length > 0 && !isLocked && (
            <div className="relative flex-shrink-0">
              <button onClick={() => setShowGlowOnePicker(v => !v)} className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-amber-400/40 hover:shadow-[0_0_8px_rgba(245,158,11,0.15)] transition-all" data-tool="glowone" title="Glow one sidebar topic">
                ✨ Glow One
              </button>
              {showGlowOnePicker && (
                <div className="fixed z-[9999] bg-[#1a1a2e] border border-[#191C20] rounded-lg shadow-lg p-1.5 min-w-[140px]" ref={(el) => { if (el) { const btn = el.parentElement?.querySelector('button'); if (btn) { const rect = btn.getBoundingClientRect(); el.style.top = (rect.bottom + 4) + 'px'; el.style.left = rect.left + 'px'; } } }} onClick={(e) => e.stopPropagation()}>
                  {subTopicLabels.map(label => (
                    <button key={label.id} onClick={() => {
                      if (!editor) return;
                      const pid = editor.getCurrentPageId() as string;
                      const newStep: AnimationStep = { id: `step-${Date.now()}-glowOne`, shapeIds: [], animation: 'appear' as AnimationType, duration: 800, label: `✨ ${label.title}`, action: 'topicGlowOne' as StepAction, pageId: pid, topicGlowTargetId: label.id };
                      setAnimationSteps(prev => [...prev, newStep]);
                      markDirty(); setShowGlowOnePicker(false);
                    }} className="w-full text-left px-2.5 py-1.5 text-[10px] font-medium text-slate-300 hover:text-amber-300 hover:bg-white/[0.04] rounded transition-colors">
                      {label.title}
                    </button>
                  ))}
                </div>
              )}
            </div>
            )}
            {/* Logo Glow */}
            {!isLocked && (
            <button
              data-tool="logoglow"
              onClick={() => {
                if (!editor) return;
                const pid = editor.getCurrentPageId() as string;
                const newStep: AnimationStep = { id: `step-${Date.now()}-logoGlow`, shapeIds: [], animation: 'appear' as AnimationType, duration: 2500, label: '✨ Logo Glow', action: 'logoGlow' as StepAction, pageId: pid };
                setAnimationSteps(prev => [...prev, newStep]);
                markDirty();
              }}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)] transition-all flex-shrink-0"
              title="Glow the RevisionBhai logo during presentation"
            >
              💡 Logo Glow
            </button>
            )}
            {/* Audio Notes — rough mode only */}
            {roughMode && onToggleAudioNotes && (
            <button
              onClick={() => {
                void saveCanvas(true).then(saved => {
                  if (saved) onToggleAudioNotes();
                });
              }}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${audioNotesMode ? 'bg-violet-500/15 text-violet-300 border border-violet-500/30 shadow-[0_0_10px_rgba(139,92,246,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
              data-tool="audionotes" title={audioNotesMode ? 'Switch back to Rough canvas' : 'Switch to Audio Notes canvas'}
            >
              🎵 Audio Notes
            </button>
            )}
            {/* Canvas Splitter — Audio Notes only */}
            {roughMode && audioNotesMode && (
            <button
              onClick={() => {
                if (canvasSplitEnabled) {
                  // Disabling — warn about right-side deletion
                  if (!editor) return;
                  const pid = editor.getCurrentPageId() as string;
                  const guide = getGuideBordersForPage(pid)[0] || { x: 0, y: 0 };
                  const sidebarFrac = showSidebarRef.current ? 0.85 : 1;
                  const gW = sceneLayoutRef.current ? SCENE.width : (window.innerWidth * sidebarFrac - 6) / 0.75;
                  const midX = guide.x + gW / 2;

                  // Check if any right-side shapes exist
                  const allShapeIds = [...editor.getCurrentPageShapeIds()];
                  const rightShapes = allShapeIds
                    .map(id => editor.getShape(id as any) as any)
                    .filter(s => s && s.type === 'text' && s.props?.autoSize === false && s.x >= midX);

                  if (rightShapes.length > 0) {
                    if (!window.confirm(`Disabling Canvas Splitter will delete ${rightShapes.length} right-side note${rightShapes.length > 1 ? 's' : ''}. Left-side notes will expand to full width.\n\nContinue?`)) return;
                    // Delete right-side shapes
                    const rightIds = rightShapes.map((s: any) => s.id);
                    editor.deleteShapes(rightIds);
                    // Remove their timeline steps
                    const rightIdSet = new Set(rightIds.map((id: any) => id as string));
                    setAnimationSteps(prev => prev.filter(step => !step.shapeIds.some(sid => rightIdSet.has(sid))));
                  }
                  setCanvasSplitEnabled(false);
                  setSplitPasteSide('left');
                  markDirty();
                } else {
                  // Enabling — shapes will resize via the effect
                  setCanvasSplitEnabled(true);
                  setSplitPasteSide('left');
                  markDirty();
                }
              }}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${canvasSplitEnabled ? 'bg-violet-500/15 text-violet-300 border border-violet-500/30 shadow-[0_0_10px_rgba(139,92,246,0.2)]' : 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]'}`}
              data-tool="splitter" title="Split canvas into left/right halves"
            >
              ✂ Canvas Splitter
            </button>
            )}
            {/* Left/Right paste toggle — Audio Notes split canvas only */}
            {roughMode && audioNotesMode && canvasSplitEnabled && (
            <button
              onClick={() => setSplitPasteSide(s => s === 'left' ? 'right' : 'left')}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0 ${splitPasteSide === 'left' ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30 shadow-[0_0_10px_rgba(59,130,246,0.2)]' : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shadow-[0_0_10px_rgba(16,185,129,0.2)]'}`}
              data-tool="pasteside" title={`Paste target: ${splitPasteSide} side`}
            >
              {splitPasteSide === 'left' ? '◧ Left' : '◨ Right'}
            </button>
            )}
            </>
          )}
          {sceneLayout && !showPublicCanvas && !isLocked && toolbarToolEnabled('sceneguide') && (
            <select
              data-tool="sceneguide" aria-label="Active scene guide"
              value={activeGuideIndex}
              disabled={!editor}
              onChange={event => selectSceneGuide(Number(event.target.value))}
              className="ml-2 px-2 py-2 rounded-lg text-xs text-amber-200 bg-[#101214] border border-amber-400/40 flex-shrink-0"
              title="Select the guide to preview and fit images into"
            >
              {Array.from({ length: getGuideCountForPage(currentGuidePageId) }, (_, index) => (
                <option key={index} value={index}>Guide {index + 1}</option>
              ))}
            </select>
          )}
          {sceneLayout && !showPublicCanvas && !isLocked && toolbarToolEnabled('fitimage') && (
            <button
              type="button"
              data-tool="fitimage"
              aria-label={`Fit image to Guide ${activeGuideIndex + 1}`}
              title={canFitSelectedImage ? `Fit the selected image inside Guide ${activeGuideIndex + 1}` : 'Select an image to fit it to the guide'}
              disabled={!canFitSelectedImage}
              onClick={fitSelectedImage}
              className="ml-2 flex shrink-0 touch-manipulation items-center gap-1 rounded-lg border border-cyan-500/40 bg-[#101214] px-2 py-2 text-xs font-medium text-cyan-200 enabled:hover:border-cyan-300 disabled:opacity-40 sm:px-3"
            >
              <Frame className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Fit Image</span>
            </button>
          )}
          {!showPublicCanvas && toolbarToolEnabled('resetzoom') && (
            <button
              type="button"
              data-tool="resetzoom" aria-label="Reset zoom"
              title="Reset canvas zoom and center the current guide"
              disabled={!canvasReady || globalAudioPlaying || audioCountdown !== null}
              onClick={resetCanvasZoom}
              className="ml-2 flex shrink-0 touch-manipulation items-center gap-1.5 rounded-lg border border-blue-500/30 bg-[#101214] px-2 py-2 text-xs font-medium text-blue-300 hover:border-blue-400/40 disabled:opacity-40 sm:px-3"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Reset Zoom</span>
            </button>
          )}
        </ScrollableToolbar>

        {isLocked && <button
          data-tool="video"
          disabled={!sceneLayout || !editor || showPublicCanvas}
          onClick={() => {
            if (!ensureRegionsQueued()) return;
            stopStepAudio();
            pauseGlobalAudio();
            const lesson = structuredClone(buildSaveData());
            setVideoExportPayload({ lesson, siteId, options: { narration: true, tailSeconds: 1, background: { enabled: bgMusicEnabled, volume: bgMusicVolume, loop: bgMusicLoop } } });
          }}
          title={sceneLayout ? 'Render a 1920 × 1080 MP4 with audio' : 'Enable 16:9 Scene to export video'}
          className="ml-2 shrink-0 rounded-lg border border-cyan-500/40 px-2 py-2 text-xs font-medium text-cyan-200 disabled:opacity-40 sm:px-3"
        >Export video</button>}
        <button
          data-tool="scene"
          hidden
          style={{ display: 'none' }}
          onClick={() => { setSceneLayout(value => !value); markDirty(); }}
          aria-pressed={sceneLayout}
          title="Fixed 16:9 presentation: canvas and topic progress. Enable before arranging your images."
          className={`flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium flex-shrink-0 ml-2 border ${sceneLayout ? 'text-cyan-300 border-cyan-500/40 bg-cyan-500/10' : 'text-slate-300 border-white/10'}`}
        >
          <Frame className="w-3.5 h-3.5" />16:9 Scene
        </button>
        {!isLocked && !showPublicCanvas && pagesInOverlay && (
          <button
            type="button"
            aria-expanded={showPages}
            aria-controls="lesson-pages"
            onClick={() => setShowPages(open => !open)}
            className="ml-2 flex shrink-0 items-center gap-1 rounded-lg border border-cyan-500/40 bg-[#101214] px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-500/15"
          >
            <FileText className="h-3.5 w-3.5" />Pages
          </button>
        )}
        {/* Present and Lock/Unlock sit outside the scrollable toolbar. */}
        {isLocked && !showPublicCanvas && (
          <button type="button" onClick={togglePresentation} aria-label="Present" title="Present"
            className="ml-2 flex shrink-0 items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-500/10 px-2 py-2 text-xs font-medium text-blue-300 hover:bg-blue-500/20 sm:px-3">
            <Maximize className="h-3.5 w-3.5" aria-hidden="true" /><span className="hidden sm:inline">Present</span>
          </button>
        )}
        {!hideLockButton && !showPublicCanvas && (
          <button onClick={toggleLock} className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-all flex-shrink-0 outline-none focus:outline-none ml-2 ${isLocked ? 'bg-[#101214] text-blue-300 border border-blue-500/20 hover:border-blue-400/40 hover:shadow-[0_0_8px_rgba(59,130,246,0.15)]' : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:border-emerald-400/50 hover:shadow-[0_0_8px_rgba(16,185,129,0.2)]'}`}>
            {isLocked ? <><Lock className="w-3.5 h-3.5" />Locked</> : <><Unlock className="w-3.5 h-3.5" />Unlocked</>}
          </button>
        )}
      </div>
      )}


      {/* ─── Public Canvas OR Main Canvas ─────────────────────────── */}
      {showPublicCanvas ? (
        <PublicMarkdownEditor
          topicSlug={topicSlug}
          subtopicSlug={subtopicSlug}
          subtopicTitle={subtopicTitle}
          siteId={siteId}
          initialData={publicCanvasData}
        />
      ) : (
      <>
      {/* ─── Line Config Bar (below toolbar, when unlocked) ───────────── */}
      {!isLocked && showLineConfig && (
        <DiagramToolbar
          edgeType={rfEdgeType}
          pathType={rfPathType}
          arrowType={rfArrowType}
          color={rfColor}
          onEdgeTypeChange={setRfEdgeType}
          onPathTypeChange={setRfPathType}
          onArrowTypeChange={setRfArrowType}
          onColorChange={setRfColor}
          hasEdgeSelection={rfSelectedEdgeIds.length > 0}
          onFlip={handleRfFlip}
        />
      )}

      {/* ─── Canvas + Sidebar ─────────────────────────────────────── */}
      <div ref={stageHostRef} className="flex-1 relative min-h-0 overflow-hidden" style={{ background: '#08090B', overflow: 'clip' }}>
      {queueChoices.length > 1 && (
        <aside aria-label="Overlapping pending strokes" className="absolute left-3 top-3 z-[60] rounded-lg border border-amber-500/40 bg-[#141018] p-3 text-xs text-amber-100 shadow-xl">
          <p className="mb-2">Choose a stroke to queue</p>
          <div className="flex flex-col items-start gap-1.5">
            {queueChoices.map(region => (
              <button key={region.id} type="button" onClick={() => queueRegion(region)} className="rounded border border-amber-500/40 px-2 py-1 hover:bg-amber-500/20">
                {queuedRegionStep(region).label} · {queueBadgeNumbers.get(region.id)}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setQueueChoiceIds([])} className="mt-2 underline">Cancel</button>
        </aside>
      )}
      {(brushError || (showQueueReview && visiblePendingRegions.length > 0)) && (
        <aside role="alert" className="absolute right-3 top-3 z-[60] max-w-xs rounded-lg border border-amber-500/40 bg-[#141018] p-3 text-xs text-amber-100 shadow-xl">
          {showQueueReview && visiblePendingRegions.length > 0 ? (
            <>
              <p>{getPendingQueueMessage(visiblePendingRegions)}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {editor?.getPages().map((page, index) => {
                  const count = visiblePendingRegions.filter(region => region.pageId === page.id).length;
                  if (!count) return null;
                  return <button key={page.id} type="button"
                    onClick={() => {
                      if (isLocked) toggleLock();
                      setCanvasMode('reveal');
                      setCanvasTool('queue');
                      editor.setCurrentPage(page.id);
                    }}
                    className="rounded border border-amber-500/40 px-2 py-1">
                    {page.name || `Page ${index + 1}`} · {count}
                  </button>;
                })}
              </div>
            </>
          ) : <p>{brushError}</p>}
          <button type="button" onClick={() => { setBrushError(''); setShowQueueReview(false); }} className="mt-2 underline">Dismiss</button>
        </aside>
      )}
      {!isLocked && !isPresenting && pagesInOverlay && showPages && (
        <aside id="lesson-pages" aria-label="Lesson pages" className="absolute right-2 top-2 bottom-2 z-50 w-56 overflow-hidden rounded-lg border border-cyan-500/30 bg-[#0B0D0F] shadow-xl">
          {pagesPanel}
        </aside>
      )}
      <div
        data-scene-scale={sceneLayout ? stageScale : undefined}
        data-testid={sceneLayout ? 'lesson-scene' : undefined}
        className={`flex overflow-hidden ${sceneLayout ? 'scene-composition' : ''}`}
        style={sceneLayout ? {
          position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
          width: SCENE.width * stageScale, height: SCENE.height * stageScale,
          background: 'var(--scene-matte)', overflow: 'clip',
        } : { width: '100%', height: '100%' }}
      >
        {/* Canvas column — full width when sidebar hidden, 85% when visible */}
        <div className={`${sceneLayout ? '' : showSidebar ? 'w-[85%]' : 'w-full'} flex flex-col overflow-hidden`}
          style={sceneLayout ? { width: SCENE.width * stageScale, flexShrink: 0 } : undefined}>
          {/* Topic / Subtitle strip above canvas — per page */}
          {!sceneLayout && editor && (() => {
            const pid = editor.getCurrentPageId() as string;
            const hasTopic = pageTopicVisible.has(pid);
            const hasSubtitle = pageSubtitleVisible.has(pid);
            if (!hasTopic && !hasSubtitle) return null;
            const tText = pageTopics[pid] || '';
            const sText = pageSubtitles[pid] || '';
            const tColor = pageTopicColors[pid] || '#e2e8f0';
            const tBorder = pageTopicBorderColors[pid] || '#3b82f6';
            const sColor = pageSubtitleColors[pid] || '#e2e8f0';
            const sBorder = pageSubtitleBorderColors[pid] || '#3b82f6';
            const tAnim = pageTopicAnimations[pid] || 'none';
            const sAnim = pageSubtitleAnimations[pid] || 'none';
            const tMode = pageTopicModes[pid] || 'preload';
            const sMode = pageSubtitleModes[pid] || 'preload';
            const tVisible = !isLocked || tMode === 'preload' || revealedTopicPages.has(pid);
            const sVisible = !isLocked || sMode === 'preload' || revealedSubtitlePages.has(pid);
            // For animation: only play the CSS animation when it was just revealed (animate mode + revealed)
            const tPlayAnim = isLocked && tAnim !== 'none' && (tMode === 'preload' || revealedTopicPages.has(pid));
            const sPlayAnim = isLocked && sAnim !== 'none' && (sMode === 'preload' || revealedSubtitlePages.has(pid));
            return (
              <div className="flex-shrink-0 px-2 py-1 flex flex-col gap-2 border-b border-[#191C20]" style={{
                background: '#0B0D0F',
                backgroundImage: `radial-gradient(ellipse at 20% 25%, rgba(139, 92, 246, 0.06), transparent 50%), radial-gradient(ellipse at 80% 75%, rgba(6, 182, 212, 0.05), transparent 50%)`,
                backgroundSize: '100% 100%, 100% 100%',
              }}>
                {hasTopic && (
                  <div key={`topic-${pid}`} className="flex justify-center" style={{ visibility: tVisible ? 'visible' : 'hidden', opacity: tVisible ? 1 : 0, transition: 'opacity 0.3s' }}>
                    <div className={`relative inline-flex flex-col items-center ${tPlayAnim ? `step-anim-${tAnim}` : ''} ${isLocked && tMode === 'animate' && revealedTopicPages.has(pid) && tAnim === 'none' ? 'subtitle-flicker-in' : ''}`}
                      onAnimationEnd={(e) => {
                        if (e.animationName.startsWith('step-') && !e.currentTarget.classList.contains('subtitle-flicker-in')) {
                          const el = e.currentTarget;
                          el.classList.add('subtitle-flicker-in');
                        }
                      }}
                    >
                      <div className="inline-grid items-center">
                        <span className="invisible whitespace-pre col-start-1 row-start-1 font-bold" style={{ fontFamily: 'tldraw_serif, Georgia, serif', fontSize: 26 }}>{tText || 'Topic'}</span>
                        <input
                          type="text"
                          value={tText}
                          onChange={(e) => { setPageTopics(prev => ({ ...prev, [pid]: e.target.value })); markDirty(); }}
                          placeholder="Topic"
                          readOnly={isLocked}
                          className="bg-transparent font-bold outline-none placeholder:text-[#4a4a6a] placeholder:font-normal text-center col-start-1 row-start-1"
                          style={{ fontFamily: 'tldraw_serif, Georgia, serif', fontSize: 26, width: 0, minWidth: '100%', color: tColor, textShadow: `0 0 16px ${tColor}40, 0 0 6px ${tColor}25` }}
                        />
                      </div>
                      {/* Glowing underline */}
                      <div style={{ width: '100%', height: 2, marginTop: 2, borderRadius: 1, background: `linear-gradient(90deg, transparent, ${tBorder}, ${tBorder}, transparent)`, boxShadow: `0 0 8px ${tBorder}60, 0 2px 12px ${tBorder}30` }} />
                      {!isLocked && (
                        <button onClick={() => { setTopicColorPickerOpen(v => !v); setSubtitleColorPickerOpen(false); }} className="ml-1 w-4 h-4 rounded-full border border-slate-300 flex-shrink-0" style={{ background: tColor }} title="Change color" />
                      )}
                      {topicColorPickerOpen && !isLocked && (
                        <div className="absolute top-full left-1/2 -translate-x-1/2 mt-1 z-50 bg-[#1a1a2e] border border-[#191C20] rounded-lg shadow-lg p-2 flex flex-col gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <div className="text-[8px] text-slate-400 font-medium">Text</div>
                          <div className="flex gap-1 flex-wrap" style={{ maxWidth: 140 }}>
                            {['#1e293b','#3b82f6','#ef4444','#22c55e','#f97316','#8b5cf6','#eab308','#9ca3af','#ffffff'].map(c => (
                              <button key={`tt-${c}`} onClick={() => { setPageTopicColors(prev => ({ ...prev, [pid]: c })); markDirty(); }} className={`w-5 h-5 rounded-full border ${tColor === c ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-300'}`} style={{ background: c }} />
                            ))}
                          </div>
                          <div className="text-[8px] text-slate-400 font-medium mt-1">Border</div>
                          <div className="flex gap-1 flex-wrap" style={{ maxWidth: 140 }}>
                            {['#1e293b','#3b82f6','#ef4444','#22c55e','#f97316','#8b5cf6','#eab308','#9ca3af','transparent'].map(c => (
                              <button key={`tb-${c}`} onClick={() => { setPageTopicBorderColors(prev => ({ ...prev, [pid]: c })); markDirty(); }} className={`w-5 h-5 rounded-full border ${tBorder === c ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-300'} ${c === 'transparent' ? 'bg-[repeating-conic-gradient(#ccc_0%_25%,#fff_0%_50%)] bg-[length:8px_8px]' : ''}`} style={c !== 'transparent' ? { background: c } : {}} />
                            ))}
                          </div>
                          <div className="text-[8px] text-slate-400 font-medium mt-1">Animation</div>
                          <select
                            value={pageTopicAnimations[pid] || 'none'}
                            onChange={(e) => { setPageTopicAnimations(prev => ({ ...prev, [pid]: e.target.value })); markDirty(); }}
                            className="text-[9px] border border-[#191C20] rounded px-1 py-0.5 bg-[#101214] text-slate-300 w-full"
                          >
                            <option value="none">None</option>
                            <option value="appear">Appear</option>
                            <option value="revealLeft">Reveal L→R</option>
                            <option value="revealRight">Reveal R→L</option>
                            <option value="revealTop">Reveal T→D</option>
                            <option value="revealBottom">Reveal B→U</option>
                            <option value="revealCenter">Reveal Center</option>
                          </select>
                          <div className="text-[8px] text-slate-400 font-medium mt-1">Step</div>
                          <div className="flex gap-2">
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input type="radio" name={`topic-mode-${pid}`} checked={(pageTopicModes[pid] || 'preload') === 'preload'} onChange={() => { setPageTopicModes(prev => ({ ...prev, [pid]: 'preload' })); markDirty(); }} className="w-3 h-3 accent-blue-500" />
                              <span className="text-[8px] text-slate-400">Preload</span>
                            </label>
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input type="radio" name={`topic-mode-${pid}`} checked={(pageTopicModes[pid] || 'preload') === 'animate'} onChange={() => { setPageTopicModes(prev => ({ ...prev, [pid]: 'animate' })); markDirty(); }} className="w-3 h-3 accent-blue-500" />
                              <span className="text-[8px] text-slate-400">Animate</span>
                            </label>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
                {hasSubtitle && (
                  <div key={`subtitle-${pid}`} className="flex justify-start items-center gap-2" style={{ visibility: sVisible ? 'visible' : 'hidden', opacity: sVisible ? 1 : 0, transition: 'opacity 0.3s' }}>
                    <div className={`relative inline-flex items-center rounded-full ${sPlayAnim ? `step-anim-${sAnim}` : ''} ${isLocked && sMode === 'animate' && revealedSubtitlePages.has(pid) && sAnim === 'none' ? 'subtitle-flicker-in' : ''}`} style={{ padding: '4px 16px 4px 0', background: `rgba(255,255,255,0.03)`, backdropFilter: 'blur(8px)', boxShadow: sVisible ? `0 0 12px ${sBorder}30, 0 0 1px ${sBorder}40` : 'none' }}
                      onAnimationEnd={(e) => {
                        if (e.animationName.startsWith('step-') && !e.currentTarget.classList.contains('subtitle-flicker-in')) {
                          const el = e.currentTarget;
                          el.classList.add('subtitle-flicker-in');
                        }
                      }}
                    >
                      {/* Left accent bar */}
                      <div style={{ width: 3, height: '60%', minHeight: 16, borderRadius: 2, background: sBorder, boxShadow: `0 0 6px ${sBorder}80`, marginLeft: 10, marginRight: 10, flexShrink: 0 }} />
                      <div className="inline-grid items-center">
                        <span className="invisible whitespace-pre col-start-1 row-start-1 font-bold" style={{ fontFamily: 'tldraw_serif, Georgia, serif', fontSize: 22 }}>{sText || 'Subtopic'}</span>
                        <input
                          type="text"
                          value={sText}
                          onChange={(e) => { setPageSubtitles(prev => ({ ...prev, [pid]: e.target.value })); markDirty(); }}
                          placeholder="Subtopic"
                          readOnly={isLocked}
                          className="bg-transparent font-bold outline-none placeholder:text-[#4a4a6a] placeholder:font-normal col-start-1 row-start-1"
                          style={{ fontFamily: 'tldraw_serif, Georgia, serif', fontSize: 22, width: 0, minWidth: '100%', color: sColor, textShadow: `0 0 10px ${sColor}50, 0 0 4px ${sColor}30` }}
                        />
                      </div>
                    </div>
                    {!isLocked && (
                      <button onClick={(e) => { e.stopPropagation(); setSubtitleColorPickerOpen(v => !v); setTopicColorPickerOpen(false); }} className="w-4 h-4 rounded-full border border-slate-300 flex-shrink-0" style={{ background: sColor }} title="Change color" />
                    )}
                    {subtitleColorPickerOpen && !isLocked && (
                      <div className="relative">
                        <div className="absolute top-0 left-0 mt-1 z-50 bg-[#1a1a2e] border border-[#191C20] rounded-lg shadow-lg p-2 flex flex-col gap-1.5" onClick={(e) => e.stopPropagation()}>
                          <div className="text-[8px] text-slate-400 font-medium">Text</div>
                          <div className="flex gap-1 flex-wrap" style={{ maxWidth: 140 }}>
                            {['#1e293b','#3b82f6','#ef4444','#22c55e','#f97316','#8b5cf6','#eab308','#9ca3af','#ffffff'].map(c => (
                              <button key={`st-${c}`} onClick={() => { setPageSubtitleColors(prev => ({ ...prev, [pid]: c })); markDirty(); }} className={`w-5 h-5 rounded-full border ${sColor === c ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-300'}`} style={{ background: c }} />
                            ))}
                          </div>
                          <div className="text-[8px] text-slate-400 font-medium mt-1">Border</div>
                          <div className="flex gap-1 flex-wrap" style={{ maxWidth: 140 }}>
                            {['#1e293b','#3b82f6','#ef4444','#22c55e','#f97316','#8b5cf6','#eab308','#9ca3af','transparent'].map(c => (
                              <button key={`sb-${c}`} onClick={() => { setPageSubtitleBorderColors(prev => ({ ...prev, [pid]: c })); markDirty(); }} className={`w-5 h-5 rounded-full border ${sBorder === c ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-300'} ${c === 'transparent' ? 'bg-[repeating-conic-gradient(#ccc_0%_25%,#fff_0%_50%)] bg-[length:8px_8px]' : ''}`} style={c !== 'transparent' ? { background: c } : {}} />
                            ))}
                          </div>
                          <div className="text-[8px] text-slate-400 font-medium mt-1">Animation</div>
                          <select
                            value={pageSubtitleAnimations[pid] || 'none'}
                            onChange={(e) => { setPageSubtitleAnimations(prev => ({ ...prev, [pid]: e.target.value })); markDirty(); }}
                            className="text-[9px] border border-[#191C20] rounded px-1 py-0.5 bg-[#101214] text-slate-300 w-full"
                          >
                            <option value="none">None</option>
                            <option value="appear">Appear</option>
                            <option value="revealLeft">Reveal L→R</option>
                            <option value="revealRight">Reveal R→L</option>
                            <option value="revealTop">Reveal T→D</option>
                            <option value="revealBottom">Reveal B→U</option>
                            <option value="revealCenter">Reveal Center</option>
                          </select>
                          <div className="text-[8px] text-slate-400 font-medium mt-1">Step</div>
                          <div className="flex gap-2">
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input type="radio" name={`subtitle-mode-${pid}`} checked={(pageSubtitleModes[pid] || 'preload') === 'preload'} onChange={() => { setPageSubtitleModes(prev => ({ ...prev, [pid]: 'preload' })); markDirty(); }} className="w-3 h-3 accent-blue-500" />
                              <span className="text-[8px] text-slate-400">Preload</span>
                            </label>
                            <label className="flex items-center gap-1 cursor-pointer">
                              <input type="radio" name={`subtitle-mode-${pid}`} checked={(pageSubtitleModes[pid] || 'preload') === 'animate'} onChange={() => { setPageSubtitleModes(prev => ({ ...prev, [pid]: 'animate' })); markDirty(); }} className="w-3 h-3 accent-blue-500" />
                              <span className="text-[8px] text-slate-400">Animate</span>
                            </label>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Canvas Area */}
          <div className={`${sceneLayout ? '' : 'flex-1'} relative`} style={{ overflow: 'hidden', minHeight: 0,
            ...(sceneLayout ? { width: SCENE.width * stageScale, height: SCENE.height * stageScale, flexShrink: 0 } : {}),
          }}>
            <div id="canvas-export-area" className="absolute inset-0" inert={audioSyncDocked || undefined} onClick={() => { setEditingHighlightId(null); setEditingArrowId(null); setHighlightedStepId(null); setStrokeRevealRequest(null); }}>
              {isLocked && editor && <style>{[...(preloadedImagesByPage.get(editor.getCurrentPageId()) ?? [])]
                .filter(id => !readyPreloadedImages.has(id)).map(id =>
                  `#canvas-export-area [data-shape-id="${CSS.escape(id)}"] { visibility: hidden !important; opacity: 0 !important; }`).join('\n')}</style>}
          {/* tldraw canvas — always visible */}
          <div onPointerDownCapture={brushMode === 'queue' && !isLocked ? event => {
              event.preventDefault();
              event.stopPropagation();
            } : undefined}
            className={`w-full h-full ${isLocked ? 'canvas-locked' : ''} ${!isLocked && !showAnimBar ? 'hide-style-panel' : ''} ${showGlobalTimeline ? 'hide-tldraw-toolbar' : ''} ${hideCanvasEditingToolbar ? 'hide-canvas-editing-toolbar' : ''} ${drawingSwipeMask ? 'hide-canvas-zoom' : ''} ${canvasReady ? 'opacity-100' : 'opacity-0'} transition-opacity duration-150`} style={(highlightDrawing || maskDrawing || freehandMaskDrawing || brushDrawing) ? { pointerEvents: 'none', willChange: 'auto' } : undefined}>
            <CanvasEditor
              snapshot={snapshot}
              introPlayback={introPlayback}
              warmedPlaybackImages={warmedPlaybackImages}
              onEditorReady={handleEditorReady}
              onDocumentChange={markDirty}
              onLoadError={handleSnapshotLoadError}
              onSwitchTool={leaveCanvasTool}
              hideUi={isLocked}
            />
          </div>

          {/* React Flow diagram overlay — always rendered so nodes/edges stay in DOM for animation steps */}
          <div ref={diagramWrapperRef} className={`absolute inset-0 z-10 pointer-events-none ${isLocked && currentStep < 0 ? 'invisible' : ''} ${isLocked ? 'rf-locked' : ''}`}>
            <DiagramEditor
              diagramData={diagramData}
              onDiagramChange={handleDiagramChange}
              onSelectionChange={handleRfSelectionChange}
              pendingNode={pendingNode}
              onPendingNodeConsumed={() => setPendingNode(null)}
              tldrawCamera={tldrawCamera}
              onReady={handleDiagramReady}
              edgeType={rfEdgeType}
              pathType={rfPathType}
              arrowType={rfArrowType}
              color={rfColor}
              onEdgeTypeChange={setRfEdgeType}
              onPathTypeChange={setRfPathType}
              onArrowTypeChange={setRfArrowType}
              onColorChange={setRfColor}
            />
          </div>

          {/* Drop zone overlay — catches node catalog drops above tldraw */}
          {!isLocked && <DropZone onNodeDrop={setPendingNode} editor={editor} />}

          {/* Destination picker — drag shape then confirm */}
          {pickingDestinationForStep && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 z-[60] flex items-center gap-3 bg-[#08090B]/95 backdrop-blur-md text-blue-100 text-xs font-medium px-4 py-2.5 rounded-lg border border-blue-500/20 shadow-[0_0_15px_rgba(59,130,246,0.1)]">
              <span className="text-blue-300">Drag the shape to its destination</span>
              <button
                onClick={() => {
                  if (!editor) return;
                  const step = animationSteps.find(s => s.id === pickingDestinationForStep);
                  if (!step || step.shapeIds.length === 0) return;
                  const shapeId = step.shapeIds[0];
                  const shape = editor.getShape(shapeId as any);
                  if (!shape) return;

                  // Save current (dragged-to) position as target
                  const targetPos = { x: (shape as any).x, y: (shape as any).y };

                  // Move shape back to original position
                  if (pickOriginalPosition) {
                    editor.updateShape({
                      id: shape.id,
                      type: shape.type,
                      x: pickOriginalPosition.x,
                      y: pickOriginalPosition.y,
                    });
                  }

                  // Save target position in the step
                  setAnimationSteps(steps => steps.map(s =>
                    s.id === pickingDestinationForStep ? { ...s, targetPosition: targetPos } : s
                  ));

                  // Re-lock canvas
                  editor.updateInstanceState({ isReadonly: true });
                  setPickingDestinationForStep(null);
                  setPickOriginalPosition(null);
                  markDirty();
                }}
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 rounded text-blue-100 text-xs font-semibold transition-colors"
              >
                Confirm
              </button>
              <button
                onClick={() => {
                  if (!editor) return;
                  // Cancel — move shape back to original
                  const step = animationSteps.find(s => s.id === pickingDestinationForStep);
                  if (step && step.shapeIds.length > 0 && pickOriginalPosition) {
                    const shapeId = step.shapeIds[0];
                    const shape = editor.getShape(shapeId as any);
                    if (shape) {
                      editor.updateShape({
                        id: shape.id,
                        type: shape.type,
                        x: pickOriginalPosition.x,
                        y: pickOriginalPosition.y,
                      });
                    }
                  }
                  editor.updateInstanceState({ isReadonly: true });
                  setPickingDestinationForStep(null);
                  setPickOriginalPosition(null);
                }}
                className="px-3 py-1 bg-slate-600 hover:bg-slate-500 rounded text-blue-200 text-xs font-semibold transition-colors"
              >
                Cancel
              </button>
            </div>
          )}

          {/* ─── Floating Widgets (all draggable, dark glass-morphism) ──── */}

          {/* Nodes Catalog */}
          {!isLocked && showNodes && (
            <DraggableWidget defaultPosition={{ x: 16, y: 16 }} zIndex={50}>
              <div className="bg-[#08090B]/95 backdrop-blur-xl rounded-xl border border-emerald-400/25 shadow-2xl shadow-emerald-500/5 overflow-hidden w-72">
                <div data-drag-handle className="flex items-center justify-between px-3 py-2.5 border-b border-emerald-400/15 bg-emerald-500/8 cursor-grab active:cursor-grabbing">
                  <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                    <Boxes className="w-3 h-3" />
                    Node Catalog
                  </span>
                </div>
                <NodeCatalog />
              </div>
            </DraggableWidget>
          )}

          {/* Laser pointer overlay — only in presentation mode with laser tool, hidden during audio auto-play */}
          {isPresenting && isLocked && presentationTool === 'laser' && !globalAudioPlaying && (
            <LaserPointer
              onStrokeComplete={roughMode ? (path) => {
                if (!editor) return;
                const pid = editor.getCurrentPageId() as string;
                const strokeId = `laser-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                // Convert screen-relative coords to tldraw page coords for camera-independent playback
                const canvasEl = document.querySelector('#canvas-export-area');
                const rect = canvasEl?.getBoundingClientRect();
                const pagePath = rect ? path.map(p => {
                  const page = editor.screenToPage({ x: p.x + rect.left, y: p.y + rect.top });
                  return { x: page.x, y: page.y, t: p.t };
                }) : path;
                // Determine which camera group is active
                const groupIdx = getCameraGroupIdx(currentStepRef.current, animationStepsRef.current);
                const newStroke = { id: strokeId, path: pagePath, cameraGroupIdx: groupIdx };
                // Track that this page had laser drawn
                laserDrawnPagesRef.current.add(pid);
                // Add to session strokes
                const existing = laserSessionStrokesRef.current[pid] || [];
                laserSessionStrokesRef.current[pid] = [...existing, newStroke];
              } : undefined}
            />
          )}

          {/* Laser preview canvas — for stroke playback preview and auto-play */}
          <canvas className="laser-preview-canvas absolute inset-0 z-[99997] pointer-events-none" />

          {tldrawCamera && audioSyncBounds.map(bounds => (
            <div key={bounds.id} data-audio-sync-highlight={bounds.id} aria-hidden="true"
              className="pointer-events-none absolute z-[99998] rounded-sm border-2 border-cyan-300 bg-cyan-300/10 shadow-[0_0_8px_#22d3ee]"
              style={{
                left: (bounds.x + tldrawCamera.x) * tldrawCamera.z,
                top: (bounds.y + tldrawCamera.y) * tldrawCamera.z,
                width: Math.max(2, bounds.w * tldrawCamera.z),
                height: Math.max(2, bounds.h * tldrawCamera.z),
              }} />
          ))}
          {audioSyncDiagramIds.length > 0 && <style>{audioSyncDiagramIds.map(id => {
            const selector = `#canvas-export-area [data-id="${CSS.escape(id)}"]`;
            return `${selector}.react-flow__node { outline: 2px solid #67e8f9; } ${selector}.react-flow__edge { filter: drop-shadow(0 0 3px #22d3ee); }`;
          }).join('\n')}</style>}

          {/* ─── Highlight regions overlay (Highlight mode) ─────────────────── */}
          {(canvasMode === 'reveal' || audioSyncVisible) && editor && tldrawCamera && (() => {
            const cam = tldrawCamera;
            const pid = editor.getCurrentPageId() as string;
            const pageRegions = regionsByPage.get(pid) ?? [];
            const imageShapes = editor.getCurrentPageShapesSorted().filter(shape => shape.type === 'image');
            const imageBounds = new Map(imageShapes.map(shape => [shape.id as string, editor.getShapePageBounds(shape)]));
            const imageVisibility = new Map<string, boolean>();
            const viewport = editor.getViewportScreenBounds();
            const placedQueueBadges: { left: number; top: number }[] = [];
            return (
              <>
                {pageRegions.map(region => {
                  const imgBounds = imageBounds.get(region.imageShapeId);
                  if (!imgBounds) return null;
                  const pageX = imgBounds.x + region.x * imgBounds.w, pageY = imgBounds.y + region.y * imgBounds.h;
                  const pageW = region.w * imgBounds.w, pageH = region.h * imgBounds.h;
                  const screenX = (pageX + cam.x) * cam.z, screenY = (pageY + cam.y) * cam.z;
                  const screenW = pageW * cam.z, screenH = pageH * cam.z;
                  const isMask = region.type === 'mask';
                  const isGlow = region.type === 'glow';
                  const hasFreehandPath = isMask && region.path && region.path.length > 2;
                  const stepIdx = stepIndexById.get(region.stepId) ?? -1;
                  let showRegion = true;
                  let maskRevealing = false;
                  if (isLocked) {
                    if (isMask) {
                      // Mask: visible UNTIL step plays, then radial-reveal animation removes it
                      const justRevealed = stepIdx >= 0 && stepIdx === currentStep;
                      const alreadyRevealed = stepIdx >= 0 && stepIdx < currentStep;
                      if (alreadyRevealed) { showRegion = false; }
                      else if (justRevealed) { showRegion = true; maskRevealing = true; }
                      else { showRegion = true; }
                    } else {
                      // Highlight: hidden until step plays, then visible
                      showRegion = stepIdx >= 0 && stepIdx <= currentStep;
                    }
                  }
                  const isRegionHighlighted = !isLocked && highlightedStepId === region.stepId;
                  const isSwipeMask = isMask && hasFreehandPath && region.revealType === 'swipe';
                  const isPending = pendingRegionIds.has(region.id);
                  const canQueue = isPending && !isLocked && brushMode === 'queue';
                  const editingStrokes = !isLocked && brushMode === 'edit';
                  const canRecolor = editingStrokes && region.type === 'highlight' && !!region.brush;
                  const canDelete = editingStrokes && usesRegionQueue(region) && !visiblePendingRegions.length;
                  const soundEnabled = getRegionSoundEnabled(region);
                  const canEditSound = editingStrokes && soundEnabled !== undefined;
                  const canEditStroke = canEditSound || canDelete;
                  const imageScreenBounds = {
                    left: (imgBounds.x + cam.x) * cam.z,
                    top: (imgBounds.y + cam.y) * cam.z,
                    width: imgBounds.w * cam.z,
                    height: imgBounds.h * cam.z,
                  };
                  const brushHighlight = !isMask && region.brush;
                  const preloadedHighlight = !!brushHighlight && preloadStepIds.has(region.stepId);
                  if (isLocked && preloadedImagesByPage.get(pid)?.has(region.imageShapeId) && !readyPreloadedImages.has(region.imageShapeId)) return null;
                  if ((isSwipeMask || brushHighlight || isGlow) && region.path && !isSwipeInViewport(region.path, imageScreenBounds, viewport)) return null;
                  if ((isSwipeMask || brushHighlight || isGlow) && isLocked && !(isPending && showQueueReview)) {
                    if (!imageVisibility.has(region.imageShapeId)) {
                      imageVisibility.set(region.imageShapeId, isShapeVisibleAtStep(animationSteps, region.imageShapeId, currentStep));
                    }
                    if (!imageVisibility.get(region.imageShapeId)) return null;
                  }
                  const isFadeMask = isMask && hasFreehandPath && region.revealType !== 'swipe';
                  const polygonClip = isFadeMask ? getSwipeOutline(region.path!) : undefined;
                  const showQueueOverlay = canEditStroke || isPending && (canQueue || showQueueReview);
                  const queueOutline = showQueueOverlay
                    ? (region.brush ? getBrushGeometry(region.brush).outline : getGlowLoopPath(region.path ?? []))
                    : undefined;
                  const queueColor = canRecolor ? 'transparent' : canDelete ? '#fb7185' : isGlow ? '#c4b5fd' : region.brush ? '#fbbf24' : '#67e8f9';
                  const badgeNumber = canQueue ? queueBadgeNumbers.get(region.id) : undefined;
                  const queueLabel = canQueue ? `Queue ${queuedRegionStep(region).label} stroke ${badgeNumber ?? ''}`.trimEnd() : undefined;
                  let badgePosition: { left: number; top: number } | undefined;
                  if (badgeNumber && queueOutline && region.path?.length) {
                    let left = Infinity, top = Infinity;
                    for (const point of region.path) {
                      left = Math.min(left, point.x);
                      top = Math.min(top, point.y);
                    }
                    badgePosition = placeQueueBadge({
                      left: imageScreenBounds.left + left * imageScreenBounds.width,
                      top: imageScreenBounds.top + top * imageScreenBounds.height - 27,
                    }, viewport, placedQueueBadges);
                  }
                  const deleteStroke = () => {
                    if (isPending) {
                      highlightRegionsRef.current = highlightRegionsRef.current.filter(candidate => candidate.id !== region.id);
                      setHighlightRegions(highlightRegionsRef.current);
                      markDirty();
                    } else {
                      handleStepsChange(animationStepsRef.current.filter(step => step.id !== region.stepId));
                    }
                    setEditingHighlightId(null);
                  };
                  const activateQueueOverlay = () => {
                    if (canEditSound) setEditingHighlightId(previous => previous === region.id ? null : region.id);
                    else if (canDelete) deleteStroke();
                    else queueRegion(region);
                  };
                  const showStrokeMenu = canEditSound && editingHighlightId === region.id;
                  let palettePosition = { left: screenX, top: screenY - 36 };
                  if (showStrokeMenu) {
                    const path = region.path ?? [];
                    const bounds = region.brush ? getBrushGeometry(region.brush).bounds : {
                      left: path.reduce((left, point) => Math.min(left, point.x), 1),
                      top: path.reduce((top, point) => Math.min(top, point.y), 1),
                      bottom: path.reduce((bottom, point) => Math.max(bottom, point.y), 0),
                    };
                    const left = imageScreenBounds.left + bounds.left * imageScreenBounds.width;
                    const top = imageScreenBounds.top + bounds.top * imageScreenBounds.height;
                    const below = imageScreenBounds.top + bounds.bottom * imageScreenBounds.height + 8;
                    const menuHeight = canRecolor ? 118 : canDelete ? 72 : 42;
                    palettePosition = {
                      left: Math.max(4, Math.min(left, viewport.width - 216)),
                      top: Math.max(4, Math.min(top >= menuHeight ? top - menuHeight : below, viewport.height - menuHeight)),
                    };
                  }

                  return (
                    <div key={region.id}>
                      {isGlow ? (region.path && (
                        <LiveFreehandGlow path={region.path} clock={regionClock} locked={isLocked}
                          regionId={region.id} {...imageScreenBounds} zIndex={99990} scale={sceneLayout ? stageScale : 1} />
                      )) : isSwipeMask ? (
                        <LiveSwipeMask
                          path={region.path!} brush={region.brush} noBlur={region.noBlur} clock={regionClock} locked={isLocked}
                          fallbackElapsed={stepIdx >= 0 && stepIdx < currentStep ? SWIPE_SECONDS : -1}
                          regionId={region.id} imageShapeId={region.imageShapeId}
                          frostScale={sceneLayout ? stageScale : 1} className={isRegionHighlighted ? 'region-highlighted' : undefined}
                          {...imageScreenBounds} zIndex={PAINT_MASK_LAYER}
                        />
                      ) : brushHighlight ? (
                        <LiveBrushHighlight brush={brushHighlight} color={region.color} noSwipe={preloadedHighlight || region.noSwipe} regionId={region.id} {...imageScreenBounds}
                          clock={regionClock} locked={isLocked && !preloadedHighlight} revealed={!globalAudioPlaying && stepIdx >= 0 && stepIdx < currentStep}
                          isCueDue={isLocked && globalAudioPlaying && !preloadedHighlight ? isNarratedRegionDue : undefined}
                          zIndex={99990}
                          className={isRegionHighlighted ? 'region-highlighted' : undefined}
                        />
                      ) : (
                      region.shape === 'cloud' && !isMask && !hasFreehandPath ? (
                      // Hand-drawn marker highlight: SVG path with organic wavy edges
                      <svg
                        data-region-id={region.id}
                        className={`absolute ${highlightDrawing && !isLocked ? 'cursor-pointer' : 'pointer-events-none'} ${isLocked ? (showRegion ? 'reveal-shown reveal-glow' : 'reveal-dimmed') : ''} ${isRegionHighlighted ? 'region-highlighted' : ''}`}
                        onClick={highlightDrawing && !isLocked ? (e) => { e.stopPropagation(); setEditingHighlightId(prev => prev === region.id ? null : region.id); } : undefined}
                        style={{
                          left: screenX - screenW * 0.03,
                          top: screenY - screenH * 0.15,
                          width: screenW * 1.06,
                          height: screenH * 1.3,
                          zIndex: 99990,
                          mixBlendMode: 'multiply',
                          overflow: 'visible',
                        }}
                        viewBox="0 0 200 50"
                        preserveAspectRatio="none"
                      >
                        <path d={generateHandDrawnHighlightPath(region.id)} fill={region.color} opacity="0.82" />
                      </svg>
                      ) : (
                      <div
                        data-region-id={region.id}
                        className={`absolute ${highlightDrawing && !isLocked && !isMask ? 'cursor-pointer' : 'pointer-events-none'} ${isLocked && !isMask ? (showRegion ? 'reveal-shown reveal-glow' : 'reveal-dimmed') : ''} ${maskRevealing && !hasFreehandPath ? 'mask-radial-reveal' : ''} ${isFadeMask && maskRevealing ? 'mask-fade-reveal' : ''} ${isRegionHighlighted ? 'region-highlighted' : ''}`}
                        style={hasFreehandPath ? {
                          left: (imgBounds.x + cam.x) * cam.z,
                          top: (imgBounds.y + cam.y) * cam.z,
                          width: imgBounds.w * cam.z,
                          height: imgBounds.h * cam.z,
                          background: 'transparent',
                          backdropFilter: isMask && showRegion ? 'grayscale(1)' : undefined,
                          WebkitBackdropFilter: isMask && showRegion ? 'grayscale(1)' : undefined,
                          clipPath: polygonClip,
                          borderRadius: 0,
                          zIndex: isMask ? PAINT_MASK_LAYER : 99990,
                          display: isLocked && !showRegion ? (isMask ? 'none' : undefined) : undefined,
                          opacity: isLocked && !showRegion && !isMask ? 0 : 1,
                        } : {
                          left: screenX, top: screenY, width: screenW, height: screenH,
                          background: isMask ? 'transparent' : region.color,
                          backdropFilter: isMask && showRegion ? 'grayscale(1)' : undefined,
                          WebkitBackdropFilter: isMask && showRegion ? 'grayscale(1)' : undefined,
                          borderRadius: 6,
                          zIndex: isMask ? PAINT_MASK_LAYER : 99990,
                          mixBlendMode: isMask ? undefined : 'multiply',
                          display: isLocked && !showRegion ? (isMask ? 'none' : undefined) : undefined,
                          opacity: isLocked && !showRegion && !isMask ? 0 : 1,
                        }}
                        onClick={highlightDrawing && !isLocked && !isMask ? (e) => { e.stopPropagation(); setEditingHighlightId(prev => prev === region.id ? null : region.id); } : undefined}
                      />
                      ))}
                      {queueOutline && (
                        <svg className={`absolute z-[99991] overflow-visible pointer-events-none ${canQueue ? 'queue-drawing-highlight' : ''}`}
                          style={{ ...imageScreenBounds, color: queueColor }} viewBox="0 0 1 1" preserveAspectRatio="none">
                          <path d={queueOutline} fillRule={region.brush ? 'nonzero' : 'evenodd'}
                            data-queue-pending={isPending ? region.id : undefined}
                            data-queue-edit={canEditStroke ? region.id : undefined}
                            data-brush-pending={region.brush && isPending ? region.id : undefined}
                            data-brush-edit={region.brush && canEditStroke ? region.id : undefined}
                            fill={queueColor} fillOpacity={canQueue || region.brush ? .42 : .32} stroke={region.brush ? undefined : queueColor} strokeWidth={canQueue ? 3 : 2}
                            strokeDasharray={isGlow && !canDelete ? '5 3' : undefined} vectorEffect="non-scaling-stroke"
                            role={canEditStroke || canQueue && !badgePosition ? 'button' : undefined}
                            tabIndex={canEditStroke || canQueue && !badgePosition ? 0 : undefined}
                            aria-hidden={badgePosition ? true : undefined}
                            aria-label={canEditSound ? `Edit ${queuedRegionStep(region).label} stroke` : canDelete ? `Delete ${queuedRegionStep(region).label} stroke` : badgePosition ? undefined : queueLabel}
                            aria-expanded={canEditSound ? showStrokeMenu : undefined}
                            className={canQueue || canEditStroke ? 'stroke-action-target pointer-events-auto cursor-pointer' : undefined}
                            onClick={canQueue || canEditStroke ? event => {
                              event.stopPropagation();
                              if (canQueue && event.detail > 0) {
                                const hitIds = new Set([region.id]);
                                for (const target of document.elementsFromPoint(event.clientX, event.clientY)) {
                                  const id = target.getAttribute('data-queue-pending');
                                  if (id) hitIds.add(id);
                                }
                                if (hitIds.size > 1) {
                                  setQueueChoiceIds([...hitIds]);
                                  return;
                                }
                              }
                              activateQueueOverlay();
                            } : undefined}
                            onKeyDown={canEditStroke || canQueue && !badgePosition ? event => {
                              if (event.key !== 'Enter' && event.key !== ' ') return;
                              event.preventDefault();
                              event.stopPropagation();
                              activateQueueOverlay();
                            } : undefined}
                          />
                        </svg>
                      )}
                      {badgePosition && (
                        <button type="button" data-queue-badge={region.id} title={queueLabel} aria-label={queueLabel}
                          className="absolute z-[99992] grid h-6 w-8 place-items-center rounded-md border-2 bg-[#0b0d12] text-xs font-bold tabular-nums shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                          style={{ ...badgePosition, color: queueColor, borderColor: queueColor }}
                          onClick={event => { event.stopPropagation(); queueRegion(region); }}
                        >
                          {badgeNumber}
                        </button>
                      )}
                      {/* White flash overlay when B&W mask reveals (skip for swipe — clip-path handles it) */}
                      {maskRevealing && !isSwipeMask && (
                        <div className="absolute pointer-events-none mask-reveal-flash" style={hasFreehandPath ? {
                          left: (imgBounds.x + cam.x) * cam.z,
                          top: (imgBounds.y + cam.y) * cam.z,
                          width: imgBounds.w * cam.z,
                          height: imgBounds.h * cam.z,
                          clipPath: `polygon(${region.path!.map(p => `${p.x * 100}% ${p.y * 100}%`).join(', ')})`,
                          borderRadius: 0, zIndex: PAINT_MASK_LAYER + 1, background: 'white',
                        } : {
                          left: screenX, top: screenY, width: screenW, height: screenH,
                          borderRadius: 6, zIndex: PAINT_MASK_LAYER + 1, background: 'white',
                        }} />
                      )}
                      {editingHighlightId === region.id && !isLocked && (highlightDrawing || showStrokeMenu) && (
                        <div role={showStrokeMenu ? 'group' : undefined} aria-label={showStrokeMenu ? `${queuedRegionStep(region).label} options` : undefined}
                          className={`absolute z-[99999] flex items-center gap-1 rounded-lg border border-[#2a2a4e] bg-[#101214] px-2 py-1.5 shadow-xl ${showStrokeMenu ? 'w-[212px] flex-wrap' : ''}`}
                          style={palettePosition}
                          onClick={event => event.stopPropagation()}
                          onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setEditingHighlightId(null); } }}>
                          {(!showStrokeMenu || canRecolor) && HIGHLIGHT_COLORS.map(c => (
                            <button
                              key={c.hex}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const newColor = hexToRgba(c.hex, 0.55);
                                highlightRegionsRef.current = highlightRegionsRef.current.map(r => r.id === region.id ? { ...r, color: newColor } : r);
                                setHighlightRegions(highlightRegionsRef.current);
                                if (!showStrokeMenu) setEditingHighlightId(null);
                                markDirty();
                              }}
                              className="rounded-full transition-all hover:scale-125 flex-shrink-0"
                              style={{ width: 14, height: 14, background: c.hex, boxShadow: region.color === hexToRgba(c.hex, 0.55) ? `0 0 6px ${c.hex}80, inset 0 0 0 1.5px rgba(255,255,255,0.6)` : 'none' }}
                              title={c.label}
                              aria-label={c.label}
                              aria-pressed={region.color === hexToRgba(c.hex, 0.55)}
                            />
                          ))}
                          {showStrokeMenu && (['soundEnabled', 'noSwipe'] as const).map(setting => (
                            (setting === 'soundEnabled' || canRecolor) && <label key={setting} className="flex w-full cursor-pointer items-center justify-between gap-2 px-2 py-1 text-xs text-slate-200">
                              {setting === 'soundEnabled' ? 'Sound effect' : 'No Swipe'}
                              <span className="relative inline-flex h-4 w-7 shrink-0">
                                <input type="checkbox" role="switch" name={setting}
                                  checked={setting === 'soundEnabled' ? soundEnabled : region.noSwipe ?? false}
                                  className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                                  onChange={event => {
                                    const checked = event.currentTarget.checked;
                                    highlightRegionsRef.current = highlightRegionsRef.current.map(candidate =>
                                      candidate.id === region.id ? { ...candidate, [setting]: checked } : candidate);
                                    setHighlightRegions(highlightRegionsRef.current);
                                    markDirty();
                                  }} />
                                <span aria-hidden="true" className="absolute inset-0 rounded-full bg-slate-600 peer-checked:bg-cyan-600 peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-300" />
                                <span aria-hidden="true" className="absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-white transition-transform peer-checked:translate-x-3" />
                              </span>
                            </label>
                          ))}
                          {showStrokeMenu ? ((canRecolor || canDelete) && (
                            <button type="button" onClick={deleteStroke} className="mt-1 w-full rounded bg-red-500/15 px-2 py-1 text-left text-xs text-red-300 hover:bg-red-500/25">
                              Delete stroke
                            </button>
                          )) : <button
                            onClick={(e) => { e.stopPropagation(); setHighlightRegions(prev => prev.filter(r => r.id !== region.id)); setAnimationSteps(prev => prev.filter(s => s.id !== region.stepId)); setEditingHighlightId(null); markDirty(); }}
                            className="ml-1 w-4 h-4 flex items-center justify-center rounded-full bg-red-500/20 text-red-400 hover:bg-red-500/40 transition-all text-[10px]"
                            title="Delete highlight"
                          >✕</button>}
                        </div>
                      )}
                    </div>
                  );
                })}
                {highlightDrawing && !isLocked && (
                  <div className="absolute inset-0 z-[20] cursor-crosshair" style={{ willChange: 'transform', isolation: 'isolate' }} onMouseDown={(e) => {
                    e.stopPropagation(); e.preventDefault();
                    const container = e.currentTarget.getBoundingClientRect();
                    const startScreenX = e.clientX - container.left, startScreenY = e.clientY - container.top;
                    const startPageX = startScreenX / cam.z - cam.x, startPageY = startScreenY / cam.z - cam.y;
                    const targetImg = imageShapes.find((s: any) => { const b = editor.getShapePageBounds(s.id as any); return b && startPageX >= b.x - 2 && startPageX <= b.x + b.w + 2 && startPageY >= b.y - 2 && startPageY <= b.y + b.h + 2; });
                    if (!targetImg) return;
                    const imgBounds = editor.getShapePageBounds(targetImg.id as any); if (!imgBounds) return;
                    const preview = document.createElement('div'); preview.className = 'highlight-preview-rect';
                    const previewBg = hexToRgba(highlightColor, 1);
                    const previewBorder = hexToRgba(highlightColor, 1);
                    preview.style.cssText = `position:absolute;background:${previewBg};border-radius:6px;border:2px solid ${previewBorder};pointer-events:none;z-index:25;mix-blend-mode:multiply`;
                    e.currentTarget.appendChild(preview);
                    let endSX = startScreenX, endSY = startScreenY;
                    const onMove = (ev: MouseEvent) => { endSX = ev.clientX - container.left; endSY = ev.clientY - container.top; const l = Math.min(startScreenX, endSX), t = Math.min(startScreenY, endSY); preview.style.left = l+'px'; preview.style.top = t+'px'; preview.style.width = Math.abs(endSX-startScreenX)+'px'; preview.style.height = Math.abs(endSY-startScreenY)+'px'; };
                    const onUp = (ev: MouseEvent) => {
                      document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); preview.remove();
                      const esx = ev.clientX - container.left, esy = ev.clientY - container.top;
                      const epx = esx / cam.z - cam.x, epy = esy / cam.z - cam.y;
                      const rx = Math.min(startPageX, epx), ry = Math.min(startPageY, epy), rw = Math.abs(epx - startPageX), rh = Math.abs(epy - startPageY);
                      if (rw < 2 || rh < 2) return;
                      const cx = Math.max(imgBounds.x, rx), cy = Math.max(imgBounds.y, ry);
                      const cw = Math.min(imgBounds.x + imgBounds.w, rx + rw) - cx, ch = Math.min(imgBounds.y + imgBounds.h, ry + rh) - cy;
                      if (cw < 2 || ch < 2) return;
                      const regionId = `hl-${Date.now()}-${Math.random().toString(36).slice(2,6)}`, stepId = `step-${Date.now()}-hl`;
                      const newRegion: HighlightRegion = { id: regionId, imageShapeId: targetImg.id as string, x: (cx-imgBounds.x)/imgBounds.w, y: (cy-imgBounds.y)/imgBounds.h, w: cw/imgBounds.w, h: ch/imgBounds.h, color: hexToRgba(highlightColor, 0.55), stepId, pageId: pid, ...(cloudHighlightModeRef.current ? { shape: 'cloud' as const } : {}) };
                      const camNow = getSceneCamera(editor);
                      const newStep: AnimationStep = { id: stepId, shapeIds: [targetImg.id as string], animation: 'appear' as AnimationType, duration: 100, label: 'Highlight', action: 'enter' as StepAction, pageId: pid, cameraPosition: { x: camNow.x, y: camNow.y, z: camNow.z } };
                      pendingHighlightsRef.current.push({ region: newRegion, step: newStep });
                      setHighlightRegions(prev => [...prev, newRegion]);
                      setAnimationSteps(prev => [...prev, newStep]);
                      isDirtyRef.current = true;
                    };
                    document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp);
                  }} />
                )}
                {maskDrawing && !isLocked && (
                  <div className="absolute inset-0 z-[20] cursor-crosshair" style={{ willChange: 'transform', isolation: 'isolate' }} onMouseDown={(e) => {
                    e.stopPropagation(); e.preventDefault();
                    const container = e.currentTarget.getBoundingClientRect();
                    const startScreenX = e.clientX - container.left, startScreenY = e.clientY - container.top;
                    const startPageX = startScreenX / cam.z - cam.x, startPageY = startScreenY / cam.z - cam.y;
                    const targetImg = imageShapes.find((s: any) => { const b = editor.getShapePageBounds(s.id as any); return b && startPageX >= b.x - 2 && startPageX <= b.x + b.w + 2 && startPageY >= b.y - 2 && startPageY <= b.y + b.h + 2; });
                    if (!targetImg) return;
                    const imgBounds = editor.getShapePageBounds(targetImg.id as any); if (!imgBounds) return;
                    const preview = document.createElement('div'); preview.className = 'mask-preview-rect';
                    preview.style.cssText = 'position:absolute;background:transparent;border-radius:6px;border:2px dashed rgba(255,255,255,0.4);pointer-events:none;z-index:25;backdrop-filter:grayscale(1);-webkit-backdrop-filter:grayscale(1)';
                    e.currentTarget.appendChild(preview);
                    let endSX = startScreenX, endSY = startScreenY;
                    const onMove = (ev: MouseEvent) => { endSX = ev.clientX - container.left; endSY = ev.clientY - container.top; const l = Math.min(startScreenX, endSX), t = Math.min(startScreenY, endSY); preview.style.left = l+'px'; preview.style.top = t+'px'; preview.style.width = Math.abs(endSX-startScreenX)+'px'; preview.style.height = Math.abs(endSY-startScreenY)+'px'; };
                    const onUp = (ev: MouseEvent) => {
                      document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); preview.remove();
                      const esx = ev.clientX - container.left, esy = ev.clientY - container.top;
                      const epx = esx / cam.z - cam.x, epy = esy / cam.z - cam.y;
                      const rx = Math.min(startPageX, epx), ry = Math.min(startPageY, epy), rw = Math.abs(epx - startPageX), rh = Math.abs(epy - startPageY);
                      if (rw < 2 || rh < 2) return;
                      const cx = Math.max(imgBounds.x, rx), cy = Math.max(imgBounds.y, ry);
                      const cw = Math.min(imgBounds.x + imgBounds.w, rx + rw) - cx, ch = Math.min(imgBounds.y + imgBounds.h, ry + rh) - cy;
                      if (cw < 2 || ch < 2) return;
                      const regionId = `mask-${Date.now()}-${Math.random().toString(36).slice(2,6)}`, stepId = `step-${Date.now()}-mask`;
                      const newRegion: HighlightRegion = { id: regionId, imageShapeId: targetImg.id as string, x: (cx-imgBounds.x)/imgBounds.w, y: (cy-imgBounds.y)/imgBounds.h, w: cw/imgBounds.w, h: ch/imgBounds.h, color: '#1a1a1a', stepId, pageId: pid, type: 'mask' };
                      const camNow = getSceneCamera(editor);
                      const newStep: AnimationStep = { id: stepId, shapeIds: [targetImg.id as string], animation: 'appear' as AnimationType, duration: 100, label: 'Paint B&W', action: 'enter' as StepAction, pageId: pid, cameraPosition: { x: camNow.x, y: camNow.y, z: camNow.z } };
                      setHighlightRegions(prev => [...prev, newRegion]);
                      setAnimationSteps(prev => [...prev, newStep]);
                      isDirtyRef.current = true;
                    };
                    document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp);
                  }} />
                )}
                {brushDrawing && (
                  <BrushStrokeInput key={`${pid}:${brushMode}`} editor={editor} diameter={brushDiameter * cam.z}
                    highlightColor={brushMode === 'draw-highlight' ? highlightColor : undefined}
                    straighten={brushMode === 'draw-highlight' && straightenHighlightStrokes}
                    targetAt={(x, y) => {
                      const liveCamera = editor.getCamera();
                      for (const shape of [...imageShapes].reverse()) {
                        const bounds = imageBounds.get(shape.id);
                        if (!bounds || bounds.w <= 0 || bounds.h <= 0) continue;
                        const left = (bounds.x + liveCamera.x) * liveCamera.z;
                        const top = (bounds.y + liveCamera.y) * liveCamera.z;
                        const width = bounds.w * liveCamera.z;
                        const height = bounds.h * liveCamera.z;
                        if (x >= left && x <= left + width && y >= top && y <= top + height) {
                          return { imageShapeId: shape.id, left, top, width, height };
                        }
                      }
                    }}
                    onStroke={(imageShapeId, stroke) => addBrushStroke(pid, imageShapeId, stroke)}
                    onStrokeCanceled={() => setBrushError('Stroke interrupted. Try drawing it again.')}
                  />
                )}
                {/* Freehand outline drawing overlay */}
                {freehandMaskDrawing && !isLocked && (
                  <div className="absolute inset-0 z-[20] cursor-crosshair" style={{ willChange: 'transform', isolation: 'isolate' }} onMouseDown={(e) => {
                    e.stopPropagation(); e.preventDefault();
                    const container = e.currentTarget.getBoundingClientRect();
                    const startSX = e.clientX - container.left, startSY = e.clientY - container.top;
                    const startPX = startSX / cam.z - cam.x, startPY = startSY / cam.z - cam.y;
                    const targetImg = imageShapes.find((s: any) => { const b = editor.getShapePageBounds(s.id as any); return b && startPX >= b.x - 2 && startPX <= b.x + b.w + 2 && startPY >= b.y - 2 && startPY <= b.y + b.h + 2; });
                    if (!targetImg) return;
                    const imgB = editor.getShapePageBounds(targetImg.id as any); if (!imgB) return;
                    // SVG preview
                    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                    svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:25';
                    const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                    pathEl.setAttribute('fill', 'none');
                    pathEl.setAttribute('stroke', '#FF3B30');
                    pathEl.setAttribute('stroke-width', '2');
                    svg.appendChild(pathEl);
                    // Red dot at start
                    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
                    dot.setAttribute('cx', String(startSX)); dot.setAttribute('cy', String(startSY));
                    dot.setAttribute('r', '5'); dot.setAttribute('fill', '#FF3B30');
                    dot.setAttribute('stroke', '#fff'); dot.setAttribute('stroke-width', '1.5');
                    svg.appendChild(dot);
                    e.currentTarget.appendChild(svg);
                    const pts: { sx: number; sy: number; px: number; py: number }[] = [{ sx: startSX, sy: startSY, px: startPX, py: startPY }];
                    let previewFrame: number | undefined;
                    let previewPath = `M${startSX},${startSY}`;
                    const onMove = (ev: MouseEvent) => {
                      const sx = ev.clientX - container.left, sy = ev.clientY - container.top;
                      const px = sx / cam.z - cam.x, py = sy / cam.z - cam.y;
                      pts.push({ sx, sy, px, py });
                      previewPath += ` L${sx},${sy}`;
                      if (previewFrame === undefined) {
                        previewFrame = requestAnimationFrame(() => {
                          previewFrame = undefined;
                          pathEl.setAttribute('d', previewPath);
                        });
                      }
                    };
                    const onUp = () => {
                      document.removeEventListener('mousemove', onMove);
                      document.removeEventListener('mouseup', onUp);
                      if (previewFrame !== undefined) cancelAnimationFrame(previewFrame);
                      svg.remove();
                      if (pts.length < 10) return; // too short
                      // Check if enclosed — start and end within 25px
                      const last = pts[pts.length - 1];
                      const dx = last.sx - startSX, dy = last.sy - startSY;
                      if (Math.sqrt(dx * dx + dy * dy) > 25) return; // not enclosed, discard
                      const normalizedPath = pts.map(p => ({
                        x: Math.max(0, Math.min(1, (p.px - imgB.x) / imgB.w)),
                        y: Math.max(0, Math.min(1, (p.py - imgB.y) / imgB.h)),
                      }));
                      const tool = freehandMaskDrawing;
                      const isGlow = tool === 'glow';
                      const requiresQueue = isGlow || tool === 'swipe-no-blur';
                      if (requiresQueue && !getGlowLoopPath(normalizedPath)) return;
                      const regionId = requiresQueue ? crypto.randomUUID() : `mask-${Date.now()}-${Math.random().toString(36).slice(2,6)}`;
                      const stepId = requiresQueue ? `step-${regionId}` : `step-${Date.now()}-mask`;
                      const newRegion: HighlightRegion = {
                        id: regionId, imageShapeId: targetImg.id as string, x: 0, y: 0, w: 1, h: 1,
                        stepId, pageId: pid, path: normalizedPath,
                        ...(requiresQueue ? { requiresQueue: true } : {}),
                        ...(isGlow ? { type: 'glow', color: '#fff8db' } : {
                          type: 'mask', color: '#1a1a1a',
                          revealType: tool === 'swipe' || tool === 'swipe-no-blur' ? 'swipe' : 'fade',
                          ...(tool === 'swipe-no-blur' ? { noBlur: true } : {}),
                        }),
                      };
                      if (requiresQueue) {
                        addQueueDraft(newRegion);
                        return;
                      }
                      const camNow = getSceneCamera(editor);
                      const newStep: AnimationStep = {
                        id: stepId, shapeIds: [targetImg.id as string], animation: 'appear', action: 'enter',
                        label: 'Paint B&W', duration: 100,
                        pageId: pid, cameraPosition: { x: camNow.x, y: camNow.y, z: camNow.z },
                      };
                      setHighlightRegions(prev => [...prev, newRegion]);
                      setAnimationSteps(prev => [...prev, newStep]);
                      markDirty();
                    };
                    document.addEventListener('mousemove', onMove);
                    document.addEventListener('mouseup', onUp);
                  }} />
                )}
                {/* ─── Pointer Arrows ─────────────────────────────────── */}
                {pointerArrows.filter(a => a.pageId === pid).map(arrow => {
                  const screenX = (arrow.x + cam.x) * cam.z;
                  const screenY = (arrow.y + cam.y) * cam.z;
                  const arrowSize = sceneLayout ? 40 * cam.z : 40;
                  let showArrow = true;
                  let arrowBouncing = false;
                  if (isLocked) {
                    const stepIdx = stepIndexById.get(arrow.stepId) ?? -1;
                    if (stepIdx < 0 || stepIdx > currentStep) { showArrow = false; }
                    else if (stepIdx === currentStep) { showArrow = true; arrowBouncing = true; }
                    else {
                      // Past step — show if keepVisible
                      if (arrow.keepVisible) { showArrow = true; }
                      else { showArrow = false; }
                    }
                  }
                  if (!showArrow) return null;
                  return (
                    <div key={arrow.id}>
                      <div
                        data-pointer-arrow={arrow.id}
                        className={`absolute ${isLocked ? 'pointer-events-none' : 'cursor-pointer'} ${arrowBouncing ? 'pointer-arrow-bounce' : ''}`}
                        style={{
                          left: screenX - arrowSize / 2, top: screenY - arrowSize / 2,
                          width: arrowSize, height: arrowSize,
                          zIndex: 99991,
                          '--arrow-rotation': `${arrow.rotation}deg`,
                          transform: `rotate(${arrow.rotation}deg)`,
                          filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.5))',
                        } as React.CSSProperties}
                        onClick={!isLocked ? (e) => { e.stopPropagation(); setEditingArrowId(editingArrowId === arrow.id ? null : arrow.id); } : undefined}
                      >
                        <svg width={arrowSize} height={arrowSize} viewBox="0 0 40 40" fill="none">
                          <path d="M20 2 L28 18 L23 18 L23 38 L17 38 L17 18 L12 18 Z" fill="#FF3B30" stroke="#fff" strokeWidth="1.5"/>
                        </svg>
                      </div>
                      {editingArrowId === arrow.id && !isLocked && (
                        <div className="absolute z-[99999] flex flex-col gap-2 px-3 py-2.5 rounded-lg bg-[#101214] border border-[#2a2a4e] shadow-xl" style={{ left: screenX + 30, top: screenY - 20, minWidth: 160 }} onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center gap-2">
                            <span className="text-[9px] text-slate-500 w-12">Rotate</span>
                            <input type="range" min="0" max="360" value={arrow.rotation} onChange={(e) => { const r = Number(e.target.value); setPointerArrows(prev => prev.map(a => a.id === arrow.id ? { ...a, rotation: r } : a)); markDirty(); }} className="flex-1 h-1 accent-red-500" />
                            <span className="text-[9px] text-slate-400 w-8">{arrow.rotation}°</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <label className="flex items-center gap-1 text-[9px] text-slate-400 cursor-pointer">
                              <input type="checkbox" checked={arrow.keepVisible} onChange={(e) => { setPointerArrows(prev => prev.map(a => a.id === arrow.id ? { ...a, keepVisible: e.target.checked } : a)); markDirty(); }} className="w-3 h-3 accent-red-500" />
                              Keep visible
                            </label>
                            {arrow.keepVisible && (
                              <div className="flex items-center gap-1">
                                <input type="number" min="0" max="60" value={arrow.keepDuration} onChange={(e) => { setPointerArrows(prev => prev.map(a => a.id === arrow.id ? { ...a, keepDuration: Number(e.target.value) } : a)); markDirty(); }} className="w-10 text-[9px] text-center bg-[#0d0d18] border border-[#2a2a4e] rounded px-1 py-0.5 text-slate-300" />
                                <span className="text-[9px] text-slate-500">s</span>
                              </div>
                            )}
                          </div>
                          <button onClick={() => { setPointerArrows(prev => prev.filter(a => a.id !== arrow.id)); setAnimationSteps(prev => prev.filter(s => s.id !== arrow.stepId)); setEditingArrowId(null); markDirty(); }} className="flex items-center justify-center gap-1 px-2 py-1 rounded bg-red-500/15 text-red-400 text-[9px] hover:bg-red-500/25 transition-all">✕ Delete</button>
                        </div>
                      )}
                    </div>
                  );
                })}
                {/* Pointer placement overlay */}
                {pointerPlacing && !isLocked && (
                  <div className="absolute inset-0 z-[20] cursor-crosshair" onClick={(e) => {
                    e.stopPropagation(); e.preventDefault();
                    const container = e.currentTarget.getBoundingClientRect();
                    const sx = e.clientX - container.left, sy = e.clientY - container.top;
                    const px = sx / cam.z - cam.x, py = sy / cam.z - cam.y;
                    const arrowId = `ptr-${Date.now()}-${Math.random().toString(36).slice(2,5)}`;
                    const stepId = `step-${Date.now()}-ptr`;
                    const newArrow: PointerArrow = { id: arrowId, x: px, y: py, rotation: 315, stepId, pageId: pid, keepVisible: true, keepDuration: 5 };
                    const newStep: AnimationStep = { id: stepId, shapeIds: [], animation: 'appear' as AnimationType, duration: 100, label: 'Pointer', action: 'enter' as StepAction, pageId: pid, cameraPosition: getSceneCamera(editor) };
                    setPointerArrows(prev => [...prev, newArrow]);
                    setAnimationSteps(prev => [...prev, newStep]);
                    markDirty();
                    setPointerPlacing(false);
                  }} />
                )}
              </>
            );
          })()}

          {/* Timeline pill — when fully collapsed, draggable anywhere on canvas */}
          {!isLocked && mainTimeline === 'collapsed' && !syncTimelineOpen && (
            <DraggableWidget defaultPosition={{ x: 16, y: 60 }} zIndex={TIMELINE_LAYER} className={timelineTemporarilyHidden ? 'hidden' : undefined}>
              <div
                data-drag-handle
                className="flex items-center gap-1.5 px-3 py-2 bg-[#08090B] border border-[#191C20] rounded-lg text-[10px] text-slate-400 hover:text-blue-300 hover:border-blue-500/30 hover:shadow-[0_0_8px_rgba(59,130,246,0.1)] transition-all shadow-lg cursor-grab active:cursor-grabbing"
                title="Click to expand timeline"
                onMouseDown={(e) => { (e.currentTarget as any)._dragStartX = e.clientX; (e.currentTarget as any)._dragStartY = e.clientY; }}
                onMouseUp={(e) => {
                  const dx = Math.abs(e.clientX - ((e.currentTarget as any)._dragStartX || 0));
                  const dy = Math.abs(e.clientY - ((e.currentTarget as any)._dragStartY || 0));
                  if (dx < 5 && dy < 5) setMainTimeline('open'); // only expand on clean click, not drag
                }}
              >
                <span className="text-slate-500 uppercase tracking-wider font-bold text-[9px]">Timeline</span>
                <span className="text-slate-600">{animationSteps.length}</span>
                <ChevronUp className="w-3 h-3" />
              </div>
            </DraggableWidget>
          )}

          {/* Image glow color popup — appears when a single image is selected */}
          {!isLocked && editor && (() => {
            const selIds = editor.getSelectedShapeIds() as string[];
            if (selIds.length !== 1) return null;
            const shape = editor.getShape(selIds[0] as any) as any;
            if (!shape || shape.type !== 'image') return null;
            const sid = selIds[0] as string;
            const bounds = editor.getShapePageBounds(sid as any);
            if (!bounds || !tldrawCamera) return null;
            const cam = tldrawCamera;
            const screenX = (bounds.x + bounds.w + cam.x) * cam.z + 10;
            const screenY = (bounds.y + bounds.h / 2 + cam.y) * cam.z;
            const currentColor = imageGlowColors[sid] || 'none';
            const GLOW_OPTIONS = [
              { id: 'none', color: '#475569', label: 'None' },
              { id: 'blue', color: '#3b82f6', label: 'Blue' },
              { id: 'cyan', color: '#06b6d4', label: 'Cyan' },
              { id: 'purple', color: '#8b5cf6', label: 'Purple' },
              { id: 'pink', color: '#ec4899', label: 'Pink' },
              { id: 'emerald', color: '#10b981', label: 'Emerald' },
              { id: 'amber', color: '#f59e0b', label: 'Amber' },
            ];
            return (
              <div
                className="absolute z-[50] flex flex-col items-center gap-1.5 px-1.5 py-2 rounded-lg bg-[#101214] border border-[#191C20] shadow-xl"
                style={{ left: screenX, top: screenY, transform: 'translateY(-50%)' }}
              >
                <span className="text-[8px] text-slate-500">Glow</span>
                {GLOW_OPTIONS.map(c => (
                  <button
                    key={c.id}
                    onClick={() => {
                      setImageGlowColors(prev => ({ ...prev, [sid]: c.id }));
                      markDirty();
                    }}
                    className="rounded-full transition-all hover:scale-125"
                    style={{
                      width: 16, height: 16,
                      background: c.id === 'none' ? 'transparent' : c.color,
                      border: currentColor === c.id ? '2px solid #fff' : c.id === 'none' ? '1.5px dashed #475569' : `1.5px solid ${c.color}50`,
                      boxShadow: currentColor === c.id && c.id !== 'none' ? `0 0 8px ${c.color}60` : 'none',
                    }}
                    title={c.label}
                  />
                ))}
              </div>
            );
          })()}

          {/* Guide border — shows visible area at 75% zoom, hidden when locked */}
          {showGuideBorder && !isLocked && tldrawCamera && (() => {
            void guideResizeTick; // re-render on window resize
            const container = document.getElementById('canvas-export-area');
            if (!container) return null;
            if (!editor) return null;
            const pid = editor.getCurrentPageId() as string;

            // Calculate fullscreen canvas dimensions
            const fullscreenTotalH = window.innerHeight + 78;
            const screenW = window.innerWidth * (showSidebarRef.current ? 0.85 : 1) - 6;
            const toolbarHeight = 47;
            const hasTopic = pageTopicVisible.has(pid);
            const hasSubtitle = pageSubtitleVisible.has(pid);
            const topicLineH = 32;
            const subtitleLineH = 28;
            const stripContainerPy = 8;
            const stripGap = 8;
            let stripHeight = 0;
            if (hasTopic && hasSubtitle) stripHeight = stripContainerPy + topicLineH + stripGap + subtitleLineH + 30;
            else if (hasTopic) stripHeight = stripContainerPy + topicLineH + 10;
            else if (hasSubtitle) stripHeight = stripContainerPy + subtitleLineH + 10;

            const screenH = fullscreenTotalH - toolbarHeight - stripHeight - 47;
            // Width: ALWAYS = screen width / 0.75 (fixed, never changes)
            const guidePageW = sceneLayout ? SCENE.width : screenW / 0.75;
            // Height: custom value is TOTAL space in page units (same unit as autoGuidePageH).
            // Strips eat into it — convert strip from screen pixels to page units first.
            const guidePageH = sceneLayout ? SCENE.height : guideCustomH
              ? guideCustomH - (stripHeight / 0.75)   // custom minus strip (converted to page units)
              : screenH / 0.75;                        // auto: screenH already has strip subtracted
            const cam = tldrawCamera;

            const startGuideDrag = (e: React.MouseEvent, idx: number) => {
              e.stopPropagation(); e.preventDefault();
              if (sceneLayout) selectSceneGuide(idx, false);
              const pageBorders = getGuideBordersForPage(pid);
              guideDragRef.current = { idx, startX: e.clientX, startY: e.clientY, origOffX: pageBorders[idx].x, origOffY: pageBorders[idx].y };
              const c = tldrawCamera;
              const currentPid = pid;
              const move = (ev: MouseEvent) => {
                if (!guideDragRef.current || !c) return;
                const d = guideDragRef.current;
                const newX = d.origOffX + (ev.clientX - d.startX) / c.z;
                const newY = d.origOffY + (ev.clientY - d.startY) / c.z;
                setGuideBordersMap(prev => {
                  const pageBorders = getGuideBordersForPage(currentPid);
                  const updated = pageBorders.map((g, i) => i === d.idx ? { x: newX, y: newY } : g);
                  return { ...prev, [currentPid]: updated };
                });
              };
              const up = () => { guideDragRef.current = null; markDirty(); document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
              document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
            };

            const currentPageBorders = getGuideBordersForPage(pid);
            return currentPageBorders.map((guide, idx) => {
              const screenX = (guide.x + cam.x) * cam.z;
              const screenY = (guide.y + cam.y) * cam.z;
              const screenWPx = guidePageW * cam.z;
              const screenHPx = guidePageH * cam.z;
              const active = sceneLayout && idx === getActiveGuideIndex(pid);
              const borderColor = active ? 'rgba(251, 191, 36, 0.95)' : 'rgba(34, 211, 238, 0.4)';
              return (
              <div
                key={`guide-${idx}`}
                data-guide-index={idx}
                data-active-guide={active ? 'true' : 'false'}
                className="absolute z-[5] pointer-events-none"
                style={{
                  left: screenX,
                  top: screenY,
                  width: screenWPx,
                  height: screenHPx,
                }}
              >
                {/* Label */}
                {!drawingSwipeMask && (sceneLayout ? (
                  <button
                    type="button"
                    onClick={event => { event.stopPropagation(); selectSceneGuide(idx); }}
                    className="absolute top-2 left-2 pointer-events-auto rounded px-2 py-1 text-[10px] bg-[#101214] border"
                    style={{ color: borderColor, borderColor }}
                    aria-pressed={active}
                    aria-label={`Select Guide ${idx + 1}`}
                  >
                    Guide {idx + 1}{active ? ' · Active' : ''} · 1600 × 900
                  </button>
                ) : (
                  <div className="absolute -top-4 left-1 pointer-events-none" style={{ fontSize: 9, color: borderColor, fontWeight: 600 }}>#{idx + 1}</div>
                ))}
                {/* Top border - draggable */}
                <div className="absolute top-0 left-0 right-0 h-[6px] cursor-grab active:cursor-grabbing" style={{ borderTop: `2px solid ${borderColor}`, boxShadow: '0 0 8px rgba(34, 211, 238, 0.3)', pointerEvents: 'auto' }}
                  onMouseDown={(e) => startGuideDrag(e, idx)}
                />
                {/* Bottom border */}
                <div className="absolute bottom-0 left-0 right-0 h-[6px] cursor-grab active:cursor-grabbing" style={{ borderBottom: `2px solid ${borderColor}`, boxShadow: '0 0 8px rgba(34, 211, 238, 0.3)', pointerEvents: 'auto' }}
                  onMouseDown={(e) => startGuideDrag(e, idx)}
                />
                {/* Left border */}
                <div className="absolute top-0 bottom-0 left-0 w-[6px] cursor-grab active:cursor-grabbing" style={{ borderLeft: `2px solid ${borderColor}`, boxShadow: '0 0 8px rgba(34, 211, 238, 0.3)', pointerEvents: 'auto' }}
                  onMouseDown={(e) => startGuideDrag(e, idx)}
                />
                {/* Right border */}
                <div className="absolute top-0 bottom-0 right-0 w-[6px] cursor-grab active:cursor-grabbing" style={{ borderRight: `2px solid ${borderColor}`, boxShadow: '0 0 8px rgba(34, 211, 238, 0.3)', pointerEvents: 'auto' }}
                  onMouseDown={(e) => startGuideDrag(e, idx)}
                />
                {/* Audio Notes split divider — now rendered in separate always-visible overlay */}
              </div>
              );
            });
          })()}

          {/* Audio Notes split overlay — visible in all states (editing + presenting) */}
          {audioNotesMode && canvasSplitEnabled && tldrawCamera && editor && (() => {
            const pid = editor.getCurrentPageId() as string;
            const cam = tldrawCamera;
            const sidebarFrac = showSidebarRef.current ? 0.85 : 1;
            const sW = window.innerWidth * sidebarFrac - 6;
            const guidePageW = sceneLayout ? SCENE.width : sW / 0.75;
            const currentPageBorders = getGuideBordersForPage(pid);

            return currentPageBorders.map((guide, idx) => {
              const screenX = (guide.x + cam.x) * cam.z;
              const screenY = (guide.y + cam.y) * cam.z;
              const screenWPx = guidePageW * cam.z;
              const midPageX = guide.x + guidePageW / 2;

              // Get left-side text shapes for row lines
              const sids = [...editor.getPageShapeIds(pid as any)];
              const leftTexts = sids
                .map(id => editor.getShape(id as any) as any)
                .filter(s => s && s.type === 'text' && s.props?.autoSize === false && s.x < midPageX)
                .sort((a: any, b: any) => a.y - b.y);

              return (
                <div
                  key={`split-overlay-${idx}`}
                  className="absolute z-[6] pointer-events-none"
                  style={{ left: screenX, top: screenY, width: screenWPx, height: '100%' }}
                >
                  {/* Vertical center divider */}
                  <div className="absolute top-0 bottom-0" style={{ left: '50%', transform: 'translateX(-50%)', width: 2, background: 'rgba(139, 92, 246, 0.5)', boxShadow: '0 0 8px rgba(139, 92, 246, 0.4)' }} />
                  {/* Horizontal row lines */}
                  {leftTexts.map((shape: any, i: number) => {
                    const bounds = editor.getShapePageBounds(shape.id as any);
                    if (!bounds) return null;
                    const linePageY = bounds.y + bounds.h;
                    const lineScreenY = (linePageY - guide.y) * cam.z;
                    return (
                      <div
                        key={`split-row-${i}`}
                        className="absolute left-0 right-0"
                        style={{ top: lineScreenY, height: 1, background: 'rgba(239, 68, 68, 0.7)', boxShadow: '0 0 6px rgba(239, 68, 68, 0.4)' }}
                      />
                    );
                  })}
                </div>
              );
            });
          })()}
        </div>

        {editor && tldrawCamera && selectableTimelineStrokes.length > 0 && (
          <TimelineStrokeTargets editor={editor} camera={tldrawCamera} regions={selectableTimelineStrokes} onSelect={revealStrokeInTimeline} />
        )}

        {!isLocked && !audioSyncDocked && (
          <DraggableWidget defaultPosition={{ x: 0, y: 0 }} zIndex={TIMELINE_LAYER} anchorBottom className={timelineTemporarilyHidden || !timelinePanelOpen ? 'hidden' : undefined}>
            <div className="overflow-hidden shadow-2xl border border-[#191C20]" style={{ width: sceneLayout ? SCENE.width * stageScale : showSidebar ? '85vw' : '100vw' }}>
              {showLaserTimeline ? (
                <LaserSyncTimeline
                  strokes={laserStrokes}
                  onStrokesChange={(s) => { setLaserStrokes(s); markDirty(); }}
                  timings={laserTimings}
                  onTimingsChange={(t) => { setLaserTimings(t); markDirty(); }}
                  editor={editor}
                  currentPageId={(editor?.getCurrentPageId() as string) || 'page:page'}
                  currentCameraGroupIdx={isLocked ? getCameraGroupIdx(currentStep, animationSteps) : -1}
                  prevPageLastStrokeTime={(() => {
                    const curPageId = (editor?.getCurrentPageId() as string) || 'page:page';
                    const pages = editor?.getPages() || [];
                    const pageIds = pages.map(p => p.id as string);
                    const curPageIdx = pageIds.indexOf(curPageId);
                    if (curPageIdx <= 0) return 0; // first page defaults to 0
                    // Find the max timing from all previous pages' strokes
                    let maxTime = 0;
                    for (let pi = 0; pi < curPageIdx; pi++) {
                      const pid = pageIds[pi];
                      const pageStrokes = laserStrokes[pid] || [];
                      for (const s of pageStrokes) {
                        const t = laserTimings[s.id];
                        if (typeof t === 'number' && t > maxTime) maxTime = t;
                      }
                    }
                    return maxTime > 0 ? maxTime + 1 : 0; // +1 sec gap
                  })()}
                  audioSource={narrationSource}
                  onPauseNarration={pauseEditingNarration}
                  onPlaybackError={reportNarrationError}
                  onAudioFileChange={handleGlobalAudioFileChange}
                  isPlaying={globalAudioPlaying}
                  onPlayPause={handleGlobalAudioPlayPause}
                  currentTime={globalAudioCurrentTime}
                  duration={globalAudioDuration}
                  onSeek={handleGlobalAudioSeek}
                />
              ) : showGlobalTimeline ? audioSyncTimeline : mainTimelineOpen ? (
                <TimelineBar
                  queuedRegionStepIds={queuedRegionStepIds}
                  strokeStepIds={strokeStepIds}
                  onDeleteStroke={deleteTimelineStroke}
                  steps={animationSteps}
                  onStepsChange={handleStepsChange}
                  onMoveCard={handleMoveTimelineCard}
                  onDeleteRfElements={handleDeleteRfElements}
                  editor={editor}
                  isLocked={isLocked}
                  diagramData={diagramData}
                  selectedShapeIds={selectedShapeIds}
                  highlightedStepId={highlightedStepId}
                  strokeRevealRequest={strokeRevealRequest?.timeline === 'main' ? strokeRevealRequest : null}
                  onStepHighlight={id => { setStrokeRevealRequest(null); setHighlightedStepId(id); }}
                  onRegionsRepoint={handleRegionsRepoint}
                  onFullyCollapsedChange={collapsed => setMainTimeline(collapsed ? 'collapsed' : 'open')}
                  roughMode={roughMode}
                  helperShapeIds={helperShapeIds}
                  onHelperToggle={(shapeId) => {
                    setHelperShapeIds(prev => {
                      const next = new Set(prev);
                      if (next.has(shapeId)) next.delete(shapeId);
                      else next.add(shapeId);
                      return next;
                    });
                    markDirty();
                  }}
                  onPlayAudioAt={(time) => {
                    const audio = globalAudioRef.current;
                    if (!audio) return;
                    audio.currentTime = time;
                    void audio.play().catch(reportNarrationError);
                  }}
                  onStopAudio={() => {
                    const audio = globalAudioRef.current;
                    if (audio) audio.pause();
                  }}
                />
              ) : null}
            </div>
          </DraggableWidget>
        )}
        </div>
        </div>

        {/* Sidebar (right 15%) — hidden when showSidebar is false */}
        {!sceneLayout && showSidebar && (
        <div className={`sub-topic-sidebar ${sceneLayout ? '' : 'w-[15%] min-w-[180px]'} border-l border-white/[0.10] flex flex-col overflow-hidden flex-shrink-0`}
          style={{ background: '#0B0D0F' }}>
          <div style={{ height: '100%', minHeight: 0 }}>
          {(sceneLayout || showSidebar) ? (
            isLocked ? (
              // Locked: always show Sub-topics
              <SubTopicTracker
                labels={subTopicLabels}
                onLabelsChange={handleLabelsChange}
                steps={animationSteps}
                isLocked={isLocked}
                currentStep={currentStep}
                editor={editor}
                sidebar
                scene={sceneLayout}
                sidebarTitle={sidebarTitle}
                onSidebarTitleChange={(v) => { setSidebarTitle(v); markDirty(); }}
                collapsed={false}
                pageGlow={pageGlow}
                excludedPages={excludedPages}
              />
            ) : sidebarCollapsed ? (
              // Unlocked + collapsed: show Pages panel
              pagesPanel
            ) : (
              // Unlocked + expanded: show Sub-topics
              <SubTopicTracker
                labels={subTopicLabels}
                onLabelsChange={handleLabelsChange}
                steps={animationSteps}
                isLocked={isLocked}
                currentStep={currentStep}
                editor={editor}
                sidebar
                scene={sceneLayout}
                sidebarTitle={sidebarTitle}
                onSidebarTitleChange={(v) => { setSidebarTitle(v); markDirty(); }}
                collapsed={sidebarCollapsed}
                onCollapsedChange={setSidebarCollapsed}
                pageGlow={pageGlow}
                excludedPages={excludedPages}
              />
            )
          ) : null}
          </div>
        </div>
        )}
      </div>
      </div>

      {audioSyncDocked && (
        <section aria-label="Audio Sync timeline" className="min-w-0 shrink-0 overflow-hidden border-t border-[#191C20]">
          {audioSyncTimeline}
        </section>
      )}

      </>
      )}
    </div>
  );
}

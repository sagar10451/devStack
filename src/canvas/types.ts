/**
 * Canvas lesson data types.
 */

export type AnimationType =
  | 'none'
  | 'appear'
  | 'fadeIn'
  | 'fadeOut'
  | 'flyInLeft'
  | 'flyInRight'
  | 'flyInTop'
  | 'flyInBottom'
  | 'zoomIn'
  | 'zoomOut'
  | 'pop'
  | 'pulse'
  | 'bounce'
  | 'typewriter'
  | 'drawLine'
  | 'slideInLeft'
  | 'slideInRight'
  | 'slideInTop'
  | 'slideInBottom'
  | 'idleFloat'
  | 'idleShake'
  | 'idlePulse'
  | 'idleBounce'
  | 'idleBreathe'
  | 'idleWiggle'
  | 'idleSway'
  | 'revealLeft'
  | 'revealRight'
  | 'revealTop'
  | 'revealBottom'
  | 'revealCenter';

export type IdleAnimation =
  | 'none'
  | 'float'
  | 'shake'
  | 'pulse'
  | 'bounce'
  | 'breathe'
  | 'wiggle'
  | 'sway';

/**
 * Per-shape animation config (stored by shape ID).
 */
export interface ShapeAnimationConfig {
  entrance: AnimationType;
  idle: IdleAnimation;
}

export type StepAction = 'enter' | 'exit' | 'blink' | 'move' | 'teleport' | 'swap' | 'none' | 'topicRollCall' | 'topicGlowOne' | 'logoGlow';

export interface AnimationStep {
  /** Show this card's content when its page opens. */
  preload?: true;
  /** Frame-based intro effect, shared by presentation and video export. */
  introEffect?: 'electricity' | 'chapter';
  id: string;
  /** IDs of tldraw shapes or React Flow elements involved in this step */
  shapeIds: string[];
  /** Animation type for this step */
  animation: AnimationType;
  /** Duration in milliseconds */
  duration: number;
  /** Label shown in the panel */
  label: string;
  /** Action type — defaults to 'enter' for backward compatibility */
  action?: StepAction;
  /** tldraw page ID this step belongs to (e.g. 'page:page1') */
  pageId?: string;
  /** Target position for move/teleport actions */
  targetPosition?: { x: number; y: number };
  /** Original position to restore when rewinding move/teleport */
  originalPosition?: { x: number; y: number };
  /** Shape IDs to exit (for swap action) */
  exitShapeIds?: string[];
  /** Captured camera position — optional for any step. If set, camera animates to this view when step plays. */
  cameraPosition?: { x: number; y: number; z: number };
  /** Optional audio clip to play when this step is reached */
  audio?: {
    /** Base64-encoded audio data (memory only — not saved to localStorage) */
    data: string;
    /** Original file name for re-upload reference */
    fileName: string;
    /** Start playback from this second */
    startTime: number;
    /** Stop playback at this second */
    endTime: number;
    /** Loop between startTime and endTime until next step */
    loop: boolean;
    /** Volume 0-1 */
    volume: number;
  };
  /** Pin this shape as a fixed title overlay during presentation */
  pinAsTitle?: boolean;
  /** Page range for pinned title: 'all' | 'current' | { from: number; to: number } (1-based page indices) */
  titlePageRange?: 'all' | 'current' | { from: number; to: number };
  /** Pin this shape as a fixed subtitle overlay during presentation (current page only) */
  pinAsSubtitle?: boolean;
  /** Audio start time in seconds — when this camera group should activate during rough mode audio auto-play.
   *  Only meaningful on steps that have a cameraPosition (camera lock). */
  audioStartTime?: number;
  /** Target topic label ID for topicGlowOne action */
  topicGlowTargetId?: string;
}

/**
 * Persisted React Flow diagram data — saved alongside the tldraw snapshot.
 */
export interface DiagramData {
  nodes: unknown[];
  edges: unknown[];
  edgeType: string;
  pathType: string;
  arrowType: string;
  color: string;
}

/**
 * A sub-topic is a label + a range of pages.
 * Progress advances when all steps of a page complete.
 * Backward compatible: startStep/endStep kept for migration but startPage/endPage are preferred.
 */
export interface SubTopicLabel {
  id: string;
  title: string;
  /** @deprecated Use startPage instead */
  startStep: number;
  /** @deprecated Use endPage instead */
  endStep: number;
  /** Index of first page (0-based) in the page order */
  startPage?: number;
  /** Index of last page (0-based, inclusive) in the page order */
  endPage?: number;
}

export interface LessonCanvasData {
  /** Version for future migration */
  version: 2;
  /** Metadata */
  meta: {
    topicSlug: string;
    subtopicSlug: string;
    title: string;
    createdAt: string;
    updatedAt: string;
  };
  /** tldraw document snapshot (serialized) */
  snapshot: unknown;
  /** Full-frame 16:9 canvas, scaled to a 1920 × 1080 video. */
  sceneLayout?: boolean;
  /** Saved camera position (scene zoom is independent of preview size). */
  camera?: { x: number; y: number; z: number };
  /** Page to return to when leaving playback. */
  editingPageId?: string;
  /** Flat ordered animation steps */
  animationSteps: AnimationStep[];
  /** Sub-topic labels with step ranges (progress tracker) */
  subTopicLabels: SubTopicLabel[];
  /** Selected sidebar panel title */
  sidebarTitle?: string;
  /** Per-shape animation config */
  shapeAnimations: Record<string, ShapeAnimationConfig>;
  /** React Flow diagram data (nodes, edges, toolbar settings) */
  diagramData?: DiagramData;
  /** Per-page topic texts (keyed by pageId) */
  pageTopics?: Record<string, string>;
  /** Per-page subtitle texts (keyed by pageId) */
  pageSubtitles?: Record<string, string>;
  /** Per-page topic text colors */
  pageTopicColors?: Record<string, string>;
  /** Per-page subtitle text colors */
  pageSubtitleColors?: Record<string, string>;
  /** Per-page topic border colors */
  pageTopicBorderColors?: Record<string, string>;
  /** Per-page subtitle border colors */
  pageSubtitleBorderColors?: Record<string, string>;
  /** Per-page topic reveal animation */
  pageTopicAnimations?: Record<string, string>;
  /** Per-page subtitle reveal animation */
  pageSubtitleAnimations?: Record<string, string>;
  /** Per-page topic mode: 'preload' (visible on page load) or 'animate' (needs step) */
  pageTopicModes?: Record<string, 'preload' | 'animate'>;
  /** Per-page subtitle mode: 'preload' or 'animate' */
  pageSubtitleModes?: Record<string, 'preload' | 'animate'>;
  /** Per-page topic visibility (page IDs where topic is shown) */
  pageTopicVisible?: string[];
  /** Per-page subtitle visibility (page IDs where subtitle is shown) */
  pageSubtitleVisible?: string[];
  /** Black & white theme mode */
  bwMode?: boolean;
  /** Per-page guide border positions */
  guideBordersMap?: Record<string, { x: number; y: number }[]>;
  /** Number of guides on each page. */
  guideCountMap?: Record<string, number>;
  /** Explicitly selected scene guide index on each page (zero-based). */
  activeGuideMap?: Record<string, number>;
  /** Number of guide borders (shared across pages) */
  guideCount?: number;
  /** Custom guide height in page coordinates */
  guideCustomH?: number;
  /** Legacy single-page guide borders (migration) */
  guideBorders?: { x: number; y: number }[];
  /** Per-image glow colors (keyed by shapeId) */
  imageGlowColors?: Record<string, string>;
  /** Rough/Main mode */
  roughMode?: boolean;
  /** Canvas mode: 'main' | 'rough' | 'reveal' */
  canvasMode?: 'main' | 'rough' | 'reveal';
  /** Shape IDs marked as helper (visible only in Rough mode) */
  helperShapeIds?: string[];
  /** Pages excluded from animation flow */
  excludedPages?: string[];
  /** Whether to include the branded opening in the lesson sequence. Defaults to false. */
  includeIntro?: boolean;
  /** Global audio file name (stored on disk at /data/audio/{siteId}/{topic}/{subtopic}.mp3) */
  globalAudioFile?: string;
  /** Global audio durations — stepId → seconds (how long this step lasts before next fires) */
  globalAudioDurations?: Record<string, number>;
  /** Silent hold after narration ends, in seconds. */
  audioSyncGap?: number;
  /** @deprecated — old timestamp format, migrated to durations */
  globalAudioTimestamps?: Record<string, number>;
  /** Laser strokes per page — recorded during rough mode presenting */
  laserStrokes?: Record<string, LaserStroke[]>;
  /** Laser sync timings — strokeId → startTime in seconds */
  laserTimings?: Record<string, number>;
  /** Whether the sidebar (sub-topics/progress) is visible */
  showSidebar?: boolean;
  /** Whether the canvas splitter is enabled (Audio Notes only) */
  canvasSplitEnabled?: boolean;
  /** Highlight regions drawn on images (Highlight mode) */
  highlightRegions?: HighlightRegion[];
  /** Pointer arrows placed on canvas */
  pointerArrows?: PointerArrow[];
}

/** A brush centreline and its radii, normalized to the target image. */
export interface BrushStroke {
  points: { x: number; y: number }[];
  radiusX: number;
  radiusY: number;
}

/** A single highlight region drawn on an image shape */
export interface HighlightRegion {
  id: string;
  /** tldraw shape ID of the image this highlight belongs to */
  imageShapeId: string;
  /** Position relative to the image shape (0-1 normalized) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Color of the highlight overlay */
  color: string;
  /** Associated animation step ID */
  stepId: string;
  /** Page ID */
  pageId: string;
  /** Color overlay, B&W reveal mask, or a temporary outline glow. */
  type?: 'highlight' | 'mask' | 'glow';
  /** Freehand path points (normalized 0-1 relative to the image). */
  path?: { x: number; y: number }[];
  brush?: BrushStroke;
  /** The region stays pending until its timeline step is queued. */
  requiresQueue?: true;
  /** Reveal animation type: 'fade' (default) or 'swipe' (left-to-right wipe) */
  revealType?: 'fade' | 'swipe';
  /** Render a swipe mask in pure grayscale. Omitted for frosted swipe masks. */
  noBlur?: boolean;
  /** Override the sound default for an editable stroke. */
  soundEnabled?: boolean;
  /** Show a Brush Highlight in full when its step starts. */
  noSwipe?: boolean;
  /** Shape style: 'rect' (default sharp rectangle) or 'cloud' (organic bumpy blob) */
  shape?: 'rect' | 'cloud';
}

/** A pointer arrow placed on the canvas */
export interface PointerArrow {
  id: string;
  /** Page-space X position */
  x: number;
  /** Page-space Y position */
  y: number;
  /** Rotation in degrees (0-360) */
  rotation: number;
  /** Associated animation step ID */
  stepId: string;
  /** Page ID */
  pageId: string;
  /** Whether arrow stays visible after its step */
  keepVisible: boolean;
  /** Seconds to keep visible (0 = forever), only used if keepVisible=true */
  keepDuration: number;
}

/** A single recorded laser stroke */
export interface LaserStroke {
  id: string;
  /** Path points in tldraw page coordinates, with relative timestamp (ms from stroke start) */
  path: { x: number; y: number; t: number }[];
  /** Camera group index this stroke was drawn on (derived from which guide box was active) */
  cameraGroupIdx?: number;
}

/**
 * Public markdown data — stores markdown content for the public view.
 * Rendered as a beautiful document page on production.
 */
export interface PublicCanvasData {
  version: 2;
  meta: {
    topicSlug: string;
    subtopicSlug: string;
    title: string;
    exportedAt: string;
  };
  /** Raw markdown content */
  content: string;
}

/**
 * GlobalAudioTimeline — Audio Sync timeline.
 * Shows virtual topic/subtitle cards + element cards for ALL pages in order.
 * Each card has a duration (how long before next step fires).
 * Topic/subtitle cards: 3s default if animate mode, 0s if preload.
 */

import PanelScrollArea from './PanelScrollArea';
import { useCallback, useRef, useState, useMemo, useEffect } from 'react';
import { Play, Pause, Upload, Trash2, ChevronDown, Minus, Plus } from 'lucide-react';
import type { AnimationStep } from './types';
import type { Editor } from 'tldraw';
import type { DiagramData } from './diagram/diagramTypes';
import { getShapeIcon } from './TimelineBar';
import { TIMELINE_CARD_WIDTH, TIMELINE_SEPARATOR_WIDTH, TIMELINE_TRACK_PADDING, useTimelineWindow, type TimelineRevealRequest } from './useTimelineWindow';
import { isOverlayStep } from './stepVisibility';
import { AUDIO_SYNC_GAPS, AUTO_GAP, DEFAULT_DURATION, SYNC_TIME_STEP } from './audioTimingUtils';
import { INTRO_CHAPTER_LABEL } from './intro/playback';
import { getAudioSyncPageLabel } from './audioSyncCanvas';
import { TimelineCardMoveButton, TimelineCardMoveMenu } from './TimelineCardMove';
import { isMainTimelineCard, type TimelineCardDestination } from './timelineCardOrder';

const noPages: ReturnType<Editor['getPages']> = [];
const PAGE_COLORS_HEX = [
  '#3b82f6', '#10b981', '#8b5cf6', '#f59e0b', '#f43f5e', '#06b6d4', '#f97316', '#6366f1',
];


// A unified step: either a virtual topic/subtitle or a real element step
type UnifiedStep = {
  id: string;
  type: 'topic' | 'subtitle' | 'element';
  pageId: string;
  label: string;
  step?: AnimationStep;
  move?: { position: number; count: number };
  isPreloaded: boolean;
};

interface GlobalAudioTimelineProps {
  steps: AnimationStep[];
  onMoveCard: (id: string, destination: TimelineCardDestination) => void;
  strokeStepIds: ReadonlySet<string>;
  onDeleteStroke: (id: string) => boolean;
  hiddenShapeIds?: ReadonlySet<string>;
  audioDurations: Record<string, number>;
  onDurationsChange: (durations: Record<string, number>) => void;
  gap: number;
  onGapChange: (seconds: number) => void;
  audioFileUrl: string | null;
  onAudioFileChange: (file: File | null) => void;
  isPlaying: boolean;
  onPlayPause: () => void;
  currentTime: number;
  duration: number;
  onSeek: (time: number) => void;
  editor: Editor | null;
  includeIntro: boolean;
  diagramData?: DiagramData;
  selectedShapeIds: string[];
  selectedCardId: string | null;
  strokeRevealRequest?: TimelineRevealRequest | null;
  onSelectCard: (id: string) => void;
  targetPage?: { name: string; current: string | undefined; goTo: () => void };
  docked?: boolean;
  pageTopicVisible: Set<string>;
  pageSubtitleVisible: Set<string>;
  pageTopics: Record<string, string>;
  pageSubtitles: Record<string, string>;
  pageTopicModes: Record<string, string>;
  pageSubtitleModes: Record<string, string>;
}

function formatMMSSss(totalSeconds: number): string {
  if (totalSeconds < 0 || isNaN(totalSeconds)) return '00:00:00';
  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60);
  const sub = Math.round((totalSeconds % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}:${String(sub).padStart(2, '0')}`;
}

function formatShort(seconds: number): string {
  const centiseconds = Math.round(Math.max(0, seconds) * 100);
  const m = Math.floor(centiseconds / 6000);
  const s = Math.floor(centiseconds / 100) % 60;
  const fraction = centiseconds % 100;
  return `${m}:${String(s).padStart(2, '0')}.${String(fraction).padStart(2, '0')}`;
}

export default function GlobalAudioTimeline({
  steps,
  onMoveCard,
  strokeStepIds,
  onDeleteStroke,
  hiddenShapeIds,
  audioDurations,
  onDurationsChange,
  gap,
  onGapChange,
  audioFileUrl,
  onAudioFileChange,
  isPlaying,
  onPlayPause,
  currentTime,
  duration,
  onSeek: _onSeek,
  editor,
  includeIntro,
  diagramData,
  selectedShapeIds,
  selectedCardId,
  strokeRevealRequest,
  onSelectCard,
  targetPage,
  docked,
  pageTopicVisible,
  pageSubtitleVisible,
  pageTopics,
  pageSubtitles,
  pageTopicModes,
  pageSubtitleModes,
}: GlobalAudioTimelineProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [minimized, setMinimized] = useState(false);
  const [hoveredStepId, setHoveredStepId] = useState<string | null>(null);
  const [moveMenuStepId, setMoveMenuStepId] = useState<string | null>(null);

  const editorPages = editor?.getPages() ?? noPages;
  const pages = useMemo(() => includeIntro ? editorPages : editorPages.filter(page => !page.meta.introPage), [editorPages, includeIntro]);
  const pageIds = useMemo(() => pages.map(p => p.id as string), [pages]);

  // ─── Build unified step list ────────────────────────────────────────────
  const unifiedSteps = useMemo((): UnifiedStep[] => {
    const result: UnifiedStep[] = [];
    const stepsByPage = new Map<string, AnimationStep[]>();
    const introPages = new Set<string>();
    for (const step of steps) {
      const pid = step.pageId || 'page:page';
      if (step.introEffect) introPages.add(pid);
      if (!stepsByPage.has(pid)) stepsByPage.set(pid, []);
      stepsByPage.get(pid)!.push(step);
    }

    const firstContentPage = pageIds.find(id => !introPages.has(id));
    for (let pi = 0; pi < pageIds.length; pi++) {
      const pid = pageIds[pi];

      // Topic (page 1 only)
      if (pid === firstContentPage && pageTopicVisible.has(pid)) {
        result.push({
          id: `__topic__${pid}`,
          type: 'topic',
          pageId: pid,
          label: pageTopics[pid] || 'Topic',
          isPreloaded: (pageTopicModes[pid] || 'preload') === 'preload',
        });
      }

      // Subtitle (every page)
      if (pageSubtitleVisible.has(pid)) {
        result.push({
          id: `__subtitle__${pid}`,
          type: 'subtitle',
          pageId: pid,
          label: pageSubtitles[pid] || 'Subtopic',
          isPreloaded: (pageSubtitleModes[pid] || 'preload') === 'preload',
        });
      }

      // Element steps
      const pageSteps = stepsByPage.get(pid) || [];
      const moveCount = pageSteps.filter(step => isMainTimelineCard(step, hiddenShapeIds)).length;
      let movePosition = 0;
      for (const step of pageSteps) {
        result.push({
          id: step.id,
          type: 'element',
          pageId: pid,
          label: step.label,
          step,
          move: isMainTimelineCard(step, hiddenShapeIds) ? { position: ++movePosition, count: moveCount } : undefined,
          isPreloaded: step.animation === 'none' && (step.action || 'enter') === 'enter',
        });
      }
    }
    return result;
  }, [steps, hiddenShapeIds, pageIds, pageTopicVisible, pageSubtitleVisible, pageTopics, pageSubtitles, pageTopicModes, pageSubtitleModes]);
  const offsets = useMemo(() => {
    const positions = [0];
    unifiedSteps.forEach((step, index) => {
      const separator = index > 0 && unifiedSteps[index - 1].pageId !== step.pageId;
      positions.push(positions[index] + TIMELINE_CARD_WIDTH + (separator ? TIMELINE_SEPARATOR_WIDTH : 0));
    });
    return positions;
  }, [unifiedSteps]);
  const revealIndex = strokeRevealRequest ? unifiedSteps.findIndex(step => step.id === strokeRevealRequest.stepId) : -1;
  const track = useTimelineWindow(offsets, minimized, revealIndex, strokeRevealRequest);

  useEffect(() => {
    if (strokeRevealRequest) setMinimized(false);
  }, [strokeRevealRequest]);

  // ─── Compute start times (with 500ms gap between cards) ──────────────────
  const startTimesMap = useMemo(() => {
    const map = new Map<string, number>();
    let cum = 0;
    for (let i = 0; i < unifiedSteps.length; i++) {
      const us = unifiedSteps[i];
      if (i === 0) {
        cum = audioDurations[`__start_${us.id}`] ?? 0;
      }
      const isMerged = i > 0 && audioDurations[`__merge_${us.id}`] === 1;
      if (isMerged) {
        // Merged card starts at same time as previous card
        map.set(us.id, map.get(unifiedSteps[i - 1].id) ?? cum);
      } else {
        map.set(us.id, cum);
      }
      if (!isMerged) {
        const defaultDur = us.isPreloaded ? 0 : DEFAULT_DURATION;
        const dur = audioDurations[us.id] ?? defaultDur;
        cum += dur + (dur > 0 ? AUTO_GAP : 0);
      }
    }
    return map;
  }, [unifiedSteps, audioDurations]);

  // ─── Duration helpers ───────────────────────────────────────────────────
  const getDuration = useCallback((id: string, isPreloaded: boolean) => {
    return audioDurations[id] ?? (isPreloaded ? 0 : DEFAULT_DURATION);
  }, [audioDurations]);

  const adjustStartOffset = useCallback((id: string, delta: number) => {
    const key = `__start_${id}`;
    const current = audioDurations[key] ?? 0;
    onDurationsChange({ ...audioDurations, [key]: Math.max(0, Math.round((current + delta) * 1000) / 1000) });
  }, [audioDurations, onDurationsChange]);

  // Adjust a card's start time — cascades backward to adjust previous non-merged card's duration
  const adjustCardStart = useCallback((id: string, delta: number, idx: number) => {
    if (idx === 0) {
      // First card: just adjust its start offset
      adjustStartOffset(id, delta);
      return;
    }
    // Find the previous non-merged card
    let prevIdx = idx - 1;
    while (prevIdx > 0 && audioDurations[`__merge_${unifiedSteps[prevIdx].id}`] === 1) {
      prevIdx--;
    }
    const prevUs = unifiedSteps[prevIdx];
    if (!prevUs) return;
    if (prevIdx === 0 && audioDurations[`__merge_${prevUs.id}`] === 1) {
      // All previous cards are merged — adjust first card's start offset
      adjustStartOffset(unifiedSteps[0].id, delta);
      return;
    }
    const prevDur = audioDurations[prevUs.id] ?? (prevUs.isPreloaded ? 0 : DEFAULT_DURATION);
    const newPrevDur = Math.max(0, Math.round((prevDur + delta) * 1000) / 1000);
    onDurationsChange({ ...audioDurations, [prevUs.id]: newPrevDur });
  }, [audioDurations, onDurationsChange, unifiedSteps, adjustStartOffset]);

  // Adjust a card's end (duration) — cascades forward to adjust next card's start
  const adjustCardEnd = useCallback((id: string, delta: number, isPreloaded: boolean) => {
    const current = audioDurations[id] ?? (isPreloaded ? 0 : DEFAULT_DURATION);
    const newDur = Math.max(0, Math.round((current + delta) * 1000) / 1000);
    onDurationsChange({ ...audioDurations, [id]: newDur });
  }, [audioDurations, onDurationsChange]);

  // Toggle merge — card plays simultaneously with previous card
  const toggleMerge = useCallback((id: string) => {
    const key = `__merge_${id}`;
    const current = audioDurations[key] === 1 ? 0 : 1;
    onDurationsChange({ ...audioDurations, [key]: current });
  }, [audioDurations, onDurationsChange]);

  // ─── Reset ──────────────────────────────────────────────────────────────
  const resetDefaults = useCallback(() => {
    const newDur: Record<string, number> = {};
    for (const us of unifiedSteps) {
      newDur[us.id] = us.isPreloaded ? 0 : DEFAULT_DURATION;
    }
    onDurationsChange(newDur);
  }, [unifiedSteps, onDurationsChange]);

  const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onAudioFileChange(file);
    e.target.value = '';
  }, [onAudioFileChange]);

  // ─── Per-card audio preview (independent of global audio) ───────────────
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewEndTimeRef = useRef<number>(0);
  const [previewingStepId, setPreviewingStepId] = useState<string | null>(null);

  // Create persistent preview audio element once when audioFileUrl is available
  // Use Blob URL for reliable seeking (range request issues with dev server)
  const previewBlobUrlRef = useRef<string | null>(null);
  useEffect(() => {
    if (!audioFileUrl) { previewBlobUrlRef.current = null; previewAudioRef.current = null; return; }
    let cancelled = false;
    fetch(audioFileUrl)
      .then(r => r.blob())
      .then(blob => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        previewBlobUrlRef.current = url;
        const audio = new Audio(url);
        audio.preload = 'auto';
        previewAudioRef.current = audio;

        const handleTimeUpdate = () => {
          if (previewEndTimeRef.current > 0 && audio.currentTime >= previewEndTimeRef.current) {
            audio.pause();
            previewEndTimeRef.current = 0;
            setPreviewingStepId(null);
          }
        };
        audio.addEventListener('timeupdate', handleTimeUpdate);
        audio.addEventListener('ended', () => { previewEndTimeRef.current = 0; setPreviewingStepId(null); });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = '';
        previewAudioRef.current = null;
      }
      if (previewBlobUrlRef.current) URL.revokeObjectURL(previewBlobUrlRef.current);
      previewBlobUrlRef.current = null;
      previewAudioRef.current = null;
    };
  }, [audioFileUrl]);

  const stopPreview = useCallback(() => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
    }
    previewEndTimeRef.current = 0;
    setPreviewingStepId(null);
  }, []);

  const playCardPreview = useCallback((id: string) => {
    const audio = previewAudioRef.current;
    if (!audio || !audioFileUrl) return;

    const start = startTimesMap.get(id) ?? 0;
    const isPreloaded = unifiedSteps.find(s => s.id === id)?.isPreloaded ?? false;
    const dur = audioDurations[id] ?? (isPreloaded ? 0.5 : 3);

    audio.pause();
    audio.currentTime = start;
    previewEndTimeRef.current = start + dur;
    setPreviewingStepId(id);
    audio.play().catch(() => {});
  }, [audioFileUrl, startTimesMap, audioDurations, unifiedSteps]);

  return (
    <div className="flex-shrink-0 bg-[#0a0a14] border-t border-[#1a1a2e]">
      {/* ─── Header ─────────────────────────────────────────────────────── */}
      <div data-drag-handle={docked ? undefined : true} className={`flex items-center justify-between px-3 py-1.5 border-b border-[#1a1a2e] ${docked ? '' : 'cursor-grab active:cursor-grabbing'}`}>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-orange-400/80 uppercase tracking-wider font-bold">Audio Sync</span>
          <span className="text-[10px] text-slate-600">{unifiedSteps.length} items · {pages.length} pages</span>
          {duration > 0 && <span className="text-[10px] text-slate-600">· {formatShort(duration)}</span>}
        </div>
        <div className="flex items-center gap-1.5">
          <label onMouseDown={event => event.stopPropagation()} className="flex shrink-0 items-center gap-1 rounded border border-[#2a2a4e] px-1.5 py-0.5 text-[10px] text-slate-300">
            Gap
            <select value={gap} onChange={event => onGapChange(Number(event.target.value))}
              title="Silent hold after narration ends"
              className="rounded bg-[#10101c] px-1 py-0.5 text-slate-200">
              {AUDIO_SYNC_GAPS.map(seconds => (
                <option key={seconds} value={seconds}>{seconds === 0 ? 'Off' : `${seconds} sec`}</option>
              ))}
            </select>
          </label>
          {!audioFileUrl ? (
            <button onClick={() => fileInputRef.current?.click()} className="flex items-center gap-1 text-[9px] text-blue-400 hover:text-blue-300 px-2 py-0.5 rounded border border-blue-500/20 hover:bg-blue-500/10">
              <Upload className="w-3 h-3" /> Upload Audio
            </button>
          ) : (
            <>
              <button
                onClick={() => { onPlayPause(); }}
                className={`flex items-center gap-1 text-[9px] px-2 py-0.5 rounded border transition-all ${isPlaying ? 'text-blue-300 border-blue-500/30 bg-blue-500/10' : 'text-slate-400 border-[#2a2a4e] hover:text-blue-300 hover:border-blue-500/30'}`}
              >
                {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              </button>
              <span className="text-[10px] text-slate-400 font-mono">{formatMMSSss(currentTime)}</span>
              <button onClick={resetDefaults} className="text-[9px] text-slate-500 hover:text-blue-400 px-1.5 py-0.5 rounded border border-[#2a2a4e] hover:border-blue-500/30 transition-colors">Reset</button>
              <button onClick={() => onAudioFileChange(null)} className="text-slate-600 hover:text-red-400 transition-colors" title="Remove audio"><Trash2 className="w-3 h-3" /></button>
            </>
          )}
          <button onClick={() => { setMinimized(m => !m); setMoveMenuStepId(null); }} className="p-0.5 rounded hover:bg-[#12121f] text-slate-500 hover:text-blue-300">
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${minimized ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>
      {targetPage && (
        <div className="flex items-center gap-2 border-b border-[#1a1a2e] px-3 py-1.5 text-xs text-slate-200">
          <span role="status">This element is on {targetPage.name}.{targetPage.current && ` Viewing ${targetPage.current}.`}</span>
          <button type="button" onClick={targetPage.goTo} className="rounded border border-cyan-400/40 px-2 py-0.5 text-cyan-200 hover:bg-cyan-400/10">
            Go to {targetPage.name}
          </button>
        </div>
      )}

      {/* ─── Cards track ────────────────────────────────────────────────── */}
      {!minimized && (
        <PanelScrollArea horizontal label="Scroll Audio Sync" viewportRef={track.ref} onScroll={track.updateWindow} className="flex items-stretch gap-0 py-3 overflow-x-auto" style={{ minHeight: 140, overscrollBehavior: 'contain', overflowAnchor: 'none', paddingInline: TIMELINE_TRACK_PADDING }}>
          {unifiedSteps.length === 0 ? (
            <div className="flex-1 flex items-center justify-center">
              <p className="text-[11px] text-slate-600">No steps or topics/subtitles</p>
            </div>
          ) : (
            <>
              <div aria-hidden className="shrink-0" style={{ width: track.before }} />
              {unifiedSteps.slice(track.start, track.end).map((us, index) => {
                const idx = track.start + index;
                const pid = us.pageId;
                const pageIdx = pageIds.indexOf(pid);
                const pageColor = PAGE_COLORS_HEX[Math.max(0, pageIdx) % PAGE_COLORS_HEX.length];
                const isHovered = hoveredStepId === us.id;
                const isSelectedCard = us.id === selectedCardId;
                const isMoveMenuOpen = us.id === moveMenuStepId;
                const isStroke = !!us.step && isOverlayStep(us.step) && strokeStepIds.has(us.id);
                const stepDuration = getDuration(us.id, us.isPreloaded);
                const stepStart = startTimesMap.get(us.id) ?? 0;
                const stepEnd = stepStart + stepDuration;
                const isActive = audioFileUrl && currentTime >= stepStart && currentTime < stepEnd && stepDuration > 0;
                const displayNum = idx + 1;
                const isMerged = idx > 0 && audioDurations[`__merge_${us.id}`] === 1;

                // Page separator
                const showSep = idx > 0 && unifiedSteps[idx - 1].pageId !== pid;

                // Card styling by type
                const isVirtual = us.type === 'topic' || us.type === 'subtitle';
                const virtualBorderColor = us.type === 'topic' ? 'border-rose-500/40' : 'border-teal-500/40';
                const virtualBgColor = us.type === 'topic' ? 'bg-rose-500/5' : 'bg-teal-500/5';
                const virtualTextColor = us.type === 'topic' ? 'text-rose-300' : 'text-teal-300';
                const virtualIcon = us.type === 'topic' ? '📌' : '📋';

                // For element cards
                let info = { icon: null as React.ReactNode, label: us.label };
                let extra = '';
                let isSelected = false;
                let isManualCard = false;
                if (us.step) {
                  if (us.step.introEffect === 'chapter') {
                    info = { icon: null, label: INTRO_CHAPTER_LABEL };
                  } else if (isOverlayStep(us.step)) {
                    info = { icon: null, label: us.step.label };
                  } else if (us.step.shapeIds.length > 0) {
                    info = getShapeIcon(editor, us.step.shapeIds[0], diagramData);
                  }
                  extra = us.step.shapeIds.length > 1 ? `+${us.step.shapeIds.length - 1}` : '';
                  isSelected = us.step.shapeIds.some(id => selectedShapeIds.includes(id));
                  const action = us.step.action || 'enter';
                  isManualCard = action === 'exit' || action === 'move' || action === 'teleport' || action === 'swap';
                }

                return (
                  <div key={us.id} className="flex items-stretch">
                    {showSep && (
                      <div className="flex-shrink-0 self-stretch rounded-full" style={{ width: TIMELINE_SEPARATOR_WIDTH - 12, marginInline: 6, backgroundColor: `${pageColor}40` }} />
                    )}
                    <div
                      data-audio-sync-card={us.id}
                      onClickCapture={event => {
                        if (event.target instanceof Element && event.target.closest('[data-delete-timeline-stroke]')) return;
                        onSelectCard(us.id);
                        if (moveMenuStepId && !isMoveMenuOpen) setMoveMenuStepId(null);
                      }}
                      onMouseEnter={() => setHoveredStepId(us.id)}
                      onMouseLeave={() => setHoveredStepId(null)}
                      style={{ width: TIMELINE_CARD_WIDTH - 8, marginInline: 4 }}
                      className={`flex-shrink-0 rounded-lg border flex flex-col overflow-hidden transition-all ${isSelectedCard ? 'ring-1 ring-inset ring-cyan-300/80' : ''} ${
                        isMerged
                          ? 'border-purple-400/50 bg-purple-500/8 shadow-[0_0_8px_rgba(168,85,247,0.1)]'
                          : isActive
                          ? 'border-blue-400/60 bg-gradient-to-b from-blue-500/12 to-blue-600/5 shadow-[0_0_12px_rgba(59,130,246,0.2)]'
                          : isHovered
                          ? 'border-blue-400/50 bg-[#14142a] shadow-[0_0_8px_rgba(59,130,246,0.1)]'
                          : isVirtual
                          ? `${virtualBorderColor} ${virtualBgColor}`
                          : isSelected
                          ? 'border-amber-400/50 bg-amber-500/8'
                          : isManualCard
                          ? 'border-orange-500/30 bg-orange-500/5'
                          : 'border-[#2a2a4e] bg-gradient-to-b from-[#16162a] to-[#0f0f1e] hover:border-blue-500/30 hover:bg-[#18183a]'
                      }`}
                    >
                      {/* Header */}
                      <button type="button" aria-pressed={isSelectedCard} className="flex w-full items-center gap-1.5 border-b border-white/[0.06] bg-gradient-to-r from-[#12122a] to-[#0d0d1a] px-2 py-1.5 text-left focus-visible:outline focus-visible:outline-inset focus-visible:outline-cyan-300">
                        <span className="text-[9px] font-bold text-blue-400/70">{String(displayNum).padStart(2, '0')}</span>
                        {us.isPreloaded && <span className="text-[7px] text-slate-600">⚡</span>}
                        {isMerged && <span className="text-[7px] text-purple-400">🔗</span>}
                        {isVirtual ? (
                          <>
                            <span className="text-[10px]">{virtualIcon}</span>
                            <span className={`text-[10px] font-medium truncate flex-1 ${virtualTextColor}`}>{us.label}</span>
                          </>
                        ) : (
                          <>
                            <span className="text-slate-400">{info.icon}</span>
                            <span className="text-[10px] font-medium text-slate-300 truncate flex-1">{info.label}</span>
                            {extra && <span className="text-[8px] text-slate-500">{extra}</span>}
                          </>
                        )}
                        {pageIds.length > 1 && (
                          <span className="text-[7px] font-bold px-1 rounded-full" style={{ backgroundColor: `${pageColor}20`, color: pageColor }}>
                            {getAudioSyncPageLabel(pages, pid) || `P${pageIdx + 1}`}
                          </span>
                        )}
                      </button>

                      {/* Play + Duration control */}
                      <div className="px-2 py-2 flex items-center gap-1.5">
                        {audioFileUrl && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              if (previewingStepId === us.id) {
                                stopPreview();
                              } else {
                                playCardPreview(us.id);
                              }
                            }}
                            className={`flex items-center justify-center w-6 h-6 rounded-full flex-shrink-0 transition-all ${
                              previewingStepId === us.id
                                ? 'bg-blue-500/20 text-blue-300 border border-blue-500/40'
                                : 'bg-[#0d0d18] text-slate-500 border border-[#2a2a4e] hover:text-blue-300 hover:border-blue-500/30'
                            }`}
                            title={previewingStepId === us.id ? 'Stop' : `Play from ${formatMMSSss(stepStart)}`}
                          >
                            {previewingStepId === us.id ? <Pause className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5 ml-0.5" />}
                          </button>
                        )}

                        {/* Start / Animate controls */}
                        <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                          {isMerged ? (
                            <>
                              <span className="text-[8px] text-purple-400/80 italic">🔗 Plays with previous</span>
                            </>
                          ) : (
                            <>
                          {/* Start time — all cards adjustable */}
                          <div className="flex items-center gap-1">
                            <span className="text-[7px] text-slate-600 w-7">Start</span>
                            <button type="button" aria-label="Decrease start by 250 ms" onClick={(e) => { e.stopPropagation(); adjustCardStart(us.id, -SYNC_TIME_STEP, idx); }} className="flex items-center justify-center w-4 h-4 rounded bg-[#0d0d18] text-slate-500 border border-[#2a2a4e] hover:text-blue-300 hover:border-blue-500/30 transition-all"><Minus className="w-2 h-2" /></button>
                            <span className="text-[8px] font-mono text-cyan-300 min-w-[40px] text-center">{formatShort(stepStart)}</span>
                            <button type="button" aria-label="Increase start by 250 ms" onClick={(e) => { e.stopPropagation(); adjustCardStart(us.id, SYNC_TIME_STEP, idx); }} className="flex items-center justify-center w-4 h-4 rounded bg-[#0d0d18] text-slate-500 border border-[#2a2a4e] hover:text-blue-300 hover:border-blue-500/30 transition-all"><Plus className="w-2 h-2" /></button>
                          </div>
                          {/* Animate end time */}
                          <div className="flex items-center gap-1">
                            <span className="text-[7px] text-slate-600 w-7">End</span>
                            <button type="button" aria-label="Decrease end by 250 ms" onClick={(e) => { e.stopPropagation(); adjustCardEnd(us.id, -SYNC_TIME_STEP, us.isPreloaded); }} className="flex items-center justify-center w-4 h-4 rounded bg-[#0d0d18] text-slate-500 border border-[#2a2a4e] hover:text-blue-300 hover:border-blue-500/30 transition-all"><Minus className="w-2 h-2" /></button>
                            <span className={`text-[8px] font-mono min-w-[40px] text-center ${stepDuration === 0 ? 'text-slate-600' : 'text-amber-300'}`}>{formatShort(stepStart + stepDuration)}</span>
                            <button type="button" aria-label="Increase end by 250 ms" onClick={(e) => { e.stopPropagation(); adjustCardEnd(us.id, SYNC_TIME_STEP, us.isPreloaded); }} className="flex items-center justify-center w-4 h-4 rounded bg-[#0d0d18] text-slate-500 border border-[#2a2a4e] hover:text-blue-300 hover:border-blue-500/30 transition-all"><Plus className="w-2 h-2" /></button>
                          </div>
                            </>
                          )}
                          {/* Merge checkbox — plays with previous card */}
                          {idx > 0 && (
                            <label className="flex items-center gap-1 mt-0.5 cursor-pointer" onClick={(e) => e.stopPropagation()}>
                              <input type="checkbox" checked={isMerged} onChange={() => toggleMerge(us.id)} className="w-2.5 h-2.5 accent-purple-500 cursor-pointer" />
                              <span className={`text-[7px] ${isMerged ? 'text-purple-400' : 'text-slate-600'}`}>Merge</span>
                            </label>
                          )}
                        </div>
                      </div>
                      {((us.move && us.move.count > 1) || isStroke) && (
                        <div className="mt-auto flex items-center border-t border-white/[0.06] px-2 py-1">
                          {us.move && us.move.count > 1 && (
                            <TimelineCardMoveButton position={us.move.position} open={isMoveMenuOpen}
                              onToggle={() => setMoveMenuStepId(isMoveMenuOpen ? null : us.id)} />
                          )}
                          {isStroke && (
                            <button type="button" data-delete-timeline-stroke aria-label="Delete stroke" title="Delete stroke"
                              onClick={() => {
                                if (!onDeleteStroke(us.id)) return;
                                if (previewingStepId === us.id) stopPreview();
                                if (isMoveMenuOpen) setMoveMenuStepId(null);
                              }}
                              className="ml-auto rounded p-0.5 text-red-400/60 hover:bg-red-500/10 hover:text-red-400">
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      )}
                      {isMoveMenuOpen && us.move && (
                        <TimelineCardMoveMenu {...us.move} onMove={destination => {
                          stopPreview();
                          onMoveCard(us.id, destination);
                          setMoveMenuStepId(null);
                        }} />
                      )}
                    </div>
                  </div>
                );
              })}
              <div aria-hidden className="shrink-0" style={{ width: track.after }} />
            </>
          )}
        </PanelScrollArea>
      )}

      <input ref={fileInputRef} type="file" accept="audio/*" onChange={handleFileSelect} style={{ display: 'none' }} />
    </div>
  );
}

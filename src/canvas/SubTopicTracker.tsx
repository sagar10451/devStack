import PanelScrollArea from './PanelScrollArea';
import { useCallback, useRef, useState, useEffect } from 'react';
import { Plus, Trash2, Check, FileText } from 'lucide-react';
import { playSuccessSound, celebrateAllComplete } from './celebration';
import type { SubTopicLabel, AnimationStep } from './types';
import type { Editor } from 'tldraw';

// ─── Feature flags ───────────────────────────────────────────────────────────
const ENABLE_COMPLETION_SOUND = false;
const ENABLE_PARTY_POPPER = false;
// ─────────────────────────────────────────────────────────────────────────────

interface SubTopicTrackerProps {
  labels: SubTopicLabel[];
  onLabelsChange: (labels: SubTopicLabel[]) => void;
  steps: AnimationStep[];
  isLocked: boolean;
  currentStep: number;
  editor?: Editor | null;
  sidebar?: boolean;
  scene?: boolean;
  deterministic?: boolean;
  sidebarTitle?: string;
  onSidebarTitleChange?: (title: string) => void;
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  pageGlow?: { pageId: string; type: 'orange' | 'green' } | null;
  excludedPages?: Set<string>;
}

const SIDEBAR_TITLE_OPTIONS = ['Outline', 'Scenes', 'Topics', 'Contents', 'Agenda', 'Chapter Breakdown', 'Progress', 'Sections'];

// ─── Helper: get ordered page IDs from steps ─────────────────────────────────
function getOrderedPageIds(steps: AnimationStep[], editor?: Editor | null): string[] {
  if (editor) {
    return editor.getPages().map(p => p.id as string);
  }
  // Fallback: extract unique page IDs from steps in order
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const s of steps) {
    const pid = s.pageId || 'page:page';
    if (!seen.has(pid)) { seen.add(pid); ordered.push(pid); }
  }
  return ordered;
}

export default function SubTopicTracker({
  labels, onLabelsChange, steps, isLocked, currentStep, editor,
  sidebar, scene = false, deterministic = false, sidebarTitle = 'Outline', onSidebarTitleChange,
  collapsed: collapsedProp = false, onCollapsedChange, pageGlow, excludedPages,
}: SubTopicTrackerProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const collapsed = collapsedProp;
  const setCollapsed = (v: boolean | ((prev: boolean) => boolean)) => {
    const newVal = typeof v === 'function' ? v(collapsed) : v;
    onCollapsedChange?.(newVal);
  };
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (!containerRef.current) return;
    const target = e.target as HTMLElement;
    if (!target.closest('[data-drag-handle]')) return;
    e.preventDefault();
    const rect = containerRef.current.getBoundingClientRect();
    const parentRect = containerRef.current.offsetParent?.getBoundingClientRect() || { left: 0, top: 0 };
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: rect.left - parentRect.left, origY: rect.top - parentRect.top };
    const handleMouseMove = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      setPosition({ x: dragRef.current.origX + (ev.clientX - dragRef.current.startX), y: dragRef.current.origY + (ev.clientY - dragRef.current.startY) });
    };
    const handleMouseUp = () => { dragRef.current = null; document.removeEventListener('mousemove', handleMouseMove); document.removeEventListener('mouseup', handleMouseUp); };
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, []);

  // ─── Page info ──────────────────────────────────────────────────────────
  const pageIds = getOrderedPageIds(steps, editor);
  const totalPages = pageIds.length;

  // Compute which page index the current step belongs to
  const currentStepPageId = currentStep >= 0 && currentStep < steps.length
    ? (steps[currentStep].pageId || 'page:page')
    : '';
  const currentPageIndex = pageIds.indexOf(currentStepPageId);

  // Check if all steps of a page are complete (currentStep is at or past the last step of that page)
  const getLastStepIndexForPage = useCallback((pageIndex: number): number => {
    const pid = pageIds[pageIndex];
    if (!pid) return -1;
    let lastIdx = -1;
    for (let i = 0; i < steps.length; i++) {
      if ((steps[i].pageId || 'page:page') === pid) lastIdx = i;
    }
    return lastIdx;
  }, [steps, pageIds]);

  // ─── Progress calculation ───────────────────────────────────────────────
  const getProgress = useCallback((label: SubTopicLabel, labelIdx: number): number => {
    if (steps.length === 0 || totalPages === 0 || currentStep < 0) return 0;
    const startPageIdx = label.startPage ?? (labelIdx === 0 ? 0 : (labels[labelIdx - 1].endPage ?? 0) + 1);
    const endPageIdx = label.endPage ?? label.endStep ?? 0;

    // Count only Highlight steps within this label's page range
    let totalStepsInRange = 0;
    let completedSteps = 0;

    for (let pi = startPageIdx; pi <= endPageIdx && pi < pageIds.length; pi++) {
      const pid = pageIds[pi];
      for (let si = 0; si < steps.length; si++) {
        if ((steps[si].pageId || 'page:page') === pid) {
          // Only count Highlight, Paint B&W, and Mask steps for progress
          if (steps[si].label !== 'Highlight' && steps[si].label !== 'Paint B&W' && steps[si].label !== 'Mask') continue;
          totalStepsInRange++;
          if (currentStep >= si) completedSteps++;
        }
      }
    }

    if (totalStepsInRange === 0) return 0;
    return Math.min(1, completedSteps / totalStepsInRange);
  }, [steps, pageIds, currentStep, totalPages, labels]);

  // ─── Completion detection ───────────────────────────────────────────────
  const prevStepRef = useRef(currentStep);
  const [justCompletedId, setJustCompletedId] = useState<string | null>(null);

  useEffect(() => {
    if (deterministic || !isLocked) return;
    if (currentStep <= prevStepRef.current) { prevStepRef.current = currentStep; return; }

    for (const label of labels) {
      const endPageIdx = label.endPage ?? label.endStep ?? 0;
      const lastStepOfEndPage = getLastStepIndexForPage(endPageIdx);
      if (currentStep === lastStepOfEndPage && prevStepRef.current < lastStepOfEndPage) {
        if (ENABLE_COMPLETION_SOUND) playSuccessSound();
        setJustCompletedId(label.id);
        setTimeout(() => setJustCompletedId(null), 900);
        break;
      }
    }

    // Final celebration
    if (currentStep === steps.length - 1 && prevStepRef.current < steps.length - 1) {
      if (ENABLE_PARTY_POPPER) setTimeout(() => celebrateAllComplete(), 1500);
      if (labels.length > 0) {
        setJustCompletedId(labels[labels.length - 1].id);
        setTimeout(() => setJustCompletedId(null), 900);
      }
    }
    prevStepRef.current = currentStep;
  }, [currentStep, isLocked, labels, steps, getLastStepIndexForPage, deterministic]);

  // ─── Play sound when a sub topic becomes active ─────────────────────────
  const prevActiveIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (deterministic || !isLocked || labels.length === 0) return;
    // Find the currently active label
    let activeId: string | null = null;
    for (let i = 0; i < labels.length; i++) {
      const status = getStatus(labels[i], i);
      if (status === 'active') { activeId = labels[i].id; break; }
    }
    if (activeId && activeId !== prevActiveIdRef.current) {
      try { const a = new Audio('/sounds/short_reveal.mp3'); a.volume = 0.7; a.play().catch(() => {}); } catch {}
    }
    prevActiveIdRef.current = activeId;
  }, [currentStep, isLocked, labels, deterministic]);

  // Auto-scroll
  useEffect(() => {
    if (deterministic || !isLocked || !listRef.current) return;
    let activeIdx = -1;
    for (let i = 0; i < labels.length; i++) {
      const startPageIdx = labels[i].startPage ?? (i === 0 ? 0 : (labels[i - 1].endPage ?? labels[i - 1].endStep ?? 0) + 1);
      const endPageIdx = labels[i].endPage ?? labels[i].endStep ?? 0;
      if (currentPageIndex >= startPageIdx && currentPageIndex <= endPageIdx) activeIdx = i;
      else if (currentPageIndex > endPageIdx) activeIdx = i;
    }
    if (activeIdx >= 0) {
      const items = listRef.current.children;
      if (activeIdx >= items.length - 2) {
        listRef.current.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
      } else {
        const target = Math.min(activeIdx + 2, items.length - 1);
        if (items[target]) (items[target] as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'end' });
        setTimeout(() => { if (items[activeIdx]) (items[activeIdx] as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 150);
      }
    } else if (listRef.current) {
      listRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [currentStep, isLocked, labels, currentPageIndex, deterministic]);

  // ─── CRUD ───────────────────────────────────────────────────────────────
  const addLabel = () => {
    const lastEnd = labels.length > 0 ? (labels[labels.length - 1].endPage ?? labels[labels.length - 1].endStep ?? 0) : -1;
    const newStart = lastEnd + 1;
    const newLabel: SubTopicLabel = {
      id: `stl-${Date.now()}`,
      title: `Sub Topic ${labels.length + 1}`,
      startStep: 0,
      endStep: 0,
      startPage: newStart,
      endPage: Math.min(newStart, totalPages - 1),
    };
    onLabelsChange([...labels, newLabel]);
  };

  const removeLabel = (id: string) => {
    const idx = labels.findIndex(l => l.id === id);
    const newLabels = labels.filter(l => l.id !== id);
    // Re-cascade
    for (let i = idx; i < newLabels.length; i++) {
      if (i === 0) {
        newLabels[i] = { ...newLabels[i], startPage: 0 };
      } else {
        newLabels[i] = { ...newLabels[i], startPage: (newLabels[i - 1].endPage ?? 0) + 1 };
      }
      if ((newLabels[i].endPage ?? 0) < (newLabels[i].startPage ?? 0)) {
        newLabels[i] = { ...newLabels[i], endPage: newLabels[i].startPage };
      }
    }
    onLabelsChange(newLabels);
  };

  const updateLabelTitle = (id: string, title: string) => {
    onLabelsChange(labels.map(l => l.id === id ? { ...l, title } : l));
  };

  const updateEndPage = (id: string, newEnd: number) => {
    const idx = labels.findIndex(l => l.id === id);
    if (idx === -1) return;
    const newLabels = [...labels];
    const computedStart = idx === 0 ? (newLabels[0].startPage ?? 0) : (newLabels[idx - 1].endPage ?? 0) + 1;
    const clampedEnd = Math.max(computedStart, Math.min(newEnd, totalPages - 1));
    newLabels[idx] = { ...newLabels[idx], startPage: computedStart, endPage: clampedEnd };
    // Cascade
    for (let i = idx + 1; i < newLabels.length; i++) {
      const prevEnd = newLabels[i - 1].endPage ?? 0;
      const newStart = prevEnd + 1;
      newLabels[i] = { ...newLabels[i], startPage: newStart };
      if ((newLabels[i].endPage ?? 0) < newStart) {
        newLabels[i] = { ...newLabels[i], endPage: newStart };
      }
    }
    onLabelsChange(newLabels);
  };

  const updateFirstStartPage = (newStart: number) => {
    if (labels.length === 0) return;
    const newLabels = [...labels];
    const clamped = Math.min(newStart, newLabels[0].endPage ?? 0);
    newLabels[0] = { ...newLabels[0], startPage: clamped };
    onLabelsChange(newLabels);
  };

  // ─── Status ─────────────────────────────────────────────────────────────
  const getStatus = (label: SubTopicLabel, labelIdx: number): 'complete' | 'active' | 'pending' => {
    if (steps.length === 0 || totalPages === 0) return 'pending';
    const startPageIdx = label.startPage ?? (labelIdx === 0 ? 0 : (labels[labelIdx - 1].endPage ?? 0) + 1);
    const endPageIdx = label.endPage ?? label.endStep ?? 0;

    // Last sub-topic is complete only when ALL steps are done
    if (labelIdx === labels.length - 1) {
      if (currentStep >= steps.length - 1) return 'complete';
    } else {
      // Complete when all steps of the end page are done
      const lastStepOfEndPage = getLastStepIndexForPage(endPageIdx);
      if (lastStepOfEndPage >= 0 && currentStep >= lastStepOfEndPage) return 'complete';
    }

    // Active if current page is within this label's range
    // BUT only after glow steps (glowAll / glowOne for this label) have been played
    if (currentPageIndex >= startPageIdx && currentPageIndex <= endPageIdx) {
      // Check if any glow steps exist for this page range and haven't been reached yet
      let glowStepIndex = -1;
      for (let si = 0; si < steps.length; si++) {
        const s = steps[si];
        if (s.action === 'topicRollCall') {
          // Glow All — must be reached before any topic becomes active
          if (glowStepIndex < si) glowStepIndex = si;
        }
        if (s.action === 'topicGlowOne' && s.topicGlowTargetId === label.id) {
          // Glow One for THIS specific topic
          if (glowStepIndex < si) glowStepIndex = si;
        }
      }
      // If glow steps exist but haven't been reached, stay pending
      if (glowStepIndex >= 0 && currentStep < glowStepIndex) return 'pending';
      return 'active';
    }
    if (currentPageIndex > endPageIdx) return 'complete';
    return 'pending';
  };

  // Computed labels with cascaded startPage
  const computedLabels = labels.map((label, idx) => {
    if (idx === 0) return label;
    const prevEnd = labels[idx - 1].endPage ?? labels[idx - 1].endStep ?? 0;
    return { ...label, startPage: prevEnd + 1 };
  });

  if (labels.length === 0 && isLocked) return null;

  // ─── Sidebar mode ───────────────────────────────────────────────────────
  if (sidebar) {
    return (
      <div className="flex flex-col h-full overflow-hidden">
        <div className={`flex items-center justify-between px-3 py-1.5 ${isLocked ? 'border-b border-white/[0.08]' : 'border-b border-white/[0.06]'}`} style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.025), transparent)' }}>
          {isLocked ? (
            <span className={`${scene ? 'text-base py-1' : 'text-xs'} font-semibold text-white/90`}>🎬 {sidebarTitle}</span>
          ) : (
            <select
              value={sidebarTitle}
              onChange={(e) => onSidebarTitleChange?.(e.target.value)}
              className="text-xs font-semibold text-white/80 bg-transparent border-none outline-none cursor-pointer hover:text-white"
            >
              {SIDEBAR_TITLE_OPTIONS.map(t => (
                <option key={t} value={t} className="bg-[#08090B] text-slate-300">{t}</option>
              ))}
            </select>
          )}
          {!isLocked && (
            <div className="flex items-center gap-1">
              <button onClick={addLabel} className="p-1 bg-white/20 text-white rounded hover:bg-white/30 transition-colors">
                <Plus className="w-3 h-3" />
              </button>
              <button onClick={() => setCollapsed(true)} className="p-1 bg-white/10 text-white/70 rounded hover:bg-white/20 transition-colors" title="Show Pages">
                <FileText className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>
        {/* Collapsible content — always visible when locked, toggleable when unlocked */}
        {(isLocked || !collapsed) && (
        <>
        <PanelScrollArea label="Scroll Sub Topics" viewportRef={listRef} showScrollbar={!deterministic && !isLocked}
          layoutClassName="flex-1" className="min-w-0 flex-1 overflow-y-auto px-1 py-1 space-y-1">
          {labels.length === 0 && !isLocked && (
            <p className="text-[10px] text-slate-500 text-center py-4">Click + to add sub topics</p>
          )}
          {computedLabels.map((label, i) => {
            const status = getStatus(label, i);
            const startP = label.startPage ?? 0;
            const endP = label.endPage ?? label.endStep ?? 0;
            // Skip labels whose pages are all excluded (when locked)
            if (isLocked && excludedPages && excludedPages.size > 0) {
              let allExcluded = true;
              for (let pi = startP; pi <= endP && pi < pageIds.length; pi++) {
                if (!excludedPages.has(pageIds[pi])) { allExcluded = false; break; }
              }
              if (allExcluded) return null;
            }
            // Check if this card should glow
            const labelPageId = label.id.startsWith('auto-') ? label.id.replace('auto-', '') : pageIds[startP];
            const glowType = pageGlow && pageGlow.pageId === labelPageId ? pageGlow.type : null;
            return (
              <div
                key={label.id}
                data-topic-id={label.id}
                data-topic-status={status}
                className={`rounded-lg transition-all duration-300 relative overflow-hidden ${
                  isLocked
                    ? 'px-3 py-2'
                    : 'px-2 py-1.5'
                } ${
                  isLocked
                    ? (glowType === 'green' ? 'border-2 border-[#00D9FF] bg-[#00D9FF]/5 shadow-lg shadow-[#008CFF]/30' :
                       glowType === 'orange' ? 'border-2 border-[#008CFF] bg-[#008CFF]/5 shadow-lg shadow-[#008CFF]/30' :
                       status === 'complete' ? 'border border-emerald-400/30 bg-emerald-500/8' :
                       status === 'active' ? 'border border-[#008CFF]/40 shadow-[0_0_12px_rgba(0,140,255,0.10)]' :
                       'border border-white/[0.12]')
                    : (status === 'complete' ? 'bg-emerald-500/8 border border-emerald-400/30' :
                       status === 'active' ? 'border border-[#008CFF]/30' :
                       'border border-white/[0.12]')
                }`}
                style={{ background: status === 'active' ? 'linear-gradient(90deg, rgba(0,140,255,0.08), rgba(0,20,60,0.4))' : 'linear-gradient(180deg, #14171A, #0D0F11)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.035)' }}
              >
                <div className="flex items-center gap-2 relative z-10">
                  <div className="relative flex-shrink-0">
                    <div className={`w-3.5 h-3.5 rounded-full flex items-center justify-center transition-all duration-500 ${
                      status === 'complete' ? 'bg-emerald-400 shadow-md shadow-emerald-400/60 scale-110' :
                      status === 'active' ? 'bg-[#008CFF] shadow-md shadow-[#008CFF]/50' :
                      'bg-slate-600'
                    } ${justCompletedId === label.id ? 'celebrate-glow' : ''}`}>
                      {status === 'complete' && <Check className="w-2 h-2 text-white" />}
                    </div>
                    {justCompletedId === label.id && (
                      <div className="absolute inset-0 rounded-full bg-emerald-400 celebrate-ring" />
                    )}
                  </div>
                  {!isLocked ? (
                    <input
                      value={label.title}
                      onChange={(e) => updateLabelTitle(label.id, e.target.value)}
                      readOnly={label.id.startsWith('auto-')}
                      className="text-[10px] font-medium text-slate-300 bg-transparent border-none outline-none flex-1 min-w-0"
                    />
                  ) : (
                    <span className={`${scene ? 'text-sm flex-1 min-w-0 break-words' : 'text-[10px]'} font-semibold transition-colors duration-300 ${
                      status === 'complete' ? 'text-emerald-300' : status === 'active' ? 'text-white' : 'text-slate-500'
                    }`}>{label.title}</span>
                  )}
                  {isLocked && status !== 'pending' && (
                    <span className={`${scene ? 'text-[11px]' : 'text-[8px]'} font-bold ml-auto flex-shrink-0 ${
                      status === 'complete' ? 'text-emerald-400' : 'text-[#008CFF]'
                    }`}>{Math.round(getProgress(label, i) * 100)}%</span>
                  )}
                  {!isLocked && !label.id.startsWith('auto-') && (
                    <button onClick={() => removeLabel(label.id)} className="p-0.5 hover:bg-red-500/10 rounded">
                      <Trash2 className="w-2.5 h-2.5 text-red-400/50" />
                    </button>
                  )}
                </div>

                {/* Progress bar — slim glowing bar at bottom */}
                {isLocked && (
                  <div className="mt-1.5 w-full h-[3px] rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className={`h-full rounded-full relative transition-all duration-700 ease-out ${
                        status === 'complete'
                          ? 'bg-gradient-to-r from-emerald-500 via-emerald-400 to-emerald-300 shadow-[0_0_6px_rgba(52,211,153,0.5)]'
                          : status === 'active'
                          ? 'bg-gradient-to-r from-[#008CFF] via-[#00AAFF] to-[#00D9FF] shadow-[0_0_6px_rgba(0,140,255,0.5)]'
                          : ''
                      }`}
                      style={{ width: `${Math.round(getProgress(label, i) * 100)}%` }}
                    />
                  </div>
                )}

                {/* Page range — only when unlocked and not auto-generated */}
                {!isLocked && !label.id.startsWith('auto-') && (
                  <div className="mt-1 flex items-center gap-1 text-[9px] text-slate-500">
                    {i === 0 ? (
                      <>
                        <span className="text-slate-600">Pages</span>
                        <input
                          type="number"
                          value={startP + 1}
                          onChange={(e) => updateFirstStartPage(Math.max(0, Number(e.target.value) - 1))}
                          className="w-7 border border-[#2a2a4e] rounded px-0.5 py-0.5 text-center text-[9px] bg-[#0d0d18] text-slate-300"
                          min={1}
                          max={endP + 1}
                        />
                        <span className="text-slate-600">to</span>
                      </>
                    ) : (
                      <span className="text-slate-600">P{startP + 1} to</span>
                    )}
                    <input
                      type="number"
                      value={endP + 1}
                      onChange={(e) => updateEndPage(label.id, Number(e.target.value) - 1)}
                      className="w-7 border border-[#2a2a4e] rounded px-0.5 py-0.5 text-center text-[9px] bg-[#0d0d18] text-slate-300"
                      min={startP + 1}
                      max={totalPages}
                    />
                    <span className="text-slate-600">/{totalPages} pages</span>
                  </div>
                )}

                {/* Page names — hidden when locked */}

                {/* Thin progress bar removed — the whole card is the progress indicator now */}
              </div>
            );
          })}
        </PanelScrollArea>
        {!isLocked && labels.length > 0 && !collapsed && (
          <div className="px-2 py-1.5 border-t border-[#1a1a2e] text-[9px] text-slate-600 text-center">
            Set page ranges for each sub topic
          </div>
        )}
        </>
        )}
      </div>
    );
  }

  // ─── Floating mode ──────────────────────────────────────────────────────
  return (
    <div
      ref={containerRef}
      className={`absolute z-40 ${position ? '' : isLocked ? 'top-14 right-3 w-max' : 'top-14 left-3 w-56'}`}
      style={position ? { left: position.x, top: position.y, width: isLocked ? 'max-content' : '14rem' } : undefined}
      onMouseDown={handleMouseDown}
    >
      <div className={`${isLocked ? 'bg-[#08090B]/95' : 'bg-[#08090B]/95'} backdrop-blur-xl rounded-xl ${isLocked ? 'border border-white/[0.16] shadow-2xl shadow-black/30' : 'border border-white/[0.12] shadow-2xl shadow-black/20'} overflow-hidden`}>
        <div data-drag-handle className={`flex items-center justify-between px-3 py-2.5 cursor-grab active:cursor-grabbing border-b border-white/[0.08]`} style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.025), transparent)' }}>
          <span className="text-xs font-semibold text-white/90">
            {isLocked ? '✨ Progress' : 'Sub Topics'}
          </span>
          {!isLocked && (
            <button onClick={addLabel} className="p-1 bg-white/20 text-white rounded hover:bg-white/30 transition-colors">
              <Plus className="w-3 h-3" />
            </button>
          )}
        </div>

        <PanelScrollArea label="Scroll Sub Topics" viewportRef={listRef} showScrollbar={!deterministic && !isLocked}
          className="min-w-0 flex-1 max-h-[300px] overflow-y-auto p-2 space-y-1.5">
          {labels.length === 0 && !isLocked && (
            <p className="text-[10px] text-slate-500 text-center py-2">Click + to add sub-topics</p>
          )}
          {computedLabels.map((label, i) => {
            const status = getStatus(label, i);
            const startP = label.startPage ?? 0;
            const endP = label.endPage ?? label.endStep ?? 0;
            // Skip labels whose pages are all excluded (when locked)
            if (isLocked && excludedPages && excludedPages.size > 0) {
              let allExcluded = true;
              for (let pi = startP; pi <= endP && pi < pageIds.length; pi++) {
                if (!excludedPages.has(pageIds[pi])) { allExcluded = false; break; }
              }
              if (allExcluded) return null;
            }
            return (
              <div
                key={label.id}
                className={`rounded-lg px-2.5 py-2 transition-colors ${
                  status === 'complete' ? 'bg-emerald-500/10 border border-emerald-500/30 shadow-[0_0_8px_rgba(16,185,129,0.1)]' :
                  status === 'active' ? 'border border-amber-400/30 shadow-[0_0_8px_rgba(255,170,60,0.08)]' :
                  'border border-white/[0.12]'
                }`}
              >
                <div className="flex items-center gap-2">
                  <div className="relative flex-shrink-0">
                    <div className={`w-4 h-4 rounded-full flex items-center justify-center ${
                      status === 'complete' ? 'bg-emerald-500 shadow-md shadow-emerald-400/40' : status === 'active' ? 'bg-indigo-500 shadow-md shadow-indigo-400/40' : 'bg-slate-600'
                    } ${justCompletedId === label.id ? 'celebrate-glow' : ''}`}>
                      {status === 'complete' && <Check className="w-2.5 h-2.5 text-white" />}
                    </div>
                    {justCompletedId === label.id && (
                      <div className="absolute inset-0 rounded-full bg-green-400 celebrate-ring" />
                    )}
                  </div>
                  {!isLocked ? (
                    <input type="text" value={label.title} onChange={(e) => updateLabelTitle(label.id, e.target.value)}
                      readOnly={label.id.startsWith('auto-')}
                      className="text-xs font-medium text-slate-300 bg-transparent border-none outline-none flex-1 min-w-0" />
                  ) : (
                    <span className={`text-xs font-medium whitespace-nowrap ${
                      status === 'complete' ? 'text-emerald-300' : status === 'active' ? 'text-indigo-300' : 'text-slate-500'
                    }`}>{label.title}</span>
                  )}
                  {!isLocked && !label.id.startsWith('auto-') && (
                    <button onClick={() => removeLabel(label.id)} className="p-0.5 rounded hover:bg-red-500/10 flex-shrink-0">
                      <Trash2 className="w-2.5 h-2.5 text-red-400/60" />
                    </button>
                  )}
                </div>
                {!isLocked && !label.id.startsWith('auto-') && (
                  <div className="mt-1.5 flex items-center gap-1 text-[10px] text-slate-500">
                    {i === 0 ? (
                      <>
                        <span className="text-slate-600">Pages</span>
                        <input type="number" value={startP + 1}
                          onChange={(e) => updateFirstStartPage(Math.max(0, Number(e.target.value) - 1))}
                          className="w-8 border border-[#2a2a4e] rounded px-1 py-0.5 text-center text-[10px] bg-[#0d0d18] text-slate-300"
                          min={1} max={endP + 1} />
                        <span className="text-slate-600">to</span>
                      </>
                    ) : (
                      <span className="text-slate-600">P{startP + 1} to</span>
                    )}
                    <input type="number" value={endP + 1}
                      onChange={(e) => updateEndPage(label.id, Number(e.target.value) - 1)}
                      className="w-8 border border-[#2a2a4e] rounded px-1 py-0.5 text-center text-[10px] bg-[#0d0d18] text-slate-300"
                      min={startP + 1} max={totalPages} />
                    <span className="text-slate-600">/{totalPages} pages</span>
                  </div>
                )}

                {/* Progress bar (floating mode) */}
                {/* Progress bar — water fill effect (floating mode) */}
                {isLocked && (
                  <div className="mt-1.5 w-full h-[6px] rounded-full bg-white/5 overflow-hidden relative">
                    <div
                      className={`h-full rounded-full transition-all duration-700 ease-out relative overflow-hidden ${
                        status === 'complete' ? 'water-fill-complete' : status === 'active' ? 'water-fill-active' : ''
                      }`}
                      style={{ width: `${Math.round(getProgress(label, i) * 100)}%` }}
                    >
                      {(status === 'active' || status === 'complete') && (
                        <div className="water-wave" />
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </PanelScrollArea>
      </div>
    </div>
  );
}

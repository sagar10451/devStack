import { useState } from 'react';
import { MoveHorizontal } from 'lucide-react';
import type { TimelineCardDestination } from './timelineCardOrder';

export function TimelineCardMoveButton({ open, onToggle, position }: { open: boolean; onToggle: () => void; position?: number }) {
  return (
    <button type="button" aria-label="Move card position" aria-expanded={open} title="Move card position"
      onClick={event => { event.stopPropagation(); onToggle(); }}
      className={`flex items-center gap-1 rounded border px-1 py-0.5 text-[9px] transition-colors ${open ? 'border-blue-500/30 bg-blue-500/15 text-blue-300' : 'border-transparent text-slate-400 hover:bg-blue-500/10 hover:text-blue-300'}`}>
      <MoveHorizontal className="h-3 w-3" aria-hidden="true" />
      {position !== undefined && <span>Move · #{position}</span>}
    </button>
  );
}

export function TimelineCardMoveMenu({ position, count, onMove }: { position: number; count: number; onMove: (destination: TimelineCardDestination) => void }) {
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<'before' | 'after'>('after');
  const anchor = Number(input);
  const valid = Number.isInteger(anchor) && anchor >= 1 && anchor <= count && anchor !== position;
  const buttonClass = 'flex-1 rounded border border-[#2a2a4e] bg-[#12121f] px-1 py-1 text-[9px] text-slate-300 enabled:hover:border-blue-500/30 enabled:hover:text-blue-300 disabled:opacity-40';
  return (
    <div role="group" aria-label="Move card within page" className="space-y-1 border-t border-blue-500/20 bg-[#0a0a14]/90 px-2 py-1.5"
      onClick={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.stopPropagation()}>
      <p className="text-[9px] text-slate-400">Page card {position} of {count}</p>
      <div className="flex gap-1">
        <button type="button" className={buttonClass} disabled={position === 1} onClick={() => onMove('start')}>⇤ Start</button>
        <button type="button" className={buttonClass} disabled={position === count} onClick={() => onMove('end')}>End ⇥</button>
      </div>
      <form className="flex items-center gap-1" onSubmit={event => { event.preventDefault(); event.stopPropagation(); if (valid) onMove({ position: anchor, mode }); }}>
        <select aria-label="Move relative to page card" value={mode} onChange={event => setMode(event.target.value === 'before' ? 'before' : 'after')}
          className="rounded border border-[#2a2a4e] bg-[#0d0d18] px-0.5 py-1 text-[9px] text-slate-300">
          <option value="after">After #</option>
          <option value="before">Before #</option>
        </select>
        <input aria-label="Page card number" type="number" value={input} onChange={event => setInput(event.target.value)} placeholder="#" min={1} max={count}
          className="w-9 rounded border border-[#2a2a4e] bg-[#0d0d18] px-0.5 py-1 text-center text-[9px] text-slate-300" />
        <button type="submit" disabled={!valid} className="rounded border border-blue-500/30 bg-blue-500/20 px-1.5 py-1 text-[9px] text-blue-300 enabled:hover:bg-blue-500/30 disabled:opacity-40">Go</button>
      </form>
    </div>
  );
}

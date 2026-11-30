import { useId, useState } from 'react';

const presets = [15, 20, 25, 30, 35, 40, 45];
const minSize = 4;
const maxSize = 80;
const tipClass = 'grid h-7 w-7 shrink-0 touch-manipulation place-items-center rounded-full border text-[10px] font-semibold tabular-nums';

export default function BrushSizePicker({ size, onChange }: { size: number; onChange: (size: number) => void }) {
  const [showCustom, setShowCustom] = useState(false);
  const customId = useId();
  const tipColor = (active: boolean) => active
    ? 'border-cyan-300 bg-cyan-400/25 text-cyan-100'
    : 'border-blue-500/30 bg-[#101214] text-blue-200 hover:border-cyan-400/70';

  return (
    <div role="group" aria-label="Brush size" className="flex shrink-0 items-center gap-1 rounded-lg border border-blue-500/30 bg-[#101214] p-1 text-blue-200">
      {presets.map(preset => (
        <button key={preset} type="button" aria-pressed={size === preset} className={`${tipClass} ${tipColor(size === preset)}`}
          onClick={() => { setShowCustom(false); onChange(preset); }}>
          {preset}
        </button>
      ))}
      <button type="button" aria-label="Custom brush size" title={`Custom brush size (${size})`}
        aria-expanded={showCustom} aria-controls={showCustom ? customId : undefined}
        className={`${tipClass} ${tipColor(showCustom || !presets.includes(size))}`}
        onClick={() => setShowCustom(open => !open)}>
        C
      </button>
      {showCustom && (
        <input id={customId} type="number" aria-label="Custom size in pixels" inputMode="numeric"
          min={minSize} max={maxSize} step={1} required defaultValue={size} autoFocus
          onFocus={event => event.currentTarget.select()}
          onChange={event => {
            if (event.currentTarget.validity.valid) onChange(event.currentTarget.valueAsNumber);
          }}
          onKeyDown={event => {
            if (event.key !== 'Enter' && event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape' || event.currentTarget.reportValidity()) setShowCustom(false);
          }}
          className="w-14 rounded border border-cyan-500/40 bg-slate-900 px-1 py-1 text-center text-xs tabular-nums"
        />
      )}
    </div>
  );
}

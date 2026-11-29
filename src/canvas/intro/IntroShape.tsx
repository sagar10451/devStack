import { createContext, useContext, useId, useMemo } from 'react';
import { ShapeUtil, HTMLContainer, Rectangle2d, T, resizeBox, type TLShape, type RecordProps, type TLResizeInfo } from 'tldraw';
import { INTRO_EDITING, INTRO_CHANNEL_NAME, INTRO_ELECTRIC_SECONDS, logoSheenStateAt, type IntroPlayback } from './playback';
import { swipeProgressAt } from '../swipeReveal';

export const IntroPlaybackContext = createContext<IntroPlayback>(INTRO_EDITING);
declare module 'tldraw' {
  export interface TLGlobalShapePropsMap {
    'intro-scene': { w: number; h: number; role: string; text: string; effectStepId: string };
  }
}
export type IntroShape = TLShape<'intro-scene'>;
export const INTRO_CHAPTER_WIDTH = 1440;
const chapterFont = '"Helvetica Neue", Arial, sans-serif';
const chapterFontMax = 70;
const chapterPadding = 40;
let chapterMeasure: CanvasRenderingContext2D | null | undefined;

function fitChapterTitle(text: string, width: number, height: number) {
  if (chapterMeasure === undefined && typeof document !== 'undefined') {
    chapterMeasure = document.createElement('canvas').getContext('2d');
  }
  if (chapterMeasure) chapterMeasure.font = `900 ${chapterFontMax}px ${chapterFont}`;
  const measuredWidth = chapterMeasure?.measureText(text).width ?? text.length * chapterFontMax;
  const availableWidth = Math.max(1, width - chapterPadding * 2 - 4);
  return Math.min(chapterFontMax, availableWidth * chapterFontMax / Math.max(1, measuredWidth), Math.max(1, height - 28) / 1.04);
}

function ChannelWordmark({ fill }: { fill?: string }) {
  return (
    <text x="820" y="136" textAnchor="middle" textLength="1050" lengthAdjust="spacingAndGlyphs"
      fontFamily="Arial Black, Arial, sans-serif" fontWeight="900" fontSize="122" fill={fill}>
      {INTRO_CHANNEL_NAME}
    </text>
  );
}

export function IntroArtwork({ shape, editing, onText }: { shape: IntroShape; editing: boolean; onText: (text: string) => void }) {
  const playback = useContext(IntroPlaybackContext);
  const glowId = useId().replace(/:/g, '');
  const { w, h, role, text, effectStepId } = shape.props;
  const chapterTitle = text.replace(/\s+/g, ' ').trim() || 'Chapter name';
  const fontSize = useMemo(() => role === 'chapter' ? fitChapterTitle(chapterTitle, w, h) : 0, [role, chapterTitle, w, h]);
  const elapsed = playback.elapsed[effectStepId] ?? -1;
  const sheen = logoSheenStateAt(elapsed);
  if (role === 'background') return <div style={{ width: w, height: h, background: '#fff' }} />;
  if (role === 'logo') return <div data-intro-logo data-intro-elapsed={elapsed} data-intro-locked={playback.locked} style={{ width: w, height: h, position: 'relative', overflow: 'hidden', background: '#fff' }}>
    <svg viewBox="250 0 1140 195" width={w} height={h} role="img" aria-label={INTRO_CHANNEL_NAME}>
      <ChannelWordmark fill="#151324" />
    </svg>
    {playback.locked && elapsed > 0 && elapsed < INTRO_ELECTRIC_SECONDS && <svg data-intro-electricity viewBox="250 0 1140 195" width={w} height={h} style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}>
      <defs>
        <filter id={`${glowId}-bloom`} x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="1.4" /></filter>
        <clipPath id={`${glowId}-letters`} clipPathUnits="userSpaceOnUse">
          <ChannelWordmark />
        </clipPath>
        <linearGradient id={`${glowId}-sheen`} gradientUnits="userSpaceOnUse" x1={sheen.center - 105} y1="195" x2={sheen.center + 105} y2="0">
          <stop offset="0" stopColor="#b18032" stopOpacity="0" />
          <stop offset=".3" stopColor="#c89c51" stopOpacity=".22" />
          <stop offset=".43" stopColor="#f3dba5" stopOpacity=".85" />
          <stop offset=".5" stopColor="#fffdf2" />
          <stop offset=".57" stopColor="#f8e8c7" stopOpacity=".9" />
          <stop offset=".73" stopColor="#cda65f" stopOpacity=".28" />
          <stop offset="1" stopColor="#b18032" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={`${glowId}-flare`}><stop stopColor="#fffef1" /><stop offset=".2" stopColor="#fff2c9" stopOpacity=".9" /><stop offset=".55" stopColor="#e5bc72" stopOpacity=".3" /><stop offset="1" stopColor="#d7ae65" stopOpacity="0" /></radialGradient>
      </defs>
      <g clipPath={`url(#${glowId}-letters)`} opacity={sheen.opacity}>
        <rect x="250" width="1140" height="195" fill={`url(#${glowId}-sheen)`} />
      </g>
      {[{ x: 445, y: 62, opacity: sheen.ignition, radius: 14 }, { x: 1324, y: 87, opacity: sheen.glint, radius: 20 }].map((light, index) => <g key={index} opacity={light.opacity}>
        <circle cx={light.x} cy={light.y} r={light.radius} fill={`url(#${glowId}-flare)`} />
        <g filter={`url(#${glowId}-bloom)`} stroke="#fff5d7" strokeLinecap="round"><path d={`M${light.x - light.radius} ${light.y} h${light.radius * 2}`} strokeWidth="1.2" /><path d={`M${light.x} ${light.y - light.radius * .45} v${light.radius * .9}`} strokeWidth="1" /></g>
        <circle cx={light.x} cy={light.y} r="1.4" fill="#fffef4" />
      </g>)}
    </svg>}
  </div>;

  const progress = playback.locked ? swipeProgressAt(elapsed) : 0;
  const titleStyle = {
    color: '#111126',
    textAlign: 'center' as const,
    fontSize,
    fontWeight: 900,
    fontFamily: chapterFont,
    letterSpacing: '-0.025em',
    lineHeight: 1.04,
  };
  return <div data-intro-chapter style={{ width: w, height: h, position: 'relative', boxSizing: 'border-box' }}>
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box', padding: `14px ${chapterPadding}px`, position: 'relative' }}>
      {editing && !playback.locked ? <input aria-label="Intro chapter name" autoFocus value={text.replace(/\r?\n/g, ' ')} onInput={event => onText(event.currentTarget.value)} onPointerDown={event => event.stopPropagation()} style={{ ...titleStyle, width: '100%', minWidth: 0, background: 'transparent', border: 0, outline: 0, padding: 0 }} /> : <div style={{ ...titleStyle, position: 'relative', maxWidth: '100%', whiteSpace: 'nowrap' }}>
        {progress > 0 && (
          <svg data-intro-highlight data-progress={progress} aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none" style={{
            position: 'absolute',
            top: '-21%',
            left: 'calc(-1% - 0.18em)',
            width: 'calc(102% + 0.36em)',
            height: '142%',
            pointerEvents: 'none',
            clipPath: `inset(0 ${(1 - progress) * 100}% 0 0)`,
          }}>
            <path d="M12 14 Q120 5 255 13 T540 10 T810 14 Q940 5 985 17 L990 76 Q940 97 800 86 T520 90 T250 88 Q80 99 9 83 Z" fill="#ffeb00" />
          </svg>
        )}
        <span style={{ position: 'relative' }}>{chapterTitle}</span>
      </div>}
    </div>
  </div>;
}

export class IntroShapeUtil extends ShapeUtil<IntroShape> {
  static override type = 'intro-scene' as const;
  static override props: RecordProps<IntroShape> = { w: T.number, h: T.number, role: T.string, text: T.string, effectStepId: T.string };
  getDefaultProps(): IntroShape['props'] { return { w: INTRO_CHAPTER_WIDTH, h: 150, role: 'chapter', text: 'Chapter name', effectStepId: '' }; }
  getGeometry(shape: IntroShape) { return new Rectangle2d({ width: shape.props.w, height: shape.props.h, isFilled: true }); }
  override canEdit(shape: IntroShape) { return shape.props.role === 'chapter'; }
  override canResize(shape: IntroShape) { return shape.props.role === 'chapter'; }
  override onResize(shape: IntroShape, info: TLResizeInfo<IntroShape>) { return resizeBox(shape, info); }
  component(shape: IntroShape) {
    return <HTMLContainer style={{ overflow: 'visible', pointerEvents: this.editor.getEditingShapeId() === shape.id ? 'all' : 'auto' }}><IntroArtwork shape={shape} editing={this.editor.getEditingShapeId() === shape.id} onText={text => this.editor.updateShape<IntroShape>({ id: shape.id, type: 'intro-scene', props: { text } })} /></HTMLContainer>;
  }
  getIndicatorPath(shape: IntroShape) { const path = new Path2D(); path.rect(0, 0, shape.props.w, shape.props.h); return path; }
}

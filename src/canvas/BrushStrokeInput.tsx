import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from 'tldraw';
import type { BrushStroke } from './types';

export type BrushTarget = {
  imageShapeId: string;
  left: number;
  top: number;
  width: number;
  height: number;
};

type Gesture = {
  pointerId: number;
  pointerType: string;
  left: number;
  top: number;
  target: BrushTarget;
  stroke: BrushStroke;
  preview: string;
  frame?: number;
};

function addPoint(event: Pick<PointerEvent, 'clientX' | 'clientY'>, current: Gesture) {
  const x = event.clientX - current.left;
  const y = event.clientY - current.top;
  const { target, stroke } = current;
  const point = { x: (x - target.left) / target.width, y: (y - target.top) / target.height };
  const last = stroke.points.at(-1);
  if (last && Math.hypot((point.x - last.x) * target.width, (point.y - last.y) * target.height) < 1.5) return;
  stroke.points.push(point);
  current.preview += `${last ? 'L' : 'M'}${x},${y}`;
}

export default function BrushStrokeInput({ editor, diameter, highlightColor, targetAt, onStroke, onStrokeCanceled }: {
  editor: Editor;
  diameter: number;
  highlightColor?: string;
  targetAt: (x: number, y: number) => BrushTarget | undefined;
  onStroke: (imageShapeId: string, stroke: BrushStroke) => void;
  onStrokeCanceled: () => void;
}) {
  const gesture = useRef<Gesture | null>(null);
  const touches = useRef(new Set<number>());
  const surface = useRef<HTMLDivElement>(null);
  const preview = useRef<SVGPathElement>(null);
  const tip = useRef<SVGCircleElement>(null);
  const strokeCallbacks = useRef({ onStroke, onStrokeCanceled });
  strokeCallbacks.current = { onStroke, onStrokeCanceled };
  const moveTip = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!tip.current) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    tip.current.setAttribute('cx', String(event.clientX - bounds.left));
    tip.current.setAttribute('cy', String(event.clientY - bounds.top));
    tip.current.setAttribute('visibility', 'visible');
  };
  const cancelStroke = useCallback(() => {
    if (gesture.current?.frame !== undefined) cancelAnimationFrame(gesture.current.frame);
    gesture.current = null;
    preview.current?.removeAttribute('d');
  }, []);
  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const onCameraGesture = () => {
      editor.focus({ focusContainer: false });
      cancelStroke();
    };
    const finish = (event: PointerEvent) => {
      if (event.pointerType === 'touch') touches.current.delete(event.pointerId);
      const current = gesture.current;
      if (!current || event.pointerId !== current.pointerId) return;
      cancelStroke();
      if (event.type === 'pointercancel') {
        strokeCallbacks.current.onStrokeCanceled();
        return;
      }
      addPoint(event, current);
      strokeCallbacks.current.onStroke(current.target.imageShapeId, current.stroke);
    };
    const reset = () => {
      touches.current.clear();
      cancelStroke();
    };
    // A release can land outside the brush after it loses pointer capture.
    const view = element.ownerDocument.defaultView;
    view?.addEventListener('pointerup', finish, true);
    view?.addEventListener('pointercancel', finish, true);
    view?.addEventListener('blur', reset);
    element.addEventListener('wheel', onCameraGesture, { passive: true });
    element.addEventListener('gesturestart', onCameraGesture);
    return () => {
      element.removeEventListener('wheel', onCameraGesture);
      element.removeEventListener('gesturestart', onCameraGesture);
      view?.removeEventListener('pointerup', finish, true);
      view?.removeEventListener('pointercancel', finish, true);
      view?.removeEventListener('blur', reset);
      reset();
    };
  }, [cancelStroke, editor]);

  // Keep the input under tldraw's canvas so its native wheel, touch and Safari
  // gesture handlers receive the original events. Draw the preview above masks.
  const canvas = editor.getContainer().querySelector('.tl-canvas');
  if (!canvas) return null;
  const input = <div
    ref={surface}
    data-testid="brush-bw-surface"
    className="absolute inset-0 z-[11000] touch-none cursor-none pointer-events-auto"
    onPointerEnter={event => { if (event.pointerType !== 'touch') moveTip(event); }}
    onPointerLeave={() => tip.current?.setAttribute('visibility', 'hidden')}
    onPointerDown={event => {
      event.stopPropagation();
      if (event.pointerType === 'touch') {
        if (gesture.current && gesture.current.pointerType !== 'touch') return;
        if (event.isPrimary) touches.current.clear();
        touches.current.add(event.pointerId);
        event.currentTarget.setPointerCapture(event.pointerId);
        if (touches.current.size > 1) {
          cancelStroke();
          tip.current?.setAttribute('visibility', 'hidden');
          return;
        }
      }
      if (event.button !== 0 || !event.isPrimary) return;
      // A new primary contact supersedes a stroke whose release was never delivered.
      cancelStroke();
      const { left, top } = event.currentTarget.getBoundingClientRect();
      const target = targetAt(event.clientX - left, event.clientY - top);
      if (!target) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const stroke = { points: [], radiusX: diameter / (2 * target.width), radiusY: diameter / (2 * target.height) };
      const current = { pointerId: event.pointerId, pointerType: event.pointerType, left, top, target, stroke, preview: '' };
      gesture.current = current;
      addPoint(event, current);
      preview.current?.setAttribute('d', `${current.preview}l.01,0`);
    }}
    onPointerMove={event => {
      event.stopPropagation();
      if (event.pointerType !== 'touch') moveTip(event);
      const current = gesture.current;
      if (!current || event.pointerId !== current.pointerId) return;
      addPoint(event, current);
      if (current.frame === undefined) {
        current.frame = requestAnimationFrame(() => {
          current.frame = undefined;
          preview.current?.setAttribute('d', current.preview);
        });
      }
    }}
    onPointerUp={event => event.stopPropagation()}
    onPointerCancel={event => event.stopPropagation()}
  />;
  return <>
    {createPortal(input, canvas)}
    <svg aria-hidden="true" className="absolute inset-0 z-30 h-full w-full pointer-events-none">
      <path ref={preview} fill="none" stroke={highlightColor ?? '#a2acbb'} strokeOpacity={highlightColor ? .45 : .7}
        style={highlightColor ? { mixBlendMode: 'multiply' } : undefined} strokeWidth={diameter} strokeLinecap="round" strokeLinejoin="round" />
      <circle ref={tip} data-testid="brush-tip" r={diameter / 2} visibility="hidden" fill="#ffffff18" stroke="#172033" strokeWidth="1.5" />
    </svg>
  </>;
}

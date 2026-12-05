import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { NarrationTransport } from '../BoundedNarration';
import type { AnimationStep } from '../types';
import { INTRO_ELECTRIC_SECONDS, introDuration, type IntroPlayback } from './playback';

export function useIntroPlayback({ locked, steps, currentStep, audioPlaying, audioRef, getAudioStarts, sheen, excludedPages, canPlaySound }: {
  locked: boolean; steps: AnimationStep[]; currentStep: number; audioPlaying: boolean;
  audioRef: RefObject<NarrationTransport | null>; getAudioStarts: () => Map<string, number>;
  sheen: { id: string; startedAt: number } | null;
  excludedPages: ReadonlySet<string>;
  canPlaySound: (step: AnimationStep, audioStart?: number) => boolean;
}): IntroPlayback {
  const [elapsed, setElapsed] = useState<Record<string, number>>({});
  const starts = useRef<Record<string, number>>({});
  const previous = useRef(-1);
  const sounded = useRef(new Set<string>());
  const wasAudioPlaying = useRef(false);
  useEffect(() => {
    const effects = steps.flatMap((step, index) =>
      step.introEffect && !excludedPages.has(step.pageId ?? '') ? [{ step, index }] : []);
    let frame: number | undefined;
    if (!locked) {
      starts.current = {};
      sounded.current.clear();
      previous.current = -1;
      wasAudioPlaying.current = false;
      setElapsed({});
      return;
    }
    const audioTimes = audioPlaying ? getAudioStarts() : new Map<string, number>();
    const returningToManual = wasAudioPlaying.current && !audioPlaying;
    wasAudioPlaying.current = audioPlaying;
    if (returningToManual) {
      // The narration clock already drove these steps. Keep them finished when manual control resumes.
      starts.current = {};
      previous.current = currentStep;
    } else if (!audioPlaying) {
      const before = previous.current;
      for (const { step, index } of effects) {
        if (index > currentStep || currentStep < before && index >= currentStep) delete starts.current[step.id];
        if (index <= currentStep && (index > before || currentStep < before && index === currentStep) && starts.current[step.id] === undefined) {
          starts.current[step.id] = performance.now();
          sounded.current.delete(step.id);
        }
      }
      previous.current = currentStep;
    }
    const tick = (now: number) => {
      const values: Record<string, number> = {};
      let active = audioPlaying && effects.length > 0;
      if (sheen) {
        const time = (now - sheen.startedAt) / 1000;
        values[sheen.id] = Math.min(INTRO_ELECTRIC_SECONDS, time);
        if (time < INTRO_ELECTRIC_SECONDS) active = true;
      }
      for (const { step, index } of effects) {
        const duration = introDuration(step);
        const audioStart = audioTimes.get(step.id);
        const time = audioPlaying && audioRef.current && audioStart !== undefined
          ? audioRef.current.currentTime - audioStart
          : starts.current[step.id] !== undefined ? Math.max(0, (now - starts.current[step.id]) / 1000) : index <= currentStep ? duration : -1;
        values[step.id] = Math.max(-1, Math.min(duration, time));
        if (time >= 0 && time < duration) active = true;
        if (time < 0) sounded.current.delete(step.id);
        else if (!sounded.current.has(step.id) && time < duration && canPlaySound(step, audioStart)) {
          sounded.current.add(step.id);
          try {
            const audio = new Audio('/sounds/highlight_line.mp3');
            audio.volume = .2;
            audio.play().catch(() => {});
          } catch {}
        }
      }
      setElapsed(old => Object.keys(old).length === Object.keys(values).length && Object.keys(values).every(id => old[id] === values[id]) ? old : values);
      if (active) frame = requestAnimationFrame(tick);
    };
    tick(performance.now());
    return () => { if (frame !== undefined) cancelAnimationFrame(frame); };
  }, [locked, steps, currentStep, audioPlaying, audioRef, getAudioStarts, sheen, excludedPages, canPlaySound]);
  return { locked, elapsed };
}

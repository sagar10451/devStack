import type { AnimationStep } from '../types.ts';
import { SWIPE_SECONDS } from '../swipeReveal.ts';

export const INTRO_ELECTRIC_SECONDS = .9;
export const INTRO_NARRATION_DELAY_SECONDS = INTRO_ELECTRIC_SECONDS + 1;
export const INTRO_SHEEN_VOLUME = .5;
export const INTRO_REVEAL_SECONDS = SWIPE_SECONDS;
export const INTRO_TYPE = 'intro-scene';
export const INTRO_CHANNEL_NAME = 'The Revision League';
export const INTRO_CHAPTER_LABEL = 'Chapter · Highlight';
export interface IntroPlayback { locked: boolean; elapsed: Record<string, number> }
export const INTRO_EDITING: IntroPlayback = { locked: false, elapsed: {} };

// Older lessons represented the automatic branding as two editable steps.
export function withoutIntroBrandingSteps(steps: AnimationStep[]) {
  const isLogo = (step: AnimationStep) => step.id.startsWith('intro-logo-') && step.label === 'Channel logo';
  if (!steps.some(step => isLogo(step) || step.introEffect === 'electricity')) return steps;
  const logos = new Map(steps.filter(isLogo).map(step => [step.pageId, step]));
  return steps.filter(step => !isLogo(step) && step.introEffect !== 'electricity').map(step => {
    const logo = logos.get(step.pageId);
    if (step.introEffect !== 'chapter' || !logo?.cameraPosition || step.cameraPosition) return step;
    return { ...step, cameraPosition: logo.cameraPosition, audioStartTime: step.audioStartTime ?? logo.audioStartTime ?? 0 };
  });
}
export function introDuration(step: AnimationStep) {
  return step.introEffect === 'electricity' ? INTRO_ELECTRIC_SECONDS : INTRO_REVEAL_SECONDS;
}
export function introPlaybackAt(steps: { step: AnimationStep; start: number }[], time: number, logoEffectId?: string): IntroPlayback {
  const elapsed = Object.fromEntries(steps.filter(event => event.step.introEffect).map(event => [event.step.id, time - event.start]));
  if (logoEffectId) elapsed[logoEffectId] = time;
  return { locked: true, elapsed };
}

export function logoSheenStateAt(elapsed: number) {
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  const sweep = clamp((elapsed - .04) / .64);
  const smooth = sweep * sweep * (3 - 2 * sweep);
  const envelope = clamp(elapsed / .07) * clamp((INTRO_ELECTRIC_SECONDS - elapsed) / .12);
  return {
    visible: elapsed >= 0 && elapsed < INTRO_ELECTRIC_SECONDS,
    center: 320 + smooth * 1140,
    opacity: envelope,
    ignition: Math.sin(clamp(elapsed / .16) * Math.PI) ** 2 * envelope,
    glint: Math.sin(clamp((elapsed - .62) / .28) * Math.PI) ** 2 * envelope,
  };
}

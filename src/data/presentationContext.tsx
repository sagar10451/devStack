import { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';

type PresentationTool = 'pointer' | 'laser';

interface PresentationContextValue {
  isPresenting: boolean;
  fullscreenFallback: boolean;
  togglePresentation: () => void;
  registerPresentationGuard: (guard: () => boolean) => () => void;
  presentationTool: PresentationTool;
  setPresentationTool: (tool: PresentationTool) => void;
}

const PresentationContext = createContext<PresentationContextValue>({
  isPresenting: false,
  fullscreenFallback: false,
  togglePresentation: () => {},
  registerPresentationGuard: () => () => {},
  presentationTool: 'pointer',
  setPresentationTool: () => {},
});

export function PresentationProvider({ children }: { children: React.ReactNode }) {
  const [isPresenting, setIsPresenting] = useState(false);
  const [fullscreenFallback, setFullscreenFallback] = useState(false);
  const [presentationTool, setPresentationTool] = useState<PresentationTool>('pointer');
  const guards = useRef(new Set<() => boolean>());
  const registerPresentationGuard = useCallback((guard: () => boolean) => {
    guards.current.add(guard);
    return () => { guards.current.delete(guard); };
  }, []);

  const togglePresentation = useCallback(() => {
    if (!isPresenting) {
      if ([...guards.current].some(guard => !guard())) return;
      const enterPresentation = async () => {
        try {
          await document.documentElement.requestFullscreen?.();
        } catch {
          // The canvas can still present within the available viewport.
        }
        setFullscreenFallback(!document.fullscreenElement);
        setIsPresenting(true);
        setPresentationTool('pointer');
      };
      void enterPresentation();
    } else {
      if (document.fullscreenElement) {
        document.exitFullscreen();
      }
      setFullscreenFallback(false);
      setIsPresenting(false);
    }
  }, [isPresenting]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement && isPresenting && !fullscreenFallback) {
        setIsPresenting(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [isPresenting, fullscreenFallback]);

  useEffect(() => {
    if (!fullscreenFallback) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') togglePresentation();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [fullscreenFallback, togglePresentation]);

  useEffect(() => {
    const el = document.documentElement;
    el.classList.remove('presenting-mode', 'laser-active');
    if (isPresenting) {
      el.classList.add('presenting-mode');
      if (presentationTool === 'laser') {
        el.classList.add('laser-active');
      }
    }
    return () => el.classList.remove('presenting-mode', 'laser-active');
  }, [isPresenting, presentationTool]);

  return (
    <PresentationContext.Provider value={{ isPresenting, fullscreenFallback, togglePresentation, registerPresentationGuard, presentationTool, setPresentationTool }}>
      {children}
    </PresentationContext.Provider>
  );
}

export function usePresentation() {
  return useContext(PresentationContext);
}

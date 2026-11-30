import React, { useLayoutEffect, useRef } from 'react';
import { AbsoluteFill, Composition, cancelRender, continueRender, delayRender, registerRoot, useCurrentFrame } from 'remotion';
import type { VideoSceneAPI } from './VideoScene';
import { VIDEO } from './timeline';

type StageWindow = Window & { __lessonVideo?: VideoSceneAPI; __lessonVideoError?: string };

function Lesson({ jobId }: { jobId: string; frameCount: number }) {
  const frame = useCurrentFrame();
  const iframe = useRef<HTMLIFrameElement>(null);
  const reusable = useRef({ start: -1, end: -1 });
  useLayoutEffect(() => {
    const handle = delayRender(`Prepare lesson frame ${frame}`);
    let active = true;
    const seek = async () => {
      const deadline = Date.now() + 20_000;
      let stage = iframe.current?.contentWindow as StageWindow | null;
      while (active && !stage?.__lessonVideo && !stage?.__lessonVideoError && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 15));
        stage = iframe.current?.contentWindow as StageWindow | null;
      }
      if (!active) return;
      if (!stage?.__lessonVideo || stage.__lessonVideoError) {
        throw new Error(stage?.__lessonVideoError ?? 'The lesson preview did not become ready.');
      }
      if (frame < reusable.current.start || frame >= reusable.current.end) {
        const result = await stage.__lessonVideo.seekFrame(frame);
        if (active) reusable.current = { start: frame, end: result.reuseUntilFrame };
      }
      if (active) continueRender(handle);
    };
    void seek().catch(error => { if (active) cancelRender(error); });
    return () => { active = false; continueRender(handle); };
  }, [frame]);

  return (
    <AbsoluteFill style={{ backgroundColor: '#0b0d0f' }}>
      <iframe ref={iframe} src={`/__video-render?job=${encodeURIComponent(jobId)}`} title="Lesson"
        style={{ width: '100%', height: '100%', border: 0, display: 'block' }} />
    </AbsoluteFill>
  );
}

const Root = () => (
  <Composition id="Lesson" component={Lesson} fps={VIDEO.fps} width={VIDEO.width} height={VIDEO.height}
    durationInFrames={1} defaultProps={{ jobId: '', frameCount: 1 }}
    calculateMetadata={({ props }) => ({ durationInFrames: props.frameCount })} />
);
registerRoot(() => React.createElement(Root));

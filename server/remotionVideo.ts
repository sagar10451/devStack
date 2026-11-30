import { availableParallelism } from 'node:os';
import type { BrowserLog } from '@remotion/renderer';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';

export async function renderRemotionVideo({
  projectRoot, work, baseURL, jobId, frameCount, output, signal, onBundleReady, onStart, onProgress,
}: {
  projectRoot: string;
  work: string;
  baseURL: string;
  jobId: string;
  frameCount: number;
  output: string;
  signal: AbortSignal;
  onBundleReady: (directory: string) => void;
  onStart: () => void;
  onProgress: (framesRendered: number) => void;
}) {
  const { bundle } = await import('@remotion/bundler');
  const { makeCancelSignal, renderMedia, selectComposition } = await import('@remotion/renderer');
  signal.throwIfAborted();
  const emptyPublicDir = join(work, 'remotion-public');
  await mkdir(emptyPublicDir);
  const directory = await bundle({
    entryPoint: join(projectRoot, 'src/canvas/video/remotionEntry.tsx'),
    outDir: join(work, 'remotion'),
    publicDir: emptyPublicDir,
  });
  signal.throwIfAborted();
  onBundleReady(directory);
  const serveUrl = `${baseURL}/__video-export/${jobId}/remotion/`;
  const inputProps = { jobId, frameCount };
  const onBrowserLog = ({ type, text }: BrowserLog) => {
    if (type === 'error') console.error('[remotion]', text);
  };
  const composition = await selectComposition({ serveUrl, id: 'Lesson', inputProps, logLevel: 'info', onBrowserLog });
  signal.throwIfAborted();
  const { cancel, cancelSignal } = makeCancelSignal();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await renderMedia({
      serveUrl, composition, inputProps, outputLocation: output, cancelSignal,
      codec: 'h264', concurrency: Math.min(4, availableParallelism()),
      crf: 18, x264Preset: 'fast', pixelFormat: 'yuv420p',
      muted: true, logLevel: 'info', onStart, onBrowserLog,
      onProgress: ({ renderedFrames }) => onProgress(renderedFrames),
    });
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

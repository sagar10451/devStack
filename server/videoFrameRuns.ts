interface FrameRun {
  file: string;
  start: number;
  end: number;
}

export function createFrameRunManifest(runs: readonly FrameRun[], fps: number) {
  if (!runs.length) throw new Error('No video frames were captured.');
  const lines = ['ffconcat version 1.0'];
  const addImage = (file: string) => lines.push(`file ${file}`, `option framerate ${fps}`);
  const microsecondsAt = (frame: number) => Math.round(frame * 1_000_000 / fps);
  for (const run of runs) {
    addImage(run.file);
    // Round boundaries before subtracting so long exports cannot accumulate drift.
    const duration = microsecondsAt(run.end) - microsecondsAt(run.start);
    lines.push(`duration ${(duration / 1_000_000).toFixed(6)}`);
  }
  // The final input timestamp gives the fps filter the end of the last hold.
  // The encoder's exact output frame limit excludes this extra input image.
  addImage(runs[runs.length - 1].file);
  return lines.join('\n') + '\n';
}

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isLessonCanvasData } from '../src/canvas/canvasSnapshot.ts';

export async function readCanvasSnapshot(path: string) {
  try {
    const contents = await readFile(path, 'utf8');
    const revision = createHash('sha256').update(contents).digest('hex');
    return { contents, revision };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function writeAtomically(path: string, contents: string) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents, 'utf8');
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

// The caller serializes saves and deletes, so checking the revision and
// publishing the replacement form one operation for each lesson.
export async function saveCanvasSnapshot(path: string, data: unknown, expectedRevision: unknown) {
  if (!isLessonCanvasData(data)) throw new Error('The canvas snapshot has no valid document.');
  const previous = await readCanvasSnapshot(path);
  if (expectedRevision !== (previous?.revision ?? null)) return null;
  const contents = JSON.stringify(data);
  if (contents === previous?.contents) return previous.revision;
  await mkdir(dirname(path), { recursive: true });
  if (previous) await writeAtomically(`${path}.previous`, previous.contents);
  await writeAtomically(path, contents);
  return createHash('sha256').update(contents).digest('hex');
}

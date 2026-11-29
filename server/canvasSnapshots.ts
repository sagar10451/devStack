import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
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

export function canvasRecoveryPath(path: string, id: unknown) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('Invalid recovery draft ID.');
  }
  return join(`${path}.recovery`, `${id}.json`);
}

export async function listCanvasRecoveries(path: string) {
  const directory = `${path}.recovery`;
  try {
    const files = await readdir(directory, { withFileTypes: true });
    const drafts = await Promise.all(files.filter(file => file.isFile() && file.name.endsWith('.json')).map(async file => {
      try {
        return { id: file.name.slice(0, -5), updatedAt: (await stat(join(directory, file.name))).mtimeMs };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        return null;
      }
    }));
    return drafts.filter(draft => draft !== null).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

export async function restoreCanvasRecovery(path: string, id: unknown, expectedRevision: unknown, expectedDraftRevision: unknown) {
  const draftPath = canvasRecoveryPath(path, id);
  const draft = await readCanvasSnapshot(draftPath);
  if (!draft || draft.revision !== expectedDraftRevision) return null;
  const data = JSON.parse(draft.contents);
  // Keep temporary step clips in the archived recovery copy, just as the regular editor does in memory.
  if (isLessonCanvasData(data)) {
    data.animationSteps = data.animationSteps.map(step => step.audio?.data ? { ...step, audio: { ...step.audio, data: '' } } : step);
  }
  const revision = await saveCanvasSnapshot(path, data, expectedRevision);
  if (revision) await rename(draftPath, `${draftPath}.restored`).catch(() => {});
  return revision;
}

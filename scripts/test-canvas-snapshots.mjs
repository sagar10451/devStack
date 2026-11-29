import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCanvasSnapshot, saveCanvasSnapshot } from '../server/canvasSnapshots.ts';

function lesson(records, highlightRegions = []) {
  return {
    version: 2, meta: { title: 'Save fixture' }, animationSteps: [], highlightRegions,
    snapshot: { document: { store: {
      'page:a': { id: 'page:a', typeName: 'page' }, ...records,
    } } },
  };
}

test('a stale editor cannot replace a lesson or its previous save', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'devstack-snapshot-test-'));
  try {
    const path = join(dir, 'lesson.json');
    const blank = lesson({});
    assert.equal(await readCanvasSnapshot(path), null);
    const blankRevision = await saveCanvasSnapshot(path, blank, null);
    const image = { id: 'shape:image', typeName: 'shape', type: 'image' };
    const draft = { id: 'draft', imageShapeId: image.id, type: 'glow', requiresQueue: true };
    const rich = lesson({ [image.id]: image }, [draft]);
    const richRevision = await saveCanvasSnapshot(path, rich, blankRevision);
    assert.notEqual(richRevision, blankRevision);
    for (const stale of [null, undefined, blankRevision]) {
      assert.equal(await saveCanvasSnapshot(path, blank, stale), null);
    }
    assert.equal((await readCanvasSnapshot(path)).revision, richRevision);
    assert.deepEqual(JSON.parse((await readCanvasSnapshot(path)).contents), rich);
    assert.deepEqual(JSON.parse((await readCanvasSnapshot(path + '.previous')).contents), blank);
    await assert.rejects(saveCanvasSnapshot(path, { ...blank, snapshot: null }, richRevision), /no valid document/);
    assert.deepEqual(JSON.parse((await readCanvasSnapshot(path)).contents), rich);
    const edited = { ...rich, meta: { title: 'Updated fixture' } };
    await saveCanvasSnapshot(path, edited, richRevision);
    assert.deepEqual(JSON.parse((await readCanvasSnapshot(path)).contents), edited);
    assert.deepEqual(JSON.parse((await readCanvasSnapshot(path + '.previous')).contents), rich);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

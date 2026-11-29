import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { canvasRecoveryPath, listCanvasRecoveries, readCanvasSnapshot, restoreCanvasRecovery, saveCanvasSnapshot } from '../server/canvasSnapshots.ts';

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

test('recovery requires the reviewed revisions and preserves other drafts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'devstack-recovery-test-'));
  try {
    const path = join(dir, 'lesson.json');
    const saved = lesson({});
    const draft = { ...saved, meta: { title: 'Draft' } };
    const id = randomUUID(), otherId = randomUUID();
    const savedRevision = await saveCanvasSnapshot(path, saved, null);
    const draftRevision = await saveCanvasSnapshot(canvasRecoveryPath(path, id), draft, null);
    await saveCanvasSnapshot(canvasRecoveryPath(path, otherId), saved, null);
    assert.equal(await restoreCanvasRecovery(path, id, 'stale', draftRevision), null);
    assert.equal(await restoreCanvasRecovery(path, id, savedRevision, 'stale'), null);
    assert.deepEqual(JSON.parse((await readCanvasSnapshot(path)).contents), saved);
    assert.ok(await restoreCanvasRecovery(path, id, savedRevision, draftRevision));
    assert.deepEqual(JSON.parse((await readCanvasSnapshot(path)).contents), draft);
    assert.deepEqual(JSON.parse((await readCanvasSnapshot(path + '.previous')).contents), saved);
    assert.deepEqual((await listCanvasRecoveries(path)).map(item => item.id), [otherId]);
    assert.deepEqual(JSON.parse((await readCanvasSnapshot(canvasRecoveryPath(path, id) + '.restored')).contents), draft);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

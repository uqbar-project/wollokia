import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { workspaceTools } from './workspace-tools.mjs';

test('edits exact text and keeps file tools inside the exercise', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wollokia-tools-'));
  try {
    const [list, read, patch] = (await workspaceTools(directory)).map(tool => tool.run);
    const original = 'class Pepita {}\n';
    await writeFile(join(directory, 'solucion.wlk'), original);
    await symlink(tmpdir(), join(directory, 'externo'));
    assert.deepEqual(await list(), ['solucion.wlk']);
    assert.equal(await read({ path: 'solucion.wlk' }), original);
    await assert.rejects(read({ path: '../outside.wlk' }));
    await assert.rejects(patch({ path: 'externo/outside.wlk', before: null, after: '' }));
    await assert.rejects(patch({ path: 'solucion.wlk', before: 'class Otro {}', after: '' }));
    assert.equal(await readFile(join(directory, 'solucion.wlk'), 'utf8'), original);
    await patch({ path: 'solucion.wlk', before: '{}', after: '{ var energia = 0 }' });
    assert.equal(await read({ path: 'solucion.wlk' }), 'class Pepita { var energia = 0 }\n');
    await patch({ path: 'otro.wlk', before: null, after: 'object otro {}' });
    await assert.rejects(patch({ path: 'otro.wlk', before: null, after: '' }));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

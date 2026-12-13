import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    symlinkSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { parseAssetKey, readAssetConsumers } from '../../../../scripts/prepare-game-assets/read-game-selection.ts';

it('finds both games selecting the shared pillar', async () => {
    const result = await readAssetConsumers(process.cwd(), { kind: 'model', id: 'signal-pillar' });
    expect(result.right?.map(({ app }) => app)).toEqual(expect.arrayContaining(['ar-eye-hunter-v1', 'relic-hunters-v1']));
});

it('reads current selections without preparing models or emitting game files', async ({ onTestFinished }) => {
    const root = mkdtempSync(join(tmpdir(), 'selection-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const game = join(root, 'apps/mini');
    mkdirSync(game, { recursive: true });
    const path = join(game, 'game-assets.json');
    const budget = { bytes: 1, materials: 1, triangles: 1 };
    writeFileSync(path, JSON.stringify([{ id: 'tree', budget }]));
    expect((await readAssetConsumers(root, { kind: 'model', id: 'tree' })).right).toEqual([{ app: 'mini', layouts: [] }]);
    expect(existsSync(join(game, '.artifacts'))).toBe(false);
    writeFileSync(path, '[]');
    expect((await readAssetConsumers(root, { kind: 'model', id: 'tree' })).right).toEqual([]);
    writeFileSync(path, '[{}]');
    expect((await readAssetConsumers(root, { kind: 'model', id: 'tree' })).left).toMatch(/mini.*id/);
    rmSync(path);
    writeFileSync(join(game, 'game-layouts.json'), '["park"]');
    expect((await readAssetConsumers(root, { kind: 'layout', id: 'park' })).left).toMatch(/mini.*game-assets.json/);
});

it('parses a source key relative to assets/3d', () => {
    expect(parseAssetKey('layouts/park').right).toEqual({ kind: 'layout', id: 'park' });
    expect(parseAssetKey('park').right).toEqual({ kind: 'model', id: 'park' });
});

it.each(['../tree', 'layouts/', '/tree', 'layouts/park/tree'])('rejects an ambiguous source key %s', (key) => {
    expect(parseAssetKey(key).left).toContain(key);
});

it('surfaces redirected app selections instead of silently losing a consumer', async ({ onTestFinished }) => {
    const root = mkdtempSync(join(tmpdir(), 'selection-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'apps'));
    mkdirSync(join(root, 'outside'));
    writeFileSync(join(root, 'outside/game-assets.json'), '[]');
    symlinkSync('../outside', join(root, 'apps/redirected-game'));
    const result = await readAssetConsumers(root, { kind: 'model', id: 'tree' });
    expect(result.left).toMatch(/redirected-game.*redirected path/);
});

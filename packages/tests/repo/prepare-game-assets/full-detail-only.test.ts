import {
    cpSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { decodeAssetSelection } from '../../../../scripts/prepare-game-assets/asset-description.ts';
import { prepareGameAssets } from '../../../../scripts/prepare-game-assets/prepare-game-assets.ts';

const pillar = {
    id: 'signal-pillar',
    budget: { bytes: 262144, triangles: 2000, materials: 1, textureSize: 512, textureBytes: 5592400 }
};

it('publishes only the unchanged full-detail model for a game that opts out of lower levels', async ({ onTestFinished }) => {
    const root = mkdtempSync(join(tmpdir(), 'game-detail-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    cpSync('assets/3d/signal-pillar', join(root, 'assets/3d/signal-pillar'), { recursive: true });
    const adaptive = join(root, 'apps/adaptive');
    const fixed = join(root, 'apps/fixed');
    mkdirSync(adaptive, { recursive: true });
    mkdirSync(fixed);
    writeFileSync(join(adaptive, 'game-assets.json'), JSON.stringify([pillar]));
    const selection = join(fixed, 'game-assets.json');
    writeFileSync(selection, JSON.stringify([{ ...pillar, fullDetailOnly: true }]));

    const original = await prepareGameAssets(root, 'adaptive');
    const single = await prepareGameAssets(root, 'fixed');
    if (!original.right || !single.right) {
        throw new Error(original.left ?? single.left);
    }
    const levels = original.right.index[pillar.id];
    expect(levels.length).toBeGreaterThan(1);
    expect(single.right.index[pillar.id]).toEqual([levels[0]]);
    expect(readdirSync(single.right.directory).filter((file) => file.endsWith('.glb'))).toEqual([levels[0].file]);
    expect(readFileSync(join(single.right.directory, levels[0].file))).toEqual(readFileSync(join(original.right.directory, levels[0].file)));

    const budget = { ...pillar.budget, triangles: 1 };
    writeFileSync(selection, JSON.stringify([{ ...pillar, fullDetailOnly: true, budget }]));
    expect((await prepareGameAssets(root, 'fixed')).left).toMatch(/prepared.*triangles/);
});

it('rejects a string that could silently enable full-detail-only preparation', () => {
    expect(decodeAssetSelection([{ ...pillar, fullDetailOnly: 'false' }]).left).toMatch(/fullDetailOnly.*boolean/);
});

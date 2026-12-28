import { NodeIO } from '@gltf-transform/core';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';

import {
    decodeAssetDescription,
    decodeAssetSelection
} from '../../../../scripts/prepare-game-assets/asset-description.ts';
import { optimizeAsset } from '../../../../scripts/prepare-game-assets/optimize-asset.ts';
import { readAssetSource } from '../../../../scripts/prepare-game-assets/read-asset-source.ts';

const id = 'atlas-beacon';
const budget = {
    bytes: 589824,
    triangles: 4800,
    materials: 1,
    textureSize: 256,
    textureBytes: 1398100,
    animationSeconds: 6
};

it('rejects an ambiguous vertex layout switch', () => {
    const selection = decodeAssetSelection([{ id, budget, separateVertexAttributes: 'false' }]);
    expect(selection.left).toMatch(/separateVertexAttributes.*boolean/);
});

it('reduces transfer size without changing any beacon vertex, index or animation sample', async () => {
    const source = await readAssetSource(resolve('assets/3d', id), id, 'asset.json');
    if (!source.right) {
        throw Error(source.left);
    }
    const original = { id, budget };
    const description = decodeAssetDescription(source.right.metadata, original);
    const selection = decodeAssetSelection([{ ...original, separateVertexAttributes: true }]);
    if (!description.right || !selection.right) {
        throw Error(description.left ?? selection.left);
    }
    const baseline = await optimizeAsset(source.right.glb, description.right, original);
    const candidate = await optimizeAsset(source.right.glb, description.right, selection.right[0]);
    if (!baseline.right || !candidate.right) {
        throw Error(baseline.left ?? candidate.left);
    }
    expect(candidate.right).toHaveLength(baseline.right.length);
    const io = new NodeIO();
    for (const [index, level] of baseline.right.entries()) {
        const packed = candidate.right[index];
        expect(gzipSync(packed.bytes).length).toBeLessThan(gzipSync(level.bytes).length);
        const before = await io.readBinary(level.bytes);
        const after = await io.readBinary(packed.bytes);
        const expected = before.getRoot().listAccessors();
        const actual = after.getRoot().listAccessors();
        expect(actual).toHaveLength(expected.length);
        for (const [i, accessor] of expected.entries()) {
            expect(actual[i].getArray()).toEqual(accessor.getArray());
        }
    }
});

import { readFileSync } from 'node:fs';

import { optimizeAsset, type PreparedAssetLevel } from '../../../scripts/prepare-game-assets/optimize-asset.ts';
import type { ModelLevel } from '../../game-assets/model-quality.ts';

export function toModelLevels(levels: readonly PreparedAssetLevel[], heightMetres: number, prefix = ''): ModelLevel[] {
    return levels.map(({ bytes, textureBytes, textureSize, clipSeconds }, index) => ({
        file: prefix + index,
        bytes: bytes.byteLength,
        textureBytes,
        heightMetres,
        textureSize,
        clipSeconds
    }));
}

export async function prepareModelLevels(id: string): Promise<PreparedAssetLevel[]> {
    const directory = 'assets/3d/' + id;
    const description = JSON.parse(readFileSync(directory + '/asset.json', 'utf8'));
    const result = await optimizeAsset(readFileSync(directory + '/' + id + '.glb'), description, { id, budget: description.budget });
    if (!result.right) {
        throw new Error(result.left);
    }
    return result.right;
}

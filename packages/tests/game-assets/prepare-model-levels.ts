import { readFileSync } from 'node:fs';

import { optimizeAsset, type PreparedAssetLevel } from '../../../scripts/prepare-game-assets/optimize-asset.ts';

export async function prepareModelLevels(id: string): Promise<PreparedAssetLevel[]> {
    const directory = 'assets/3d/' + id;
    const description = JSON.parse(readFileSync(directory + '/asset.json', 'utf8'));
    const result = await optimizeAsset(readFileSync(directory + '/' + id + '.glb'), description, description.budget);
    if (!result.right) {
        throw new Error(result.left);
    }
    return result.right;
}

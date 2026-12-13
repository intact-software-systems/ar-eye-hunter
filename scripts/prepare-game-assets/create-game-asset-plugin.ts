import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import type { Plugin } from 'vite';

import type { GameLayout } from '../../packages/game-assets/layout.ts';
import type { ModelLevel } from '../../packages/game-assets/model-quality.ts';

import { prepareGameAssets } from './prepare-game-assets.ts';

/** The development server serves the prepared directory. Production receives only selected files. */
export async function createGameAssetPlugin(appDirectory: string): Promise<Plugin> {
    const prepared = await prepareGameAssets(resolve(appDirectory, '../..'), basename(appDirectory));
    if (!prepared.right) {
        throw new Error(prepared.left);
    }
    const { directory, index, layouts } = prepared.right;
    const scenery: Record<string, GameLayout> = {};
    for (const [id, { placements, referenceSpanMetres, environment }] of Object.entries(layouts)) {
        scenery[id] = { placements, referenceSpanMetres, environment };
    }
    return {
        name: 'rallar-game-assets',
        config(_, environment) {
            const folder = environment.command === 'build' ? 'assets' : '.artifacts/game-assets';
            const files: Record<string, ModelLevel[]> = {};
            for (const [id, levels] of Object.entries(index)) {
                files[id] = levels.map(({ file, bytes, textureBytes, heightMetres, textureSize, clipSeconds }) => ({
                    file: `${folder}/${file}`,
                    bytes,
                    textureBytes,
                    heightMetres,
                    textureSize,
                    clipSeconds
                }));
            }
            return {
                define: {
                    'import.meta.env.GAME_ASSET_FILES': JSON.stringify(files),
                    'import.meta.env.GAME_ASSET_LAYOUTS': JSON.stringify(scenery)
                }
            };
        },
        async generateBundle() {
            for (const { file } of Object.values(index).flat()) {
                const source = await readFile(resolve(directory, file));
                this.emitFile({ type: 'asset', fileName: `assets/${file}`, source });
            }
        }
    };
}

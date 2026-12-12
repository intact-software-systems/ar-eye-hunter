import { globSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
    basename,
    dirname,
    resolve
} from 'node:path';
import { defineConfig } from 'vite';

import type { AssetDescription } from '../../scripts/prepare-game-assets/asset-description.ts';
import { prepareGameAssets, type PreparedGameAssets } from '../../scripts/prepare-game-assets/prepare-game-assets.ts';

export interface StudioAsset {
    readonly id: string;
    readonly game: string;
    readonly label: string;
    readonly levels: PreparedGameAssets['index'][string];
    readonly attachments: readonly string[];
}

const labels = new Map([['ar-eye-hunter-v1', 'AR Eye Hunter'], ['relic-hunters-v1', 'Relic Hunters']]);

export default defineConfig(async ({ command }) => {
    const build = { outDir: '../../tmp/game-asset-studio', emptyOutDir: true };
    if (command !== 'build') {
        return { build, appType: 'mpa' as const };
    }
    const root = resolve(import.meta.dirname, '../..');
    const collection: StudioAsset[] = [];
    const files = new Map<string, string>();
    const paths = globSync('apps/*/game-assets.json', { cwd: root });
    for (const path of paths.sort()) {
        const game = basename(dirname(path));
        const label = labels.get(game) ?? game;
        const prepared = await prepareGameAssets(root, game);
        if (!prepared.right) {
            throw new Error(prepared.left);
        }
        const { directory, index } = prepared.right;
        for (const [id, levels] of Object.entries(index)) {
            // Preparation has validated the description for this selection.
            const description: AssetDescription = JSON.parse(
                await readFile(resolve(root, 'assets/3d', id, 'asset.json'), 'utf8')
            );
            collection.push({ id, game, label, levels, attachments: description.animation?.attachments ?? [] });
            for (const { file } of levels) {
                files.set(`${game}/${file}`, resolve(directory, file));
            }
        }
    }

    return {
        build,
        define: { STUDIO_ASSETS: JSON.stringify(collection) },
        plugins: [{
            name: 'studio-collection',
            async generateBundle() {
                for (const [fileName, path] of files) {
                    this.emitFile({ type: 'asset', fileName, source: await readFile(path) });
                }
            }
        }]
    };
});

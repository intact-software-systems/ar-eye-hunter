import { createHash } from 'node:crypto';
import {
    link,
    mkdir,
    mkdtemp,
    readFile,
    realpath,
    rename,
    rm,
    writeFile
} from 'node:fs/promises';
import { join } from 'node:path';

import type { GameLayouts } from '../../packages/game-assets/layout.ts';
import { Either } from '../../packages/shared/resilience/Either.ts';

import {
    decodeAssetDescription,
    decodeAssetSelection,
    identifier,
    type SelectedAsset
} from './asset-description.ts';
import { optimizeAsset, type ModelMeasurements } from './optimize-asset.ts';
import type { TextureCost } from './prepare-textures.ts';
import { readAssetSource } from './read-asset-source.ts';
import { readGameLayouts } from './read-game-layouts.ts';

export interface PreparedGameAssets {
    readonly layouts: GameLayouts;
    readonly directory: string;
    readonly index: Readonly<Record<string, readonly GameAssetFile[]>>;
}

interface GameAssetFile extends TextureCost, ModelMeasurements {
    readonly file: string;
    readonly heightMetres: number;
    readonly digest: string;
    readonly bytes: number;
}

interface AssetPublication {
    readonly sources: string;
    readonly selection: readonly SelectedAsset[];
    readonly layouts: GameLayouts;
    readonly directory: string;
}

export async function prepareGameAssets(
    repositoryRoot: string,
    app: string
): Promise<Either<string, PreparedGameAssets>> {
    if (!identifier.test(app)) {
        return Either.ofLeft(`App ID actual ${app}, expected lowercase kebab-case`);
    }

    try {
        const root = await realpath(repositoryRoot);
        const appDirectory = join(root, 'apps', app);
        const selectionPath = join(appDirectory, 'game-assets.json');
        if (await realpath(selectionPath) !== selectionPath) {
            return Either.ofLeft(`${app} selection actual redirected path, expected local game-assets.json`);
        }
        const selection = decodeAssetSelection(JSON.parse(await readFile(selectionPath, 'utf8')));
        if (!selection.right) {
            return Either.ofLeft(`${app} ${selection.left}`);
        }

        const sources = join(root, 'assets/3d');
        const layouts = await readGameLayouts(appDirectory, sources, selection.right);
        if (!layouts.right) {
            return Either.ofLeft(`${app} ${layouts.left}`);
        }

        const artifacts = join(appDirectory, '.artifacts');
        const directory = join(artifacts, 'game-assets');
        for (const path of [artifacts, directory]) {
            await mkdir(path, { recursive: true });
            if (await realpath(path) !== path) {
                return Either.ofLeft(`${app} output actual redirected path, expected local .artifacts/game-assets`);
            }
        }
        return await publishGameAssets({ sources, selection: selection.right, layouts: layouts.right, directory });
    }
    catch (error) {
        return Either.ofLeft(
            `${app} preparation actual ${String(error)}, expected readable selection and writable output`
        );
    }
}

async function publishGameAssets(
    { sources, selection, layouts, directory }: AssetPublication
): Promise<Either<string, PreparedGameAssets>> {
    const staging = await mkdtemp(join(directory, '.stage-'));
    try {
        const index: Record<string, readonly GameAssetFile[]> = {};
        for (const selected of selection) {
            const staged = await writeStagedAsset(join(sources, selected.id), selected, staging);
            if (!staged.right) {
                return Either.ofLeft(`${selected.id} ${staged.left}`);
            }
            index[selected.id] = staged.right;
        }

        await writeFile(join(staging, 'index.json'), JSON.stringify(index, null, 2) + '\n');
        for (const { file, digest } of Object.values(index).flat()) {
            const destination = join(directory, file);
            try {
                await link(join(staging, file), destination);
            }
            catch (error) {
                if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) {
                    throw error;
                }
                if (
                    await realpath(destination) !== destination || computeDigest(await readFile(destination)) !== digest
                ) {
                    return Either.ofLeft(
                        `${file} expected local GLB matching digest. Remove the conflicting output before preparing again.`
                    );
                }
            }
        }
        await rename(join(staging, 'index.json'), join(directory, 'index.json'));
        return Either.ofRight({ directory, index, layouts });
    }
    finally {
        try {
            await rm(staging, { recursive: true, force: true });
        }
        catch (error) {
            console.warn(`Could not remove staging directory ${staging}. ${String(error)}`);
        }
    }
}

async function writeStagedAsset(
    source: string,
    selected: SelectedAsset,
    staging: string
): Promise<Either<string, GameAssetFile[]>> {
    try {
        const asset = await readAssetSource(source, selected.id, 'asset.json');
        if (!asset.right) {
            return Either.ofLeft(String(asset.left));
        }
        const description = decodeAssetDescription(asset.right.metadata, selected);
        if (!description.right) {
            return Either.ofLeft(`metadata ${description.left}`);
        }
        const { min, max } = description.right.bounds;
        const heightMetres = max[1] - min[1];
        if (heightMetres <= 0) {
            return Either.ofLeft(`bounds actual ${heightMetres} m, expected positive height for LOD projection`);
        }
        const prepared = await optimizeAsset(asset.right.glb, description.right, selected.budget);
        if (!prepared.right) {
            return Either.ofLeft(`export ${prepared.left}`);
        }

        const levels: GameAssetFile[] = [];
        for (const { bytes, ...measurements } of prepared.right) {
            const digest = computeDigest(bytes);
            const file = `${selected.id}.${digest}.glb`;
            await writeFile(join(staging, file), bytes);
            levels.push({ file, digest, heightMetres, bytes: bytes.byteLength, ...measurements });
        }
        return Either.ofRight(levels);
    }
    catch (error) {
        return Either.ofLeft(`asset preparation actual ${String(error)}, expected asset.json and a self-contained GLB`);
    }
}

function computeDigest(bytes: Uint8Array) {
    return createHash('sha256').update(bytes).digest('hex');
}

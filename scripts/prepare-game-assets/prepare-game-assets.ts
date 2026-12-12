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

import { Either } from '../../packages/shared/resilience/Either.ts';

import {
    decodeAssetDescription,
    decodeAssetSelection,
    identifier,
    type SelectedAsset
} from './asset-description.ts';
import { optimizeAsset } from './optimize-asset.ts';
import type { TextureCost } from './prepare-textures.ts';

export interface PreparedGameAssets {
    readonly directory: string;
    readonly index: Readonly<Record<string, readonly GameAssetFile[]>>;
}

interface GameAssetFile extends TextureCost {
    readonly file: string;
    readonly digest: string;
    readonly bytes: number;
    readonly triangles: number;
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

        const artifacts = join(appDirectory, '.artifacts');
        const directory = join(artifacts, 'game-assets');
        for (const path of [artifacts, directory]) {
            await mkdir(path, { recursive: true });
            if (await realpath(path) !== path) {
                return Either.ofLeft(`${app} output actual redirected path, expected local .artifacts/game-assets`);
            }
        }
        return await publishGameAssets(join(root, 'assets/3d'), selection.right, directory);
    }
    catch (error) {
        return Either.ofLeft(
            `${app} preparation actual ${String(error)}, expected readable selection and writable output`
        );
    }
}

async function publishGameAssets(
    sources: string,
    selection: readonly SelectedAsset[],
    directory: string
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
        return Either.ofRight({ directory, index });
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
        const descriptionPath = join(source, 'asset.json');
        const exportPath = join(source, `${selected.id}.glb`);
        for (const path of [descriptionPath, exportPath]) {
            if (await realpath(path) !== path) {
                return Either.ofLeft(`source actual redirected path, expected local ${path}`);
            }
        }
        const description = decodeAssetDescription(JSON.parse(await readFile(descriptionPath, 'utf8')), selected);
        if (!description.right) {
            return Either.ofLeft(`metadata ${description.left}`);
        }
        const raw = await readFile(exportPath);
        const prepared = await optimizeAsset(raw, description.right, selected.budget);
        if (!prepared.right) {
            return Either.ofLeft(`export ${prepared.left}`);
        }

        const levels: GameAssetFile[] = [];
        for (const { bytes, triangles, textureBytes, textureSize } of prepared.right) {
            const digest = computeDigest(bytes);
            const file = `${selected.id}.${digest}.glb`;
            await writeFile(join(staging, file), bytes);
            levels.push({ file, digest, bytes: bytes.byteLength, triangles, textureBytes, textureSize });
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

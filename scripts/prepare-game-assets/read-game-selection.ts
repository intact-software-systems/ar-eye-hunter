import { readdirSync, statSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import type { LayoutPlacement } from '../../packages/game-assets/layout.ts';
import { Either } from '../../packages/shared/resilience/Either.ts';

import {
    decodeAssetSelection,
    identifier,
    type SelectedAsset
} from './asset-description.ts';
import { readGameLayouts, type PreparedLayouts } from './read-game-layouts.ts';

interface GameSelection {
    readonly appDirectory: string;
    readonly sources: string;
    readonly selection: readonly SelectedAsset[];
    readonly layouts: PreparedLayouts;
}

export interface AssetKey {
    readonly kind: 'model' | 'layout';
    readonly id: string;
}

export interface AssetConsumer {
    readonly app: string;
    readonly layouts: readonly {
        readonly id: string;
        readonly placements: readonly Pick<LayoutPlacement, 'id' | 'anchor' | 'model'>[];
    }[];
}

export function parseAssetKey(key: string): Either<string, AssetKey> {
    const layout = key.startsWith('layouts/');
    const id = layout ? key.slice('layouts/'.length) : key;
    if (!identifier.test(id)) {
        return Either.ofLeft(`Asset key actual ${key}, expected <model-id> or layouts/<layout-id>`);
    }
    return Either.ofRight({ kind: layout ? 'layout' : 'model', id });
}

export function readGameNames(root: string): string[] {
    const apps = join(root, 'apps');
    const games: string[] = [];
    for (const app of readdirSync(apps)) {
        const directory = join(apps, app);
        if (!statSync(directory).isDirectory()) {
            continue;
        }
        const files = readdirSync(directory);
        if (files.includes('game-assets.json') || files.includes('game-layouts.json')) {
            games.push(app);
        }
    }
    return games.sort();
}

// A selection is a build dependency. Placement bindings cannot establish dynamic use in game code.
export async function readAssetConsumers(
    root: string,
    target: AssetKey
): Promise<Either<string, readonly AssetConsumer[]>> {
    const games: AssetConsumer[] = [];
    for (const app of readGameNames(root)) {
        const game = await readGameSelection(root, app);
        if (!game.right) {
            return Either.ofLeft(String(game.left));
        }
        const { selection, layouts } = game.right;
        const selected = target.kind === 'layout'
            ? Object.hasOwn(layouts, target.id)
            : selection.some(({ id }) => id === target.id);
        if (!selected) {
            continue;
        }
        const ids = target.kind === 'layout' ? [target.id] : Object.keys(layouts);
        const bindings = ids.map((id) => {
            const placements = layouts[id].placements.filter(({ model }) =>
                target.kind === 'layout' || model === target.id
            );
            return { id, placements: placements.map(({ id, anchor, model }) => ({ id, anchor, model })) };
        });
        games.push({ app, layouts: bindings });
    }
    return Either.ofRight(games);
}

export async function readGameSelection(repositoryRoot: string, app: string): Promise<Either<string, GameSelection>> {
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
        return Either.ofRight({ appDirectory, sources, selection: selection.right, layouts: layouts.right });
    }
    catch (error) {
        return Either.ofLeft(`${app} selection actual ${String(error)}, expected readable game selections`);
    }
}

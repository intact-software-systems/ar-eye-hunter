import { Ajv } from 'ajv';
import {
    lstat,
    readFile,
    realpath
} from 'node:fs/promises';
import { join } from 'node:path';

import type {
    GameLayout,
    LayoutAnchor,
    LayoutPlacement
} from '../../packages/game-assets/layout.ts';
import type { ApiJsonValue } from '../../packages/shared/api/api-json-value.ts';
import { Either } from '../../packages/shared/resilience/Either.ts';

import { identifier, type SelectedAsset } from './asset-description.ts';
import { readAssetSource } from './read-asset-source.ts';
import { readLayoutGraph, readWorldTransform, type LayoutGraph, type LayoutTransform } from './read-layout-graph.ts';

export interface LayoutInteraction extends LayoutAnchor {
    readonly action: string;
}

export interface LayoutCollisionBox extends Omit<LayoutAnchor, 'scale'> {
    readonly dimensions: LayoutTransform['scale'];
}

export interface PreparedLayout extends GameLayout {
    readonly spawns: readonly LayoutAnchor[];
    readonly interactions: readonly LayoutInteraction[];
    readonly collisionBoxes: readonly LayoutCollisionBox[];
}

export type PreparedLayouts = Readonly<Record<string, PreparedLayout>>;

interface LayoutDescription {
    readonly id: string;
    readonly sourceRevision: string;
    readonly creator: string;
    readonly rights: string;
    readonly referenceSpanMetres?: number;
    readonly placements: readonly Pick<LayoutPlacement, 'id' | 'anchor' | 'model'>[];
    readonly spawns?: readonly Pick<LayoutAnchor, 'id' | 'anchor'>[];
    readonly collisionBoxes?: readonly Pick<LayoutAnchor, 'id' | 'anchor'>[];
    readonly interactions?: readonly Pick<LayoutInteraction, 'id' | 'anchor' | 'action'>[];
}

const schema = new Ajv({ allErrors: true });
const text = { type: 'string', pattern: '\\S' };
const id = { type: 'string', pattern: identifier.source };
const binding = {
    type: 'object',
    required: ['id', 'anchor'],
    additionalProperties: false,
    properties: { id, anchor: text }
};
const isSelection = schema.compile<string[]>({ type: 'array', items: id, uniqueItems: true });
const isDescription = schema.compile<LayoutDescription>({
    type: 'object',
    required: ['id', 'sourceRevision', 'creator', 'rights', 'placements'],
    additionalProperties: false,
    properties: {
        id,
        sourceRevision: text,
        creator: text,
        rights: text,
        referenceSpanMetres: { type: 'number', exclusiveMinimum: 0 },
        spawns: { type: 'array', items: binding },
        collisionBoxes: { type: 'array', items: binding },
        interactions: {
            type: 'array',
            items: {
                ...binding,
                required: [...binding.required, 'action'],
                properties: { ...binding.properties, action: id }
            }
        },
        placements: {
            type: 'array',
            minItems: 1,
            items: {
                ...binding,
                required: [...binding.required, 'model'],
                properties: { ...binding.properties, model: id }
            }
        }
    }
});

export async function readGameLayouts(
    appDirectory: string,
    sources: string,
    selection: readonly SelectedAsset[]
): Promise<Either<string, PreparedLayouts>> {
    const path = join(appDirectory, 'game-layouts.json');
    try {
        await lstat(path);
    }
    catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
            return Either.ofRight({});
        }
        throw error;
    }
    if (await realpath(path) !== path) {
        return Either.ofLeft('redirected game-layouts.json');
    }
    const ids: ApiJsonValue = JSON.parse(await readFile(path, 'utf8'));
    if (!isSelection(ids)) {
        return Either.ofLeft(schema.errorsText(isSelection.errors, { dataVar: 'game-layouts.json' }));
    }
    const layouts: Record<string, PreparedLayout> = {};
    const models = new Set(selection.map((asset) => asset.id));
    for (const layout of ids.sort()) {
        const result = await readLayout(join(sources, 'layouts', layout), layout, models);
        if (!result.right) {
            return Either.ofLeft(`${layout} ${result.left}`);
        }
        layouts[layout] = result.right;
    }
    return Either.ofRight(layouts);
}

async function readLayout(
    directory: string,
    layout: string,
    models: ReadonlySet<string>
): Promise<Either<string, PreparedLayout>> {
    try {
        const source = await readAssetSource(directory, layout, 'layout.json');
        if (!source.right) {
            return Either.ofLeft(String(source.left));
        }
        const { metadata, glb } = source.right;
        if (!isDescription(metadata)) {
            return Either.ofLeft(schema.errorsText(isDescription.errors, { dataVar: 'layout.json' }));
        }
        if (metadata.id !== layout) {
            return Either.ofLeft(`layout.json ID ${metadata.id}, expected ${layout}`);
        }
        const graph = await readLayoutGraph(glb);
        if (!graph.right) {
            return Either.ofLeft(String(graph.left));
        }
        return toPreparedLayout(metadata, graph.right, models);
    }
    catch (error) {
        return Either.ofLeft(`layout actual ${String(error)}, expected layout.json and self-contained GLB`);
    }
}

function toPreparedLayout(
    description: LayoutDescription,
    graph: LayoutGraph,
    models: ReadonlySet<string>
): Either<string, PreparedLayout> {
    const ids = new Set<string>();
    const placements: LayoutPlacement[] = [];
    const spawns: LayoutAnchor[] = [];
    const interactions: LayoutInteraction[] = [];
    const collisionBoxes: LayoutCollisionBox[] = [];
    const leaves = new Set(graph.leaves);
    for (const item of layoutBindings(description)) {
        if (ids.has(item.id)) {
            return Either.ofLeft(`duplicate layout ID ${item.id}`);
        }
        ids.add(item.id);
        const matches = graph.nodes.filter((node) => node.getName() === item.anchor);
        if (matches.length !== 1 || !leaves.delete(matches[0])) {
            return Either.ofLeft(`${item.anchor} expected a unique leaf mapped exactly once`);
        }
        const result = readWorldTransform(matches[0], item.kind === 'box');
        if (!result.right) {
            return Either.ofLeft(item.anchor + ' ' + result.left);
        }
        const { translation, yaw, scale } = result.right;
        const transform = { id: item.id, anchor: item.anchor, translation, yaw };
        if (item.kind === 'box') {
            collisionBoxes.push({ ...transform, dimensions: scale });
            continue;
        }
        const pose = { ...transform, scale: scale[1] };
        if (item.kind === 'interaction') {
            interactions.push({ ...pose, action: item.action });
        }
        else if (item.kind === 'spawn') {
            spawns.push(pose);
        }
        else if (models.has(item.model)) {
            placements.push({ ...pose, model: item.model });
        }
        else {
            return Either.ofLeft(`${item.id} expected a selected model, received ${item.model}`);
        }
    }
    if (leaves.size) {
        return Either.ofLeft(`unmapped leaves ${Array.from(leaves, (node) => node.getName()).join(', ')}`);
    }
    return Either.ofRight({
        referenceSpanMetres: description.referenceSpanMetres,
        placements: placements.sort(compareAnchors),
        spawns: spawns.sort(compareAnchors),
        interactions: interactions.sort(compareAnchors),
        collisionBoxes: collisionBoxes.sort(compareAnchors)
    });
}

function layoutBindings(description: LayoutDescription) {
    return [
        ...description.placements.map((item) => ({ ...item, kind: 'model' as const })),
        ...(description.spawns ?? []).map((item) => ({ ...item, kind: 'spawn' as const })),
        ...(description.interactions ?? []).map((item) => ({ ...item, kind: 'interaction' as const })),
        ...(description.collisionBoxes ?? []).map((item) => ({ ...item, kind: 'box' as const }))
    ];
}

function compareAnchors(a: Pick<LayoutAnchor, 'id'>, b: Pick<LayoutAnchor, 'id'>) {
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

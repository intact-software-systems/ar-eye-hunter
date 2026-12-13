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
import {
    computeWorldTransform,
    readLayoutGraph,
    type LayoutGraph,
    type LayoutTransform
} from './read-layout-graph.ts';

export interface LayoutInteraction extends LayoutAnchor {
    readonly action: string;
}

export interface LayoutLightingMarker extends LayoutAnchor {
    readonly color: string;
}

export interface LayoutCollisionBox extends Omit<LayoutAnchor, 'scale'> {
    readonly dimensions: LayoutTransform['scale'];
}

export interface LayoutNavigationSurface extends Omit<LayoutAnchor, 'scale'> {
    readonly dimensions: readonly [width: number, depth: number];
}

export type LayoutPose = LayoutAnchor | LayoutCollisionBox | LayoutNavigationSurface | LayoutLightingMarker;

export interface PreparedLayout extends GameLayout {
    readonly spawns: readonly LayoutAnchor[];
    readonly interactions: readonly LayoutInteraction[];
    readonly collisionBoxes: readonly LayoutCollisionBox[];
    readonly navigationSurfaces: readonly LayoutNavigationSurface[];
    readonly lightingMarkers: readonly LayoutLightingMarker[];
}

export type PreparedLayouts = Readonly<Record<string, PreparedLayout>>;

interface LayoutDescription extends Pick<GameLayout, 'environment' | 'referenceSpanMetres'> {
    readonly id: string;
    readonly sourceRevision: string;
    readonly creator: string;
    readonly rights: string;
    readonly placements: readonly Pick<LayoutPlacement, 'id' | 'anchor' | 'model'>[];
    readonly spawns?: readonly Pick<LayoutAnchor, 'id' | 'anchor'>[];
    readonly collisionBoxes?: readonly Pick<LayoutAnchor, 'id' | 'anchor'>[];
    readonly navigationSurfaces?: readonly Pick<LayoutAnchor, 'id' | 'anchor'>[];
    readonly lightingMarkers?: readonly Pick<LayoutLightingMarker, 'id' | 'anchor' | 'color'>[];
    readonly interactions?: readonly Pick<LayoutInteraction, 'id' | 'anchor' | 'action'>[];
}

interface ResolvedLayoutBinding {
    readonly item: ReturnType<typeof toLayoutBindings>[number];
    readonly world: LayoutTransform;
}

const schema = new Ajv({ allErrors: true });
const text = { type: 'string', pattern: '\\S' };
const id = { type: 'string', pattern: identifier.source };
const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };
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
        environment: {
            type: 'object',
            required: ['sky', 'ground', 'key'],
            additionalProperties: false,
            properties: { sky: color, ground: color, key: color }
        },
        referenceSpanMetres: { type: 'number', exclusiveMinimum: 0 },
        spawns: { type: 'array', items: binding },
        collisionBoxes: { type: 'array', items: binding },
        navigationSurfaces: { type: 'array', items: binding },
        lightingMarkers: {
            type: 'array',
            items: {
                ...binding,
                required: [...binding.required, 'color'],
                properties: { ...binding.properties, color }
            }
        },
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
    const bindings = resolveLayoutBindings(description, graph);
    if (!bindings.right) {
        return Either.ofLeft(String(bindings.left));
    }

    const placements: LayoutPlacement[] = [];
    const spawns: LayoutAnchor[] = [];
    const interactions: LayoutInteraction[] = [];
    const collisionBoxes: LayoutCollisionBox[] = [];
    const navigationSurfaces: LayoutNavigationSurface[] = [];
    const lightingMarkers: LayoutLightingMarker[] = [];
    for (const { item, world } of bindings.right) {
        const { translation, yaw, scale } = world;
        const transform = { id: item.id, anchor: item.anchor, translation, yaw };
        if (item.kind === 'box') {
            collisionBoxes.push({ ...transform, dimensions: scale });
            continue;
        }
        if (item.kind === 'surface') {
            navigationSurfaces.push({ ...transform, dimensions: [scale[0], scale[2]] });
            continue;
        }
        const pose = { ...transform, scale: scale[1] };
        if (item.kind === 'interaction') {
            interactions.push({ ...pose, action: item.action });
        }
        else if (item.kind === 'light') {
            lightingMarkers.push({ ...pose, color: item.color });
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
    return Either.ofRight({
        referenceSpanMetres: description.referenceSpanMetres,
        environment: description.environment,
        placements,
        spawns,
        interactions,
        collisionBoxes,
        navigationSurfaces,
        lightingMarkers
    });
}

function toLayoutBindings(description: LayoutDescription) {
    return [
        ...description.placements.map((item) => ({ ...item, kind: 'model' as const })),
        ...(description.spawns ?? []).map((item) => ({ ...item, kind: 'spawn' as const })),
        ...(description.interactions ?? []).map((item) => ({ ...item, kind: 'interaction' as const })),
        ...(description.collisionBoxes ?? []).map((item) => ({ ...item, kind: 'box' as const })),
        ...(description.navigationSurfaces ?? []).map((item) => ({ ...item, kind: 'surface' as const })),
        ...(description.lightingMarkers ?? []).map((item) => ({ ...item, kind: 'light' as const }))
    ];
}

function resolveLayoutBindings(
    description: LayoutDescription,
    graph: LayoutGraph
): Either<string, readonly ResolvedLayoutBinding[]> {
    const ids = new Set<string>();
    const leaves = new Set(graph.leaves);
    const bindings: ResolvedLayoutBinding[] = [];
    for (const item of toLayoutBindings(description)) {
        if (ids.has(item.id)) {
            return Either.ofLeft(`duplicate layout ID ${item.id}`);
        }
        ids.add(item.id);
        const matches = graph.nodes.filter((node) => node.getName() === item.anchor);
        if (matches.length !== 1 || !leaves.delete(matches[0])) {
            return Either.ofLeft(`${item.anchor} expected a unique leaf mapped exactly once`);
        }
        const result = computeWorldTransform(matches[0], item.kind === 'box' || item.kind === 'surface');
        if (!result.right) {
            return Either.ofLeft(item.anchor + ' ' + result.left);
        }
        bindings.push({ item, world: result.right });
    }
    if (leaves.size) {
        return Either.ofLeft(`unmapped leaves ${Array.from(leaves, (node) => node.getName()).join(', ')}`);
    }
    return Either.ofRight(bindings.sort(({ item: a }, { item: b }) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

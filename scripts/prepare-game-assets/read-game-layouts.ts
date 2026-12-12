import { NodeIO, type Node } from '@gltf-transform/core';
import { Ajv } from 'ajv';
import {
    lstat,
    readFile,
    realpath
} from 'node:fs/promises';
import { join } from 'node:path';

import type {
    GameLayout,
    GameLayouts,
    LayoutPlacement
} from '../../packages/game-assets/layout.ts';
import type { ApiJsonValue } from '../../packages/shared/api/api-json-value.ts';
import { Either } from '../../packages/shared/resilience/Either.ts';

import { identifier, type SelectedAsset } from './asset-description.ts';
import { readAssetSource } from './read-asset-source.ts';
import { readCoreGlb } from './read-core-glb.ts';

interface LayoutDescription {
    readonly id: string;
    readonly sourceRevision: string;
    readonly creator: string;
    readonly rights: string;
    readonly referenceSpanMetres?: number;
    readonly placements: readonly Pick<LayoutPlacement, 'id' | 'anchor' | 'model'>[];
}

const schema = new Ajv({ allErrors: true });
const text = { type: 'string', pattern: '\\S' };
const id = { type: 'string', pattern: identifier.source };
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
        placements: {
            type: 'array',
            minItems: 1,
            items: {
                type: 'object',
                required: ['id', 'anchor', 'model'],
                additionalProperties: false,
                properties: { id, anchor: text, model: id }
            }
        }
    }
});

export async function readGameLayouts(
    appDirectory: string,
    sources: string,
    selection: readonly SelectedAsset[]
): Promise<Either<string, GameLayouts>> {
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
    const layouts: Record<string, GameLayout> = {};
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
): Promise<Either<string, GameLayout>> {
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
        const io = new NodeIO();
        const binary = await readCoreGlb(io, glb);
        if (!binary.right) {
            return Either.ofLeft(String(binary.left));
        }
        const unsupported = Object.keys(binary.right.json).filter((key) =>
            !['asset', 'scene', 'scenes', 'nodes', 'extras'].includes(key)
        );
        if (unsupported.length) {
            return Either.ofLeft(`unsupported ${unsupported.join(', ')}, expected transform-only layout`);
        }
        const root = (await io.readJSON(binary.right)).getRoot();
        const scenes = root.listScenes();
        if (scenes.length !== 1) {
            return Either.ofLeft(`scenes actual ${scenes.length}, expected one scene`);
        }
        const nodes: Node[] = [];
        scenes[0].traverse((node) => nodes.push(node));
        if (nodes.length !== root.listNodes().length) {
            return Either.ofLeft('expected every node reachable from the scene');
        }
        return toGameLayout(metadata, nodes, models);
    }
    catch (error) {
        return Either.ofLeft(`layout actual ${String(error)}, expected layout.json and self-contained GLB`);
    }
}

function toGameLayout(
    description: LayoutDescription,
    nodes: readonly Node[],
    models: ReadonlySet<string>
): Either<string, GameLayout> {
    const ids = new Set<string>();
    const placements: LayoutPlacement[] = [];
    const leaves = new Set(nodes.filter((node) => !node.listChildren().length));
    for (const node of nodes) {
        const issues = validateTransform(node);
        if (issues.length) {
            return Either.ofLeft(`${node.getName()} ${issues.join(', ')}`);
        }
    }
    for (const placement of description.placements) {
        if (ids.has(placement.id)) {
            return Either.ofLeft(`duplicate placement ID ${placement.id}`);
        }
        ids.add(placement.id);
        if (!models.has(placement.model)) {
            return Either.ofLeft(`${placement.id} expected a selected model, received ${placement.model}`);
        }
        const matches = nodes.filter((node) => node.getName() === placement.anchor);
        if (matches.length !== 1 || !leaves.delete(matches[0])) {
            return Either.ofLeft(`${placement.anchor} expected a unique leaf mapped exactly once`);
        }
        const matrix = matches[0].getWorldMatrix();
        if (!matrix.every(Number.isFinite) || matrix[5] <= 0) {
            return Either.ofLeft(`${placement.anchor} expected finite world pose with positive scale`);
        }
        placements.push({
            ...placement,
            translation: [matrix[12], matrix[13], matrix[14]],
            yaw: Math.atan2(matrix[8], matrix[10]),
            scale: matrix[5]
        });
    }
    if (leaves.size) {
        return Either.ofLeft(`unmapped leaves ${Array.from(leaves, (node) => node.getName()).join(', ')}`);
    }
    return Either.ofRight({
        referenceSpanMetres: description.referenceSpanMetres,
        placements: placements.sort((a, b) => a.id < b.id ? -1 : 1)
    });
}

function validateTransform(node: Node): readonly string[] {
    const issues: string[] = [];
    const scale = node.getScale();
    if (scale.some((value) => value <= 0 || Math.abs(value / scale[0] - 1) > 1e-6)) {
        issues.push('expected positive uniform scale');
    }
    const [x, , z] = node.getRotation();
    if (Math.hypot(x, z) > 1e-6) {
        issues.push('expected upright yaw rotation');
    }
    return issues;
}

/// <reference path="./gltf-validator.d.ts" />
import {
    getBounds,
    NodeIO,
    Primitive,
    type Document,
    type Node,
    type vec3
} from '@gltf-transform/core';
import {
    dedup,
    getGLPrimitiveCount,
    prune
} from '@gltf-transform/functions';
import { validateBytes } from 'gltf-validator';

import { Either } from '../../packages/shared/resilience/Either.ts';

import type { AssetBudget, AssetDescription } from './asset-description.ts';
import { prepareTextures } from './prepare-textures.ts';
import { validateAnimation } from './validate-animation.ts';

const tolerance = 0.01;

interface AssetRead {
    readonly io: NodeIO;
    readonly bytes: Uint8Array;
    readonly description: AssetDescription;
    readonly resizeTo: number | undefined;
}

export async function optimizeAsset(
    raw: Uint8Array,
    description: AssetDescription,
    gameBudget: AssetBudget
): Promise<Either<string, Uint8Array>> {
    const io = new NodeIO();
    const source = await readCheckedAsset({ io, bytes: raw, description, resizeTo: gameBudget.textureSize });
    if (!source.right) {
        return Either.ofLeft(`raw ${source.left}`);
    }

    await source.right.transform(prune({ keepLeaves: true, keepSolidTextures: true }), dedup());
    const bytes = await io.writeBinary(source.right);
    const prepared = await readCheckedAsset({
        io,
        bytes,
        description: { ...description, budget: gameBudget },
        resizeTo: undefined
    });
    return prepared.right ? Either.ofRight(bytes) : Either.ofLeft(`prepared ${prepared.left}`);
}

async function readCheckedAsset({ io, bytes, description, resizeTo }: AssetRead): Promise<Either<string, Document>> {
    if (bytes.byteLength > description.budget.bytes) {
        return Either.ofLeft(`bytes actual ${bytes.byteLength}, expected <= ${description.budget.bytes}`);
    }

    // binaryToJSON cannot fetch external references. Never pass a source path to the importer.
    const binary = await io.binaryToJSON(bytes);
    const { issues } = await validateBytes(bytes);
    if (issues.numErrors) {
        const errors = issues.messages.filter((issue) => issue.severity === 0);
        return Either.ofLeft(`glTF actual ${issues.numErrors} errors ${JSON.stringify(errors)}, expected 0`);
    }
    const { json } = binary;
    const unsupported = [
        ...json.extensionsUsed ?? [],
        ...json.cameras ? ['cameras'] : []
    ];
    if (unsupported.length) {
        return Either.ofLeft(
            `unsupported features actual ${unsupported.join(', ')}, expected core glTF without cameras`
        );
    }

    const document = await io.readJSON(binary);
    const failures = validateGeometry(document, description);
    return failures.length
        ? Either.ofLeft(failures.join('\n'))
        : prepareTextures(document, description.budget, resizeTo);
}

function validateGeometry(document: Document, description: AssetDescription): string[] {
    const scenes = document.getRoot().listScenes();
    const roots = scenes.flatMap((scene) => scene.listChildren());
    if (scenes.length !== 1 || roots.length !== 1 || roots[0].getName() !== description.id) {
        return [
            `scene roots actual ${
                JSON.stringify(roots.map((node) => node.getName()))
            }, expected one scene rooted at ${description.id}`
        ];
    }

    const nodes: Node[] = [];
    roots[0].traverse((node) => nodes.push(node));
    const primitives = nodes.flatMap((node) => node.getMesh()?.listPrimitives() ?? []);
    return [
        ...validateAnimation(document.getRoot(), nodes, description),
        ...validatePrimitives(primitives, description.budget),
        ...validateBounds(getBounds(roots[0]), description)
    ];
}

function validatePrimitives(primitives: Primitive[], budget: AssetBudget): string[] {
    const failures: string[] = [];
    const triangles = primitives.reduce((count, primitive) => count + getGLPrimitiveCount(primitive), 0);
    if (!triangles || triangles > budget.triangles) {
        failures.push(`triangles actual ${triangles}, expected 1–${budget.triangles}`);
    }
    const materials = new Set(primitives.map((primitive) => primitive.getMaterial()));
    if (materials.size > budget.materials) {
        failures.push(`materials actual ${materials.size}, expected <= ${budget.materials}`);
    }
    for (const primitive of primitives) {
        if (primitive.getMode() !== Primitive.Mode.TRIANGLES || primitive.listTargets().length) {
            failures.push(
                `mode actual ${primitive.getMode()}, targets ${primitive.listTargets().length}, expected triangles without morphs`
            );
        }
        const mode = primitive.getMaterial()?.getAlphaMode();
        if (mode !== 'OPAQUE') {
            failures.push(`material alpha mode actual ${mode}, expected OPAQUE`);
        }
    }

    return failures;
}

function validateBounds({ min, max }: AssetDescription['bounds'], description: AssetDescription): string[] {
    const issues: string[] = [];
    const pivot: vec3 = [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2];
    if (pivot.some((value) => Math.abs(value) > tolerance)) {
        issues.push(`pivot actual ${pivot}, expected ${description.pivot} at 0,0,0`);
    }

    const actual = [...min, ...max];
    const expected = [...description.bounds.min, ...description.bounds.max];
    if (actual.some((value, index) => !Number.isFinite(value) || Math.abs(value - expected[index]) > tolerance)) {
        issues.push(`bounds actual ${actual}, expected ${expected} within ${tolerance}`);
    }

    const dimensions = max.map((value, axis) => value - min[axis]);
    const target = description.bounds.max.map((value, axis) => value - description.bounds.min[axis]);
    if (dimensions.some((value, axis) => Math.abs(value - target[axis]) > tolerance)) {
        issues.push(`dimensions actual ${dimensions}, expected ${target} within ${tolerance}`);
    }
    return issues;
}

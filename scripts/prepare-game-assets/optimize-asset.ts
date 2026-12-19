import {
    getBounds,
    NodeIO,
    Primitive,
    VertexLayout,
    type Document,
    type Node,
    type vec3
} from '@gltf-transform/core';
import {
    cloneDocument,
    dedup,
    getGLPrimitiveCount,
    prune
} from '@gltf-transform/functions';

import { Either } from '../../packages/shared/resilience/Either.ts';

import type {
    AssetBudget,
    AssetDescription,
    SelectedAsset
} from './asset-description.ts';
import { checkAnimation } from './check-animation.ts';
import {
    prepareTextures,
    type TextureCost,
    type TextureResize
} from './prepare-textures.ts';
import { readCoreGlb } from './read-core-glb.ts';
import { simplifyGeometry } from './simplify-geometry.ts';

export interface PreparedAssetLevel extends TextureCost, ModelMeasurements {
    readonly bytes: Uint8Array;
}

export interface ModelMeasurements {
    readonly triangles: number;
    readonly clipSeconds: Readonly<Record<string, number>>;
}

const tolerance = 0.01;

interface CheckedAsset extends PreparedAssetLevel {
    readonly document: Document;
}

interface AssetRead {
    readonly io: NodeIO;
    readonly bytes: Uint8Array;
    readonly description: AssetDescription;
    readonly resize: TextureResize | undefined;
}

export async function optimizeAsset(
    raw: Uint8Array,
    description: AssetDescription,
    { budget: gameBudget, fullDetailOnly = false, separateVertexAttributes }: SelectedAsset
): Promise<Either<string, PreparedAssetLevel[]>> {
    const io = new NodeIO();
    if (separateVertexAttributes) {
        io.setVertexLayout(VertexLayout.SEPARATE);
    }
    const maxEdge = Math.min(4096, gameBudget.textureSize ?? 4096);
    const source = await readCheckedAsset({ io, bytes: raw, description, resize: { maxEdge, divisor: 1 } });
    if (!source.right) {
        return Either.ofLeft(`raw ${source.left}`);
    }

    const master = source.right.document;
    await master.transform(prune({ keepLeaves: true, keepSolidTextures: true }));
    // Deduplication can merge identical sRGB and linear maps. Keep their slots separate for resizing.
    const fullDetail = cloneDocument(master);
    await fullDetail.transform(dedup());
    const prepared = { ...description, budget: gameBudget };
    const base = await readCheckedAsset({
        io,
        bytes: await io.writeBinary(fullDetail),
        description: prepared,
        resize: undefined
    });
    if (!base.right) {
        return Either.ofLeft(`prepared ${base.left}`);
    }

    const levels = [toPreparedLevel(base.right)];
    const targets = fullDetailOnly ? [] : [
        { ratio: 0.5, error: 0.015 },
        { ratio: 0.2, error: 0.035 },
        { ratio: description.animation?.kind === 'skinned' ? 0.12 : 0.08, error: 0.054 }
    ];
    for (const [index, target] of targets.entries()) {
        const document = cloneDocument(master);
        await simplifyGeometry(document, target);
        if (validateBounds(getBounds(document.getRoot().listScenes()[0]), description).length) {
            continue;
        }
        const resized = await prepareTextures(document, description.budget, { maxEdge, divisor: 2 ** (index + 1) });
        if (resized.left) {
            return Either.ofLeft(`prepared level ${index + 1} ${resized.left}`);
        }
        await document.transform(dedup());
        const bytes = await io.writeBinary(document);
        if (bytes.length > gameBudget.bytes) {
            continue;
        }
        const candidate = await readCheckedAsset({ io, bytes, description: prepared, resize: undefined });
        if (!candidate.right) {
            return Either.ofLeft(`prepared level ${index + 1} ${candidate.left}`);
        }
        if (reducesCost(candidate.right, levels[levels.length - 1])) {
            levels.push(toPreparedLevel(candidate.right));
        }
    }
    return Either.ofRight(levels);
}

function reducesCost(candidate: PreparedAssetLevel, previous: PreparedAssetLevel): boolean {
    return candidate.triangles < previous.triangles ||
        (candidate.triangles === previous.triangles && candidate.textureBytes < previous.textureBytes);
}

function toPreparedLevel(
    { bytes, triangles, clipSeconds, textureBytes, textureSize }: CheckedAsset
): PreparedAssetLevel {
    return { bytes, triangles, clipSeconds, textureBytes, textureSize };
}

async function readCheckedAsset({ io, bytes, description, resize }: AssetRead): Promise<Either<string, CheckedAsset>> {
    if (bytes.byteLength > description.budget.bytes) {
        return Either.ofLeft(`bytes actual ${bytes.byteLength}, expected <= ${description.budget.bytes}`);
    }

    const binary = await readCoreGlb(io, bytes);
    if (!binary.right) {
        return Either.ofLeft(String(binary.left));
    }
    const document = await io.readJSON(binary.right);
    const geometry = checkGeometry(document, description);
    if (!geometry.right) {
        return Either.ofLeft(String(geometry.left));
    }
    const textures = await prepareTextures(document, description.budget, resize);
    if (textures.right === undefined) {
        return Either.ofLeft(String(textures.left));
    }
    return Either.ofRight({ bytes, document, ...geometry.right, ...textures.right });
}

function checkGeometry(document: Document, description: AssetDescription): Either<string, ModelMeasurements> {
    const scenes = document.getRoot().listScenes();
    const roots = scenes.flatMap((scene) => scene.listChildren());
    if (scenes.length !== 1 || roots.length !== 1 || roots[0].getName() !== description.id) {
        return Either.ofLeft(
            `scene roots actual ${
                JSON.stringify(roots.map((node) => node.getName()))
            }, expected one scene rooted at ${description.id}`
        );
    }

    const nodes: Node[] = [];
    roots[0].traverse((node) => nodes.push(node));
    const primitives = nodes.flatMap((node) => node.getMesh()?.listPrimitives() ?? []);
    const triangles = primitives.reduce((count, primitive) => count + getGLPrimitiveCount(primitive), 0);
    const animation = checkAnimation(document.getRoot(), nodes, description);
    const failures = [
        ...animation.failures,
        ...validatePrimitives(primitives, triangles, description.budget),
        ...validateBounds(getBounds(roots[0]), description)
    ];
    return failures.length
        ? Either.ofLeft(failures.join('\n'))
        : Either.ofRight({ triangles, clipSeconds: animation.clipSeconds });
}

function validatePrimitives(primitives: Primitive[], triangles: number, budget: AssetBudget): string[] {
    const failures: string[] = [];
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
    }
    for (const material of materials) {
        if (!material) {
            failures.push('primitive expected a material');
            continue;
        }
        const mode = material.getAlphaMode();
        if (mode !== 'OPAQUE' && mode !== 'MASK' && mode !== 'BLEND') {
            failures.push(`material alpha mode actual ${mode}, expected OPAQUE, MASK or BLEND`);
        }
        // The core validator accepts cutoffs above one, which discard the whole surface.
        if (mode === 'MASK' && material.getAlphaCutoff() > 1) {
            failures.push(`material alphaCutoff actual ${material.getAlphaCutoff()}, expected <= 1`);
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

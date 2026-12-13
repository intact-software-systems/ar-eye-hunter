import { NodeIO, type Node } from '@gltf-transform/core';

import { Either } from '../../packages/shared/resilience/Either.ts';

import { readCoreGlb } from './read-core-glb.ts';

export interface LayoutGraph {
    readonly nodes: readonly Node[];
    readonly leaves: readonly Node[];
}

export interface LayoutTransform {
    readonly translation: readonly [number, number, number];
    readonly yaw: number;
    readonly scale: readonly [number, number, number];
}

export async function readLayoutGraph(glb: Uint8Array): Promise<Either<string, LayoutGraph>> {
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
    const leaves: Node[] = [];
    for (const node of nodes) {
        if (!node.listChildren().length) {
            leaves.push(node);
            continue;
        }
        const issues = validateTransform(node, false);
        if (issues.length) {
            return Either.ofLeft(`${node.getName()} ${issues.join(', ')}`);
        }
    }
    return Either.ofRight({ nodes, leaves });
}

export function computeWorldTransform(
    node: Node,
    allowNonuniformScale: boolean
): Either<string, LayoutTransform> {
    const issues = validateTransform(node, allowNonuniformScale);
    if (issues.length) {
        return Either.ofLeft(issues.join(', '));
    }
    const matrix = node.getWorldMatrix();
    // Upright axes retain their lengths under yaw, with Y unchanged.
    const scale = [
        Math.hypot(matrix[0], matrix[1], matrix[2]),
        matrix[5],
        Math.hypot(matrix[8], matrix[9], matrix[10])
    ] as const;
    const translation = [matrix[12], matrix[13], matrix[14]] as const;
    if (!translation.every(Number.isFinite) || scale.some((length) => !Number.isFinite(length) || length <= 0)) {
        return Either.ofLeft('expected finite world pose with positive scale');
    }
    return Either.ofRight({ translation, yaw: Math.atan2(matrix[8], matrix[10]), scale });
}

function validateTransform(node: Node, allowNonuniformScale: boolean): readonly string[] {
    const issues: string[] = [];
    const scale = node.getScale();
    if (
        scale.some((value) =>
            value <= 0 || !Number.isFinite(value) || (!allowNonuniformScale && Math.abs(value / scale[0] - 1) > 1e-6)
        )
    ) {
        issues.push(allowNonuniformScale ? 'expected positive scale' : 'expected positive uniform scale');
    }
    const [x, , z] = node.getRotation();
    if (Math.hypot(x, z) > 1e-6) {
        issues.push('expected upright yaw rotation');
    }
    return issues;
}

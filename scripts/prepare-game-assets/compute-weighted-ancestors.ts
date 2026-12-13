import type {
    Node,
    Primitive,
    Skin
} from '@gltf-transform/core';

interface WeightedAncestors {
    readonly common: readonly Node[];
    readonly extraWeightSets: ReadonlySet<string>;
}

// Blender may insert control bones above the joint carrying the entire visible mesh.
export function computeWeightedAncestors(skin: Skin, nodes: readonly Node[]): WeightedAncestors {
    const indices = new Set<number>();
    const extraWeightSets = new Set<string>();
    const primitives = nodes.filter((node) => node.getSkin() === skin).flatMap((node) =>
        node.getMesh()?.listPrimitives() ?? []
    );
    for (const primitive of primitives) {
        for (const semantic of primitive.listSemantics()) {
            if (!semantic.startsWith('WEIGHTS_')) {
                continue;
            }
            const weighted = computeWeightedIndices(primitive, semantic);
            if (semantic !== 'WEIGHTS_0' && weighted.size) {
                extraWeightSets.add(semantic);
            }
            for (const index of weighted) {
                indices.add(index);
            }
        }
    }

    const joints = skin.listJoints();
    let common: Node[] | undefined;
    for (const index of indices) {
        const ancestors = new Set<Node>();
        for (let node: Node | null = joints[index]; node; node = node.getParentNode()) {
            ancestors.add(node);
        }
        common = common ? common.filter((node) => ancestors.has(node)) : [...ancestors];
    }
    return { common: common ?? [], extraWeightSets };
}

function computeWeightedIndices(primitive: Primitive, semantic: string): Set<number> {
    const indices = new Set<number>();
    const weights = primitive.getAttribute(semantic);
    const joints = primitive.getAttribute(semantic.replace('WEIGHTS_', 'JOINTS_'));
    if (!weights || !joints) {
        return indices;
    }
    const influence: number[] = [];
    const joint: number[] = [];
    for (let vertex = 0; vertex < weights.getCount(); vertex++) {
        weights.getElement(vertex, influence);
        joints.getElement(vertex, joint);
        for (let slot = 0; slot < influence.length; slot++) {
            if (influence[slot] > 0) {
                indices.add(joint[slot]);
            }
        }
    }
    return indices;
}

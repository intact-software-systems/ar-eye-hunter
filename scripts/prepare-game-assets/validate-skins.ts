import type {
    AnimationSampler,
    Node,
    Root
} from '@gltf-transform/core';

export function validateSkins(root: Root, nodes: readonly Node[], jointLimit: number | undefined): string[] {
    const skins = root.listSkins();
    if (!skins.length) {
        return ['expected a skinned mesh'];
    }
    const failures: string[] = [];
    const skeletonRoots = new Set<Node>();
    let total = 0;
    for (const skin of skins) {
        const joints = skin.listJoints();
        total += joints.length;
        if (!nodes.some((node) => node.getSkin() === skin)) {
            failures.push(`skin ${skin.getName()} expected reachable mesh`);
        }
        const binds = skin.getInverseBindMatrices();
        if (!binds) {
            failures.push(`skin ${skin.getName()} expected inverse bind matrices`);
            continue;
        }
        for (const [index, joint] of joints.entries()) {
            if (!nodes.includes(joint) || !joint.getParentNode() || joint.getMesh()) {
                failures.push(`joint ${joint.getName()} expected reachable child bone without mesh`);
            }
            if (!joints.some((parent) => parent === joint.getParentNode())) {
                skeletonRoots.add(joint);
            }
            if (!matchesBindPose(joint, binds.getElement(index, []))) {
                failures.push(`bind pose for ${joint.getName()} expected inverse of world rest transform`);
            }
        }
    }
    if (!jointLimit || total > jointLimit) {
        failures.push(`joints actual ${total}, expected <= budget.joints (${jointLimit})`);
    }
    return [...failures, ...validateRootMotion(root, skeletonRoots)];
}

function validateRootMotion(root: Root, skeletonRoots: Set<Node>): string[] {
    const failures: string[] = [];
    for (const clip of root.listAnimations()) {
        for (const channel of clip.listChannels()) {
            const target = channel.getTargetNode();
            if (
                target && skeletonRoots.has(target) && channel.getTargetPath() === 'translation' &&
                !isStationary(target, channel.getSampler())
            ) {
                failures.push(`${clip.getName()} expected in-place translation at skeleton root ${target.getName()}`);
            }
        }
    }
    return failures;
}

function isStationary(target: Node, sampler: AnimationSampler | null): boolean {
    const output = sampler?.getOutput();
    if (!output) {
        return false;
    }
    const rest = target.getTranslation();
    for (let index = 0; index < output.getCount(); index++) {
        // Cubic keys contain incoming tangent, position, outgoing tangent.
        const tangent = sampler?.getInterpolation() === 'CUBICSPLINE' && index % 3 !== 1;
        const value: number[] = output.getElement(index, []);
        if (value.some((component, axis) => Math.abs(component - (tangent ? 0 : rest[axis])) > 0.00001)) {
            return false;
        }
    }
    return true;
}

function matchesBindPose(joint: Node, inverseBind: number[]): boolean {
    // With applied mesh transforms, world rest × inverse bind must cancel in column-major order.
    const rest = joint.getWorldMatrix();
    return rest.every((_, index) => {
        const expected = index % 5 === 0 ? 1 : 0;
        const row = index % 4;
        const column = index - row;
        let actual = 0;
        for (let k = 0; k < 4; k++) {
            actual += rest[row + 4 * k] * inverseBind[column + k];
        }
        return Math.abs(actual - expected) <= 0.0001;
    });
}

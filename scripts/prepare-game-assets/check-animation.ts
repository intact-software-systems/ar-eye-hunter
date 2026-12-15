import type {
    Animation,
    Node,
    Root
} from '@gltf-transform/core';

import type { AssetAnimation, AssetDescription } from './asset-description.ts';
import { validateSkins } from './validate-skins.ts';

const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

interface AnimationCheck {
    readonly failures: readonly string[];
    readonly clipSeconds: Readonly<Record<string, number>>;
}

export function checkAnimation(root: Root, nodes: readonly Node[], description: AssetDescription): AnimationCheck {
    const { animation, budget } = description;
    const clips = root.listAnimations();
    const skins = root.listSkins();
    if (!animation) {
        const failures = validateTransforms(nodes, new Set());
        if (clips.length || skins.length) {
            failures.push(
                `actual ${clips.length} clips and ${skins.length} skins, expected static asset or animation metadata`
            );
        }
        return { failures, clipSeconds: {} };
    }

    const joints = skins.flatMap((skin) => skin.listJoints());
    const targets = new Set(clips.flatMap((clip) => clip.listChannels().map((channel) => channel.getTargetNode())));
    const movable = animation.kind === 'rigid' ? targets : new Set(joints);
    const timing = checkClips(clips, animation, budget.animationSeconds);
    const failures = [
        ...validateTransforms(nodes, movable),
        ...timing.failures,
        ...validateNames(nodes, movable, animation)
    ];
    for (const target of targets) {
        if (!target || !nodes.includes(target) || !target.getParentNode() || !movable.has(target)) {
            failures.push(
                `target ${target?.getName()} expected reachable ${animation.kind === 'rigid' ? 'child node' : 'joint'}`
            );
        }
    }
    if (animation.kind === 'skinned') {
        failures.push(...validateSkins(root, nodes, budget.joints));
    }
    else if (skins.length) {
        failures.push(`skins actual ${skins.length}, expected no skin on rigid scenery`);
    }
    return { failures, clipSeconds: timing.clipSeconds };
}

function validateTransforms(nodes: readonly Node[], movable: ReadonlySet<Node | null>): string[] {
    const failures: string[] = [];
    for (const node of nodes) {
        if (node.getParentNode() && !node.getSkin() && movable.has(node)) {
            continue;
        }
        if (node.getMatrix().some((value, index) => value !== identity[index])) {
            failures.push(`transform on ${node.getName()} actual ${node.getMatrix()}, expected identity`);
        }
    }
    return failures;
}

function validateNames(
    nodes: readonly Node[],
    movable: ReadonlySet<Node | null>,
    animation: AssetAnimation
): string[] {
    const failures: string[] = [];
    const names = new Set(animation.attachments);
    for (const node of movable) {
        if (node) {
            names.add(node.getName());
        }
    }
    for (const name of names) {
        const matches = nodes.filter((node) => node.getName() === name);
        if (!name.trim() || matches.length !== 1) {
            failures.push(`node "${name}" actual ${matches.length} matches, expected unique nonblank name in scene`);
        }
        else if (animation.kind === 'skinned' && !movable.has(matches[0])) {
            failures.push(`attachment "${name}" expected a skin joint`);
        }
    }
    return failures;
}

function checkClips(
    clips: Animation[],
    animation: AssetAnimation,
    animationSeconds: number | undefined
): AnimationCheck {
    const failures: string[] = [];
    const clipSeconds: Record<string, number> = Object.create(null);
    const names = clips.map((clip) => clip.getName());
    if (names.length !== animation.clips.length || animation.clips.some((name) => !names.includes(name))) {
        failures.push(`clips actual ${JSON.stringify(names)}, expected ${JSON.stringify(animation.clips)}`);
    }
    let seconds = 0;
    for (const clip of clips) {
        let duration = 0;
        for (const channel of clip.listChannels()) {
            const times = channel.getSampler()?.getInput();
            if (!times || times.getScalar(0) !== 0) {
                failures.push(`${clip.getName()} expected keyframes from time zero`);
                continue;
            }
            duration = Math.max(duration, times.getScalar(times.getCount() - 1));
        }
        if (!(duration > 0)) {
            failures.push(`${clip.getName()} expected positive duration`);
        }
        clipSeconds[clip.getName()] = duration;
        seconds += duration;
    }
    if (!animationSeconds || seconds > animationSeconds) {
        failures.push(`animationSeconds actual ${seconds}, expected <= budget.animationSeconds (${animationSeconds})`);
    }
    return { failures, clipSeconds };
}

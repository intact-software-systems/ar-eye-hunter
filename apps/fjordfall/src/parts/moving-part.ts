import { AREA, computeVolume } from '../drawing/extrusion.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { createClip, type AnimationKey } from './animation/animation.ts';
import { nearestContact } from './assembly/attachment-pivot.ts';
import { turnContacts, unsupportedBlocks } from './part-contacts.ts';
import {
    computeCentralPivot,
    validateParts,
    type ObjectPart
} from './part-selection.ts';

export const movingDetails = ['Ear', 'Beak', 'Fin', 'Tail', 'Wheel'] as const;

function swing(range: number) {
    const clip = createClip('Swing', 'z', 0);
    const keys = clip.keys.map((key): AnimationKey => ({ ...key, rotation: [0, 0, key.rotation[2] * range / 60] }));
    return { ...clip, keys };
}

export function movingPart(
    item: WorldObject,
    selection: ObjectPart,
    kind: typeof movingDetails[number]
): ObjectPart | string {
    const mounts = [item.faceDesign?.face, item.swimDesign?.fin?.face];
    if (mounts.some((face) => face !== undefined && selection.blocks.includes(Math.floor(face / 6)))) {
        return 'Leave the face or fin on the body.';
    }
    const parts = item.parts ?? [];
    const cells = computeVolume(item.sketch).cells;
    const contacts = turnContacts(selection, parts, cells);
    if (!contacts.length) {
        return 'Select one connected piece touching a fixed block.';
    }
    const center = computeCentralPivot(selection.blocks);
    let pivot = nearestContact(contacts, center);
    if (kind === 'Wheel') {
        const moving = unsupportedBlocks(parts);
        selection.blocks.forEach((block) => moving.add(block));
        const supported = (block: number) => cells[block] && !moving.has(block);
        const axle = contacts.filter((block) =>
            block % AREA === center % AREA && (supported(block - AREA) || supported(block + AREA))
        );
        if (!axle.length) {
            return 'Leave a fixed block behind the wheel centre for the axle.';
        }
        pivot = nearestContact(axle, center);
    }
    const clip = kind === 'Wheel' ? createClip('Spin', 'z', 0) : swing({ Ear: 14, Beak: 10, Fin: 24, Tail: 32 }[kind]);
    const part: ObjectPart = { ...selection, pivot, axis: 'z', ability: 'Automatic', clip };
    const issues = validateParts({ ...item, parts: [...parts, part] });
    return issues[0] ?? part;
}

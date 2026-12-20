import {
    adjacentCell,
    AREA,
    computeVolume,
    GRID_SIZE,
    type Volume
} from '../../drawing/extrusion.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { mechanismClip } from '../mechanism-clip.ts';
import { turnContacts, unsupportedBlocks } from '../part-contacts.ts';
import { computeCentralPivot, type ObjectPart } from '../part-selection.ts';
import { coordinates, outward } from './attachment-fit.ts';
import type { Assembly } from './invention.ts';
import { isSpinSupported } from './is-spin-supported.ts';

const axes = ['x', 'y', 'z'] as const;

export function attachmentPivot(
    part: ObjectPart,
    volume: Volume,
    { base, side, pivot, kit }: Assembly
): ObjectPart | string {
    const face = outward[side];
    // Independently animated parts stop the slide but cannot carry a sibling.
    const moving = unsupportedBlocks(base.parts ?? []);
    const contacts = part.blocks.filter((block) => {
        const support = adjacentCell(block, face ^ 1);
        return volume.cells[support] && !moving.has(support);
    });
    if (!contacts.length) {
        return 'This does not fit on a moving part. Move the copy to a fixed block.';
    }
    if (kit === 'Door' || pivot === 'Hinge') {
        return hinge(part, contacts, { side, door: kit === 'Door' });
    }
    if (pivot === 'Centre') {
        const axis = axes[Math.floor(face / 2)];
        const center = computeCentralPivot(part.blocks);
        if (!isSpinSupported({ blocks: part.blocks, center, face, volume, moving })) {
            return 'This could come loose when it spins. Reset, nudge the copy or choose Hinge.';
        }
        return { ...part, pivot: center, axis };
    }
    return {
        ...part,
        pivot: nearestContact(contacts),
        ability: kit === 'Lamp' ? 'Light up' : 'Manual',
        axis: side === 'Top' || side === 'Bottom' ? 'x' : 'y'
    };
}

// Take the outermost supported line so the copy swings away from the base.
function hinge(part: ObjectPart, contacts: number[], { side, door }: { side: Assembly['side']; door: boolean; }) {
    const axis = side === 'Top' || side === 'Bottom' ? 'x' : 'y';
    const across = (block: number) => side === 'Front' ? block % GRID_SIZE : Math.floor(block / AREA);
    const span = part.blocks.map(across);
    const low = Math.min(...span), high = Math.max(...span);
    const supported = contacts.map(across);
    const first = Math.min(...supported), last = Math.max(...supported);
    const start = first - low <= high - last;
    const edge = start ? first : last;
    if (door && edge !== low && edge !== high) {
        return 'Move the door until its left or right edge rests against your drawing.';
    }
    const backwards = side === 'Bottom' || side === 'Right' ? !start : start;
    return {
        ...part,
        axis,
        pivot: nearestContact(contacts.filter((block) => across(block) === edge)),
        ability: 'Interact',
        clip: mechanismClip({ kind: 'Hinge', axis, degrees: 90, backwards })
    } satisfies ObjectPart;
}

export function turnPivot(item: WorldObject, part: ObjectPart) {
    const contacts = turnContacts(part, item.parts ?? [], computeVolume(item.sketch).cells);
    return contacts.length ? nearestContact(contacts, part.pivot) : undefined;
}

export function nearestContact(contacts: readonly number[], target = computeCentralPivot(contacts)) {
    const [x, y, z] = coordinates(target);
    function distance(block: number) {
        const [a, b, c] = coordinates(block);
        return (a - x) ** 2 + (b - y) ** 2 + (c - z) ** 2;
    }
    return contacts.reduce((a, b) => distance(a) <= distance(b) ? a : b);
}

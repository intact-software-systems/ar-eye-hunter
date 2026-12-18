import { AREA, computeVolume, GRID_SIZE } from '../../drawing/extrusion.ts';
import { createVillageDrawing, extrude } from '../../library/village/village-drawing.ts';
import { createObject, type FjordWorld, type WorldObject } from '../../world/fjord-world.ts';
import { mechanismClip } from '../mechanism-clip.ts';
import type { ObjectPart } from '../part-selection.ts';
import { attachmentPivot } from './attachment-fit.ts';
import type { Assembly } from './invention.ts';

const sail = [
    '      B2222     ',
    '      B22       ',
    '      B         ',
    '     1B4        ',
    '    11B44       ',
    '   111B444      ',
    '   117B4444     ',
    '  1177B44144    ',
    '  1177B411144   ',
    ' 11177B4414444  ',
    ' 11177B4444444  ',
    '111177B44444444 ',
    '111177B444444444',
    'BBBBBBBBBBBBBBBB',
    '      B         ',
    '      B         ',
    '     BBB        '
];

const pieces = ['Door', 'Roof', 'Lamp', 'Seat', 'Sail'] as const;

export interface KitChoice {
    readonly kind: typeof pieces[number];
    readonly label: string;
    readonly item: WorldObject;
    readonly side: Assembly['side'];
    readonly divisor: Assembly['divisor'];
}

export function workshopKit(world: FjordWorld): readonly KitChoice[] {
    return pieces.map((kind): KitChoice => ({
        kind,
        label: kind + ' · Kit',
        item: kind === 'Sail'
            ? { ...createObject(world, kind, { x: 0, z: 0 }), name: kind, sketch: extrude(sail, 2) }
            : createVillageDrawing(world, kind),
        side: kind === 'Door' ? 'Front' : 'Top',
        divisor: kind === 'Sail' ? 1 : 2
    }));
}

export function fitKitPart(assembled: WorldObject, choice: KitChoice): WorldObject | string {
    if (choice.kind !== 'Door' && choice.kind !== 'Lamp') {
        return assembled;
    }
    const parts = assembled.parts;
    const part = parts?.at(-1);
    if (!parts || !part || part.locked || part.clip || part.ability !== 'Manual') {
        return 'Attach a new kit part first.';
    }
    const fitted = choice.kind === 'Lamp'
        ? { ...part, ability: 'Light up' as const }
        : hingeDoor(assembled, part, choice);
    return typeof fitted === 'string' ? fitted : { ...assembled, parts: [...parts.slice(0, -1), fitted] };
}

function hingeDoor(base: WorldObject, part: ObjectPart, choice: KitChoice): ObjectPart | string {
    const volume = computeVolume(base.sketch);
    const columns = part.blocks.map((block) => block % GRID_SIZE);
    const left = Math.min(...columns), right = Math.max(...columns);
    const back = Math.floor(Math.min(...part.blocks) / AREA);
    // Only the back row of each vertical edge can touch the original drawing.
    for (const edge of [left, right]) {
        const blocks = part.blocks.filter((block) => block % GRID_SIZE === edge && Math.floor(block / AREA) === back);
        const mount = attachmentPivot({ ...part, blocks }, volume, {
            base,
            donor: choice.item,
            side: 'Front',
            id: part.id,
            divisor: choice.divisor
        });
        if (typeof mount !== 'string') {
            return {
                ...part,
                axis: 'y',
                pivot: mount.pivot,
                ability: 'Interact',
                clip: mechanismClip({ kind: 'Hinge', axis: 'y', degrees: 90, backwards: edge === left })
            };
        }
    }
    return 'Move the door until its left or right edge rests against your drawing.';
}

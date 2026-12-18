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

const wing = [
    '        1117',
    '     111177 ',
    '  111177771 ',
    '7777776611  ',
    '877766111   ',
    ' 888666     '
];
const foot = [
    '  22    ',
    '  22    ',
    '  33    ',
    ' 233222 ',
    '22332222',
    'B333333B'
];
const ear = [
    ' 55   ',
    ' 515  ',
    ' 515  ',
    '51115 ',
    '51415 ',
    '51415 ',
    ' 51555',
    ' 5555 '
];

const pieces = ['Door', 'Roof', 'Lamp', 'Seat', 'Sail', 'Wing', 'Foot', 'Ear'] as const;
const drawings = { Sail: sail, Ear: ear, Foot: foot };

export interface KitChoice {
    readonly kind: typeof pieces[number];
    readonly label: string;
    readonly item: WorldObject;
    readonly side: Assembly['side'];
    readonly divisor: Assembly['divisor'];
}

export function attachmentHint(kit: KitChoice | undefined, fit: Pick<Assembly, 'pivot' | 'divisor'>) {
    switch (kit?.kind) {
        case 'Door':
            return 'Interact swings the door without cutting a hole.';
        case 'Lamp':
            return 'Drag the joint. Interact switches the lamp on or off.';
        case 'Wing':
        case 'Ear':
        case 'Foot':
            return 'Drag the dot or use arrows to move the joint. Reset to try again.';
        case 'Seat':
            return 'A decorative seat. Move it into place with the arrows.';
        case 'Sail':
            return 'A decorative sail. Try turning the view.';
        case 'Roof':
            return fit.divisor === 1 ? 'Move the roof with the arrows.' : 'Try Full for a wider roof.';
        default:
            return (fit.pivot === 'Hinge' ? 'Swing at the joint.' : 'Spin around the middle.') +
                ' Smaller copies lose detail.';
    }
}

function wingSketch(side: Assembly['side']) {
    return extrude(side === 'Left' ? wing.map((row) => [...row].reverse().join('')) : wing, 2);
}

export function workshopKit(world: FjordWorld, base: WorldObject): readonly KitChoice[] {
    const { minX, maxX, minRow, maxRow } = computeVolume(base.sketch);
    const span = Math.max(maxX - minX, maxRow - minRow) + 1;
    const size = span >= 16 ? 1 : span >= 8 ? 2 : 4;
    const rightSpace = GRID_SIZE - 1 - maxX;
    const wingSide = rightSpace < wing[0].length / size && minX > rightSpace ? 'Left' : 'Right';
    return pieces.map((kind): KitChoice => {
        const label = kind + ' · Kit';
        if (kind === 'Door' || kind === 'Roof' || kind === 'Lamp' || kind === 'Seat') {
            return {
                kind,
                label,
                item: createVillageDrawing(world, kind),
                side: kind === 'Door' ? 'Front' : 'Top',
                divisor: 2
            };
        }
        const drawing = createObject(world, kind, { x: 0, z: 0 });
        const sketch = kind === 'Wing' ? wingSketch(wingSide) : extrude(drawings[kind], 2);
        return {
            kind,
            label,
            item: { ...drawing, name: kind, sketch },
            side: kind === 'Wing' ? wingSide : kind === 'Foot' ? 'Bottom' : 'Top',
            divisor: kind === 'Sail' ? 1 : size
        };
    });
}

export function orientKitPart(choice: KitChoice, side: Assembly['side']) {
    return choice.kind === 'Wing' && side !== choice.side
        ? { ...choice.item, sketch: wingSketch(side) }
        : choice.item;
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

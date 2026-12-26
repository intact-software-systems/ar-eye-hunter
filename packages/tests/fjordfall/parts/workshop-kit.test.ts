import { expect, it } from 'vitest';

import {
    adjacentCell,
    AREA,
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { sampleAnimation } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { assemble } from '../../../../apps/fjordfall/src/parts/assembly/invention.ts';
import { workshopKit, type KitChoice } from '../../../../apps/fjordfall/src/parts/assembly/workshop-kit.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('bay');
const base = { ...createObject(world, 'house', { x: 0, z: 8 }), sketch: extrude(Array(20).fill('5'.repeat(20)), 6) };

function attach(base: WorldObject, kind: KitChoice['kind']) {
    const choice = workshopKit(world, base).find((option) => option.kind === kind)!;
    const result = assemble({ base, donor: choice.item, side: choice.side, divisor: choice.divisor, id: kind, kit: choice.kind });
    if (typeof result === 'string') {
        throw Error(result);
    }
    return result;
}

it('offers editable attachments for a first drawing without changing its marks', () => {
    const choices = workshopKit(world, base);
    expect(choices.map(({ kind }) => kind)).toEqual(['Door', 'Roof', 'Lamp', 'Seat', 'Sail', 'Wing', 'Foot', 'Ear']);
    const before = computeVolume(base.sketch);
    for (const { kind } of choices) {
        const model = attach(base, kind);
        const part = model.parts![0];
        expect(part).toMatchObject({ name: kind, locked: false, hidden: false });
        expect(validateWorld({ ...world, objects: [model] })).toEqual([]);
        const after = computeVolume(model.sketch);
        expect(after.count).toBe(before.count + part.blocks.length);
        expect(before.cells.every((ink, i) => !ink || after.cells[i] === ink)).toBe(true);
    }
    expect(base.parts).toBeUndefined();
    expect(world.objects).toEqual([]);
});

it.each([['Wing', 0], ['Foot', 2], ['Ear', 3], ['Lamp', 3]] as const)(
    'seats a %s against a single dot and an asymmetric boot at an editable joint',
    (kind, support) => {
        const dot = extrude(['3'], 1);
        const boot = extrude(['3     ', '3     ', '3     ', '333333'], 3);
        for (const sketch of [dot, boot]) {
            const body = { ...base, sketch };
            const result = attach(body, kind);
            const part = result.parts![0];
            expect(part.blocks).toContain(part.pivot);
            expect(computeVolume(sketch).cells[adjacentCell(part.pivot, support)]).toBe(3);
            expect(validateWorld({ ...world, objects: [result] })).toEqual([]);
            if (kind !== 'Lamp' && sketch === dot) {
                expect(part.blocks.length).toBeLessThanOrEqual(6);
            }
        }
    }
);

it('offers a left wing at the right edge, with its root against the body', () => {
    const block = 31 * GRID_SIZE + GRID_SIZE - 1;
    const edge = { ...base, sketch: { ...world.sketch, depth: 1, overrides: { [block]: 5 } } };
    const model = attach(edge, 'Wing');
    const part = model.parts![0];
    expect(part.pivot).toBe(block - 1);
    expect(Math.max(...part.blocks.map((b) => b % GRID_SIZE))).toBe(GRID_SIZE - 2);
});

it('hinges outward and lets the player operate both the door and lamp without replacing earlier parts', () => {
    const house = attach(base, 'Door');
    const door = house.parts![0];
    expect(door).toMatchObject({ axis: 'y', ability: 'Interact', clip: { name: 'Hinge' } });
    expect(door.pivot % 64).toBe(27);
    expect(computeVolume(base.sketch).cells[door.pivot - AREA]).toBe(5);
    expect(sampleAnimation(door.clip!, 1).rotation).toEqual([0, -90, 0]);
    const lit = attach(house, 'Lamp');
    expect(lit.parts![0]).toEqual(door);
    expect(lit.parts![1].ability).toBe('Light up');
    const play = new SoloPlay({ ...world, objects: [lit] });
    const interact = { ...idleInput, interact: true };
    const frame = play.advance(1 / 60, interact);
    expect(frame.poses[0].animations.map((entry) => entry.id)).toEqual(['Door', 'Lamp']);
    play.advance(1 / 60, idleInput);
    expect(play.advance(1 / 60, interact).poses[0].animations).toEqual([]);
});

it('uses the other edge if necessary and refuses a floating hinge on a narrow post', () => {
    const wall = (row: string) => ({ ...base, sketch: extrude(Array(20).fill(row), 6) });
    const supported = attach(wall('5          555555555'), 'Door').parts![0];
    expect(supported.pivot % 64).toBe(36);
    expect(sampleAnimation(supported.clip!, 1).rotation).toEqual([0, 90, 0]);
    expect(() => attach(wall('55'), 'Door')).toThrow(/edge/i);
});

it('explains why even a quarter door cannot fit when every occupied column reaches the front limit', () => {
    const donor = workshopKit(world, base).find((option) => option.kind === 'Door')!.item;
    const sketch = { ...base.sketch, depth: MAX_DEPTH };
    const request = { base: { ...base, sketch }, donor, side: 'Front', divisor: 4, id: 'door' } as const;
    expect(assemble(request)).toMatch(/less depth.*another piece/i);
    expect(assemble({ ...request, side: 'Top', offset: [0, 64] })).toMatch(/move the copy/i);

    const corner = (MAX_DEPTH - 1) * AREA + sketch.grid.findIndex(Boolean);
    const recessed = { ...base, sketch: { ...sketch, overrides: { [corner]: 0 } } };
    expect(assemble({ ...request, base: recessed, offset: [0, 64] })).toMatch(/move the copy/i);
    expect(assemble({ ...request, base: recessed })).toMatchObject({ parts: [{ id: 'door' }] });
});

it('turns a kit ear through all three axes without losing blocks or introducing illegal depth', () => {
    const ear = workshopKit(world, base).find((part) => part.kind === 'Ear')!;
    const dimensions = (orientation: readonly [number, number, number]) => {
        const model = assemble({ base, donor: ear.item, side: 'Top', kit: 'Ear', divisor: 1, id: 'ear', orientation });
        if (typeof model === 'string') {
            throw Error(model);
        }
        expect(validateWorld({ ...world, objects: [model] })).toEqual([]);
        const blocks = model.parts![0].blocks;
        expect(blocks.length).toEqual(computeVolume(ear.item.sketch).count);
        const span = (values: number[]) => Math.max(...values) - Math.min(...values) + 1;
        return [
            span(blocks.map((b) => b % GRID_SIZE)),
            span(blocks.map((b) => Math.floor(b % AREA / GRID_SIZE))),
            span(blocks.map((b) => Math.floor(b / AREA)))
        ];
    };
    expect(dimensions([1, 2, 3])).toEqual([6, 8, 2]);
    expect(dimensions([1, -3, 2])).toEqual([6, 2, 8]);
    expect(dimensions([3, 2, -1])).toEqual([2, 8, 6]);
    expect(dimensions([-2, 1, 3])).toEqual([8, 6, 2]);
});

import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { ClayBody } from '../../../../../apps/fjordfall/creature/clay.ts';
import { mirror } from '../../../../../apps/fjordfall/creature/mirror.ts';
import { solidEdit } from '../../../../../apps/fjordfall/creature/play/solid-edit.ts';

const outline = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];
const z = new ClayBody(outline, 1).surface(0, 0)!;
const spot = { id: 'spot', colour: '#aa2233', radius: .12, points: [{ x: 0, y: 0, z }] };
const body = { raw: outline, outline, colour: '#aa1133', fullness: 1, parts: [spot] };

it('moves nearby markings to the new solid without moving the original or the opposite side', () => {
    const edit = solidEdit(body, { at: spot.points[0], motion: new Vector3(0, 0, .8), cut: false })!;
    const root = edit.drawing.parts[0].points[0];
    expect(root.z).toBeGreaterThan(z + .5);
    expect(root.z).toBeCloseTo(edit.shell.surface(0, 0)!, 3);
    expect(spot.points[0].z).toBe(z);
    expect(edit.shell.surface(0, 0, true)).toBeCloseTo(-z, 1);
});

it('sculpts from the side in model coordinates even with a plump body', () => {
    const edit = solidEdit({ ...body, fullness: 2 }, { at: { x: 1, y: 0, z: 0 }, motion: new Vector3(.7, 0, 0), cut: false })!;
    expect(edit.shell.surface(1.45, 0)).toBeGreaterThan(.1);
    expect(edit.drawing.parts[0]).toBe(spot);
    expect(edit.drawing.outline).toBe(outline);
});

it('carries a side marking in the direction of a pull or indentation', () => {
    const side = { ...spot, points: [{ x: 1, y: .09, z: 0 }], radius: .05 };
    for (const distance of [.7, -.3]) {
        const edit = solidEdit({ ...body, parts: [side] }, {
            at: { x: 1, y: 0, z: 0 },
            motion: new Vector3(distance, 0, 0),
            cut: distance < 0
        })!;
        expect(edit.drawing.parts[0].points[0].x).toBeCloseTo(1 + distance, 1);
        expect(edit.drawing.parts[0].points[0].z).toBeCloseTo(0);
    }
});

it('keeps the front of a hollow facing forward when its surface crosses the middle', () => {
    const at = { x: 0, y: 0, z };
    const pressed = solidEdit(body, { at, motion: new Vector3(0, 0, -z - .1), cut: true })!;
    const contact = { ...at, z: pressed.shell.surface(0, 0)! };
    expect(contact.z).toBeLessThan(0);
    const pulled = solidEdit(pressed.drawing, { at: contact, motion: new Vector3(0, 0, .5), cut: false })!;
    expect(pulled.drawing.parts[0].points[0].z).toBeGreaterThan(.25);
});

it('keeps the rear marking on the far side of a thin wall', () => {
    const rear = { ...spot, points: [{ x: 0, y: 0, z: -z }] };
    const edit = solidEdit({ ...body, parts: [rear] }, {
        at: { x: 0, y: 0, z },
        motion: new Vector3(0, 0, -2 * z + .12),
        cut: true
    })!;
    expect(edit.drawing.parts[0].points[0].z).toBeCloseTo(edit.shell.surface(0, 0, true)!, 2);
});

it('mirrors a stroke inside a hollow to the front of the other cheek', () => {
    const edit = solidEdit({ ...body, parts: [] }, {
        at: { x: -.44, y: 0, z },
        motion: new Vector3(0, 0, -z - .22),
        cut: true
    })!;
    const root = { x: -.44, y: 0, z: edit.shell.surface(-.44, 0)! };
    expect(root.z).toBeLessThan(0);
    const arm = { ...spot, points: [root, { ...root, y: .5 }] };
    const match = mirror({ ...edit.drawing, parts: [arm] }, arm, edit.shell);
    if (typeof match === 'string') {
        throw new Error(match);
    }
    expect(match.points[0].z).toBeGreaterThan(.3);
});

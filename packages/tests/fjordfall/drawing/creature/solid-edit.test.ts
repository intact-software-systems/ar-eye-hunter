import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { ClayBody } from '../../../../../apps/fjordfall/creature/clay.ts';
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

import * as THREE from 'three';
import { expect, it } from 'vitest';

import { seatDrawing } from '../../../../apps/fjordfall/src/controls/stage-renderer.ts';
import { cabinFurniture } from '../../../../apps/fjordfall/src/scene/companions/homes/companion-house.ts';

it('repositions a preview on each edit without accumulating size or position changes', () => {
    const pivot = new THREE.Group();
    pivot.add(new THREE.Mesh(new THREE.BoxGeometry(3, 1, 2)));
    const floor = -1.34;
    const cabin = { roof: 'Round', paint: 'Berry', left: 'Empty', right: 'Empty' } as const;
    seatDrawing(pivot, floor, cabin);
    const initial = pivot.scale.x;
    for (const side of ['left', 'right', 'left'] as const) {
        const design = { ...cabin, [side]: 'Bed' } as const;
        const seat = cabinFurniture(design).owner!;
        seatDrawing(pivot, floor, design);
        const bounds = new THREE.Box3().setFromObject(pivot, true);
        expect(bounds.max.x - bounds.min.x).toBeCloseTo(seat.span);
        expect(bounds.min.y).toBeCloseTo(floor + seat.y);
        expect(pivot.position.x).toBe(seat.x);
        expect(pivot.position.z).toBe(seat.z);
    }
    seatDrawing(pivot, floor, cabin);
    expect(pivot.scale.x).toBe(initial);
    expect(pivot.position.x).toBe(0);
});

import * as THREE from 'three';
import { expect, it } from 'vitest';

import { GRID_SIZE } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createClip } from '../../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { createPart } from '../../../../../apps/fjordfall/src/parts/part-selection.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { pilotSeat } from '../../../../../apps/fjordfall/src/scene/explorer/pilot-seat.ts';
import { boot } from '../travel/travel-fixture.ts';

const paint = new THREE.MeshLambertMaterial();

it('sits on the narrow raised end of the boot, sizing from the drawing alone', () => {
    const mesh = new CreationMesh(boot, paint);
    mesh.build();
    const seat = pilotSeat(mesh)!;
    expect(seat.position.x).toBeCloseTo(-.7);
    expect(seat.position.z).toBeCloseTo(0);
    expect(seat.parent.localToWorld(seat.position.clone()).y).toBeCloseTo(mesh.drawingBounds().max.y);
    expect(seat.scale * mesh.root.scale.x * 1.45).toBeCloseTo(2.55 * .4);
    mesh.dispose();
});

it('lands on a rendered smooth face beside a central gap, in the owning part’s pivot space', () => {
    const grid = boot.sketch.grid.map((_, i) => Number(i === 0 || i === GRID_SIZE - 1));
    const item = {
        ...boot,
        surface: 'Smooth' as const,
        sketch: { ...boot.sketch, depth: 1, grid },
        parts: [createPart({ id: 'roof', name: 'Roof', blocks: [0, GRID_SIZE - 1], light: '#fff' })]
    };
    const mesh = new CreationMesh(item, paint);
    mesh.build();
    const seat = pilotSeat(mesh)!;
    expect(seat.parent).toBe(mesh.pieces[0].surface.mesh);
    const anchor = seat.parent.localToWorld(seat.position.clone());
    expect(Math.abs(anchor.x)).toBeGreaterThan(4.5);
    const ray = new THREE.Raycaster(anchor.clone().add(new THREE.Vector3(0, 1, 0)), new THREE.Vector3(0, -1, 0));
    expect(ray.intersectObject(seat.parent, false)[0].distance).toBeCloseTo(1, 5);
    expect(seat.scale * mesh.root.scale.x).toBeCloseTo(1);
    mesh.dispose();
});

it('offers no seat without any visible body', () => {
    const mesh = new CreationMesh({ ...boot, sketch: { ...boot.sketch, grid: boot.sketch.grid.map(() => 0) } }, paint);
    expect(pilotSeat(mesh)).toBeUndefined();
    mesh.dispose();
});

it('prefers the fixed roof to a moving rotor above it', () => {
    const grid = boot.sketch.grid.map((_, i) => Number(i === 4 || (i >= GRID_SIZE && i < GRID_SIZE + 9)));
    const rotor = { ...createPart({ id: 'rotor', name: 'Rotor', blocks: [4], light: '#fff' }), clip: createClip('Spin', 'y', 0) };
    const mesh = new CreationMesh({ ...boot, sketch: { ...boot.sketch, depth: 1, grid }, parts: [rotor] }, paint);
    const seat = pilotSeat(mesh)!;
    expect(seat.parent === mesh.pieces[0].surface.mesh).toBe(false);
    expect(Math.abs(seat.position.x)).toBeGreaterThan(.1);
    mesh.dispose();
});

it('sits on a whale’s back beside a narrow spray of water', () => {
    const grid = boot.sketch.grid.map((_, i) => {
        const x = i % GRID_SIZE, y = Math.floor(i / GRID_SIZE);
        const spray = x >= 25 && x <= 35 && y === 7 + Math.abs(x - 30);
        return Number(spray || (x >= 4 && x <= 56 && y >= 21 && y <= 38));
    });
    const mesh = new CreationMesh({ ...boot, sketch: { ...boot.sketch, grid } }, paint);
    mesh.build();
    const seat = pilotSeat(mesh)!;
    const point = seat.parent.localToWorld(seat.position.clone());
    expect(mesh.drawingBounds().max.y - point.y).toBeCloseTo(2.1);
    expect(Math.abs(point.x)).toBeLessThan(2);
    mesh.dispose();
});

it('keeps the pilot visible on a pointed rocket with broad lower fins', () => {
    const grid = boot.sketch.grid.map((_, i) => {
        const x = Math.abs(i % GRID_SIZE - 30), y = Math.floor(i / GRID_SIZE);
        return Number(y <= 53 && (x <= Math.min(y * .72, 10) || (x <= 20 && y >= 30)));
    });
    const mesh = new CreationMesh({ ...boot, sketch: { ...boot.sketch, grid } }, paint);
    mesh.build();
    const seat = pilotSeat(mesh)!;
    const point = seat.parent.localToWorld(seat.position.clone());
    expect(mesh.drawingBounds().max.y - point.y).toBeLessThan(1);
    mesh.dispose();
});

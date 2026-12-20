import {
    InstancedMesh,
    Matrix4,
    MeshLambertMaterial
} from 'three';
import { expect, it } from 'vitest';

import { paintMotion } from '../../../../../apps/fjordfall/src/abilities/travel/painted-motion.ts';
import { withGait } from '../../../../../apps/fjordfall/src/abilities/travel/travel-design.ts';
import { BLOCK_SIZE } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { PlayObject } from '../../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { VehicleMotion } from '../../../../../apps/fjordfall/src/play/travel/vehicle-motion.ts';
import { CreationMesh } from '../../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';

import { boot, world } from './travel-fixture.ts';
it('mounts the two shoes on the two lowest columns instead of a raised trunk', () => {
    const grid = boot.sketch.grid.map((_, i) => {
        const x = i % 64, y = Math.floor(i / 64);
        return Number(y < 20 && x > 5 && x < 55 || y < 38 && x === 6 || y <= 42 && (x >= 19 && x <= 25 || x >= 43 && x <= 49));
    });
    const mesh = new CreationMesh(withGait({ ...boot, sketch: { ...boot.sketch, grid } }, { kind: 'Walk' }), new MeshLambertMaterial());
    const legs = mesh.travel!.root.children.find((child) => child instanceof InstancedMesh)!;
    mesh.root.updateMatrixWorld(true);
    const hips = [0, 8].map((index) => {
        const matrix = new Matrix4();
        legs.getMatrixAt(index, matrix);
        return Math.round(matrix.premultiply(legs.matrix).premultiply(mesh.travel!.root.matrix).elements[12] / BLOCK_SIZE);
    }).sort((a, b) => a - b);
    expect(hips).toEqual([-8, 16]);
    mesh.dispose();
});

it('rolls both painted tyres by accepted road distance and holds them still under braking lean', () => {
    const grid = boot.sketch.grid.map((_, i) => {
        const x = i % 64, y = Math.floor(i / 64);
        return Math.hypot(Math.min(Math.abs(x - 16), Math.abs(x - 48)), y - 42) <= 6 ? 2 : y < 42 ? 1 : 0;
    });
    const car = paintMotion({
        item: { ...boot, travelDesign: undefined, rideFeel: 'Light', sketch: { ...boot.sketch, grid } },
        name: 'Drive',
        ids: ['a', 'b'],
        forward: 3,
        joints: [42 * 64 + 16, 42 * 64 + 48]
    });
    if (typeof car === 'string') {
        throw Error(car);
    }
    const testCar = new PlayObject(car);
    const motion = new VehicleMotion();
    motion.speed = 4;
    const radius = 6.5 * BLOCK_SIZE * car.scale!;
    motion.accept(testCar, testCar.box, { ...testCar.box, x: testCar.box.x + radius });
    expect(testCar.groundMetres).toBeCloseTo(radius);
    const pose = new SoloPlay({ ...world, objects: [car] }).advance(0, idleInput).poses[0];
    expect(pose.travel?.metres).toBe(0);
    const mesh = new CreationMesh(car, new MeshLambertMaterial());
    mesh.play({ pose, tick: 0, reduced: false });
    for (const tick of [5, 15]) {
        mesh.play({ pose: { ...pose, x: pose.x + radius, travel: { flying: false, metres: radius } }, tick, reduced: false });
        const wheels = mesh.pieces.filter((piece) => piece.part);
        expect(wheels).toHaveLength(2);
        for (const wheel of wheels) {
            expect(wheel.surface.mesh.position).toEqual(wheel.pivot);
            expect(wheel.surface.mesh.rotation.z).toBeCloseTo(-1);
        }
    }
    mesh.dispose();
});

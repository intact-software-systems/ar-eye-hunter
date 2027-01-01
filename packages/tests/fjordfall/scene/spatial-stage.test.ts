import * as THREE from 'three';
import { expect, it } from 'vitest';

import { SpatialStage } from '../../../../apps/fjordfall/src/controls/profiles/spatial-stage.ts';
import { toDrawingColumns } from '../../../../apps/fjordfall/src/controls/profiles/spatial-view.ts';
import { computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { boot } from './travel/travel-fixture.ts';

it('aligns new strokes with the scaled body above its legs', () => {
    const walker = { ...boot, travelDesign: { version: 1, gait: { kind: 'Walk', tint: 0xff3355 } } } as const;
    const paint = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(walker, paint);
    creation.build();
    const stage = { objects: new Map([[boot.id, creation]]), lens: new THREE.PerspectiveCamera(), disposed: false, draw() {} };
    const drawing = new SpatialStage(stage, walker, { orbit() {} });
    try {
        const volume = computeVolume(boot.sketch);
        const centre = new THREE.Vector3(
            (volume.minX + volume.maxX) / 2,
            -(volume.minRow + volume.maxRow) / 2,
            (volume.minZ + volume.maxZ) / 2
        );
        const body = creation.drawingBounds().getCenter(new THREE.Vector3());
        expect(creation.travel?.clearance).toBeGreaterThan(0);
        expect(drawing.view.grid.localToWorld(centre).y).toBeCloseTo(body.y);
        expect(drawing.view.grid.children).toHaveLength(0);
        drawing.trace({ item: walker, tool: 'Pencil', points: [1024], ink: 1 });
        expect(drawing.view.grid.children).toHaveLength(1);
        drawing.trace({ item: walker, tool: 'Brush', points: [1024, 1087], ink: 1 });
        expect(drawing.view.grid.children).toHaveLength(1);
        const preview = drawing.view.grid.children[0];
        expect(preview).toBeInstanceOf(THREE.InstancedMesh);
        if (preview instanceof THREE.InstancedMesh) {
            expect(preview.count).toBeGreaterThan(64);
            expect(preview.instanceMatrix.count).toBeGreaterThanOrEqual(preview.count);
        }
    }
    finally {
        drawing.dispose();
        creation.dispose();
        paint.dispose();
    }
});

it('keeps a rightward drag aligned with a model whose heading crosses the side view', () => {
    const drawing = { ...boot, forward: 0 };
    const yaw = -80 * Math.PI / 180;
    expect(toDrawingColumns(drawing, yaw, 3)).toBe(-3);
    expect(toDrawingColumns({ ...drawing, headingOffset: Math.PI / 6 }, yaw, 3)).toBe(3);
});

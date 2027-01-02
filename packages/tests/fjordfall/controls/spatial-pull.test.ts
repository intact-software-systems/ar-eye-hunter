// @vitest-environment happy-dom
import * as THREE from 'three';
import { expect, it } from 'vitest';

import { SpatialInput, type DrawingSession } from '../../../../apps/fjordfall/src/controls/profiles/spatial-input.ts';
import { SpatialStage } from '../../../../apps/fjordfall/src/controls/profiles/spatial-stage.ts';
import type { CanvasPointer } from '../../../../apps/fjordfall/src/controls/profiles/spatial-view.ts';
import { computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import {
    drawSpatialStroke,
    type PullShape,
    type SpatialStroke
} from '../../../../apps/fjordfall/src/drawing/sculpt/space/spatial-stroke.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

type GridOffset = readonly [number, number, number];
const centre = 32 + 32 * 64 + 7 * 4096;
const item = {
    ...createObject(createWorld('fjord'), 'Box', { x: 0, z: 0 }),
    sketch: { ...createSketch(), depth: 16, overrides: { [centre]: 3 } }
};

function pullSession(shape: PullShape, strokes: SpatialStroke[]): DrawingSession {
    return {
        mode: 'Pull',
        shape,
        item,
        ink: 1,
        busy() {},
        report() {},
        finish(stroke) {
            strokes.push(stroke);
        }
    };
}

function drag(shape: PullShape, camera: GridOffset, path: readonly GridOffset[] | { readonly arrows: readonly string[]; }) {
    const paint = new THREE.MeshLambertMaterial();
    const creation = new CreationMesh(item, paint);
    creation.build();
    creation.root.updateMatrixWorld();
    const lens = new THREE.PerspectiveCamera(60, 1, .01, 100);
    const stage = new SpatialStage({ objects: new Map([[item.id, creation]]), lens, disposed: false, draw() {} }, item, { orbit() {} });
    const origin = stage.view.grid.localToWorld(new THREE.Vector3(32, -32, 7));
    lens.position.set(...camera).add(origin);
    lens.lookAt(origin);
    lens.updateMatrixWorld();
    const input = new SpatialInput(stage);
    const strokes: SpatialStroke[] = [];
    const session = pullSession(shape, strokes);

    function pointer([dx, row, dz]: GridOffset): CanvasPointer {
        const screen = stage.view.grid.localToWorld(new THREE.Vector3(32 + dx, -32 - row, 7 + dz)).project(lens);
        const x = (screen.x + 1) / 2;
        const y = (1 - screen.y) / 2;
        expect(Math.max(Math.abs(screen.x), Math.abs(screen.y))).toBeLessThan(1);
        return { x, y, clientX: x * 800, clientY: y * 800, pointerType: 'mouse', rect: new DOMRect(0, 0, 800, 800) };
    }
    try {
        if ('arrows' in path) {
            for (const key of path.arrows) {
                input.keyboard(key, session);
            }
            input.keyboard('Enter', session);
            return strokes[0];
        }
        input.down(1, pointer([0, 0, 0]), session);
        for (const point of path) {
            input.move(1, pointer(point), session);
        }
        input.up(1, pointer(path[path.length - 1]), session);
        return strokes[0];
    }
    finally {
        stage.dispose();
        creation.dispose();
        paint.dispose();
    }
}

it('keeps Curl on the grabbed layer along receding rays without pushing it away from the face', () => {
    for (const sign of [1, -1]) {
        const front = drag('Curl', [3, 0, 4 * sign], [[8, 0, 0]]);
        expect(front.points).toEqual([centre, centre + 8]);
        const side = drag('Curl', [4 * sign, 0, 3], [[0, 0, 6]]);
        expect(side.points).toEqual([centre, centre + 6 * 4096]);
    }
});

it('keeps keyboard pulls on the original plane and uses the final arrow even on a near diagonal', () => {
    const curl = drag('Curl', [3, 0, 4], { arrows: Array(5).fill('ArrowRight') });
    expect(curl.points.at(-1)).toBe(centre + 4 - 3 * 4096);
    const cube = drag('Cube', [0, 0, 5], { arrows: [...Array(3).fill('ArrowDown'), ...Array(4).fill('ArrowRight')] });
    expect(cube.points.at(-1)).toBe(centre + 4 + 3 * 64);
});

it('allows Curl to lift away from a tilted face and cancels beyond the drawing edge', () => {
    expect(drag('Curl', [3, 0, 4], [[-5, 0, 0]]).points).toEqual([centre, centre - 3 + 2 * 4096]);
    expect(drag('Curl', [6, 0, 8], [[3, 0, 0], [33, 0, 0]])).toBeUndefined();
});

function solid(shape: PullShape, camera: GridOffset, path: readonly GridOffset[]) {
    const result = drawSpatialStroke(drag(shape, camera, path), () => '');
    if (typeof result === 'string') {
        throw Error(result);
    }
    return computeVolume(result.sketch).cells;
}

it.each(['Cube', 'Ball', 'Cylinder'] as const)('holds the chosen %s axis across a one-cell lead, including depth', (shape) => {
    const down = solid(shape, [0, 0, 5], [[1, 5, 0], [6, 5, 0]]);
    expect(down[centre + 5 * 64]).toBe(3);
    expect(down[centre + 5]).toBe(0);
    const deep = solid(shape, [5, 0, 0], [[0, 1, -5], [0, 6, -5]]);
    expect(deep[centre - 5 * 4096]).toBe(3);
    expect(deep[centre + 5 * 64]).toBe(0);
});

it('resolves the first tie, releases near the anchor, reverses and follows decisive steering', () => {
    const first = solid('Cube', [0, 0, 5], [[5, 5, 0]]);
    expect(first[centre + 5]).toBe(3);
    const reset = solid('Cube', [0, 0, 5], [[0, 5, 0], [0, 2, 0], [5, 5, 0]]);
    expect(reset[centre + 5]).toBe(3);
    const reversed = solid('Cube', [0, 0, 5], [[0, 5, 0], [0, -5, 0]]);
    expect(reversed[centre - 5 * 64]).toBe(3);
    const steered = solid('Cube', [5, 0, 0], [[0, 0, 5], [0, 7, 4]]);
    expect(steered[centre + 7 * 64]).toBe(3);
});
